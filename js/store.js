/* ============================================================
   Store — كل بيانات الطالب في مكان واحد.
   التخزين: localStorage على الجهاز. داخل تطبيق iOS تُحفظ نسخة ثانية في Keychain الجهاز
   (ios/App/App/AppDelegate.swift) فترجع بعد حذف التطبيق وإعادة تثبيته.
   لإضافة مزامنة سحابية لاحقاً: استبدل backend.read/backend.write
   بخدمة خلفية (مع بقاء localStorage نسخة احتياطية دون اتصال).
   ============================================================ */
const Store = (() => {
  const KEY = "nujoom-v3";
  const backend = {
    read(){
      let raw = null, err = null;
      try { raw = localStorage.getItem(KEY); } catch (e) { err = e; }
      if (raw) return raw;
      if (typeof window.__NUJOOM_BACKUP === "string") return window.__NUJOOM_BACKUP;
      if (err) throw err;
      return null;
    },
    write(json){ nativeBackup(json); localStorage.setItem(KEY, json); }
  };
  /* نسخة Keychain: مجمّعة كل ثانية، وفوراً عند مغادرة التطبيق */
  const nativeBridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nujoomBackup;
  let pending = null, pendingT = 0;
  function flushNative() { clearTimeout(pendingT); pendingT = 0; if (pending !== null) { try { nativeBridge.postMessage(pending); } catch (e) {} pending = null; } }
  function nativeBackup(json) { if (!nativeBridge) return; pending = json; if (!pendingT) pendingT = setTimeout(flushNative, 1000); }
  if (nativeBridge) {
    addEventListener("pagehide", flushNative);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flushNative(); });
  }

  const SCORED = ["wquiz", "spell", "gquiz"];
  const STEPS = ["words", "listen", "grammar", "wquiz", "spell", "gquiz"];
  const DAILY_WORDS = 5;
  const WEEKLY_ACTS = 5;

  const pad = n => String(n).padStart(2, "0");
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  /* الأسبوع الدراسي يبدأ الأحد */
  const weekStart = (d = new Date()) => { const s = new Date(d); s.setDate(d.getDate() - d.getDay()); return dayKey(s); };
  const uid = () => "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  /* رمز ولي الأمر: 6 خانات بلا حروف متشابهة (0/O، 1/I/L) */
  const CODE_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const cleanCode = c => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  function newCode() {
    let c;
    do { c = Array.from({ length: 6 }, () => CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)]).join(""); }
    while (Object.values(data.profiles).some(p => p.code === c));
    return c;
  }

  let data = { version: 3, active: null, profiles: {}, settings: { rate: 0.85 }, mode: "student", parent: { name: "", links: [] } };
  let healthy = true;
  const listeners = new Set();

  function blankProfile(extra = {}) {
    return Object.assign({
      id: uid(), code: newCode(), name: "", gender: "", grade: "", created: Date.now(),
      last: null,          // {grade, unit, step, at}
      stars: {},           // {"g7-u3": {wquiz: 2, ...}}
      done: {},            // {"g7-u3": {words: 1, listen: 1, ...}}
      learned: {},         // {"g7|u3|apple": 1}
      review: {},          // {"g7|u3|apple": {box, due, misses}}
      days: {},            // {"2026-11-16": {w: n, a: [..], s: n}}
      badges: {},          // {id: timestamp}
      stats: { answers: 0, correct: 0, reviewed: 0, weeksMet: 0 },
      weekMet: ""          // آخر أسبوع تحقق فيه الهدف الأسبوعي
    }, extra);
  }

  function load() {
    let raw = null;
    try { raw = backend.read(); } catch (e) { healthy = false; }
    if (raw) {
      try { const d = JSON.parse(raw); if (d && d.profiles) data = Object.assign(data, d); } catch (e) {}
    } else {
      migrateV2();
    }
    if (!data.settings) data.settings = { rate: 0.85 };
    if (data.active && !data.profiles[data.active]) data.active = Object.keys(data.profiles)[0] || null;
    if (!data.parent) data.parent = { name: "", links: [] };
    if (data.mode !== "parent") data.mode = "student";
    let fixed = false;
    for (const p of Object.values(data.profiles)) if (!p.code) { p.code = newCode(); fixed = true; }
    data.parent.links = data.parent.links.filter(id => data.profiles[id]);
    if (fixed || (raw && nativeBridge)) save();       // يكتب نسخة localStorage ونسخة Keychain معاً
  }

  /* نقل التقدم من النسخة السابقة (nujoom-v2) دون فقد النجوم */
  function migrateV2() {
    try {
      const old = JSON.parse(localStorage.getItem("nujoom-v2") || "null")
               || (() => { const v1 = JSON.parse(localStorage.getItem("nujoom-v1") || "null");
                   if (!v1) return null; const s = {}; for (const k in v1.stars || {}) s["g4-" + k] = v1.stars[k];
                   return { name: v1.name, gender: "f", grade: "g4", stars: s }; })();
      if (!old) return;
      const p = blankProfile({ name: old.name || "", gender: old.gender || "", grade: old.grade || "", stars: old.stars || {} });
      for (const key in p.stars) {                      // من حصل على نجوم في تحدٍ فقد أنهاه
        p.done[key] = p.done[key] || {};
        for (const act in p.stars[key]) p.done[key][act] = 1;
      }
      data.profiles[p.id] = p; data.active = p.id; save();
    } catch (e) {}
  }

  function save() {
    try { backend.write(JSON.stringify(data)); if (!healthy) { healthy = true; emit("storage-ok"); } emit("saved"); }
    catch (e) { healthy = false; emit("storage-failed"); }
  }
  function emit(type, payload) { listeners.forEach(fn => { try { fn(type, payload); } catch (e) {} }); }

  const P = () => data.profiles[data.active] || null;
  function today() {
    const p = P(), k = dayKey();
    p.days[k] = p.days[k] || { w: 0, a: [], s: 0 };
    return p.days[k];
  }
  function pruneDays(p) {
    const keys = Object.keys(p.days).sort();
    while (keys.length > 70) delete p.days[keys.shift()];
  }

  /* ---------------- الملفات الشخصية ---------------- */
  function createProfile(fields) {
    const p = blankProfile(fields);
    data.profiles[p.id] = p; data.active = p.id; save(); return p;
  }
  function switchProfile(id) { if (data.profiles[id]) { data.active = id; save(); } }
  function removeProfile(id) {
    stopShare(id);                                    // ويُحذف ملخصه من الخادم (js/sync.js)
    delete data.profiles[id];
    data.parent.links = data.parent.links.filter(x => x !== id);
    if (data.active === id) data.active = Object.keys(data.profiles)[0] || null;
    save(); flushNative();                            // الحذف يشمل نسخة Keychain فوراً
  }
  function updateProfile(fields) { Object.assign(P(), fields); save(); }

  /* ---------------- ولي الأمر ----------------
     يربط ولي الأمر ملف الطالب برمزه الظاهر في «ملفي». */
  /* متابعة ولي الأمر من جهاز آخر: الإرسال في js/sync.js. stops = أسرار تنتظر الحذف من الخادم */
  function stopShare(id) {
    const p = data.profiles[id]; if (!p || !p.share) return;
    (data.stops = data.stops || []).push(p.share.k); delete p.share; save();
  }
  const stops = () => (data.stops || []).slice();
  function stopDone(k) { data.stops = (data.stops || []).filter(x => x !== k); save(); }
  function recode(id) { const p = data.profiles[id]; if (p) { p.code = newCode(); save(); } }
  function setMode(m) { data.mode = m === "parent" ? "parent" : "student"; save(); }
  function setParentName(n) { data.parent.name = n; save(); }
  function linkByCode(code) {
    const c = cleanCode(code);
    if (c.length !== 6) return { error: "short" };
    const p = Object.values(data.profiles).find(x => x.code === c);
    if (!p) return { error: "notfound" };
    if (data.parent.links.includes(p.id)) return { error: "already", profile: p };
    data.parent.links.push(p.id); save();
    return { profile: p };
  }
  /* تقارير طلاب على أجهزة أخرى (من رابط التقرير)، مفتاحها رمز الطالب */
  function saveSnap(snap) {
    const S = data.parent.snaps = data.parent.snaps || {};
    if (!S[snap.c] || S[snap.c].at <= snap.at) S[snap.c] = snap;
    save();
  }
  function removeSnap(code) { if (data.parent.snaps) delete data.parent.snaps[code]; save(); }
  function unlink(id) { data.parent.links = data.parent.links.filter(x => x !== id); save(); }
  function newProfileCode() { P().code = newCode(); data.parent.links = data.parent.links.filter(x => x !== data.active); save(); return P().code; }
  /* عرض بيانات طالب آخر مؤقتاً (للتقارير) دون تغيير الطالب الحالي */
  function viewAs(id, fn) { const prev = data.active; data.active = id; try { return fn(); } finally { data.active = prev; } }

  /* ---------------- التقدم ---------------- */
  /* تُحفظ أفضل نتيجة فقط، فلا تُحتسب النجوم مرتين عند الإعادة */
  function setStars(key, act, n) {
    const p = P(); p.stars[key] = p.stars[key] || {};
    const before = p.stars[key][act] || 0;
    const gained = Math.max(0, n - before);
    if (gained) { p.stars[key][act] = n; today().s += gained; }
    save();
    return { gained, best: Math.max(before, n), before };
  }
  function getStars(key, act) { const p = P(); return (p && p.stars[key] && p.stars[key][act]) || 0; }
  function unitStars(key) { return SCORED.reduce((n, a) => n + getStars(key, a), 0); }
  function totalStars() {
    const p = P(); if (!p) return 0; let t = 0;
    for (const k in p.stars) for (const a in p.stars[k]) t += p.stars[k][a];
    return t;
  }

  /* إنهاء خطوة: يُسجَّل النشاط مرة واحدة في اليوم لكل خطوة */
  function markDone(key, step) {
    const p = P(); p.done[key] = p.done[key] || {};
    const first = !p.done[key][step];
    p.done[key][step] = 1;
    const t = today(), id = key + ":" + step;
    if (!t.a.includes(id)) t.a.push(id);
    checkWeek(p); pruneDays(p); save();
    return first;
  }
  const isDone = (key, step) => { const p = P(); return !!(p && p.done[key] && p.done[key][step]); };
  const unitComplete = key => STEPS.every(s => isDone(key, s));
  const nextStep = key => STEPS.find(s => !isDone(key, s)) || null;

  function setLast(last) { P().last = Object.assign({ at: Date.now() }, last); save(); }

  /* كلمة تعلّمها الطالب (استمع إليها أو أجاب عنها صح) */
  function learnWord(id) {
    const p = P();
    if (p.learned[id]) return false;
    p.learned[id] = 1; today().w += 1; save();
    return true;
  }

  /* ---------------- المراجعة (صناديق لايتنر بسيطة) ---------------- */
  const BOX_DAYS = [0, 1, 3, 7];
  function addMistake(id) {
    const p = P(); const r = p.review[id] || { box: 0, misses: 0 };
    r.box = 0; r.misses += 1; r.due = dayKey(); p.review[id] = r; save();
  }
  function reviewResult(id, correct) {
    const p = P(); const r = p.review[id]; if (!r) return;
    if (correct) {
      r.box += 1; p.stats.reviewed += 1;
      if (r.box >= BOX_DAYS.length) delete p.review[id];
      else { const d = new Date(); d.setDate(d.getDate() + BOX_DAYS[r.box]); r.due = dayKey(d); }
    } else { r.box = 0; r.misses += 1; r.due = dayKey(); }
    save();
  }
  function dueReviews(filter) {
    const p = P(); if (!p) return []; const t = dayKey();
    return Object.keys(p.review).filter(id => p.review[id].due <= t && (!filter || id.startsWith(filter)));
  }
  const allReviews = filter => { const p = P(); return p ? Object.keys(p.review).filter(id => !filter || id.startsWith(filter)) : []; };

  function recordAnswer(correct) { const s = P().stats; s.answers += 1; if (correct) s.correct += 1; }

  /* ---------------- الأهداف ---------------- */
  function daily() {
    const p = P(); const t = (p && p.days[dayKey()]) || { w: 0, a: [], s: 0 };
    return { words: t.w, acts: t.a.length, stars: t.s, goalWords: DAILY_WORDS, met: t.w >= DAILY_WORDS || t.a.length >= 1 };
  }
  function weekly() {
    const p = P(); const start = weekStart(); let acts = 0, stars = 0; const active = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start + "T12:00:00"); d.setDate(d.getDate() + i);
      const k = dayKey(d), v = p && p.days[k];
      active.push(!!(v && (v.w || v.a.length)));
      if (v) { acts += v.a.length; stars += v.s; }
    }
    return { acts, stars, goal: WEEKLY_ACTS, met: acts >= WEEKLY_ACTS, active, todayIndex: new Date().getDay() };
  }
  function checkWeek(p) {
    const w = weekly();
    if (w.met && p.weekMet !== weekStart()) { p.weekMet = weekStart(); p.stats.weeksMet += 1; }
  }

  /* ---------------- الشارات ---------------- */
  const BADGES = [
    { id: "first",   icon: "sprout", name: "البداية",         how: "أكمل أول نشاط",                test: p => Object.keys(p.done).length > 0 },
    { id: "perfect", icon: "bullseye-arrow", name: "ثلاث نجوم",        how: "احصل على 3 نجوم في تحدٍ",      test: p => Object.values(p.stars).some(u => Object.values(u).some(n => n >= 3)) },
    { id: "words25", icon: "bookshelf", name: "جامع الكلمات",     how: "تعلّم 25 كلمة",                test: p => Object.keys(p.learned).length >= 25 },
    { id: "words100",icon: "brain", name: "قاموس صغير",       how: "تعلّم 100 كلمة",               test: p => Object.keys(p.learned).length >= 100 },
    { id: "unit",    icon: "flag-checkered", name: "وحدة كاملة",       how: "أكمل كل خطوات وحدة",           test: p => Object.keys(p.done).some(k => STEPS.every(s => p.done[k][s])) },
    { id: "stars25", icon: "star", name: "25 نجمة",          how: "اجمع 25 نجمة",                 test: () => totalStars() >= 25 },
    { id: "stars100",icon: "star-shooting", name: "100 نجمة",         how: "اجمع 100 نجمة",                test: () => totalStars() >= 100 },
    { id: "review",  icon: "repeat", name: "المراجِع",         how: "أجب صح على 10 كلمات في المراجعة", test: p => p.stats.reviewed >= 10 },
    { id: "days3",   icon: "calendar-check", name: "ثلاثة أيام",       how: "تعلّم في 3 أيام مختلفة",        test: p => Object.values(p.days).filter(d => d.w || d.a.length).length >= 3 },
    { id: "week",    icon: "trophy", name: "هدف الأسبوع",      how: "حقق الهدف الأسبوعي مرة",        test: p => p.stats.weeksMet >= 1 }
  ];
  /* تُرجع الشارات الجديدة فقط */
  function checkBadges() {
    const p = P(); if (!p) return []; const fresh = [];
    for (const b of BADGES) if (!p.badges[b.id] && b.test(p)) { p.badges[b.id] = Date.now(); fresh.push(b); }
    if (fresh.length) save();
    return fresh;
  }

  /* ---------------- النسخة الاحتياطية ----------------
     ملف يحفظه الطالب بنفسه وينقله لأي جهاز. الملف مدخل غير موثوق: يُبنى الملف الشخصي من جديد
     من حقول معروفة فقط. الاستعادة تدمج ولا تمسح: أفضل النجوم واتحاد ما أُنجز. */
  const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
  const int = (x, max) => Math.max(0, Math.min(max, Math.floor(Number(x)) || 0));
  const UNIT_RE = /^g\d{1,2}-\w{1,12}$/, WORD_RE = /^g\d{1,2}\|\w{1,12}\|[^<>]{1,80}$/, DAY_RE = /^\d{4}-\d\d-\d\d$/, NOW_MAX = 4e12;
  const pick = (o, re, fn) => { const r = {}; if (isObj(o)) for (const k of Object.keys(o).slice(0, 6000)) if (re.test(k)) { const v = fn(o[k]); if (v !== undefined) r[k] = v; } return r; };
  const withShare = (fields, share) => { const p = blankProfile(fields); if (share) p.share = share; return p; };
  function cleanProfile(x) {
    if (!isObj(x) || !/^p\w{4,30}$/.test(x.id) || !/^[mf]$/.test(x.gender) || !/^g([1-9]|1[0-2])$/.test(x.grade)) return null;
    const st = isObj(x.stats) ? x.stats : {}, l = x.last;
    return withShare({
      id: x.id, code: /^[A-Z0-9]{6}$/.test(x.code) ? x.code : newCode(), name: String(x.name || "").slice(0, 20), gender: x.gender, grade: x.grade,
      lang: /^[a-z]{2}$/.test(x.lang) ? x.lang : "en", created: int(x.created, NOW_MAX) || Date.now(),
      last: isObj(l) && [l.grade, l.unit, l.step].every(v => v === undefined || /^\w{1,16}$/.test(v)) ? { grade: l.grade, unit: l.unit, step: l.step, at: int(l.at, NOW_MAX) } : null,
      stars: pick(x.stars, UNIT_RE, v => pick(v, /^[a-z]\w{0,11}$/, n => int(n, 3))),
      done: pick(x.done, UNIT_RE, v => pick(v, /^[a-z]\w{0,11}$/, n => n ? 1 : undefined)),
      learned: pick(x.learned, WORD_RE, v => v ? 1 : undefined),
      review: pick(x.review, WORD_RE, v => isObj(v) && DAY_RE.test(v.due) ? { box: int(v.box, 3), due: v.due, misses: int(v.misses, 9999) } : undefined),
      days: pick(x.days, DAY_RE, v => isObj(v) ? { w: int(v.w, 9999), s: int(v.s, 9999), a: (Array.isArray(v.a) ? v.a : []).filter(s => /^[\w:-]{1,40}$/.test(s)).slice(0, 200) } : undefined),
      badges: pick(x.badges, /^[a-z]\w{1,11}$/, v => int(v, NOW_MAX) || undefined),
      stats: { answers: int(st.answers, 1e7), correct: int(st.correct, 1e7), reviewed: int(st.reviewed, 1e7), weeksMet: int(st.weeksMet, 9999) },
      weekMet: DAY_RE.test(x.weekMet) ? x.weekMet : ""
    }, isObj(x.share) && /^[0-9a-f]{64}$/.test(x.share.k) ? { k: x.share.k, at: 0, parents: 0, sig: "" } : null);
  }
  function mergeProfile(a, b) {
    for (const k in b.stars) { const s = a.stars[k] = a.stars[k] || {}; for (const act in b.stars[k]) s[act] = Math.max(s[act] || 0, b.stars[k][act]); }
    for (const k in b.done) a.done[k] = Object.assign({}, b.done[k], a.done[k]);
    for (const k in b.review) if (!a.review[k] && !a.learned[k]) a.review[k] = b.review[k];
    Object.assign(a.learned, b.learned);
    for (const k in b.days) {
      const d = a.days[k], n = b.days[k];
      a.days[k] = d ? { w: Math.max(d.w, n.w), s: Math.max(d.s, n.s), a: [...new Set([...d.a, ...n.a])] } : n;
    }
    for (const k in b.badges) if (!a.badges[k]) a.badges[k] = b.badges[k];
    for (const k in b.stats) a.stats[k] = Math.max(a.stats[k] || 0, b.stats[k]);
    if (b.weekMet > (a.weekMet || "")) a.weekMet = b.weekMet;
    if (!a.name) a.name = b.name;
    if (!a.share && b.share) a.share = b.share;
    if (b.last && (!a.last || b.last.at > a.last.at)) a.last = b.last;
    pruneDays(a);
  }
  function exportData() { return JSON.stringify({ app: "nujoom", v: 1, at: Date.now(), active: data.active, profiles: data.profiles }); }
  /* تُرجع {count} أو {error} */
  function importData(text) {
    let d; try { d = JSON.parse(text); } catch (e) { return { error: "bad" }; }
    if (!isObj(d) || d.app !== "nujoom" || !isObj(d.profiles)) return { error: "bad" };
    const list = Object.values(d.profiles).slice(0, 20).map(cleanProfile).filter(Boolean);
    if (!list.length) return { error: "empty" };
    for (const n of list) {
      const cur = data.profiles[n.id];
      if (cur) { mergeProfile(cur, n); continue; }
      if (Object.values(data.profiles).some(p => p.code === n.code)) n.code = newCode();
      data.profiles[n.id] = n;
    }
    data.active = list.some(p => p.id === d.active) ? d.active : list[0].id;
    data.mode = "student"; save(); flushNative();
    return { count: list.length };
  }

  /* المظهر: auto (حسب الجهاز) | light | dark */
  function applyTheme() {
    const t = data.settings.theme || "auto", r = document.documentElement;
    if (t === "auto") delete r.dataset.theme; else r.dataset.theme = t;
  }
  load();
  applyTheme();
  return {
    SCORED, STEPS, BADGES,
    get data() { return data; }, get healthy() { return healthy; },
    profile: P, profiles: () => Object.values(data.profiles),
    createProfile, switchProfile, removeProfile, updateProfile,
    get mode() { return data.mode; }, setMode, get parent() { return data.parent; }, setParentName,
    stopShare, stops, stopDone, recode,
    linkByCode, unlink, newProfileCode, viewAs, saveSnap, removeSnap,
    linked: () => data.parent.links.map(id => data.profiles[id]).filter(Boolean),
    setStars, getStars, unitStars, totalStars,
    markDone, isDone, unitComplete, nextStep, setLast, learnWord,
    addMistake, reviewResult, dueReviews, allReviews, recordAnswer,
    daily, weekly, checkBadges,
    get rate() { return data.settings.rate; }, setRate(r) { data.settings.rate = r; save(); },
    get theme() { return data.settings.theme || "auto"; }, setTheme(t) { data.settings.theme = t; applyTheme(); save(); },
    exportData, importData, native: !!nativeBridge,
    on(fn) { listeners.add(fn); }, save, dayKey
  };
})();
