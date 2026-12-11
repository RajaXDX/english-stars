// تسجيل شاشة حقيقي لواجهات «نجوم الإنجليزي» — مادة خام لمونتاج إعلانات TikTok و Snapchat.
// عمودي 1080×1920، 30 إطاراً في الثانية، H.264 (MP4) بلا صوت، ولقطات PNG لكل مشهد.
//
// التشغيل (من جذر المشروع):
//   node tools/build-www.cjs                                     # نفس حزمة تطبيق iOS
//   python3 -m http.server 8251 --bind 127.0.0.1 --directory www   # في نافذة أخرى
//   node tools/record-promo.cjs [--out promo/ad-recording] [--base http://127.0.0.1:8251/]
//                               [--tmp <مجلد الإطارات المؤقت>] [--frames jpeg|png] [--keep-book-names]
//                               [--keep-frames] [--readme-only]
// يحتاج: playwright (مع Chromium) و ffmpeg/ffprobe.
//
// المبادئ:
// - واجهات التطبيق الحقيقية فقط: لا طبقات مضافة، لا مؤشر وهمي، لا تعديل على ملفات المحتوى.
// - متصفح جديد فارغ في كل تشغيل؛ الملف الشخصي يُنشأ من شاشات البداية نفسها، بلا اسم (لا بيانات شخصية).
// - كل نقرة لمسة حقيقية (touchStart/touchEnd)، والتمرير سحب إصبع حقيقي هادئ بتسارع وتباطؤ.
// - مثل tools/store-shots.cjs: «وضع التطبيق» (نفس مسار كود تطبيق iOS)، وأسماء كتب الناشرين لا تظهر
//   لأنها علامات تجارية لجهات أخرى (--keep-book-names لإظهارها).
// - مواضع اللمس وخطوط التتبّع تُحفظ في timeline.json لمن يريد إضافة مؤشر لمس في المونتاج.
"use strict";
const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf("--" + name);
  if (i < 0) return def;
  const v = argv[i + 1];
  return v && !v.startsWith("--") ? v : true;
};
const ROOT = path.join(__dirname, "..");
const OUT = path.resolve(opt("out", path.join(ROOT, "promo", "ad-recording")));
const BASE = opt("base", "http://127.0.0.1:8251/");
const TMP = path.resolve(opt("tmp", path.join(os.tmpdir(), "nujoom-promo-frames")));
const FRAME_FMT = opt("frames", "jpeg") === "png" ? "png" : "jpeg";
const KEEP_BOOKS = opt("keep-book-names", false) === true;

const VIEW = { width: 414, height: 736 };            // آيفون بنسبة 9:16
const OUT_W = 1080, OUT_H = 1920, FPS = 30;
/* كثافة شاشة حقيقية للمتصفح (لا محاكاة): سطح الرسم نفسه 1080×1920، فتأتي الإطارات بالدقة الكاملة.
   2.60869 لا 1080/414 بالضبط، لأن الأخيرة تُقرَّب إلى 1921 بكسل في الارتفاع. */
const DSF = 2.60869;
const GRADE = "g4", UNIT = "u7";                     // الرابع الابتدائي · Wildlife (صور حيوانات)
const BOOK_RE = /Top Goal|We Can|Super Goal|Mega Goal/;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => performance.timeOrigin + performance.now();   // نفس ساعة توقيت إطارات المتصفح (ملّي ثانية منذ 1970)
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ============================================================
   المسجّل: بث إطارات المتصفح (screencast) بدقة الجهاز الكاملة، مع توقيت كل إطار من المتصفح نفسه
   ============================================================ */
class Recorder {
  constructor(cdp) {
    this.cdp = cdp; this.on = false; this.scenes = [];
    cdp.on("Page.screencastFrame", f => {
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});   // فوراً، ليصل الإطار التالي
      if (!this.on) return;
      const file = path.join(this.dir, String(this.n++).padStart(6, "0") + "." + (FRAME_FMT === "png" ? "png" : "jpg"));
      this.scene.frames.push({ file, t: f.metadata.timestamp * 1000 - this.t0 });
      this.writes.push(fsp.writeFile(file, Buffer.from(f.data, "base64")));
    });
  }
  async start(id) {
    if (this.on) throw new Error("recorder already running");
    this.dir = path.join(TMP, id);
    await fsp.rm(this.dir, { recursive: true, force: true });
    await fsp.mkdir(this.dir, { recursive: true });
    this.scene = { id, frames: [], events: [], stills: [] };
    this.writes = []; this.n = 0; this.pendingStills = [];
    await this.cdp.send("HeapProfiler.collectGarbage").catch(() => {});   // لا توقف لجمع الذاكرة في منتصف حركة
    await sleep(300);
    this.t0 = now(); this.on = true;
    await this.cdp.send("Page.startScreencast", FRAME_FMT === "png"
      ? { format: "png", maxWidth: OUT_W, maxHeight: OUT_H, everyNthFrame: 1 }
      : { format: "jpeg", quality: 95, maxWidth: OUT_W, maxHeight: OUT_H, everyNthFrame: 1 });
    log("● REC", id);
  }
  t() { return Math.round(now() - this.t0); }
  /* لقطة PNG كاملة الجودة (لا تدخل الفيديو). أثناء حركة (قصاصات، قفز صورة) تؤخذ من إطار الفيديو نفسه
     بدل لقطة منفصلة، لأن اللقطة المنفصلة توقف بث الإطارات لحظة فتتقطع الحركة. */
  async still(name, label, { frame = false } = {}) {
    const dir = path.join(OUT, "screenshots", this.scene.id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name + ".png");
    const st = { t: this.t(), file: path.relative(OUT, file), label };
    this.scene.stills.push(st);
    if (this.onStill) await this.onStill();
    if (frame) { st.fromFrame = true; this.pendingStills.push({ t: st.t, file }); log("  📷", name, "(video frame)"); return; }
    const r = await this.cdp.send("Page.captureScreenshot", { format: "png" });
    await fsp.writeFile(file, Buffer.from(r.data, "base64"));
    log("  📷", name);
  }
  mark(label) { this.scene.events.push({ t: this.t(), type: "mark", label }); log("  •", label); }
  event(e) { this.scene.events.push(Object.assign({ t: this.t() }, e)); }
  async stop() {
    this.scene.end = now() - this.t0;
    this.on = false;
    await this.cdp.send("Page.stopScreencast");
    await Promise.all(this.writes);
    this.scene.frames = this.scene.frames.filter(f => f.t <= this.scene.end).sort((a, b) => a.t - b.t);
    if (!this.scene.frames.length) throw new Error("no frames recorded for " + this.scene.id);
    if (this.scene.frames[0].t > 0) this.scene.frames[0].t = 0;     // أول إطار يغطي بداية المقطع
    for (const p of this.pendingStills) {
      const f = this.scene.frames.filter(x => x.t <= p.t).pop() || this.scene.frames[0];
      execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", f.file, "-frames:v", "1", p.file]);
    }
    const iv = this.scene.frames.slice(1).map((f, i) => f.t - this.scene.frames[i].t).sort((x, y) => x - y);
    this.scene.fps = +(this.scene.frames.length / (this.scene.end / 1000)).toFixed(1);
    this.scene.p95gap = Math.round(iv[Math.floor(iv.length * .95)] || 0);
    /* توقفات بث الإطارات (≥ 200 ملّي ثانية) بعد أول إطار: تُذكر في README ليتجنبها المونتاج */
    this.scene.hitches = this.scene.frames.slice(1).map((f, i) => ({ t: Math.round(this.scene.frames[i].t), ms: Math.round(f.t - this.scene.frames[i].t) }))
      .filter(h => h.ms >= 200 && h.t > 0);
    this.scenes.push(this.scene);
    log("■ STOP", this.scene.id, `${(this.scene.end / 1000).toFixed(1)}s`, `${this.scene.frames.length} frames`, `~${this.scene.fps} fps`, `p95 gap ${this.scene.p95gap}ms`);
    return this.scene;
  }
}

