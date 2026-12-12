/* نجوم الإنجليزي: ربط ولي الأمر بالطالب من جهاز آخر.
   يُشغَّل مرة واحدة في Supabase ← SQL Editor، وإعادة تشغيله آمنة (لا يمسح بيانات).
   كل شيء في مخطط مستقل اسمه nujoom لا يظهر في الـAPI، ولا يلمس جداول أي تطبيق آخر في المشروع.

   الخصوصية:
   - لا يُخزَّن اسم ولا جنس: الخادم يحذفهما حتى لو وصلا.
   - سرّ الطالب ورمز ولي الأمر السري يُخزَّنان مُجزَّأين (sha256) فقط.
   - إيقاف المتابعة يحذف الصف وكل الروابط فوراً، ومن لم يتحدّث 12 شهراً يُحذف. */

create schema if not exists nujoom;
revoke all on schema nujoom from public, anon, authenticated;

create table if not exists nujoom.students (
  id          bigint generated always as identity primary key,
  secret_hash bytea not null unique,
  code        text  not null unique check (code ~ '^[A-Z0-9]{6}$'),
  snap        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists students_updated_idx on nujoom.students (updated_at);

create table if not exists nujoom.links (
  token_hash bytea primary key,
  student_id bigint not null references nujoom.students (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists links_student_idx on nujoom.links (student_id);

/* محاولات فاشلة لكل عنوان اتصال (مُجزَّأ) لمنع تخمين الرموز؛ تُحذف بعد ساعة */
create table if not exists nujoom.hits (
  ip   bytea not null,
  kind text  not null,
  at   timestamptz not null default now()
);
create index if not exists hits_idx on nujoom.hits (ip, kind, at);

alter table nujoom.students enable row level security;
alter table nujoom.links    enable row level security;
alter table nujoom.hits     enable row level security;
revoke all on all tables in schema nujoom from public, anon, authenticated;

create or replace function nujoom.hash(t text) returns bytea
language sql immutable set search_path = '' as $fn$ select sha256(convert_to(t, 'UTF8')) $fn$;

/* cf-connecting-ip تكتبه Cloudflare نفسها فلا يزوّره المتصل */
create or replace function nujoom.caller() returns bytea
language sql stable set search_path = '' as $fn$
  select nujoom.hash(coalesce(
    h ->> 'cf-connecting-ip', split_part(h ->> 'x-forwarded-for', ',', 1), 'unknown'))
  from (select nullif(current_setting('request.headers', true), '')::jsonb as h) q
$fn$;

create or replace function nujoom.over_limit(k text, cap int) returns boolean
language plpgsql set search_path = '' as $fn$
begin
  delete from nujoom.hits where at < now() - interval '1 hour';
  return (select count(*) from nujoom.hits where ip = nujoom.caller() and kind = k) >= cap;
end $fn$;

/* الطالب: ينشئ المتابعة أو يحدّث ملخصه. يملك الصف من يملك السرّ */
create or replace function public.es_share(p_secret text, p_code text, p_snap jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  sid bigint;
  old text;
  s   jsonb;
begin
  if p_secret is null or p_secret !~ '^[0-9a-f]{64}$'
     or p_code is null or p_code !~ '^[A-Z0-9]{6}$'
     or p_snap is null or jsonb_typeof(p_snap) <> 'object'
     or octet_length(p_snap::text) > 12000 then
    return jsonb_build_object('error', 'bad');
  end if;
  s := (p_snap - 'n' - 's') || jsonb_build_object('c', p_code);

  /* تبديل الرمز محدود: وإلا صار رد «مستخدم» وسيلة لاكتشاف رموز الآخرين */
  select code into old from nujoom.students where secret_hash = nujoom.hash(p_secret);
  if old is distinct from p_code then
    if nujoom.over_limit('code', 100) then return jsonb_build_object('error', 'slow'); end if;
    insert into nujoom.hits (ip, kind) values (nujoom.caller(), 'code');
  end if;

  begin
    update nujoom.students set code = p_code, snap = s, updated_at = now()
      where secret_hash = nujoom.hash(p_secret) returning id into sid;
    if sid is null then
      insert into nujoom.students (secret_hash, code, snap)
        values (nujoom.hash(p_secret), p_code, s) returning id into sid;
      delete from nujoom.students where updated_at < now() - interval '12 months';
    end if;
  exception when unique_violation then
    return jsonb_build_object('error', 'code_taken');
  end;
  return jsonb_build_object('ok', true, 'parents', (select count(*) from nujoom.links where student_id = sid));
end $fn$;

/* الطالب: إيقاف المتابعة = حذف كل ما يخصه */
create or replace function public.es_unshare(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
begin
  delete from nujoom.students where secret_hash = nujoom.hash(coalesce(p_secret, ''));
  return jsonb_build_object('ok', true);
end $fn$;

/* ولي الأمر: يبدّل الرمز القصير بمفتاح طويل عشوائي. 10 محاولات خاطئة في الساعة لكل عنوان */
create or replace function public.es_link(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  st nujoom.students;
  tok text;
begin
  if nujoom.over_limit('miss', 10) then return jsonb_build_object('error', 'slow'); end if;
  select * into st from nujoom.students where code = upper(coalesce(p_code, ''));
  if st.id is null then
    insert into nujoom.hits (ip, kind) values (nujoom.caller(), 'miss');
    return jsonb_build_object('error', 'notfound');
  end if;
  if (select count(*) from nujoom.links where student_id = st.id) >= 10 then
    return jsonb_build_object('error', 'full');
  end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into nujoom.links (token_hash, student_id) values (nujoom.hash(tok), st.id);
  return jsonb_build_object('token', tok, 'snap', st.snap, 'at', floor(extract(epoch from st.updated_at) * 1000));
end $fn$;

/* ولي الأمر: أحدث التقارير. المفتاح الغائب من النتيجة = الطالب أوقف المتابعة */
create or replace function public.es_reports(p_tokens text[]) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  select coalesce(jsonb_object_agg(t.tok, jsonb_build_object('snap', s.snap, 'at', floor(extract(epoch from s.updated_at) * 1000))), '{}'::jsonb)
  from (select distinct x as tok from unnest(p_tokens[1:20]) x where x is not null) t
  join nujoom.links l on l.token_hash = nujoom.hash(t.tok)
  join nujoom.students s on s.id = l.student_id
$fn$;

create or replace function public.es_unlink(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
begin
  delete from nujoom.links where token_hash = nujoom.hash(coalesce(p_token, ''));
  return jsonb_build_object('ok', true);
end $fn$;

revoke all on all functions in schema nujoom from public, anon, authenticated;
revoke all on function public.es_share(text, text, jsonb), public.es_unshare(text), public.es_link(text), public.es_reports(text[]), public.es_unlink(text) from public;
grant execute on function public.es_share(text, text, jsonb), public.es_unshare(text), public.es_link(text), public.es_reports(text[]), public.es_unlink(text) to anon, authenticated;
notify pgrst, 'reload schema';

select 'parent-link ready' as status;
