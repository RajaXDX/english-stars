/* ============================================================
   Sync — متابعة ولي الأمر من جهاز آخر (supabase/parent-link.sql).
   - الطالب يفعّلها بنفسه من «ملفي»، ولا يُرسل شيء قبل ذلك.
   - يُرسل ملخص التقدم فقط (parentSnap) بلا اسم ولا جنس.
   - p.share = {k: سرّ الطالب، at: آخر إرسال ناجح، parents: عدد المرتبطين، sig: بصمة آخر ملخص}
   - parent.remote = [{t: مفتاح ولي الأمر، n: اسم يكتبه ولي الأمر، snap، at، gone}]
   المفتاح أدناه عام (publishable): كل الحماية في دوال قاعدة البيانات.
   ============================================================ */
const Sync = (() => {
  const API = "https://rqcltlleqpppeywxbkpo.supabase.co/rest/v1/rpc/";
  const KEY = "sb_publishable_Wtm3EsnJl5CGa8or1egt1g_ZLj_qw6N";
  const DAY = 864e5;

  async function rpc(fn, body, keepalive = false) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(API + fn, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal, keepalive, cache: "no-store", credentials: "omit" });
      if (!r.ok) return { error: "server" };
      const j = await r.json();
      return j && typeof j === "object" ? j : { error: "server" };
    } catch (e) { return { error: "offline" }; }
    finally { clearTimeout(t); }
  }
  const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");

  /* ---------------- جهة الطالب ---------------- */
  function payload(p) { const s = parentSnap(p); delete s.n; delete s.s; s.u = s.u.filter(x => x[1] || x[2]); return s; }
  const sigOf = s => JSON.stringify(Object.assign({}, s, { at: 0 }));
  const busy = new Set();

  async function send(p, keepalive) {
    const k = p.share.k, s = payload(p);
    for (let i = 0; i < 5; i++) {
      const r = await rpc("es_share", { p_secret: k, p_code: p.code, p_snap: Object.assign(s, { c: p.code }) }, keepalive);
      if (!p.share || p.share.k !== k) return { error: "stopped" };       // أُوقفت أثناء الإرسال
      if (r.error === "code_taken") { Store.recode(p.id); continue; }       // رمز مكرر عند طالب آخر: نولّد غيره
      if (r.ok) { Object.assign(p.share, { at: Date.now(), parents: Number(r.parents) || 0, sig: sigOf(s) }); Store.save(); }
      return r;
    }
    return { error: "server" };
  }
  async function enable(p) {
    p.share = { k: secret(), at: 0, parents: 0, sig: "" };
    busy.add(p.id);
    try {
      const r = await send(p);
      if (!r.ok) { Store.stopShare(p.id); flushStops(); }                   // قد يكون وصل وضاع الرد: نحذفه
      return r;
    } finally { busy.delete(p.id); }
  }
  function disable(p) { Store.stopShare(p.id); return flushStops(); }
  async function flushStops() {
    for (const k of Store.stops()) if ((await rpc("es_unshare", { p_secret: k })).ok) Store.stopDone(k);
    return !Store.stops().length;
  }
  async function pushAll(keepalive = false) {
    if (Store.stops().length) flushStops();
    for (const p of Store.profiles()) {
      if (!p.share || busy.has(p.id)) continue;
      if (p.share.sig === sigOf(payload(p)) && Date.now() - p.share.at < DAY) continue;
      busy.add(p.id);
      try { await send(p, keepalive); } finally { busy.delete(p.id); }
    }
  }
  let timer = 0;
  const later = (ms = 6000) => { if (!timer) timer = setTimeout(() => { timer = 0; pushAll(); }, ms); };
  const wanted = () => Store.stops().length || Store.profiles().some(p => p.share);
  Store.on(type => { if (type === "saved" && wanted()) later(); });
  window.addEventListener("online", () => { if (wanted()) later(500); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && timer) { clearTimeout(timer); timer = 0; pushAll(true); } });
  if (wanted()) later(2000);

  /* ---------------- جهة ولي الأمر ---------------- */
  const remotes = () => (Array.isArray(Store.parent.remote) ? Store.parent.remote : []).filter(r => r && /^[0-9a-f]{64}$/.test(r.t));
  async function link(code, name) {
    const c = String(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const had = remotes().find(r => !r.gone && r.snap && r.snap.c === c);
    if (had) return { error: "already" };
    const r = await rpc("es_link", { p_code: c });
    if (r.error) return r;
    const snap = cleanSnap(r.snap);
    if (!snap || !/^[0-9a-f]{64}$/.test(r.token)) return { error: "server" };
    Store.parent.remote = [...remotes().filter(x => !(x.gone && x.snap && x.snap.c === c)), { t: r.token, n: String(name || "").slice(0, 20), snap, at: Number(r.at) || Date.now() }];
    Store.save();
    return { ok: true };
  }
  /* true إذا تغيّر شيء يستحق إعادة الرسم */
  async function refresh() {
    const list = remotes().filter(r => !r.gone); if (!list.length) return false;
    let changed = false;
    for (let i = 0; i < list.length; i += 20) {
      const part = list.slice(i, i + 20), res = await rpc("es_reports", { p_tokens: part.map(r => r.t) });
      if (res.error) return changed;
      for (const r of part) {
        const x = res[r.t];
        if (!x) { r.gone = true; changed = true; continue; }
        const snap = cleanSnap(x.snap), at = Number(x.at) || 0;
        if (snap && at !== r.at) { r.snap = snap; r.at = at; changed = true; }
      }
    }
    if (changed) Store.save();
    return changed;
  }
  function unlink(t) {
    Store.parent.remote = remotes().filter(r => r.t !== t); Store.save();
    return rpc("es_unlink", { p_token: t });
  }
  return { enable, disable, pushAll, link, refresh, unlink, remotes };
})();