/* ============================================================
   سكربتات تُحقن قبل تحميل الصفحة (لا تغيّر شكل الواجهة)
   ============================================================ */
function initScripts(ctx) {
  // «وضع التطبيق»: نفس مسار الكود في تطبيق iOS (بلا عامل خدمة ولا قسم «تثبيت التطبيق»)
  ctx.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true }; });
  // يحفظ آخر مقطع نطق شُغّل، ليختار السكربت الإجابة الصحيحة في أسئلة الاستماع (قراءة فقط)
  ctx.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { try { window.__promoClip = this.src; } catch (e) {} return play.apply(this, arguments); };
  });
  ctx.addInitScript(() => {
    window.__promoProblems = [];
    document.addEventListener("DOMContentLoaded", () => {
      const t = document.getElementById("toast"), b = document.getElementById("banners");
      if (t) new MutationObserver(() => { if (!t.hidden && /تعذّر|اضغط زر الاستماع|لا يوجد صوت/.test(t.textContent)) window.__promoProblems.push("toast: " + t.textContent); })
        .observe(t, { attributes: true, childList: true, subtree: true, characterData: true });
      if (b) new MutationObserver(() => { const x = b.textContent.trim(); if (x) window.__promoProblems.push("banner: " + x); })
        .observe(b, { childList: true, subtree: true, characterData: true });
    });
  });
  if (KEEP_BOOKS) return;
  // أسماء كتب الناشرين (علامات تجارية) تُحذف قبل الرسم، مع الفاصلة «·» أو كلمة «كتاب» المجاورة
  ctx.addInitScript(() => {
    const RE = /^\s*(?:Top Goal|We Can!?|Super Goal|Mega Goal)\s*[\d.]*\s*$/;
    function clean(root) {
      if (!root || !root.querySelectorAll) return;
      root.querySelectorAll("span.en, small").forEach(el => {
        if (!RE.test(el.textContent)) return;
        const prev = el.previousSibling, next = el.nextSibling;
        let prefix = false;
        if (prev && prev.nodeType === 3) {
          if (/كتاب\s*$/.test(prev.nodeValue)) { prev.nodeValue = prev.nodeValue.replace(/\s*كتاب\s*$/, ""); prefix = true; }
          else prev.nodeValue = prev.nodeValue.replace(/\s*·\s*$/, "");
        }
        if (prefix && next && next.nodeType === 3) next.nodeValue = next.nodeValue.replace(/^\s*·\s*/, "");
        el.remove();
      });
    }
    new MutationObserver(() => clean(document.body)).observe(document, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => clean(document.body));
  });
}

/* ============================================================
   داخل الصفحة: الإجابة الصحيحة من بيانات التطبيق نفسها (قراءة فقط)
   ============================================================ */
function solveInPage() {
  const box = document.querySelector("#qbody");
  if (!box) return -1;
  const opts = [...box.querySelectorAll(".opt")];
  const all = Object.values(WORD_INDEX);
  const strip = s => String(s).replace(/<[^>]+>/g, "").trim();
  const txt = el => el.textContent.trim();
  const sentence = box.querySelector(".sentence");
  if (sentence) {                                                // تحدي القواعد
    const s = sentence.textContent.replace(/ /, "___");
    for (const g of GRADES) for (const u of g.units) for (const q of u.quiz) if (q[0] === s) return opts.findIndex(o => txt(o) === q[1]);
    return -1;
  }
  if (box.querySelector("#hear")) {                              // استمع واختر
    const src = window.__promoClip || "";
    return opts.findIndex(o => {
      const p = o.querySelector(".pic, .swatch");
      const cands = p ? all.filter(x => strip(x.w[1]) === p.getAttribute("aria-label").replace(/^(صورة|بطاقة لون): /, ""))
                      : all.filter(x => x.w[0] === txt(o));
      return cands.some(x => { const url = Narration.clipUrl(x.w[0], x.w[1]); return url && src.endsWith(url); });
    });
  }
  const qpic = box.querySelector(".qpic");
  if (qpic) {                                                    // ما اسم هذه الصورة؟
    const mean = txt(qpic.nextElementSibling);
    return opts.findIndex(o => all.some(x => x.w[0] === txt(o) && strip(x.w[1]) === mean));
  }
  const qword = box.querySelector(".qword .en");
  if (qword) {                                                   // ما معنى هذه الكلمة؟
    const means = all.filter(x => x.w[0] === txt(qword)).map(x => strip(x.w[1]));
    return opts.findIndex(o => means.includes(txt(o)));
  }
  const qar = box.querySelector(".qar");
  if (qar) {                                                     // كيف نقولها بالإنجليزي؟
    const mean = txt(qar);
    return opts.findIndex(o => all.some(x => x.w[0] === txt(o) && strip(x.w[1]) === mean));
  }
  return -1;
}

/* داخل الصفحة: مسار الإصبع فوق الكلمة المنقّطة.
   ترسم الكلمة بنفس دالة التطبيق (guideText) ثم تُرقّق إلى هيكل بعرض بكسل (Zhang-Suen) وتُحوَّل لخطوط. */
function tracePathsInPage(word) {
  const cv = document.querySelector("#pad");
  const w = cv.clientWidth, h = cv.clientHeight, k = 2, W = Math.round(w * k), H = Math.round(h * k);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d"); x.scale(k, k);
  guideText(x, word, w, h); x.fillStyle = "#000"; x.fillText(word, w / 2, h * .72);
  const px = x.getImageData(0, 0, W, H).data, img = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) img[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (!y || !xx || y === H - 1 || xx === W - 1) img[y * W + xx] = 0;
  // Zhang-Suen
  for (let changed = true; changed;) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      const del = [];
      for (let y = 1; y < H - 1; y++) for (let xx = 1; xx < W - 1; xx++) {
        const i = y * W + xx; if (!img[i]) continue;
        const p2 = img[i - W], p3 = img[i - W + 1], p4 = img[i + 1], p5 = img[i + W + 1], p6 = img[i + W], p7 = img[i + W - 1], p8 = img[i - 1], p9 = img[i - W - 1];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9; if (B < 2 || B > 6) continue;
        const s = [p2, p3, p4, p5, p6, p7, p8, p9, p2]; let A = 0; for (let j = 0; j < 8; j++) if (!s[j] && s[j + 1]) A++;
        if (A !== 1) continue;
        if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(i);
      }
      for (const i of del) img[i] = 0;
      if (del.length) changed = true;
    }
  }
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const vis = new Uint8Array(W * H);
  const nb = (i, fresh) => { const xx = i % W, y = (i - xx) / W, o = []; for (const [dx, dy] of N8) { const j = (y + dy) * W + xx + dx; if (img[j] && (!fresh || !vis[j])) o.push(j); } return o; };
  const pts = []; for (let i = 0; i < W * H; i++) if (img[i]) pts.push(i);
  pts.sort((a, b) => (a % W) - (b % W) || a - b);
  const raw = [];
  for (;;) {
    let start = -1;
    for (const i of pts) if (!vis[i] && nb(i, true).length <= 1) { start = i; break; }
    if (start < 0) for (const i of pts) if (!vis[i]) { start = i; break; }
    if (start < 0) break;
    const line = [start]; vis[start] = 1; let cur = start, dir = null;
    for (;;) {
      const cand = nb(cur, true); if (!cand.length) break;
      const cx = cur % W, cy = (cur - cx) / W; let best = cand[0], score = Infinity;
      for (const j of cand) {
        const dx = j % W - cx, dy = (j - j % W) / W - cy;
        const s = (dx && dy ? .45 : 0) + (dir ? Math.hypot(dx - dir[0], dy - dir[1]) : 0);
        if (s < score) { score = s; best = j; }
      }
      dir = [best % W - cx, (best - best % W) / W - cy]; vis[best] = 1; line.push(best); cur = best;
    }
    raw.push(line);
  }
  // بقايا بكسل أو اثنين بجوار خط آخر ليست حروفاً (النقطة المعزولة مثل نقطة i تبقى)
  const strokes = raw.filter(l => l.length >= 6 || !l.some(i => nb(i, false).some(j => !l.includes(j))))
    .map(l => l.map(i => [(i % W) / k, Math.floor(i / W) / k]));
  const rdp = (p, eps) => {
    if (p.length < 3) return p;
    const [a, b] = [p[0], p[p.length - 1]]; let dmax = 0, idx = 0;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / L; if (d > dmax) { dmax = d; idx = i; } }
    return dmax > eps ? [...rdp(p.slice(0, idx + 1), eps).slice(0, -1), ...rdp(p.slice(idx), eps)] : [a, b];
  };
  const out = strokes.map(s => {
    let p = rdp(s, .6);
    const a = p[0], b = p[p.length - 1];
    if (b[1] < a[1] - 6 || (Math.abs(b[1] - a[1]) <= 6 && b[0] < a[0])) p = p.reverse();   // من الأعلى/اليسار
    return p;
  });
  out.sort((p, q) => Math.min(...p.map(v => v[0])) - Math.min(...q.map(v => v[0])));
  return { strokes: out, w, h };
}

