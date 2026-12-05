/* الإملاء بخط اليد: يسمع الطالب الكلمة ويكتبها رسماً بالإصبع أو القلم.
   - داخل تطبيق iOS: يقرأ الجهاز الخط (Apple Vision) دون إنترنت. مطابقة = صحيح.
   - إن لم تُقرأ الكلمة كما هي، وفي المتصفح: يقارن الطالب كتابته بالكلمة ويحكم بنفسه،
     فلا يُخطَّأ طفل كتب صحيحاً بخط لم يفهمه الجهاز.
   - الرسم لا يُحفظ ولا يُرسل لأي جهة. */
const WRITE_OK = w => /^[a-z]{2,12}$/i.test(w[0]);
function writeQs(items, n = 6) {
  return shuffle(items.filter(it => WRITE_OK(it.w))).slice(0, n).map(it => ({ type: "write", it, id: wordId(it.g, it.u, it.w) }));
}
const WRITE_INTRO = () => `${T("ستسمع", "ستسمعين")} الكلمة ثم ${T("تكتبها بإصبعك", "تكتبينها بإصبعكِ")} أو بالقلم على اللوحة.`;
const sameWord = (a, b) => String(a).toLowerCase().replace(/[^a-z]/g, "") === String(b).toLowerCase().replace(/[^a-z]/g, "");
const padReader = () => { try { return window.webkit.messageHandlers.nujoomRead || null; } catch (e) { return null; } };

/* الكلمة الإرشادية: بحجم يملأ اللوحة، وتصغر حتى تتسع. نفس الحساب للرسم وللتقييم */
function guideText(ctx, text, w, h) {
  let px = h * .5;
  ctx.font = `500 ${px}px Fredoka, sans-serif`;
  const tw = ctx.measureText(text).width;
  if (tw > w - 32) { px *= (w - 32) / tw; ctx.font = `500 ${px}px Fredoka, sans-serif`; }
  ctx.textAlign = "center"; ctx.direction = "ltr"; ctx.textBaseline = "alphabetic";
}
const TRACE_OK = w => /^[a-z]{2,10}$/i.test(w[0]);
function traceQs(items, n = 6) {
  return shuffle(items.filter(it => TRACE_OK(it.w))).slice(0, n).map(it => ({ type: "trace", it, id: wordId(it.g, it.u, it.w) }));
}
const TRACE_INTRO = () => `${T("مرّر إصبعك", "مرّري إصبعكِ")} فوق الحروف المنقّطة. إذا ${T("تتبّعتها", "تتبّعتِها")} صح، ${T("تكتب", "تكتبين")} الكلمة نفسها مرة ثانية بدون نقاط.`;

