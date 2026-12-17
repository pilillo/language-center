#!/usr/bin/env node
/* List every phrase a built trainer can speak, keyed exactly as the app looks up recorded audio.

   Usage: NODE_PATH=<dir>/node_modules node audio_texts.js <course_dir> [--check]
   Prints {key: text} as JSON. It loads the built index.html in a headless DOM and runs the app's own
   wrapping (SP.wrap) over every lesson, cheat sheet, question and explanation, plus the joined text the
   Listen / Hear-the-answer buttons read, so the list cannot drift from the app.
   --check: instead, verify every phrase either has an mp3 in the course's audio folder (course.json
   speech.audio, relative to the course folder) or is listed in its unvoiced.json (tried, could not be voiced
   reliably). Lists phrases never tried, i.e. text changed since make_audio.py last ran. Exit 1 if any. */
const fs = require("fs"), path = require("path");
const { JSDOM } = require("jsdom");
const dir = path.resolve(process.argv[2] || ".");
const check = process.argv.includes("--check");
const C = JSON.parse(fs.readFileSync(path.join(dir, "course.json"), "utf8"));
if (!C.speech) { console.error("course.json has no speech setting"); process.exit(2); }
let marked = null; try { marked = fs.readFileSync(require.resolve("marked/marked.min.js"), "utf8"); } catch (e) { console.error("marked is not installed"); process.exit(2); }
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8")
  .replace(/<link[^>]*fonts[^>]*>/g, "").replace(/<script src=[^>]*><\/script>/, "");
const L = JSON.parse(fs.readFileSync(path.join(dir, "lessons/index.json"), "utf8"));

const dom = new JSDOM(html, {
  runScripts: "dangerously", pretendToBeVisual: true, url: "http://localhost/index.html#practice",
  beforeParse(w) { w.scrollTo = () => {}; w.fetch = async () => ({ ok: false, status: 404 }); w.eval(marked); }
});
const w = dom.window, d = w.document, { SP, Q, qhtml, esc } = w.TRAINER;
const out = {};
const add = t => { t = SP.clean(t); if (t) { const k = SP.key(t); if (out[k] && out[k] !== t) { console.error("KEY COLLISION", k, out[k], "/", t); process.exit(1); } out[k] = t; } };
const spans = html => { const x = d.createElement("div"); x.innerHTML = html; SP.wrap(x); for (const s of x.querySelectorAll(".say")) add(s.textContent); };

for (const l of L) {  // lessons, rendered the way the app renders them
  const md = fs.readFileSync(path.join(dir, "lessons", l.file), "utf8");
  spans(w.marked.parse(md).replace(/<table>/g, '<div class="scroll"><table>').replace(/<\/table>/g, "</table></div>"));
}
for (const t in C.sheets || {}) spans((C.sheets[t] || []).map(f => `<li>${f}</li>`).join(""));
for (const q of Q) {  // questions: tappable spans, the Listen text, the answer text, the explanation
  spans(qhtml(q.q));
  const r = SP.pick(q.q); if (r.length) add(r.join(". "));
  const a = q.o.slice(0, q.k).flatMap(SP.pick); if (a.length) add(a.join(". "));
  spans(`<p>${esc(q.e)}</p>`);
}

if (!check) { process.stdout.write(JSON.stringify(out, null, 1) + "\n", () => process.exit(0)); return; }
if (!C.speech.audio) { console.log("no recorded audio (speech.audio not set): nothing to check"); process.exit(0); }
const audioDir = path.resolve(dir, C.speech.audio);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(audioDir, f), "utf8")); } catch (e) { return d; } };
const have = new Set(readJson("index.json", [])), unvoiced = readJson("unvoiced.json", {});
const rec = k => have.has(k) && fs.existsSync(path.join(audioDir, k + ".mp3"));
const missing = Object.keys(out).filter(k => !rec(k) && !(k in unvoiced));   // not recorded and never tried
const n = Object.keys(out).length, nr = Object.keys(out).filter(rec).length;
console.log(`${n} phrases: ${nr} recorded, ${n - nr - missing.length} could not be voiced (device voice), ${missing.length} not yet generated`);
for (const k of missing.slice(0, 15)) console.log("  not generated:", out[k]);
process.exit(missing.length ? 1 : 0);