/* ============================================================
   أدوات التحكم: لمس، تمرير هادئ، انتظار
   ============================================================ */
function makeUI(page, input, rec) {
  const ui = {};
  const touch = (type, p) => input.send("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchEnd" ? [] : [{ x: p[0], y: p[1], radiusX: 7, radiusY: 7, force: 1, id: 1 }]
  });
  ui.loc = sel => (typeof sel === "string" ? page.locator(sel) : sel).first();

  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const SLOP = 15;                     // مسافة الإصبع قبل أن يبدأ التمرير في Chromium
  const metrics = () => page.evaluate(() => {
    const bar = document.querySelector(".appbar"), nav = document.querySelector("#bottomNav");
    return { y: scrollY, max: document.documentElement.scrollHeight - innerHeight,
             top: bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0,
             bottom: nav && !nav.hidden ? nav.getBoundingClientRect().top : innerHeight };
  });
  /* سحب بالإصبع: ينزل الإصبع، يتحرك بتسارع ثم تباطؤ، يتوقف لحظة ثم يرتفع (فلا يحدث انزلاق بعده).
     يمرّره المتصفح نفسه كما يمرّر لمس الجوال الحقيقي. */
  ui.drag = async (from, to, ms, label) => {
    const t0 = rec.on ? rec.t() : 0;
    await touch("touchStart", from);
    const start = now();
    for (;;) {
      const t = Math.min(1, (now() - start) / ms), k = ease(t);
      await touch("touchMove", [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]);
      if (t >= 1) break;
      await sleep(6);
    }
    await sleep(140);
    await touch("touchEnd");
    if (rec.on) rec.event({ type: "drag", t0, t1: rec.t(), label, from: from.map(v => Math.round(v * DSF)), to: to.map(v => Math.round(v * DSF)) });
  };
  /* نقطة بداية للسحب لا تقع على لوحة الكتابة (التي لا تُمرَّر باللمس) */
  const dragX = async y => page.evaluate(([y, xs]) => xs.find(x => { const el = document.elementFromPoint(x, y); return !(el && el.closest("canvas, input, .hscroll")); }) ?? xs[xs.length - 1],
    [y, [Math.round(VIEW.width * .62), Math.round(VIEW.width * .5), 10]]);
  ui.scrollTo = async (y, ms) => {
    let m = await metrics();
    const target = Math.max(0, Math.min(m.max, Math.round(y)));
    if (Math.abs(target - m.y) < 3) return;
    if (!rec.on) { await page.evaluate(t => window.scrollTo(0, t), target); await sleep(80); return; }   // بعيداً عن الكاميرا
    const from = m.y, room = m.bottom - m.top - 90;
    for (let i = 0; i < 6 && Math.abs(target - m.y) >= 3; i++) {
      const dist = Math.sign(target - m.y) * Math.min(Math.abs(target - m.y), room);
      const y0 = dist > 0 ? m.bottom - 45 : m.top + 45, x = await dragX(y0);
      const d = ms ? Math.max(500, ms * Math.abs(dist) / Math.abs(target - from)) : Math.max(650, Math.min(1500, 420 + Math.abs(dist) * 2));
      await ui.drag([x, y0], [x, y0 - dist - Math.sign(dist) * SLOP], d, "تمرير");
      await sleep(80);
      const prev = m.y; m = await metrics();
      if (Math.abs(m.y - prev) < 1) break;
      if (Math.abs(target - m.y) >= 3) await sleep(200);
    }
    rec.event({ type: "scroll", from: Math.round(from * DSF), to: Math.round(m.y * DSF) });
    await sleep(120);
  };
  ui.scrollBottom = ms => ui.scrollTo(1e6, ms);
  ui.scrollTop = ms => ui.scrollTo(0, ms);
  /* سحب أفقي داخل شريط يمرَّر جانبياً (مثل وحدات الرئيسية) */
  ui.swipeX = async (sel, dx, ms = 1100, label = "تمرير أفقي") => {
    const b = await ui.loc(sel).boundingBox();
    const y = b.y + b.height / 2, x0 = dx > 0 ? b.x + 50 : b.x + b.width - 50;
    await ui.drag([x0, y], [x0 + dx + Math.sign(dx) * SLOP, y], ms, label);
    await sleep(500);
  };
  /* يُظهر منطقة كاملة: من أعلى topSel إلى أسفل bottomSel (ولا يخفي الأعلى تحت الشريط) */
  ui.frame = async (topSel, bottomSel) => {
    const a = await ui.loc(topSel).boundingBox(), b = await ui.loc(bottomSel).boundingBox(), z = await metrics();
    if (a.y >= z.top + 8 && b.y + b.height <= z.bottom - 10) return;
    const target = Math.min(z.y + b.y + b.height - (z.bottom - 14), z.y + a.y - (z.top + 10));
    await ui.scrollTo(target);
  };

  /* إظهار العنصر بين الشريط العلوي والسفلي (where: موضعه المفضل من المساحة الظاهرة) */
  ui.reveal = async (sel, where = .45, ms) => {
    const loc = ui.loc(sel);
    await loc.waitFor({ state: "visible", timeout: 15000 });
    if (await loc.evaluate(el => !!el.closest(".appbar, #bottomNav"))) return;   // الشريطان ثابتان دائماً على الشاشة
    const b = await loc.boundingBox();
    const z = await metrics();
    const pad = 14, fits = b.height <= z.bottom - z.top - 2 * pad;
    if (b.y >= z.top + pad && b.y + b.height <= z.bottom - pad) return;
    let target;
    if (!fits) target = z.y + b.y - z.top - pad;                                    // أطول من الشاشة: أعلاه تحت الشريط
    else if (b.y + b.height > z.top && b.y < z.bottom)                              // ظاهر جزئياً: أقل تمرير يكفي + هامش
      target = b.y < z.top + pad ? z.y + b.y - (z.top + pad + 24) : z.y + b.y + b.height - (z.bottom - pad - 24);
    else target = z.y + b.y + b.height / 2 - (z.top + (z.bottom - z.top) * where);   // خارج الشاشة: إلى الموضع المفضل
    await ui.scrollTo(target, ms);
  };

  /* لمسة حقيقية: إصبع ينزل ويبقى لحظة ثم يرتفع (يظهر أثر الضغط الطبيعي في التطبيق).
     إن كان العنصر ظاهراً بمعظمه يُلمس مكانه كما يفعل الإنسان، وإلا يُمرَّر إليه أولاً. */
  ui.tap = async (sel, { label = "", dwell = 650, after = 1100, where, quick = false } = {}) => {
    const loc = ui.loc(sel);
    await loc.waitFor({ state: "visible", timeout: 15000 });
    let b = await loc.boundingBox(), top = 0, bottom = VIEW.height;
    if (!(await loc.evaluate(el => !!el.closest(".appbar, #bottomNav")))) {
      let z = await metrics();
      const shown = Math.min(b.y + b.height, z.bottom - 4) - Math.max(b.y, z.top + 4);
      if (shown < b.height * .8) { await ui.reveal(loc, where, quick ? 250 : undefined); b = await loc.boundingBox(); z = await metrics(); }
      top = z.top + 4; bottom = z.bottom - 4;
    }
    await sleep(quick ? 60 : dwell);
    b = await loc.boundingBox();
    const y0 = Math.max(b.y, top), y1 = Math.min(b.y + b.height, bottom);
    const p = [b.x + b.width / 2, y1 > y0 ? (y0 + y1) / 2 : b.y + b.height / 2];        // وسط الجزء الظاهر
    if (rec.on) rec.event({ type: "tap", x: Math.round(p[0] * DSF), y: Math.round(p[1] * DSF), label });
    await touch("touchStart", p);
    await sleep(quick ? 50 : 120);
    await touch("touchEnd");
    await sleep(quick ? 250 : after);
  };

  /* رسم خطوط بالإصبع بسرعة ثابتة (بكسل CSS في الثانية) */
  ui.draw = async (strokes, speed, label) => {
    for (const s of strokes) {
      const seg = [0]; for (let i = 1; i < s.length; i++) seg.push(seg[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
      const total = seg[seg.length - 1];
      const at = d => { let i = 1; while (i < s.length - 1 && seg[i] < d) i++; const f = seg[i] === seg[i - 1] ? 1 : (d - seg[i - 1]) / (seg[i] - seg[i - 1]);
        return [s[i - 1][0] + (s[i][0] - s[i - 1][0]) * Math.min(1, Math.max(0, f)), s[i - 1][1] + (s[i][1] - s[i - 1][1]) * Math.min(1, Math.max(0, f))]; };
      const t0 = rec.on ? rec.t() : 0;
      await touch("touchStart", s[0]);
      const start = now();
      /* نقاط كل 1.5 بكسل حسب الوقت المنقضي: المنحنيات تبقى ناعمة مهما تأخر المتصفح في الرد */
      for (let sent = 0; sent < total;) {
        const d = Math.min(total, (now() - start) / 1000 * speed);
        const batch = [];
        while (sent + 1.5 <= d) { sent += 1.5; batch.push(touch("touchMove", at(sent))); }
        if (d >= total) { sent = total; batch.push(touch("touchMove", s[s.length - 1])); }
        await Promise.all(batch);
        await sleep(10);
      }
      if (s.length === 1) await sleep(90);
      await touch("touchEnd");
      if (rec.on) rec.event({ type: "stroke", t1: rec.t(), t0, label, points: s.map(p => [Math.round(p[0] * DSF), Math.round(p[1] * DSF)]) });
      await sleep(170);
    }
  };

  ui.speechIdle = async (extra = 500) => {
    await sleep(250);
    await page.waitForFunction(() => !document.querySelector(".say.speaking, .bigsay.speaking, .wcard.playing"), null, { timeout: 15000 }).catch(() => log("  ! speech still busy"));
    await sleep(extra);
  };
  ui.waitNext = () => page.waitForFunction(() => { const b = document.querySelector("#qNext"); return b && !b.hidden && !b.disabled; }, null, { timeout: 20000 });
  ui.waitOpts = () => page.waitForFunction(() => [...document.querySelectorAll("#qbody .opt")].some(b => !b.disabled), null, { timeout: 15000 });
  ui.hash = async h => { await page.evaluate(h => { location.hash = h; }, h); await sleep(700); };
  ui.progress = () => page.$eval(".prog span", s => s.textContent.split("/").map(n => +n.trim())).catch(() => null);

  /* سؤال اختيار من متعدد: يختار الإجابة الصحيحة من بيانات التطبيق */
  ui.answer = async ({ quick = false, label = "الإجابة الصحيحة", dwell = 1400 } = {}) => {
    if (await page.$("#qbody #hear")) await ui.waitOpts();
    const idx = await page.evaluate(solveInPage);
    if (idx < 0) throw new Error("could not determine the right answer");
    await ui.tap(page.locator("#qbody .opt").nth(idx), { label, quick, dwell, after: quick ? 200 : 1200 });
    const ok = await page.locator("#qbody .opt").nth(idx).evaluate(b => b.classList.contains("right"));
    if (!ok) log("  ! answer was not marked right");
  };
  /* سؤال التهجئة: يضغط الحروف بالترتيب */
  ui.spell = async () => {
    const word = await page.$eval("#qbody .qline .say", b => b.dataset.say);
    for (const ch of word.replace(/[^a-z]/gi, "").toLowerCase()) {
      const i = await page.evaluate(ch => [...document.querySelectorAll("#tiles .tile")].findIndex(b => !b.disabled && b.textContent === ch), ch);
      await ui.tap(page.locator("#tiles .tile").nth(i), { quick: true });
    }
  };
  /* يحل تحدياً كاملاً بعيداً عن الكاميرا؛ beforeLast يُستدعى قبل آخر سؤال */
  ui.playQuiz = async ({ beforeLast, onLast } = {}) => {
    await ui.tap("#qStart", { quick: true });
    for (;;) {
      await page.waitForSelector("#qbody");
      await sleep(300);
      const [i, n] = await ui.progress();
      const last = i === n;
      if (last && beforeLast) await beforeLast();
      if (await page.$("#tiles")) await ui.spell(); else await ui.answer({ quick: !(last && onLast), label: "الإجابة الصحيحة" });
      await ui.waitNext();
      if (last && onLast) { await onLast(); return; }
      await ui.tap("#qNext", { quick: true });
      if (last) return;
    }
  };
  return ui;
}

/* ============================================================
   المشاهد
   ============================================================ */
const SCENES = {
  "01-home": { title: "الصفحة الرئيسية والشعار", desc: "أول فتح للتطبيق: شاشة الترحيب بالشعار، ثم شاشات البداية (طالبة، الإنجليزية، الصف الرابع، المظهر الفاتح)، ثم الصفحة الرئيسية والتمرير فيها، والعودة لأعلى عند شعار التطبيق." },
  "02-words": { title: "تعلّم الكلمات: كلمة ومعناها ونطقها", desc: "من «التعلّم» إلى وحدة Wildlife ثم «تعلّم الكلمات»: بطاقات الحيوانات بالصور، لمس بطاقة لنطقها (تتلوّن البطاقة وتقفز الصورة أثناء النطق)، إخفاء المعنى ثم إظهاره، زر النطق البطيء، و«اسمعي الدرس»." },
  "03-grammar": { title: "القواعد: فتح درس", desc: "من صفحة الوحدة إلى «القاعدة»: شرح أسماء الوصل، الاستماع لمثال، ثم جدول المقارنة والتفضيل (tall / taller / the tallest) ومثال مسموع." },
  "04-challenge": { title: "التحديات والإجابة عن سؤال", desc: "تبويب «التحديات» ثم «التحدي الكبير»: شاشة البداية، ثم سؤالان يُجاب عنهما صحيحاً مع التغذية الراجعة (الزر الأخضر ورسالة التشجيع)." },
  "05-trace": { title: "تتبّع الحروف والكتابة", desc: "«تتبّع الحروف»: الإصبع يمرّ فوق الكلمة المنقّطة، يتحقق التطبيق من التتبّع، ثم تُكتب الكلمة نفسها بدون نقاط، وتظهر الكلمة النموذجية للمقارنة ثم «أحسنتِ!»." },
  "06-awards": { title: "الإنجازات والنجوم", desc: "تبويب «الإنجازات» بعد لعب وحدة Wildlife كاملة: النجوم والكلمات والوحدات المكتملة ودقة الإجابات، هدف الأسبوع، ثم الشارات المكتسبة." },
  "07-bonus-celebration": { title: "إضافي: ثلاث نجوم واحتفال", desc: "آخر سؤال في «تحدي القواعد» ثم شاشة النتيجة: ثلاث نجوم، «+3 نجوم جديدة»، قصاصات الاحتفال، وتنبيه «شارة جديدة»." }
};
const MAIN = ["01-home", "02-words", "03-grammar", "04-challenge", "05-trace", "06-awards"];

async function scene01(page, ui, rec) {
  await rec.start("01-home");
  rec.mark("شاشة الترحيب: الشعار واسم التطبيق");
  await sleep(1200); await rec.still("01-welcome-logo", "شاشة الترحيب والشعار"); await sleep(2000);
  await ui.tap('[data-role="student"]', { label: "طالب / طالبة" });
  rec.mark("اختيار اللغة");
  await sleep(600);
  await ui.tap("#obNext", { label: "التالي" });
  rec.mark("اختيار الصف: ثلاث مراحل بواجهات مختلفة");
  await sleep(1200); await rec.still("02-pick-grade", "اختيار الصف");
  await ui.scrollBottom(2400); await sleep(1400);
  await ui.tap(`[data-grade="${GRADE}"]`, { label: "الرابع الابتدائي", where: .5 });
  rec.mark("طالب أو طالبة");
  await ui.tap('[data-g="f"]', { label: "طالبة", after: 900 });
  await ui.tap("#wGo", { label: "التالي" });
  rec.mark("الإعدادات: سرعة النطق والمظهر");
  await ui.tap('[data-theme-set="light"]', { label: "فاتح", after: 700 });
  await ui.tap("#obStart", { label: "ابدئي التعلّم", after: 300 });
  rec.mark("الصفحة الرئيسية");
  await sleep(2600); await rec.still("03-home", "الصفحة الرئيسية"); await sleep(1200);
  await ui.reveal("#goalT", .3); await sleep(1600);
  await ui.reveal("#unitsT", .35); await sleep(1200);
  await rec.still("04-home-units", "وحدات الصف في الرئيسية");
  rec.mark("تمرير وحدات الصف أفقياً");
  await ui.swipeX(".hscroll", 230, 1200, "تمرير الوحدات أفقياً");
  await sleep(1100);
  await ui.swipeX(".hscroll", -230, 1200, "تمرير الوحدات أفقياً");
  await sleep(900);
  rec.mark("العودة لأعلى: شعار التطبيق ومجموع النجوم");
  await ui.scrollTop(1800); await sleep(2200);
  await rec.stop();
}

async function scene02(page, ui, rec) {
  await rec.start("02-words");
  await sleep(800);
  await ui.tap('#bottomNav a[data-tab="learn"]', { label: "التعلّم" });
  rec.mark("التعلّم: وحدات الصف الرابع");
  await sleep(1000); await rec.still("01-learn", "قائمة الوحدات");
  await ui.tap(`a.urow[href="#u/${GRADE}/${UNIT}"]`, { label: "Wildlife", dwell: 1100 });
  rec.mark("صفحة الوحدة: خطوات التعلّم");
  await sleep(1500); await rec.still("02-unit", "خطوات الوحدة"); await sleep(800);
  await ui.tap(`a.step[href="#u/${GRADE}/${UNIT}/words"]`, { label: "تعلّم الكلمات" });
  rec.mark("بطاقات الكلمات بالصور والمعاني");
  await sleep(1600); await rec.still("03-word-cards", "بطاقات الكلمات");
  await ui.tap('.wbtn[data-i="0"]', { label: "lion", after: 300 });
  rec.mark("لمس كلمة: نطقها مع تلوّن البطاقة");
  await sleep(250); await rec.still("04-word-playing", "نطق كلمة lion", { frame: true });
  await ui.speechIdle(900);
  await ui.tap("#toggleAr", { label: "إخفاء المعنى" });
  rec.mark("إخفاء المعنى");
  await ui.tap('.wbtn[data-i="6"]', { label: "elephant", after: 300 });
  await ui.speechIdle(900);
  await ui.tap("#toggleAr", { label: "إظهار المعنى" });
  rec.mark("إظهار المعنى");
  await sleep(600); await rec.still("05-word-meaning", "إظهار المعنى بعد إخفائه");
  await ui.tap('.wbtn[data-i="2"]', { label: "panda", after: 300 });
  await ui.speechIdle(700);
  await ui.tap('li.wcard:has(.wbtn[data-i="1"]) .say.slow', { label: "نطق بطيء: tiger", after: 300 });
  rec.mark("النطق البطيء");
  await ui.speechIdle(900);
  await ui.tap("#playAll", { label: "اسمعي الدرس", after: 200 });
  rec.mark("«اسمعي الدرس»: الكلمات تُنطق واحدة تلو الأخرى");
  await page.waitForSelector('li.wcard.playing:has(.wbtn[data-i="3"])', { timeout: 20000 }).catch(() => {});
  await sleep(900); await rec.still("06-play-all", "اسمعي الدرس", { frame: true });
  await page.waitForSelector('li.wcard.playing:has(.wbtn[data-i="4"])', { timeout: 20000 }).catch(() => {});
  await sleep(1300);                       // البطاقة تبقى ملوّنة في الوقفة بين الكلمات، فلا ننتظر «انتهاء الصوت» هنا
  await ui.tap("#playAll", { label: "إيقاف", after: 1400 });
  await rec.stop();
}

async function scene03(page, ui, rec) {
  await rec.start("03-grammar");
  await sleep(700);
  await ui.tap("#barBack", { label: "رجوع للوحدة" });
  await ui.tap(`a.step[href="#u/${GRADE}/${UNIT}/grammar"]`, { label: "القاعدة" });
  rec.mark("درس القاعدة: أسماء الوصل");
  await sleep(1800); await rec.still("01-grammar", "درس القاعدة");
  await ui.tap(".gblock >> nth=0 >> .examples .say:not(.slow) >> nth=0", { label: "استمع للمثال", after: 300 });
  rec.mark("الاستماع لمثال");
  await ui.speechIdle(900);
  await ui.reveal(".gblock >> nth=1", .3);
  rec.mark("جدول المقارنة والتفضيل");
  await sleep(1800); await rec.still("02-grammar-table", "جدول المقارنة والتفضيل");
  await ui.tap(".gblock >> nth=1 >> .examples .say:not(.slow) >> nth=0", { label: "استمع للمثال", after: 300, where: .55 });
  await ui.speechIdle(1000);
  await ui.scrollBottom(1600); await sleep(1800);
  await rec.stop();
}

async function scene04(page, ui, rec) {
  await rec.start("04-challenge");
  await sleep(700);
  await ui.tap('#bottomNav a[data-tab="challenges"]', { label: "التحديات" });
  rec.mark("صفحة التحديات");
  await sleep(1400); await rec.still("01-challenges", "صفحة التحديات");
  await ui.scrollBottom(2000); await sleep(1300);
  await ui.tap(`a.card.link[href="#big/${GRADE}"]`, { label: "التحدي الكبير", where: .4 });
  rec.mark("بداية التحدي الكبير");
  await sleep(1300); await rec.still("02-challenge-intro", "بداية التحدي");
  await ui.tap("#qStart", { label: "ابدئي", after: 600 });
  rec.mark("السؤال الأول");
  if (await page.$("#qbody #hear")) await ui.waitOpts();
  await sleep(1300); await rec.still("03-question", "السؤال");
  await ui.answer({ label: "الإجابة الصحيحة", dwell: 900 });
  rec.mark("إجابة صحيحة: تغذية راجعة فورية");
  await sleep(500); await rec.still("04-correct", "إجابة صحيحة");
  await ui.waitNext(); await sleep(900);
  await ui.tap("#qNext", { label: "التالي", after: 500 });
  rec.mark("السؤال الثاني");
  if (await page.$("#qbody #hear")) { await ui.waitOpts(); rec.mark("سؤال استماع: الخيارات تُفتح بعد سماع الكلمة"); }
  await sleep(1300); await rec.still("05-question-2", "السؤال الثاني");
  await ui.answer({ label: "الإجابة الصحيحة", dwell: 900 });
  await sleep(500); await rec.still("06-correct-2", "إجابة صحيحة");
  await ui.waitNext(); await sleep(1500);
  await rec.stop();
}

async function scene05(page, ui, rec) {
  await ui.hash(`u/${GRADE}/${UNIT}`);
  await rec.start("05-trace");
  await sleep(1000);
  await ui.tap(`a.step[href="#u/${GRADE}/${UNIT}/trace"]`, { label: "تتبّع الحروف" });
  rec.mark("بداية نشاط تتبّع الحروف");
  await sleep(1200);
  await ui.tap("#qStart", { label: "ابدئي", after: 500 });
  await page.evaluate(() => document.fonts.load("500 40px Fredoka"));
  await ui.frame(".playc .prog", "#wrCheck");
  rec.mark("الكلمة المنقّطة على لوحة الكتابة");
  await sleep(1600); await rec.still("01-dotted-word", "الكلمة المنقّطة");
  const word = await page.$eval("#pad", c => (c.getAttribute("aria-label").match(/الكلمة (.+) بحروف/) || [])[1]);
  log("  trace word:", word);
  const plan = await page.evaluate(tracePathsInPage, word);
  /* خطوط متلاصقة تُرسم دون رفع الإصبع */
  const joined = [];
  for (let s of plan.strokes) {
    const prev = joined[joined.length - 1], end = prev && prev[prev.length - 1];
    const dist = p => Math.hypot(p[0] - end[0], p[1] - end[1]);
    if (prev && Math.min(dist(s[0]), dist(s[s.length - 1])) <= 3) { if (dist(s[s.length - 1]) < dist(s[0])) s = [...s].reverse(); prev.push(...s.slice(1)); }
    else joined.push([...s]);
  }
  plan.strokes = joined;
  log("  strokes:", plan.strokes.length, "points:", plan.strokes.reduce((n, s) => n + s.length, 0));
  /* مواضع الخطوط على الشاشة تُحسب لحظة الرسم (قد تتحرك الصفحة بعد ضغط «تحقّقي») */
  const drawWord = async (speed, label) => {
    await ui.frame(".playc .prog", "#wrCheck");
    const r = await page.$eval("#pad", c => { const b = c.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; });
    await ui.draw(plan.strokes.map(s => s.map(p => [r.left + p[0] / plan.w * r.width, r.top + p[1] / plan.h * r.height])), speed, label);
  };
  rec.mark(`تتبّع الكلمة ${word} بالإصبع`);
  for (let attempt = 0; attempt < 3; attempt++) {
    await drawWord(210, "تتبّع");
    await sleep(700); await rec.still("02-traced", "بعد التتبّع");
    await ui.tap("#wrCheck", { label: "تحقّقي", dwell: 500, after: 900 });
    if (await page.$("#trS2.now")) break;
    log("  ! trace not accepted:", await page.$eval("#trMsg", m => m.textContent));
    if (attempt === 2) throw new Error("trace was not accepted");
  }
  rec.mark("ممتاز! المرحلة الثانية: بدون نقاط");
  await sleep(1300); await rec.still("03-phase-2", "اكتبي بدون نقاط");
  await drawWord(260, "كتابة بدون نقاط");
  await sleep(700); await rec.still("04-written", "الكلمة مكتوبة بدون نقاط");
  await ui.tap("#wrCheck", { label: "تحقّقي", dwell: 500, after: 900 });
  rec.mark("مقارنة الكتابة بالكلمة النموذجية");
  await sleep(700); await ui.frame(".playc .qline", "#wrYes");
  await sleep(700); await rec.still("05-compare", "المقارنة");
  await ui.tap("#wrYes", { label: "كتبتها صح", dwell: 900, after: 600 });
  rec.mark("أحسنتِ!");
  await sleep(600); await rec.still("06-correct", "أحسنتِ");
  await ui.waitNext(); await sleep(1600);
  await rec.stop();
}

/* لعب الوحدة كاملة بعيداً عن الكاميرا (نفس الواجهة، إجابات حقيقية)، وتسجيل آخر سؤال ونتيجته */
async function playUnit(page, ui, rec) {
  log("— playing the unit off camera");
  await ui.hash(`u/${GRADE}/${UNIT}/words`);
  if (await page.$('[data-l="1"]')) await ui.tap('[data-l="1"]', { quick: true });
  await ui.tap("#doneWords", { quick: true }); await sleep(600);      // ← «استمع وراجع النطق»
  await ui.playQuiz();
  await ui.hash(`u/${GRADE}/${UNIT}/grammar`);
  await ui.tap("#doneGram", { quick: true }); await sleep(600);       // ← «تحدي الكلمات»
  await ui.playQuiz();
  await ui.hash(`u/${GRADE}/${UNIT}/spell`);
  await ui.playQuiz();
  await ui.hash(`u/${GRADE}/${UNIT}/gquiz`);
  await ui.playQuiz({
    beforeLast: async () => {
      await rec.start("07-bonus-celebration");
      rec.mark("آخر سؤال في تحدي القواعد");
      await sleep(1500); await rec.still("01-last-question", "آخر سؤال");
    },
    onLast: async () => {
      await sleep(900);
      await ui.tap("#qNext", { label: "النتيجة", after: 300 });
      rec.mark("النتيجة: ثلاث نجوم واحتفال");
      await sleep(900); await rec.still("02-three-stars", "ثلاث نجوم", { frame: true });
      await sleep(3800);
      await rec.still("03-result", "النتيجة"); await sleep(800);
      await rec.stop();
    }
  });
  /* إعادة فتح التطبيق (التقدم محفوظ على الجهاز) بعد جلسة اللعب الطويلة: صفحة نظيفة لمشهد الإنجازات */
  await ui.hash("home");
  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await sleep(2000);
}

async function scene06(page, ui, rec) {
  await rec.start("06-awards");
  await sleep(1400);
  await ui.tap('#bottomNav a[data-tab="awards"]', { label: "الإنجازات" });
  rec.mark("الإنجازات: النجوم والكلمات والوحدات والدقة");
  await sleep(1800); await rec.still("01-awards", "الإنجازات");
  await ui.reveal(".badges", .3);
  rec.mark("الشارات");
  await sleep(1800); await rec.still("02-badges", "الشارات");
  await ui.scrollBottom(1500); await sleep(1600);
  await rec.still("03-badges-all", "كل الشارات");
  await ui.scrollTop(1600); await sleep(1800);
  await rec.stop();
}

/* ============================================================
   الترميز: إطارات بتوقيتها الحقيقي ← فيديو ثابت 30 إطاراً/ث
   ============================================================ */
const VF = `fps=${FPS},format=rgb24,scale=${OUT_W}:${OUT_H}:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
const X264 = ["-c:v", "libx264", "-preset", "slow", "-crf", "16", "-profile:v", "high", "-level:v", "4.1", "-pix_fmt", "yuv420p",
  "-g", String(FPS), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-movflags", "+faststart", "-an"];
function encodeScene(scene, file) {
  const f = scene.frames;
  const lines = f.map((x, i) => `file '${x.file}'\nduration ${(((i + 1 < f.length ? f[i + 1].t : scene.end) - x.t) / 1000).toFixed(4)}`);
  lines.push(`file '${f[f.length - 1].file}'`);
  const list = path.join(TMP, scene.id + ".txt");
  fs.writeFileSync(list, lines.join("\n") + "\n");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-vf", VF, ...X264,
    "-metadata", `title=نجوم الإنجليزي — ${SCENES[scene.id].title}`, file], { stdio: "inherit" });
}
function probe(file) {
  const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const v = j.streams.find(s => s.codec_type === "video");
  return { width: v.width, height: v.height, fps: v.r_frame_rate, codec: v.codec_name, profile: v.profile, pix_fmt: v.pix_fmt,
    frames: +v.nb_frames, duration: +(+j.format.duration).toFixed(2), bitrate_kbps: Math.round(j.format.bit_rate / 1000), size_mb: +(j.format.size / 1048576).toFixed(1),
    audio: j.streams.some(s => s.codec_type === "audio") };
}

/* ============================================================
   README بالعربي من التوقيتات الفعلية
   ============================================================ */
const fmt = ms => { const s = ms / 1000, m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`; };
function writeReadme(timeline) {
  const full = timeline.full;
  const L = [];
  L.push("# تسجيل شاشة «نجوم الإنجليزي» — مادة خام لإعلان TikTok و Snapchat", "");
  L.push(`سُجّل في ${timeline.recorded_at.slice(0, 10)} من واجهات التطبيق الحقيقية (نفس حزمة تطبيق iOS المبنية من \`www/\`، الإصدار \`${timeline.commit}\` المطابق للموقع المنشور).`, "");
  L.push("## الملفات", "");
  L.push("| الملف | الوصف |", "|---|---|");
  L.push(`| \`${full.file}\` | المشاهد الستة متتالية بقطع مباشر (${fmt(full.duration * 1000)} دقيقة) |`);
  for (const s of timeline.scenes) L.push(`| \`${s.file}\` | ${s.title} (${fmt(s.duration * 1000)}) |`);
  L.push("| `screenshots/<المشهد>/*.png` | لقطات PNG بدقة 1080×1920 لكل مشهد |");
  L.push("| `timeline.json` | توقيت كل لمسة (x, y بدقة 1080×1920) وخطوط التتبّع وكل لحظة مهمة — لإضافة مؤشر لمس في المونتاج إن أردت |", "");
  L.push("## المواصفات", "");
  L.push(`- **الدقة:** ${full.width}×${full.height} عمودي (9:16) · **الإطارات:** ${FPS} في الثانية ثابتة`);
  L.push(`- **الترميز:** H.264 ${full.profile} · ${full.pix_fmt} · BT.709 · CRF 16 (جودة عالية) · إطار مفتاحي كل ثانية لسهولة القص`);
  L.push("- **بلا صوت:** لا موسيقى ولا تعليق صوتي ولا نطق التطبيق (الفيديو صامت؛ أضيفوا الصوت في المونتاج).");
  L.push(`- **مقاس الشاشة:** آيفون ${VIEW.width}×${VIEW.height} نقطة بكثافة ${DSF.toFixed(3)} = ${OUT_W}×${OUT_H} بكسل حقيقي (ليس تكبيراً لصورة صغيرة).`, "");
  L.push("## المشاهد", "");
  for (const s of timeline.scenes) {
    const tag = s.in_full ? `في الفيديو الكامل من ${fmt(s.offset * 1000)} إلى ${fmt((s.offset + s.duration) * 1000)}` : "ملف منفصل، ليس في الفيديو الكامل";
    L.push(`### ${s.id} — ${s.title}`, "", `\`${s.file}\` · ${fmt(s.duration * 1000)} · ${tag}`, "", s.desc, "");
    const marks = s.events.filter(e => e.type === "mark");
    if (marks.length) { L.push("| الوقت داخل المقطع | ما يظهر |", "|---|---|"); for (const m of marks) L.push(`| ${fmt(m.t)} | ${m.label} |`); L.push(""); }
    if (s.hitches && s.hitches.length) L.push("توقف قصير في الإطارات (من بيئة التصوير لا من التطبيق، تجنّبه في القص): " + s.hitches.map(h => `${fmt(h.t)} (${(h.ms / 1000).toFixed(2)} ث)`).join("، "), "");
    if (s.stills.length) L.push("اللقطات: " + s.stills.map(x => `[${path.basename(x.file, ".png")}](${x.file.split(path.sep).join("/")})`).join(" · "), "");
  }
  /* لحظات قصيرة تصلح لإعلان 15–30 ثانية، بتوقيتها الفعلي */
  const pick = (id, label, len, note) => {
    const s = timeline.scenes.find(x => x.id === id), m = s && s.events.find(e => e.type === "mark" && e.label.includes(label));
    if (!m) return null;
    let end = Math.min(m.t + len * 1000, s.duration * 1000);
    for (const h of s.hitches || []) if (h.t > m.t + 1500 && h.t < end) end = h.t - 100;   // تنتهي قبل أي توقف
    return `| \`${s.file}\` | ${fmt(m.t)} – ${fmt(end)} | ${note} |`;
  };
  const picks = [
    pick("01-home", "شاشة الترحيب", 3, "الشعار واسم التطبيق (افتتاحية)"),
    pick("02-words", "لمس كلمة", 3.5, "لمس بطاقة حيوان: تتلوّن وتُنطق الكلمة"),
    pick("02-words", "اسمعي الدرس", 6, "الكلمات تُنطق واحدة تلو الأخرى"),
    pick("03-grammar", "جدول المقارنة", 4, "جدول القاعدة tall / taller / the tallest"),
    pick("04-challenge", "إجابة صحيحة", 3, "إجابة صحيحة باللون الأخضر ورسالة تشجيع"),
    pick("05-trace", "تتبّع الكلمة", 8, "الإصبع يتتبّع الحروف المنقّطة"),
    pick("05-trace", "ممتاز! المرحلة الثانية", 6, "كتابة الكلمة بدون نقاط"),
    pick("07-bonus-celebration", "النتيجة", 5, "ثلاث نجوم وقصاصات الاحتفال وشارة جديدة (ختام)"),
    pick("06-awards", "الإنجازات", 4, "النجوم والكلمات ودقة الإجابات")
  ].filter(Boolean);
  if (picks.length) L.push("## لحظات مقترحة لإعلان قصير", "", "| المقطع | من – إلى | اللحظة |", "|---|---|---|", ...picks, "");
  L.push("## كيف صُوّر", "");
  L.push("- Playwright يتحكم بمتصفح Chromium في وضع الجوال (لمس حقيقي، شاشة 9:16)، والتطبيق يعمل من نسخة محلية مطابقة للموقع المنشور.");
  L.push("- كل لمسة إصبع حقيقية (ضغط ثم رفع) بعد توقف قصير، والتمرير سحب إصبع حقيقي هادئ بتسارع وتباطؤ (بلا انزلاق سريع)، والانتقالات والمؤثرات هي مؤثرات التطبيق نفسه فقط (حركة الشعار، تلوّن البطاقة أثناء النطق، الزر الأخضر عند الإجابة الصحيحة، النجوم والقصاصات).");
  L.push("- لا طبقات ولا مؤشر وهمي ولا واجهات مصنوعة. لم يُعدَّل أي ملف من ملفات التطبيق أو محتواه، ولم تُحقن بيانات تقدم: متصفح جديد فارغ، والملف الشخصي أُنشئ من شاشات البداية بلا اسم (لا بيانات شخصية).");
  L.push("- الإجابات الصحيحة اختارها السكربت بقراءة بيانات المنهج داخل التطبيق، وتتبّع الحروف مسار إصبع محسوب من شكل الكلمة المنقّطة نفسها، والتطبيق هو الذي تحقق من صحة التتبّع.");
  L.push("- النجوم والشارات في مشهد الإنجازات حقيقية: قبل تصويره لعب السكربت وحدة Wildlife كاملة من الواجهة نفسها (الكلمات، الاستماع، القاعدة، تحدي الكلمات، التهجئة، تحدي القواعد) بإجابات صحيحة؛ آخر سؤال ونتيجته مسجّلان في المقطع الإضافي 07. ثم أُعيد فتح التطبيق (التقدم محفوظ على الجهاز) قبل تصوير الإنجازات.");
  L.push(`- المتصفح يعمل بكثافة شاشة حقيقية ${DSF} (لا تكبير بعد التصوير)، والإطارات تؤخذ من بث المتصفح نفسه بدقة 1080×1920 مع توقيت كل إطار، ثم يبني ffmpeg فيديو ثابتاً ${FPS} إطاراً/ث بنفس التوقيت الحقيقي (لا تسريع ولا إبطاء).`, "");
  L.push("## ملاحظات مهمة", "");
  L.push("- **وضع التطبيق:** صُوّرت الواجهة بنفس مسار كود تطبيق iOS (كما في لقطات المتجر `tools/store-shots.cjs`)، لذلك لا يظهر قسم «تثبيت التطبيق» الخاص بالموقع.");
  if (!KEEP_BOOKS) L.push("- **أسماء الكتب:** أسماء كتب الناشرين (Top Goal وأمثالها) علامات تجارية لجهات أخرى، فأُخفيت من الواجهة أثناء التصوير بنفس قاعدة لقطات المتجر (يُحذف الاسم والفاصلة المجاورة فقط). لتصويرها كما هي: `--keep-book-names`.");
  L.push("- **الكتابة بخط اليد:** في تطبيق iOS يقرأ الجهاز الخط تلقائياً. هذا التسجيل من حزمة الويب حيث لا يوجد قارئ الخط، فيظهر بدلاً منه خيار المقارنة الذاتية («كتبتها صح / فيها خطأ») وهو سلوك التطبيق الحقيقي عند غياب القارئ.");
  L.push("- **النطق:** النطق المسجّل عمل فعلاً أثناء التصوير (تظهر حالة النطق على البطاقات والأزرار)، لكن الفيديو صامت حسب الطلب.");
  L.push("- **توقفات قصيرة:** المتصفح هنا يرسم برمجياً (بلا معالج رسوميات)، فعند بدء التمرير أو بعد لمسة وشريط التقدم المخطّط المتحرك ظاهر بعرض كبير (مثل «هدف الأسبوع» في الإنجازات) يتأخر الإطار التالي حتى ربع ثانية تقريباً. لا يحدث هذا على الجوال. مواضعها مذكورة تحت كل مشهد.");
  L.push("- **الأسئلة عشوائية:** التطبيق يخلط الأسئلة، فقد تختلف الكلمات في كل إعادة تسجيل.");
  L.push("- **الموقع المنشور:** عنوان rajaxdx.github.io غير متاح من بيئة التسجيل، فاستُخدمت النسخة المحلية من الفرع `main` المطابقة له.", "");
  L.push("## إعادة التسجيل", "", "```sh", "node tools/build-www.cjs", "python3 -m http.server 8251 --bind 127.0.0.1 --directory www   # في نافذة أخرى", "node tools/record-promo.cjs", "```", "");
  fs.writeFileSync(path.join(OUT, "README.md"), L.join("\n"));
}

