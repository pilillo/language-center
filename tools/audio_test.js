#!/usr/bin/env node
/* Check the audio features of a built trainer with a fake speech engine.

   Usage: NODE_PATH=<dir>/node_modules node audio_test.js <course_dir>
   Only for courses with a "speech" setting in course.json. Checks: with a voice for the course's
   language, lesson text in that script becomes tap-to-hear spans and tapping one speaks exactly
   that text; English is never spoken; cheat sheets are speakable; the Listen button and the L key
   read the question's foreign-language text (blanks read as a pause); after answering, "Hear the
   answer" reads the correct option; listening mode blurs and auto-reads, "Show text" reveals; the
   slow setting lowers the rate. Without any voice, every audio control is hidden. Exit 1 on failure. */
const fs = require("fs"), path = require("path");
const { JSDOM } = require("jsdom");
const dir = path.resolve(process.argv[2] || ".");
const C = JSON.parse(fs.readFileSync(path.join(dir, "course.json"), "utf8"));
if (!C.speech) { console.log("no speech setting: skipped"); process.exit(0); }
let marked = null; try { marked = fs.readFileSync(require.resolve("marked/marked.min.js"), "utf8"); } catch (e) {}
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8")
  .replace(/<link[^>]*fonts[^>]*>/g, "").replace(/<script src=[^>]*><\/script>/, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = []; const fail = m => { fails.push(m); console.log("  FAIL", m); };
const ok = (c, m) => { if (!c) fail(m); };
const script = new RegExp("[" + (C.speech.chars || "Ͱ-Ͽ") + "]");
const latinWord = /[A-Za-z]{3,}/;

const root = path.resolve(dir, "..", ".."), rel = path.relative(root, dir).split(path.sep).join("/");
function mk(hash, voices, withAudio = false) {
  const spoken = [], errs = [], audios = [];
  const dom = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: `http://localhost/${rel}/index.html#` + hash,
    beforeParse(w) {
      w.scrollTo = () => {};
      w.Audio = function (src) { this.src = src; this.playbackRate = 1; this.playing = false; audios.push(this); };
      w.Audio.prototype.play = function () { this.playing = true; return Promise.resolve(); };
      w.Audio.prototype.pause = function () { this.playing = false; };
      w.fetch = async u => {
        const pth = decodeURIComponent(new URL(u, `http://localhost/${rel}/index.html`).pathname);
        if (!withAudio && pth.endsWith("/audio/index.json")) return { ok: false, status: 404 };
        const p = path.join(root, pth);
        if (!p.startsWith(root) || !fs.existsSync(p)) return { ok: false, status: 404 };
        const t = fs.readFileSync(p, "utf8");
        return { ok: true, status: 200, text: async () => t, json: async () => JSON.parse(t) };
      };
      w.SpeechSynthesisUtterance = function (t) { this.text = t; };
      w.speechSynthesis = { getVoices: () => voices, speak: u => spoken.push(u), cancel: () => {}, addEventListener: () => {} };
      if (marked) w.eval(marked);
      w.addEventListener("error", e => errs.push(e.message));
    }
  });
  return { dom, spoken, errs, audios, $: s => dom.window.document.querySelector(s), $$: s => [...dom.window.document.querySelectorAll(s)] };
}