/* لوحة رسم: تحفظ الضربات كنقاط نسبية، فتُعاد كما هي عند تغيّر حجم الشاشة */
function drawPad(cv, onChange) {
  const ctx = cv.getContext("2d");
  let strokes = [], live = null, locked = false, guide = "", dots = false;
  const size = () => ({ w: cv.clientWidth, h: cv.clientHeight });
  const css = v => getComputedStyle(cv).getPropertyValue(v).trim();
  function paint() {
    const { w, h } = size(), d = Math.min(3, window.devicePixelRatio || 1);
    if (!w || !h) return;
    const pw = Math.round(w * d), ph = Math.round(h * d);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = css("--line"); ctx.lineWidth = 2;
    [[.28, []], [.5, [7, 7]], [.72, []]].forEach(([y, dash]) => {
      ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(10, h * y); ctx.lineTo(w - 10, h * y); ctx.stroke();
    });
    ctx.setLineDash([]);
    if (guide) {
      guideText(ctx, guide, w, h);
      if (dots) {                                  // تتبّع: حروف منقّطة بلون خفيف
        ctx.globalAlpha = .16; ctx.fillStyle = css("--c") || css("--ink"); ctx.fillText(guide, w / 2, h * .72);
        ctx.globalAlpha = .85; ctx.strokeStyle = css("--muted"); ctx.lineWidth = 3.4; ctx.lineCap = "round"; ctx.setLineDash([.1, 6.5]);
        ctx.strokeText(guide, w / 2, h * .72); ctx.setLineDash([]);
      } else { ctx.globalAlpha = .22; ctx.fillStyle = css("--ink"); ctx.fillText(guide, w / 2, h * .72); }
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = ctx.fillStyle = css("--ink"); ctx.lineWidth = 5; ctx.lineCap = ctx.lineJoin = "round";
    for (const s of strokes) {
      ctx.beginPath();
      if (s.length === 1) { ctx.arc(s[0][0] * w, s[0][1] * h, 3.2, 0, 7); ctx.fill(); continue; }
      ctx.moveTo(s[0][0] * w, s[0][1] * h);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0] * w, s[i][1] * h);
      ctx.stroke();
    }
  }
  const unit = n => Math.min(1, Math.max(0, n));
  const at = e => { const r = cv.getBoundingClientRect(); return [unit((e.clientX - r.left) / r.width), unit((e.clientY - r.top) / r.height)]; };
  cv.addEventListener("pointerdown", e => {
    if (locked || live !== null || (e.pointerType === "mouse" && e.button)) return;
    e.preventDefault();
    live = e.pointerId;
    try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    strokes.push([at(e)]); paint();
  });
  cv.addEventListener("pointermove", e => {
    if (e.pointerId !== live) return;
    e.preventDefault();
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    (list.length ? list : [e]).forEach(p => strokes[strokes.length - 1].push(at(p)));
    paint();
  });
  const up = e => { if (e.pointerId !== live) return; live = null; onChange(strokes.length); };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", up);
  if (window.ResizeObserver) new ResizeObserver(paint).observe(cv);
  paint();
  return {
    undo() { if (locked || live !== null) return; strokes.pop(); paint(); onChange(strokes.length); },
    clear() { if (locked || live !== null) return; strokes = []; paint(); onChange(0); },
    guide(t, dotted = false) { guide = t; dots = dotted; paint(); },
    lock() { locked = true; live = null; cv.classList.add("locked"); },
    unlock() { locked = false; strokes = []; cv.classList.remove("locked"); paint(); onChange(0); },
    /* مدى تطابق الرسم مع الحروف المنقّطة:
       cover = نسبة الحروف التي مرّ عليها القلم، inside = نسبة الرسم الواقعة على الحروف */
    traceScore() {
      const { w, h } = size(), k = .5, W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
      const layer = draw => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.scale(k, k); draw(x); return x.getImageData(0, 0, W, H).data; };
      const text = (x, grow) => { guideText(x, guide, w, h); x.fillStyle = x.strokeStyle = "#000"; x.fillText(guide, w / 2, h * .72); if (grow) { x.lineWidth = grow; x.lineJoin = "round"; x.strokeText(guide, w / 2, h * .72); } };
      const ink = (x, lw) => { x.strokeStyle = x.fillStyle = "#000"; x.lineWidth = lw; x.lineCap = x.lineJoin = "round";
        for (const s of strokes) { x.beginPath(); x.moveTo(s[0][0] * w, s[0][1] * h); s.forEach(p => x.lineTo(p[0] * w + .01, p[1] * h)); x.stroke(); } };
      const glyph = layer(x => text(x, 0)), near = layer(x => text(x, 18)), drawn = layer(x => ink(x, 5)), wide = layer(x => ink(x, Math.max(16, h * .09)));
      let g = 0, gc = 0, d = 0, di = 0;
      for (let i = 3; i < glyph.length; i += 4) {
        if (glyph[i] > 128) { g++; if (wide[i] > 128) gc++; }
        if (drawn[i] > 128) { d++; if (near[i] > 128) di++; }
      }
      return { cover: g ? gc / g : 0, inside: d ? di / d : 0 };
    },
    data() { const { w, h } = size(); return { w, h, strokes: strokes.map(s => s.map(([x, y]) => [x * w, y * h])) }; }
  };
}

