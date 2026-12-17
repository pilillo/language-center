#!/usr/bin/env python3
"""Generate recorded audio (one mp3 per phrase) for a trainer's speech setting, with Piper (free, offline).

Usage: NODE_PATH=<dir>/node_modules python3 make_audio.py <course_dir> --voice <model.onnx> [--limit N] [--redo]

Needs: node + jsdom + marked (to list the phrases, see audio_texts.js), and in the Python running this:
  pip install piper-tts lameenc       (voice models: https://huggingface.co/rhasspy/piper-voices)
Writes into the folder named by course.json speech.audio (e.g. greek/audio/, shared by all levels of a
language): <key>.mp3 per phrase, index.json (list of keys, which the app loads), texts.json (key -> text,
for review) and unvoiced.json (phrases that could not be voiced reliably; the app uses the device voice
for those). Phrases that already have a file are skipped, so re-running only does new text.

Why the checks: small Piper voices sometimes "babble" on very short input (a one-word phrase becomes 8 s of
noise). Random noise in the duration model is the main cause, so synthesis is deterministic; every result
is then trimmed to its speech and rejected unless its length is plausible for the number of letters
(calibrated on well-behaved phrases: about 0.27 s + 0.061 s per letter). Rejected phrases are retried with
a few variants (final full stop, slightly different noise, slower), and left without a recording if all fail.
Nobody has listened to every file: spot-check with greek/audio/review.html. """
import argparse, io, json, os, re, subprocess, sys, time, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SIL = dict(noise_scale=0.0, noise_w_scale=0.0)
VARIANTS = [  # (text transform, synthesis settings)
    (lambda t: t, SIL),
    (lambda t: t if re.search(r"[.;?!]$", t) else t + ".", SIL),
    (lambda t: t, dict(noise_scale=0.3, noise_w_scale=0.2)),
    (lambda t: t, dict(length_scale=1.15, **SIL)),
    (lambda t: t.lower() if t.isupper() and len(t) > 1 else t + ",", SIL),
]
A0, A1 = 0.27, 0.061          # expected speech seconds = A0 + A1 * letters
LOW, HIGH, SLACK = 0.45, 1.9, 0.3


def letters(t): return sum(c.isalpha() for c in t)
def prep(t):    # a blank (…) is a short pause; a full stop inside a phrase makes this voice pause for seconds
    t = t.replace("…", ",").replace("_", ",")
    return re.sub(r"\.(?=\s*\S)", ",", t)


def extent(x, sr, thr=0.12, gap=0.8):
    """Start and end (seconds) of the first stretch of speech: energy above thr of the peak, stopping at a gap > `gap`."""
    win = sr // 100; n = len(x) // win
    if n == 0: return 0.0, 0.0
    e = np.sqrt((x[:n * win].reshape(n, win) ** 2).mean(axis=1)); vo = np.where(e > thr * e.max())[0]
    if not len(vo): return 0.0, 0.0
    end = vo[0]
    for i in vo[1:]:
        if (i - end) * 0.01 > gap: break
        end = i
    return vo[0] * 0.01, (end + 1) * 0.01


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("course"); ap.add_argument("--voice", required=True)
    ap.add_argument("--limit", type=int, default=0, help="only try this many phrases (to test a voice)")
    ap.add_argument("--redo", action="store_true", help="also retry phrases recorded as unvoiced")
    a = ap.parse_args()

    course = json.load(open(os.path.join(a.course, "course.json"), encoding="utf8"))
    if "speech" not in course or "audio" not in course["speech"]:
        sys.exit("course.json needs speech.audio (folder, relative to the course folder)")
    out = os.path.normpath(os.path.join(a.course, course["speech"]["audio"])); os.makedirs(out, exist_ok=True)
    r = subprocess.run(["node", os.path.join(HERE, "audio_texts.js"), a.course], capture_output=True, text=True)
    if r.returncode: sys.exit("could not list the phrases:\n" + r.stderr)
    texts = json.loads(r.stdout)

    def load(name, default):
        p = os.path.join(out, name)
        return json.load(open(p, encoding="utf8")) if os.path.exists(p) else default
    known, unvoiced = load("texts.json", {}), load("unvoiced.json", {})
    have = lambda k: os.path.exists(os.path.join(out, k + ".mp3"))
    todo = [k for k in texts if not have(k) and (a.redo or k not in unvoiced)]
    if a.limit: todo = todo[:a.limit]
    print(f"{len(texts)} phrases: {sum(have(k) for k in texts)} recorded, {sum(k in unvoiced and not have(k) for k in texts)} unvoiced, trying {len(todo)}", flush=True)

    if todo:
        import lameenc
        from piper import PiperVoice, SynthesisConfig
        voice = PiperVoice.load(a.voice, config_path=a.voice + ".json")

        def synth(t, cfg):
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w: voice.synthesize_wav(t, w, syn_config=SynthesisConfig(**cfg))
            buf.seek(0)
            with wave.open(buf, "rb") as w: return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64), w.getframerate()

        t0 = time.time(); used = [0] * len(VARIANTS); mins = 0.0
        for n, k in enumerate(todo, 1):
            t = texts[k]; exp = A0 + A1 * letters(t); done = False
            for vi, (tf, cfg) in enumerate(VARIANTS):
                x, sr = synth(prep(tf(t)), cfg); s, e = extent(x, sr); dur = e - s
                if exp * LOW <= dur <= exp * HIGH + SLACK:
                    seg = x[max(0, int((s - 0.08) * sr)):min(len(x), int((e + 0.15) * sr))].copy()
                    seg *= 0.85 * 32767 / max(1.0, np.abs(seg).max())      # even loudness
                    f = int(0.01 * sr); g = int(0.04 * sr); seg[:f] *= np.linspace(0, 1, f); seg[-g:] *= np.linspace(1, 0, g)
                    enc = lameenc.Encoder(); enc.set_bit_rate(32); enc.set_in_sample_rate(sr); enc.set_channels(1); enc.set_quality(2)
                    open(os.path.join(out, k + ".mp3"), "wb").write(enc.encode(seg.astype(np.int16).tobytes()) + enc.flush())
                    known[k] = t; unvoiced.pop(k, None); used[vi] += 1; mins += len(seg) / sr / 60; done = True; break
            if not done: unvoiced[k] = t
            if n % 200 == 0 or n == len(todo):
                print(f"  {n}/{len(todo)}  {sum(used)} recorded ({mins:.1f} min), {n - sum(used)} unvoiced, {time.time() - t0:.0f}s", flush=True)
        print("recorded with variant:", used)

    keys = sorted(k for k in known if have(k))
    json.dump({k: known[k] for k in keys}, open(os.path.join(out, "texts.json"), "w", encoding="utf8"), ensure_ascii=False, indent=0, sort_keys=True)
    json.dump({k: v for k, v in unvoiced.items() if not have(k)}, open(os.path.join(out, "unvoiced.json"), "w", encoding="utf8"), ensure_ascii=False, indent=0, sort_keys=True)
    json.dump(keys, open(os.path.join(out, "index.json"), "w"), separators=(",", ":"))
    import shutil; shutil.copyfile(os.path.join(HERE, "audio_review.html"), os.path.join(out, "review.html"))
    size = sum(os.path.getsize(os.path.join(out, k + ".mp3")) for k in keys)
    print(f"{len(keys)} files, {size / 1e6:.1f} MB in {out}; {len(texts) - sum(have(k) for k in texts)} phrases left without a recording")


main()
