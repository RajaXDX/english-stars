/* ============================================================
   الملف الشخصي والإعدادات
   ============================================================ */
let installPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
function renderProfile() {
  const p = Store.profile();
  chrome({ title: "ملفي", tab: "profile" });
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  app.innerHTML = `<div class="stack">
    <h1 class="h2">ملفي</h1>
    <form class="card form" id="pForm">
      <label class="field" for="pName">الاسم <small>(اختياري)</small><input id="pName" maxlength="20" value="${esc(p.name)}" autocomplete="off"></label>
      <fieldset><legend>أنا</legend><div class="seg"><button type="button" data-g="m" aria-pressed="${p.gender === "m"}">طالب</button><button type="button" data-g="f" aria-pressed="${p.gender === "f"}">طالبة</button></div></fieldset>
      <label class="field" for="pGrade">صفّي<select id="pGrade">${STAGES.map(s => `<optgroup label="${s.long}">${GRADES.filter(g => g.stage === s.id).map(g => `<option value="${g.id}" ${g.id === p.grade ? "selected" : ""}>${g.ar}</option>`).join("")}</optgroup>`).join("")}</select></label>
      <button class="btn primary" type="submit">حفظ</button>
    </form>
    <section class="card"><h2 class="h3">${icon("volume-high")} الصوت</h2>
      <div class="seg" role="group" aria-label="سرعة النطق"><button type="button" data-rate="0.85" aria-pressed="${Store.rate >= 0.8}">عادية</button><button type="button" data-rate="0.65" aria-pressed="${Store.rate < 0.8}">أبطأ</button></div>
      <p class="small muted">«أبطأ» يبطّئ التسجيل نفسه مع الحفاظ على طبقة الصوت.</p>
      <div class="seg" role="group" aria-label="وقفة التكرار في «اسمع الكل»"><span class="small muted">وقفة للتكرار بعد كل كلمة:</span>${[[1, "قصيرة"], [2, "متوسطة"], [3, "طويلة"]].map(([v, t]) => `<button type="button" data-gap="${v}" aria-pressed="${Math.round(Store.data.settings.gap ?? 1.5) === v || (v === 2 && (Store.data.settings.gap ?? 1.5) === 1.5)}">${t}</button>`).join("")}</div>
      <p class="small muted">النطق تسجيلات بصوت مولَّد بالذكاء الاصطناعي بلهجة أمريكية واضحة (وليست تسجيلات لأشخاص)، وتُحفظ بعد أول استماع لتعمل دون اتصال. إذا لم يتوفر تسجيل لعبارة، يُستخدم صوت إنجليزي من جهازك.</p>
      <button type="button" class="btn ghost sm" data-say="Hello! Welcome to English Stars.">جرّب الصوت</button></section>
    <section class="card"><h2 class="h3">المظهر</h2>
      <div class="seg wide" role="group" aria-label="المظهر">${[["light", "فاتح"], ["dark", "ليلي"], ["auto", "حسب الجهاز"]].map(([v, l]) => `<button data-theme-set="${v}" aria-pressed="${Store.theme === v}">${l}</button>`).join("")}</div></section>
    <section class="card" aria-labelledby="pcH"><h2 class="h3" id="pcH">${icon("human-male-female-child")} متابعة ولي الأمر</h2>
      <p class="small">${p.share ? `${icon("check-circle")} <b>المتابعة مفعّلة.</b> ${T("أعطِ", "أعطي")} الرمز لولي أمرك ليكتبه في «ولي أمر» من أي جهاز.` : `${T("فعّل", "فعّلي")} المتابعة، ثم ${T("أعطِ", "أعطي")} الرمز لولي أمرك ليرى تقدمك من جهازه.`}</p>
      <div class="code-box"><span class="code" lang="en" aria-label="الرمز: ${p.code.split("").join(" ")}">${showCode(p.code)}</span>
        <button class="btn ghost sm" id="newCode">رمز جديد</button></div>
      ${p.share ? `<p class="small muted">الأجهزة المرتبطة: ${p.share.parents} · يتحدّث التقرير تلقائياً عند الاتصال بالإنترنت.</p>
        <button class="btn ghost block" id="shareOff">إيقاف المتابعة</button>` : `<button class="btn primary block" id="shareOn">تفعيل المتابعة</button>`}
      <div id="shareZone" aria-live="polite"></div>
      <button class="btn ghost block" id="sendParent">${icon("send")} إرسال رابط التقرير بدلاً من الرمز</button>
      <div id="newCodeZone"></div></section>
    ${IS_APP ? "" : `<section class="card"><h2 class="h3">${icon("cellphone-arrow-down")} تثبيت التطبيق</h2>
      ${standalone ? `<p>التطبيق مثبّت على جهازك ${icon("check-bold")}</p>`
        : installPrompt ? `<p class="small">${T("ثبّت", "ثبّتي")} نجوم الإنجليزي على الشاشة الرئيسية ${T("ليفتح", "ليفتح")} كتطبيق ويعمل دون اتصال.</p><button class="btn primary" id="install">تثبيت التطبيق</button>`
        : isIOS ? `<p class="small">في Safari: ${T("اضغط", "اضغطي")} زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».</p>`
        : `<p class="small">من قائمة المتصفح ${T("اختر", "اختاري")} «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</p>`}</section>`}
    <section class="card note-card"><h2 class="h3">${icon("lock")} أين يُحفظ تقدمك؟</h2>
      ${Store.native ? `<p class="small">يُحفظ تلقائياً على هذا الجهاز، ويرجع حتى لو ${T("حذفت", "حذفتِ")} التطبيق ${T("وثبّتّه", "وثبّتّيه")} مرة ثانية على نفس الجهاز. لا يوجد حساب، ولا يُرسل شيء إلا إذا ${T("فعّلت", "فعّلتِ")} متابعة ولي الأمر.</p>` : `<p class="small">على هذا الجهاز فقط، ${IS_APP ? "داخل التطبيق" : "داخل المتصفح"}. لا يوجد حساب، ولا يُرسل شيء إلا إذا ${T("فعّلت", "فعّلتِ")} متابعة ولي الأمر. ${IS_APP ? `إذا ${T("حذفت", "حذفتِ")} التطبيق يضيع التقدم.` : `إذا ${T("مسحت", "مسحتِ")} بيانات المتصفح أو ${T("استخدمت", "استخدمتِ")} التصفح الخاص قد يضيع التقدم.`}</p>`}
      <p class="small"><b>جهاز جديد؟</b> ${T("احفظ", "احفظي")} نسخة من تقدمك كملف، ثم ${T("استعدها", "استعيديها")} على الجهاز الآخر. الاستعادة تدمج التقدم ولا تمسح شيئاً.</p>
      <div class="actions tight"><button type="button" class="btn primary sm" id="bkSave">حفظ نسخة</button><button type="button" class="btn ghost sm" id="bkLoad">استعادة نسخة</button></div>
      <p class="small"><a href="privacy.html">سياسة الخصوصية</a></p>
      <div id="delZone"><button class="btn danger sm" id="del">حذف بيانات هذا الطالب</button></div></section>
  </div>`;
  let gender = p.gender;
  app.querySelectorAll("#pForm [data-g]").forEach(b => b.onclick = () => { gender = b.dataset.g; app.querySelectorAll("#pForm [data-g]").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("#pForm").onsubmit = e => { e.preventDefault(); Store.updateProfile({ name: $("#pName").value.trim(), gender, grade: $("#pGrade").value }); toast("تم الحفظ"); renderProfile(); };
  app.querySelectorAll("[data-rate]").forEach(b => b.onclick = () => { Store.setRate(+b.dataset.rate); renderProfile(); });
  app.querySelectorAll("[data-gap]").forEach(b => b.onclick = () => { Store.data.settings.gap = +b.dataset.gap; Store.save(); renderProfile(); });
  app.querySelectorAll("[data-theme-set]").forEach(b => b.onclick = () => { Store.setTheme(b.dataset.themeSet); renderProfile(); });
  wireSay(app);
  $("#bkSave").onclick = saveBackup;
  $("#bkLoad").onclick = pickBackup;
  $("#sendParent").onclick = async () => {
    const url = parentLink(p), title = `تقرير ${p.name || T("الطالب", "الطالبة")} في نجوم الإنجليزي`;
    try { if (navigator.share) { await navigator.share({ title, text: title, url }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(url); toast("تم نسخ الرابط. أرسله لولي أمرك"); }
    catch (e) { $("#newCodeZone").innerHTML = `<label class="field" for="plink">انسخ الرابط<input id="plink" dir="ltr" readonly value="${esc(url)}"></label>`; $("#plink").select(); }
  };
  const shOn = $("#shareOn"), shOff = $("#shareOff"), zone = $("#shareZone");
  if (shOn) shOn.onclick = () => {
    zone.innerHTML = `<p class="small"><b>${T("خذ", "خذي")} موافقة ولي أمرك أولاً.</b> بعد التفعيل يُحفظ ملخص تقدمك (الصف والنجوم والوحدات وأيام التعلّم والكلمات التي تحتاج مراجعة) على خادمنا، بلا اسمك. ${T("تقدر توقفها", "تقدرين توقفينها")} متى ${T("تبي", "تبين")} ويُحذف الملخص. <a href="privacy.html">التفاصيل</a></p>
      <div class="actions tight"><button class="btn primary sm" id="shYes">ولي أمري موافق، فعّلها</button><button class="btn ghost sm" id="shNo">إلغاء</button></div>`;
    $("#shNo").onclick = renderProfile;
    $("#shYes").onclick = async e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "لحظة…";
      const r = await Sync.enable(p);
      if (r.ok) toast("تم تفعيل المتابعة", 2600, "check-circle");
      if (!document.contains(b)) return;
      if (r.ok) return renderProfile();
      zone.innerHTML = `<p class="small bad-text">${r.error === "offline" ? "تعذّر الاتصال. " + T("تأكد", "تأكدي") + " من الإنترنت ثم " + T("جرّب", "جرّبي") + " مرة ثانية." : r.error === "slow" ? "محاولات كثيرة. " + T("جرّب", "جرّبي") + " بعد ساعة." : "المتابعة غير متاحة الآن. " + T("استخدم", "استخدمي") + " رابط التقرير."}</p>`;
    };
  };
  if (shOff) shOff.onclick = () => {
    zone.innerHTML = `<p class="small"><b>إيقاف المتابعة؟</b> يُحذف ملخصك من الخادم، ولا يصل لولي أمرك أي تحديث. تقدمك على جهازك لا يتغيّر.</p>
      <div class="actions tight"><button class="btn danger sm" id="offYes">نعم، أوقفها</button><button class="btn ghost sm" id="offNo">إلغاء</button></div>`;
    $("#offNo").onclick = renderProfile;
    $("#offYes").onclick = async () => {
      const done = Sync.disable(p); renderProfile();
      toast((await done) ? "توقفت المتابعة وحُذف الملخص" : "توقفت المتابعة، ويُحذف الملخص عند عودة الاتصال", 3500);
    };
  };
  $("#newCode").onclick = () => {
    $("#newCodeZone").innerHTML = `<p class="small"><b>رمز جديد؟</b> الرمز القديم يتوقف، و${T("تحتاج", "تحتاجين")} تعطي ولي أمرك الرمز الجديد.</p>
      <div class="actions tight"><button class="btn primary sm" id="ncYes">نعم، رمز جديد</button><button class="btn ghost sm" id="ncNo">إلغاء</button></div>`;
    $("#ncNo").onclick = renderProfile;
    $("#ncYes").onclick = async () => {
      const on = !!p.share; if (on) await Sync.disable(p);                 // الأجهزة المرتبطة بالرمز القديم تتوقف
      Store.newProfileCode();
      const r = on ? await Sync.enable(p) : { ok: true };
      toast(r.ok ? "تم إنشاء رمز جديد" : "تم إنشاء رمز جديد، لكن تعذّر الاتصال: أعد تفعيل المتابعة", 3500); renderProfile();
    };
  };
  const ins = $("#install"); if (ins) ins.onclick = async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; renderProfile(); };
  $("#del").onclick = () => {
    $("#delZone").innerHTML = `<p class="small"><b>متأكد؟</b> سيُحذف تقدم ${esc(p.name || "هذا الطالب")} ونجومه من هذا الجهاز نهائياً.</p>
      <div class="actions tight"><button class="btn danger sm" id="delYes">نعم، احذف</button><button class="btn ghost sm" id="delNo">إلغاء</button></div>`;
    $("#delNo").onclick = renderProfile;
    $("#delYes").onclick = () => { Store.removeProfile(p.id); toast("تم الحذف"); go(Store.profile() ? "home" : "welcome"); };
  };
  focusMain();
}
/* ---------------- النسخة الاحتياطية (ملف يحفظه المستخدم بنفسه) ---------------- */
async function saveBackup() {
  const name = `nujoom-${Store.dayKey()}.json`, text = Store.exportData();
  const file = typeof File === "function" ? new File([text], name, { type: "application/json" }) : null;
  const touch = IS_APP || matchMedia("(pointer: coarse)").matches;
  if (touch && file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return toast("احتفظ بالملف في مكان آمن، مثل «الملفات» أو واتساب"); }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  if (IS_APP) return toast("تعذّر حفظ الملف على هذا الجهاز");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("تم تنزيل ملف النسخة");
}
function pickBackup() {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".json,application/json"; inp.hidden = true;
  inp.onchange = () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) loadBackup(f); };
  document.body.appendChild(inp); inp.click();
}
async function loadBackup(f) {
  let r = { error: "bad" };
  try { if (f.size < 5e6) r = Store.importData(await f.text()); } catch (e) {}
  if (r.error) return toast("هذا الملف ليس نسخة من نجوم الإنجليزي", 3500);
  go("home"); toast("تمت استعادة التقدم", 3000, "check-circle");
}
function countStars(prof) { let t = 0; for (const k in prof.stars) for (const a in prof.stars[k]) t += prof.stars[k][a]; return t; }