function qWrite(q, box, answer, current = () => true) {
  const w = q.it.w, word = w[0], say = slow => Speech.say(word, slow, w[1]);
  let done = false, typing = false, helped = false, busy = false, strokesN = 0;
  box.innerHTML = `<p class="ask">${T("اسمع الكلمة واكتبها بيدك", "اسمعي الكلمة واكتبيها بيدكِ")}</p>
    <div class="qline"><button type="button" class="say" id="wrHear" aria-label="استمع للكلمة">${ICON.speaker}</button><button type="button" class="say slow" id="wrSlow" aria-label="استمع ببطء">${ICON.slow}</button><span class="qar">${w[1]}</span></div>
    <canvas class="pad" id="pad" role="img" aria-label="لوحة الكتابة باليد. للكتابة بلوحة المفاتيح استخدم الزر أسفلها."></canvas>
    <input class="pad-type" id="wrType" hidden dir="ltr" lang="en" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="20" aria-label="الكلمة بالإنجليزي">
    <div class="actions tight" id="wrTools"><button type="button" class="btn ghost sm" id="wrUndo" disabled>تراجع</button><button type="button" class="btn ghost sm" id="wrClear" disabled>مسح الكل</button><button type="button" class="btn ghost sm" id="wrHelp">${T("ساعدني", "ساعديني")}</button><button type="button" class="btn ghost sm" id="wrMode" aria-pressed="false">لوحة المفاتيح</button></div>
    <button type="button" class="btn primary block" id="wrCheck" disabled>${T("تحقّق", "تحقّقي")}</button>
    <div id="wrJudge" aria-live="polite"></div>`;
  const el = s => box.querySelector(s), inp = el("#wrType"), check = el("#wrCheck");
  const refresh = () => {
    if (done) return;
    el("#wrUndo").disabled = el("#wrClear").disabled = !strokesN || busy;
    check.disabled = busy || (typing ? !inp.value.trim() : !strokesN);
  };
  const pad = drawPad(el("#pad"), n => { strokesN = n; refresh(); });
  el("#wrHear").onclick = () => say(false);
  el("#wrSlow").onclick = () => say(true);
  setTimeout(() => { if (current() && !done) say(false); }, 400);
  el("#wrUndo").onclick = () => pad.undo();
  el("#wrClear").onclick = () => pad.clear();
  /* المساعدة: الكلمة خفيفة للكتابة فوقها. تُضاف بعدها للمراجعة ولا تُحسب صحيحة */
  el("#wrHelp").onclick = e => {
    helped = true; e.currentTarget.disabled = true;
    pad.guide(word); inp.placeholder = word;
    el("#wrJudge").innerHTML = `<p class="small muted">${T("اكتب", "اكتبي")} فوق الكلمة. بعد المساعدة تُضاف الكلمة للمراجعة.</p>`;
  };
  el("#wrMode").onclick = e => {
    if (busy) return;
    typing = !typing;
    e.currentTarget.setAttribute("aria-pressed", typing);
    e.currentTarget.textContent = typing ? "الكتابة باليد" : "لوحة المفاتيح";
    inp.hidden = !typing; el("#pad").hidden = typing;
    el("#wrUndo").hidden = el("#wrClear").hidden = typing;
    if (typing) inp.focus();
    refresh();
  };
  inp.oninput = refresh;
  inp.onkeydown = e => { if (e.key === "Enter" && !check.disabled) check.click(); };
  const close = () => { pad.lock(); inp.disabled = true; el("#wrTools").hidden = true; check.hidden = true; };
  function finish(ok) {
    if (done || !current()) return;
    done = true; close();
    el("#wrJudge").innerHTML = `<p class="model">${en(word)}</p>`;
    answer(ok && !helped, word, say(false));
  }
  function judge(read) {
    close();
    el("#wrJudge").innerHTML = `<p class="model">${en(word)}</p>
      <p class="small">${read ? `قرأ الجهاز: ${en(read)}. ` : ""}${T("قارن كتابتك بالكلمة حرفاً حرفاً، ثم اختر", "قارني كتابتكِ بالكلمة حرفاً حرفاً، ثم اختاري")}:</p>
      <div class="actions tight"><button type="button" class="btn sm" id="wrYes">كتبتها صح</button><button type="button" class="btn ghost sm" id="wrNo">فيها خطأ</button></div>`;
    el("#wrYes").onclick = () => finish(true);
    el("#wrNo").onclick = () => finish(false);
  }
  check.onclick = async () => {
    if (done || busy) return;
    if (typing) return finish(sameWord(inp.value, word));
    const reader = padReader();
    if (!reader) return judge("");
    busy = true; refresh(); check.textContent = "لحظة…";
    let list = [];
    try { list = await Promise.race([reader.postMessage(pad.data()), new Promise(r => setTimeout(() => r([]), 5000))]); } catch (e) {}
    busy = false;
    if (done || !current()) return;
    list = Array.isArray(list) ? list.map(String) : [];
    if (list.some(t => sameWord(t, word))) return finish(true);
    judge((list[0] || "").replace(/[^a-z' ]/gi, "").trim().slice(0, 20));
  };
}

/* تتبّع الحروف: يمرّر الطالب إصبعه فوق الكلمة المنقّطة، وبعد تتبّع صحيح يكتبها بدون نقاط */
function qTrace(q, box, answer, current = () => true) {
  const w = q.it.w, word = w[0], say = slow => Speech.say(word, slow, w[1]);
  let phase = 1, fails = 0, done = false, busy = false, strokesN = 0;
  box.innerHTML = `<p class="ask" id="trAsk">${T("تتبّع الحروف المنقّطة بإصبعك", "تتبّعي الحروف المنقّطة بإصبعكِ")}</p>
    <div class="qline"><button type="button" class="say" id="wrHear" aria-label="استمع للكلمة">${ICON.speaker}</button><button type="button" class="say slow" id="wrSlow" aria-label="استمع ببطء">${ICON.slow}</button><span class="qar">${w[1]}</span></div>
    <ol class="trace-steps" aria-label="المراحل"><li class="now" id="trS1">١. تتبّع</li><li id="trS2">٢. بدون نقاط</li></ol>
    <canvas class="pad" id="pad" role="img" aria-label="لوحة الكتابة: الكلمة ${esc(word)} بحروف منقّطة"></canvas>
    <div class="actions tight" id="wrTools"><button type="button" class="btn ghost sm" id="wrUndo" disabled>تراجع</button><button type="button" class="btn ghost sm" id="wrClear" disabled>مسح الكل</button></div>
    <p class="small" id="trMsg" aria-live="polite"></p>
    <button type="button" class="btn primary block" id="wrCheck" disabled>${T("تحقّق", "تحقّقي")}</button>
    <div id="wrJudge" aria-live="polite"></div>`;
  const el = s => box.querySelector(s), check = el("#wrCheck"), msg = el("#trMsg");
  const refresh = () => { if (done) return; el("#wrUndo").disabled = el("#wrClear").disabled = !strokesN || busy; check.disabled = busy || !strokesN; };
  const pad = drawPad(el("#pad"), n => { strokesN = n; refresh(); });
  const show = () => pad.guide(word, true);
  (document.fonts && document.fonts.load ? document.fonts.load("500 40px Fredoka").catch(() => {}) : Promise.resolve()).then(() => { if (phase === 1) show(); });
  show();
  el("#wrHear").onclick = () => say(false);
  el("#wrSlow").onclick = () => say(true);
  setTimeout(() => { if (current() && !done) say(false); }, 400);
  el("#wrUndo").onclick = () => pad.undo();
  el("#wrClear").onclick = () => pad.clear();
  function finish(ok) {
    if (done || !current()) return;
    done = true; pad.lock(); el("#wrTools").hidden = true; check.hidden = true;
    el("#wrJudge").innerHTML = `<p class="model">${en(word)}</p>`;
    answer(ok, word, say(false));
  }
  function judge(read) {
    pad.lock(); el("#wrTools").hidden = true; check.hidden = true;
    el("#wrJudge").innerHTML = `<p class="model">${en(word)}</p>
      <p class="small">${read ? `قرأ الجهاز: ${en(read)}. ` : ""}${T("قارن كتابتك بالكلمة حرفاً حرفاً، ثم اختر", "قارني كتابتكِ بالكلمة حرفاً حرفاً، ثم اختاري")}:</p>
      <div class="actions tight"><button type="button" class="btn sm" id="wrYes">كتبتها صح</button><button type="button" class="btn ghost sm" id="wrNo">فيها خطأ</button></div>`;
    el("#wrYes").onclick = () => finish(true);
    el("#wrNo").onclick = () => finish(false);
  }
  check.onclick = async () => {
    if (done || busy || !current()) return;
    if (phase === 1) {
      /* بعد 3 محاولات يتساهل قليلاً حتى لا يعلق الطفل */
      const s = pad.traceScore(), easy = fails >= 3;
      const cover = easy ? .65 : .78, inside = easy ? .6 : .7;
      if (s.cover >= cover && s.inside >= inside) {
        phase = 2; beep(true);
        el("#trS1").className = "ok"; el("#trS2").className = "now";
        el("#trAsk").textContent = T("ممتاز! الحين اكتب نفس الكلمة بدون النقاط", "ممتاز! الحين اكتبي نفس الكلمة بدون النقاط");
        el("#pad").setAttribute("aria-label", "لوحة الكتابة بدون نقاط");
        msg.textContent = ""; pad.guide("", false); pad.unlock();
        return;
      }
      fails++; beep(false);
      msg.className = "small bad-text";
      msg.textContent = s.cover < cover ? `${T("كمّل", "كمّلي")} كل الحروف، ${T("ومشّ", "ومشّي")} فوق النقاط من أولها لآخرها.` : `${T("خلّ", "خلّي")} خطك فوق النقاط، لا يطلع برّا الحروف.`;
      pad.clear();
      return;
    }
    const reader = padReader();
    if (!reader) return judge("");
    busy = true; refresh(); check.textContent = "لحظة…";
    let list = [];
    try { list = await Promise.race([reader.postMessage(pad.data()), new Promise(r => setTimeout(() => r([]), 5000))]); } catch (e) {}
    busy = false;
    if (done || !current()) return;
    list = Array.isArray(list) ? list.map(String) : [];
    if (list.some(t => sameWord(t, word))) return finish(true);
    judge((list[0] || "").replace(/[^a-z' ]/gi, "").trim().slice(0, 20));
  };
}

/* إملاء من كل وحدات الصف (تبويب التحديات): الكلمات التي تعلّمها الطالب أولاً */
function renderDictation(g, token) {
  chrome({ title: "الإملاء بخط اليد", back: "challenges", tab: "challenges" });
  app.innerHTML = `<div class="stack"><div id="pane"></div></div>`;
  const all = g.units.flatMap(u => u.words.map(w => ({ g, u, w }))), p = Store.profile();
  const known = all.filter(it => WRITE_OK(it.w) && p.learned[wordId(it.g, it.u, it.w)]);
  runQuiz($("#pane"), token, {
    title: "الإملاء بخط اليد", intro: WRITE_INTRO(),
    qs: writeQs(known.length >= 4 ? known : all, 8), kind: "write", back: "challenges"
  });
}