(async () => {
  const lang = C.speech.lang, voice = [{ lang: "en-US", name: "E" }, { lang, name: "V", localService: true }];
  const L = JSON.parse(fs.readFileSync(path.join(dir, "lessons/index.json"), "utf8"));

  // 1. Lessons: every lesson gets speakable spans; each span is in the course script; tapping speaks it.
  let spans = 0, en = 0;
  for (const l of L) {
    const p = mk("learn-" + l.id, voice); await sleep(150);
    ok(p.dom.window.document.body.classList.contains("can-say"), `${l.id}: audio not enabled with a ${lang} voice`);
    const ss = p.$$("#lessonBody .say"); spans += ss.length;
    ok(ss.length > 0, `${l.id}: no speakable text in the lesson`);
    for (const s of ss) { if (!script.test(s.textContent)) fail(`${l.id}: span without ${lang} text: ${s.textContent}`); if (latinWord.test(s.textContent)) en++; }
    ok(!p.$$("#lessonBody svg .say").length, `${l.id}: spans inside a diagram`);
    if (ss.length) { ss[0].click(); ok(p.spoken.length === 1 && p.spoken[0].text === ss[0].textContent.replace(/_+/g, " … ").replace(/\s+/g, " ").trim(), `${l.id}: tapping a span did not speak its text`); ok(p.spoken[0].voice.lang === lang, `${l.id}: wrong voice`); }
    ok(!p.errs.length, `${l.id}: script errors ${p.errs.join("; ")}`);
  }
  ok(en === 0, `${en} speakable spans contain English words`);
  console.log(`lessons: ${L.length} opened, ${spans} speakable phrases`);

  // 2. Cheat sheets and questions.
  const p = mk("practice", voice); const w = p.dom.window; await sleep(150);
  ok(p.$$("#sheets .say").length > 0, "cheat sheets have no speakable text");
  ok(p.$("#saybox"), "audio settings box missing");
  let listened = 0, answers = 0, blanks = 0;
  for (let round = 0; round < 6; round++) {
    w.eval("start()");
    for (let i = 0; i < 10 && !p.$("#bAgain"); i++) {
      const qt = [...p.$$("#card .qtext,#card .qcode")].map(x => x.textContent).join(" ");
      const b = p.$("#bSay");
      ok(!!b === script.test(qt), `Listen button ${b ? "shown" : "missing"} for: ${qt.slice(0, 60)}`);
      if (b) { const n = p.spoken.length; b.click(); const t = p.spoken[n] && p.spoken[n].text; ok(t && script.test(t) && !latinWord.test(t), `Listen read the wrong text for: ${qt.slice(0, 60)}`); if (t && t.includes("…")) blanks++; listened++;
        const k = p.spoken.length; w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "l", bubbles: true })); ok(p.spoken.length === k + 1, "L key did not read the question"); }
      const multi = p.$("#bCheck"); const os = p.$$("#card .opt");
      if (multi) { os[0].click(); p.$$("#card .opt")[1].click(); p.$("#bCheck").click(); } else os[0].click();
      const ba = p.$("#bSayA");
      if (ba) { const n = p.spoken.length; ba.click(); ok(p.spoken.length === n + 1 && script.test(p.spoken[n].text), "Hear the answer did not speak"); answers++; }
      p.$("#bNext").click();
    }
  }
  ok(listened > 0 && answers > 0, "no question exercised the audio buttons");
  console.log(`questions: Listen used on ${listened} (${blanks} with blanks read as pauses), Hear the answer on ${answers}`);

  // 3. Listening mode + slow voice.
  p.$("#cSlow").checked = true; p.$("#cSlow").dispatchEvent(new w.Event("change"));
  p.$("#cListen").checked = true; p.$("#cListen").dispatchEvent(new w.Event("change"));
  let blurred = 0;
  for (let i = 0; i < 25; i++) {
    const n = p.spoken.length; w.eval("start()");
    if (!p.$("#bSay")) continue;
    ok(p.$("#card").classList.contains("blurq"), "listening mode did not blur the question");
    ok(p.spoken.length === n + 1, "listening mode did not read the question automatically");
    ok(p.spoken[n] && p.spoken[n].rate < 0.8, "slow voice setting ignored");
    p.$("#bShow").click(); ok(!p.$("#card").classList.contains("blurq"), "Show text did not reveal the question");
    ok(p.spoken.length === n + 1, "revealing read the question again"); blurred++; break;
  }
  ok(blurred, "listening mode never tested");
  console.log("listening mode and slow voice: ok");
  ok(!p.errs.length, "script errors: " + p.errs.join("; "));

  // 4. No voice for the language → everything hidden, nothing spoken.
  const q = mk("practice", [{ lang: "en-US", name: "E" }]); await sleep(100);
  ok(!q.dom.window.document.body.classList.contains("can-say"), "audio shown without a voice for the language");
  q.dom.window.eval("start()");
  const st = q.$("#bSay") && q.dom.window.getComputedStyle(q.$(".saybar")).display;
  ok(!q.$("#bSay") || st === "none", "Listen button visible without a voice");
  ok(q.dom.window.getComputedStyle(q.$("#sayOff")).display !== "none" && /No .* voice/.test(q.$("#sayOff").textContent), "no help note when the voice is missing");
  ok(q.dom.window.getComputedStyle(q.$(".say-on")).display === "none", "audio settings shown without a voice");
  console.log("without a voice: audio hidden, help note shown");

  // 5. Voices that only appear later (Safari/iOS, first load in Chrome) are picked up by polling.
  const late = [];
  const r = mk("practice", late); await sleep(100);
  ok(!r.dom.window.document.body.classList.contains("can-say"), "audio on before any voice exists");
  late.push({ lang: lang.replace("-", "_"), name: "Late" }); await sleep(700);
  ok(r.dom.window.document.body.classList.contains("can-say"), "a voice that appeared later was not picked up");
  console.log("late voices: picked up");

  // 6. Tapping while speech is already playing: cancel, then speak after a short delay (Chrome drops it otherwise).
  const t = mk("learn-" + L[0].id, voice); await sleep(150);
  const sp = t.dom.window.speechSynthesis; let cancelled = 0; sp.cancel = () => cancelled++; sp.speaking = true;
  const sx = t.$$("#lessonBody .say"); sx[0].click();
  ok(cancelled === 1 && t.spoken.length === 0, "busy speech was not cancelled first");
  await sleep(120); ok(t.spoken.length === 1, "speech after cancel was never started");
  sp.speaking = false; sx[1].click(); ok(t.spoken.length === 2 && cancelled === 1, "idle speech should start at once without cancel");
  console.log("busy/idle speech: ok");

  // 7. Recorded audio (course.json speech.audio): a tap plays the phrase's file; the device voice covers the rest.
  const aDir = C.speech.audio && path.resolve(dir, C.speech.audio);
  if (aDir && fs.existsSync(path.join(aDir, "index.json"))) {
    const keys = JSON.parse(fs.readFileSync(path.join(aDir, "index.json"), "utf8"));
    ok(keys.length > 0 && keys.every(k => fs.existsSync(path.join(aDir, k + ".mp3"))), "index.json lists a missing mp3");
    ok(keys.every(k => fs.statSync(path.join(aDir, k + ".mp3")).size > 500), "an mp3 is suspiciously small");
    // 7a. no device voice at all: recorded audio alone switches audio on and plays
    const a = mk("learn-" + L[0].id, [], true); await sleep(250);
    ok(a.dom.window.document.body.classList.contains("can-say"), "recorded audio did not switch audio on without a device voice");
    const sp = a.$$("#lessonBody .say"); let played = 0;
    for (const x of sp.slice(0, 30)) { x.click(); const au = a.audios[a.audios.length - 1];
      if (au && au.src.endsWith(".mp3") && au.playing) { played++; ok(!a.spoken.length, "recorded audio should not use the device voice"); } }
    ok(played >= 20, `only ${played} of 30 taps played a recording`);
    const k0 = a.audios.length; a.audios[k0 - 1].onended && a.audios[k0 - 1].onended();
    // 7b. slow setting slows the recording, a new tap stops the previous one
    const SPa = a.dom.window.TRAINER.SP, kk = new Set(keys), two = sp.filter(x => kk.has(SPa.key(SPa.clean(x.textContent)))).slice(0, 2);
    ok(two.length === 2, "not enough phrases with recordings in the first lesson");
    a.dom.window.TRAINER.st.slow = true; two[0].click(); two[1].click();
    const [x1, x2] = a.audios.slice(-2); ok(x1.playing === false && x2.playing === true, "a new tap did not stop the previous recording");
    ok(x2.playbackRate === 0.75, "slow setting ignored for recordings");
    // 7c. phrase without a file + device voice -> falls back to the device voice
    const b = mk("learn-" + L[0].id, voice, true); await sleep(250);
    const sb = b.$$("#lessonBody .say")[0]; const real = sb.textContent;
    sb.textContent = real + " ζζζζ"; sb.click();
    ok(b.spoken.length === 1 && !b.audios.length, "a phrase without a file should use the device voice");
    // 7d. a recording that fails to load -> device voice
    const SPb = b.dom.window.TRAINER.SP, kset = new Set(keys);
    const withFile = b.$$("#lessonBody .say").find(x => x !== sb && kset.has(SPb.key(SPb.clean(x.textContent))));
    withFile.click(); const bad = b.audios[b.audios.length - 1]; ok(!!bad, "no recording played");
    const before = b.spoken.length; bad.onerror(); ok(b.spoken.length === before + 1, "failed recording did not fall back to the device voice");
    console.log(`recorded audio: ${keys.length} files, taps play them, fallback to the device voice works`);
  } else console.log("no recorded audio folder: skipped");

  console.log(fails.length ? `${fails.length} problems.` : "All audio checks passed.");
  process.exit(fails.length ? 1 : 0);
})();