/* ============================================================
   التشغيل
   ============================================================ */
(async () => {
  if (opt("readme-only", false)) {                 // إعادة كتابة README من timeline.json دون تسجيل
    writeReadme(JSON.parse(fs.readFileSync(path.join(OUT, "timeline.json"), "utf8")));
    return log("✓ README rewritten");
  }
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch (e) { throw new Error("ffmpeg غير موجود"); }
  await fsp.rm(path.join(OUT, "screenshots"), { recursive: true, force: true });
  await fsp.rm(path.join(OUT, "scenes"), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "scenes"), { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });

  const browser = await chromium.launch({ args: ["--hide-scrollbars", "--autoplay-policy=no-user-gesture-required", "--mute-audio",
    `--force-device-scale-factor=${DSF}`, `--window-size=${VIEW.width},${VIEW.height}`,
    "--disable-gpu", "--num-raster-threads=4"] });   // رسم برمجي أسرع هنا من SwiftShader: إطارات أثبت أثناء التمرير
  const ctx = await browser.newContext({
    viewport: null, hasTouch: true, colorScheme: "light", reducedMotion: "no-preference",
    locale: "ar-SA", timezoneId: "Asia/Riyadh",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"
  });
  initScripts(ctx);
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", e => { problems.push("pageerror: " + e.message); log("  ! pageerror", e.message); });
  page.on("console", m => { if (m.type() === "error") log("  ! console", m.text()); });
  const rec = new Recorder(await ctx.newCDPSession(page));
  const ui = makeUI(page, await ctx.newCDPSession(page), rec);

  // تنبيهات غير متوقعة (أخطاء الصوت أو الحفظ) تُرصد داخل الصفحة، وأسماء الكتب تُفحص عند كل لقطة
  const collect = async () => {
    const s = await page.evaluate(() => ({ list: (window.__promoProblems || []).splice(0), text: document.body.innerText }));
    problems.push(...s.list);
    if (!KEEP_BOOKS && BOOK_RE.test(s.text)) problems.push("book name visible");
  };
  rec.onStill = collect;

  await page.goto(BASE + "index.html", { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const vp = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  if (vp[0] !== VIEW.width || vp[1] !== VIEW.height || Math.round(vp[0] * vp[2]) !== OUT_W) throw new Error("unexpected viewport " + vp);
  await sleep(1500);

  await scene01(page, ui, rec);
  await scene02(page, ui, rec);
  await scene03(page, ui, rec);
  await scene04(page, ui, rec);
  await scene05(page, ui, rec);
  await playUnit(page, ui, rec);
  await scene06(page, ui, rec);
  await collect();
  await browser.close();

  const uniq = [...new Set(problems)];
  if (uniq.length) log("⚠ problems seen during recording:\n  " + uniq.join("\n  "));

  log("encoding…");
  const timeline = { recorded_at: new Date().toISOString(), commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT }).toString().trim(),
    viewport: VIEW, device_scale_factor: +DSF.toFixed(4), output: { width: OUT_W, height: OUT_H, fps: FPS },
    coordinates: "tap x/y and stroke points are in output pixels (1080×1920); t is milliseconds from the start of each clip",
    warnings: uniq, full: null, scenes: [] };
  const order = [...MAIN, "07-bonus-celebration"];
  let offset = 0;
  for (const id of order) {
    const s = rec.scenes.find(x => x.id === id);
    const file = path.join("scenes", id + ".mp4");
    encodeScene(s, path.join(OUT, file));
    const p = probe(path.join(OUT, file));
    const inFull = MAIN.includes(id);
    timeline.scenes.push({ id, title: SCENES[id].title, desc: SCENES[id].desc, file, in_full: inFull, offset: inFull ? +offset.toFixed(3) : null,
      duration: p.duration, capture_fps: s.fps, capture_p95_gap_ms: s.p95gap, hitches: s.hitches, events: s.events, stills: s.stills });
    if (inFull) offset += p.duration;
    log("  ✓", file, `${p.duration}s`, `${p.size_mb} MB`);
  }
  const fullFile = "english-stars-ad-footage.mp4";
  const list = path.join(TMP, "full.txt");
  fs.writeFileSync(list, MAIN.map(id => `file '${path.join(OUT, "scenes", id + ".mp4")}'`).join("\n") + "\n");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart",
    "-metadata", "title=نجوم الإنجليزي — تسجيل شاشة للإعلان", path.join(OUT, fullFile)], { stdio: "inherit" });
  timeline.full = Object.assign({ file: fullFile }, probe(path.join(OUT, fullFile)));
  fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify(timeline, null, 1));
  writeReadme(timeline);
  log("✓ done:", path.relative(ROOT, OUT), JSON.stringify(timeline.full));
  if (!opt("keep-frames", false)) await fsp.rm(TMP, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
