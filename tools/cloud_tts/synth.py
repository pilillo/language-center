#!/usr/bin/env python3
"""Make one mp3 per phrase with Google Cloud Text-to-Speech. Run it in Google Cloud Shell (python3 only, no installs).

  python3 synth.py --voice el-GR-Wavenet-A            # all phrases -> ./out/<key>.mp3
  python3 synth.py --list                            # show which Greek voices your project offers
  python3 synth.py --limit 20                        # try a few first (do this before the full run)

Already existing files are skipped, so you can stop and run it again. It sends the text in phrases.json
(about 41,000 characters in all) and nothing else. Credentials come from gcloud and never leave Cloud Shell."""
import argparse, json, os, subprocess, sys, time, urllib.request, urllib.error, base64

p = argparse.ArgumentParser()
p.add_argument("--voice", default="el-GR-Wavenet-A")
p.add_argument("--out", default="out")
p.add_argument("--limit", type=int, default=0)
p.add_argument("--list", action="store_true")
p.add_argument("--only", help="comma-separated phrases to try, e.g. \"καλημέρα,ευχαριστώ,αύριο\"; writes to ./try_<voice>/")
p.add_argument("--rate", type=float, default=1.0, help="speaking rate; 0.9 is a little slower")
a = p.parse_args()

def token():
    return subprocess.run(["gcloud", "auth", "print-access-token"], capture_output=True, text=True, check=True).stdout.strip()

def call(url, body=None, tok=None, project=None):
    h = {"Authorization": "Bearer " + tok, "Content-Type": "application/json"}
    if project: h["x-goog-user-project"] = project
    r = urllib.request.Request(url, json.dumps(body).encode() if body else None, h)
    return json.load(urllib.request.urlopen(r, timeout=60))

project = subprocess.run(["gcloud", "config", "get-value", "project"], capture_output=True, text=True).stdout.strip()
tok = token()
if a.list:
    j = call("https://texttospeech.googleapis.com/v1/voices?languageCode=el-GR", tok=tok, project=project)
    for v in j.get("voices", []): print(v["name"], v["ssmlGender"])
    sys.exit(0)

phrases = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "phrases.json"), encoding="utf8"))
if a.only:  # a quick voice comparison: files named after the phrase, in their own folder
    a.out = "try_" + a.voice
    want = [w.strip() for w in a.only.split(",") if w.strip()]
    phrases = {w: w for w in want}
os.makedirs(a.out, exist_ok=True)
todo = [(k, t) for k, t in phrases.items() if not os.path.exists(os.path.join(a.out, k + ".mp3"))]
if a.limit: todo = todo[:a.limit]
print(f"{len(todo)} to do with {a.voice} ({sum(len(t) for _, t in todo)} characters)")
t0 = time.time(); fails = []
for i, (k, t) in enumerate(todo, 1):
    body = {"input": {"text": t}, "voice": {"languageCode": "el-GR", "name": a.voice},
            "audioConfig": {"audioEncoding": "MP3", "speakingRate": a.rate}}
    for attempt in range(5):
        try:
            if time.time() - t0 > 2800: tok = token(); t0 = time.time()
            j = call("https://texttospeech.googleapis.com/v1/text:synthesize", body, tok, project)
            open(os.path.join(a.out, k + ".mp3"), "wb").write(base64.b64decode(j["audioContent"])); break
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:300]
            if e.code in (429, 500, 503): time.sleep(2 ** attempt * 2); continue
            print("FAILED", k, t, e.code, msg); fails.append(k); break
        except Exception as e:
            time.sleep(2 ** attempt)
    else: fails.append(k)
    if i % 100 == 0: print(f"  {i}/{len(todo)}")
    time.sleep(0.15)
print(f"done: {len(todo) - len(fails)} written, {len(fails)} failed")
if fails: json.dump(fails, open("failed.json", "w"))
