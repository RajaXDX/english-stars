/* Service worker — يجعل التطبيق يعمل دون اتصال.
   - كل ملفات التطبيق وبيانات الصفوف الـ12 تُحفظ عند التثبيت، فتعمل كل الوحدات دون إنترنت.
   - عند توفر الاتصال تُطلب النسخة المنشورة أولاً (حتى لا تختلط ملفات قديمة بجديدة)، ومن الحفظ عند الانقطاع أو البطء.
   - عند نشر نسخة جديدة: غيّر VERSION، فيظهر للطالب زر «تحديث الآن». */
const VERSION = "v16-2026-12-sync";
const CACHE = "nujoom-" + VERSION;
const FONTS = "nujoom-fonts";
const AUDIO = "nujoom-audio";   /* ملفات النطق: تُحفظ عند أول تشغيل ولا تُحذف مع التحديثات */
const PAGES = ["index.html", "parent.html", "privacy.html"];
const CORE = [
  "./", "index.html", "privacy.html", "offline.html", "css/app.css", "css/welcome.css", "js/icons.js", "js/store.js", "js/core.js", "js/shell.js", "js/pages/welcome.js", "js/pages/home.js", "js/pages/learn.js", "js/pages/unit.js", "js/quiz.js", "js/handwriting.js", "js/pages/practice.js", "js/pages/profile.js", "js/pages/parent.js", "js/sync.js", "js/main.js", "js/narration-text.js", "js/narration.js", "audio/manifest.js", "manifest.webmanifest", "parent.html", "js/parent-main.js",
  "icons/logo.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png",
  ...Array.from({ length: 12 }, (_, i) => `data/g${i + 1}.js`)
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, { cache: "reload" })))));
});
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("nujoom-") && k !== CACHE && k !== FONTS && k !== AUDIO).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("message", e => { if (e.data === "skipWaiting") self.skipWaiting(); });

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* الخطوط: من الحفظ أولاً */
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); if (res.ok || res.type === "opaque") c.put(req, res.clone()); return res; }
      catch (err) { return new Response("", { status: 504 }); }
    }));
    return;
  }
  if (url.origin !== location.origin) return;

  /* ملفات النطق: من الحفظ أولاً، وتُحفظ بعد أول تشغيل لتعمل دون اتصال */
  if (url.pathname.includes("/audio/")) {
    e.respondWith(caches.open(AUDIO).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; }
      catch (err) { return new Response("", { status: 504 }); }
    }));
    return;
  }

  /* فتح الصفحة: الشبكة أولاً ثم النسخة المحفوظة ثم صفحة عدم الاتصال */
  if (req.mode === "navigate") {
    const page = url.pathname.split("/").pop() || "index.html";      /* كل صفحة تُحفظ باسمها */
    e.respondWith(
      fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(res => { if (PAGES.includes(page) && res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(page, copy))); } return res; })
        .catch(async () => { const c = await caches.open(CACHE); return (await c.match(PAGES.includes(page) ? page : "index.html")) || (await c.match("offline.html")); })
    );
    return;
  }

  /* بقية الملفات: المنشور أولاً، ثم الحفظ عند الانقطاع أو بعد 3 ثوانٍ */
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const net = fetch(req, { cache: "no-cache" }).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    const first = await Promise.race([net, new Promise(r => setTimeout(r, 3000, null))]);
    if (first && first.ok) return first;
    return (await c.match(req, { ignoreSearch: true })) || (await net) || new Response("", { status: 504 });
  })());
});