/* ============================================================
   تقرير الطالب (من بيانات هذا الجهاز)
   ============================================================ */
function renderReport() {
  const p = Store.profile();
  chrome({ title: "التقرير", back: "profile", tab: "profile" });
  const touched = GRADES.filter(g => g.units.some(u => p.done[u.key] || p.stars[u.key]) || p.grade === g.id);
  const reviewItems = Object.keys(p.review).map(id => ({ id, r: p.review[id], x: WORD_INDEX[id] })).filter(o => o.x).sort((a, b) => b.r.misses - a.r.misses);
  const last = p.last ? new Date(p.last.at) : null;
  const lastDays = Object.keys(p.days).filter(k => p.days[k].w || p.days[k].a.length).sort().slice(-14);
  app.innerHTML = `<div class="stack">
    <h1 class="h2">${icon("clipboard-text")} تقرير ${esc(p.name || (p.gender === "f" ? "الطالبة" : "الطالب"))}</h1>
    <p class="small muted">آخر نشاط: ${last ? last.toLocaleDateString("ar-SA-u-nu-latn", { weekday: "long", day: "numeric", month: "long" }) : "لا يوجد"} · أيام التعلّم (آخر أسبوعين): ${lastDays.length}</p>
    ${touched.map(g => {
      const gp = gradeProgress(g);
      return `<section class="card"><h2 class="h3">${g.ar} ${g.book ? `· ${en(g.book)}` : ""}</h2>
        <p class="small">${gp.done} من ${gp.total} وحدات مكتملة · ${gp.stars} / ${gp.max} نجمة</p>
        <div class="tablewrap"><table class="report"><thead><tr><th scope="col">الوحدة</th><th scope="col">الخطوات</th><th scope="col">النجوم</th></tr></thead><tbody>
        ${g.units.map(u => `<tr><td><span class="en" lang="en" dir="ltr">${esc(u.num)}. ${esc(u.en)}</span></td><td>${Store.STEPS.filter(s => Store.isDone(u.key, s)).length}/6</td><td>${Store.unitStars(u.key)}/9</td></tr>`).join("")}
        </tbody></table></div></section>`;
    }).join("")}
    <section class="card"><h2 class="h3">كلمات تحتاج مراجعة (${reviewItems.length})</h2>
      ${reviewItems.length ? `<ul class="weak">${reviewItems.slice(0, 40).map(o => `<li>${en(o.x.w[0])}<span class="tr">${o.x.w[1]}</span><span class="small muted">${o.x.g.ar} · وحدة ${esc(o.x.u.num)} · أخطاء: ${o.r.misses}</span></li>`).join("")}</ul>` : `<p class="muted">لا توجد.</p>`}</section>
    <section class="card note-card"><h2 class="h3">${icon("information")} عن هذا التقرير</h2>
      <p class="small">يعرض التقرير بيانات هذا الجهاز. ولي الأمر يتابعه برمز الطالب أو برابط التقرير من «ملفي».</p></section>
  </div>`;
  focusMain();
}
