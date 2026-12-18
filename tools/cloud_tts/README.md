# Making the Greek audio with Google Cloud Text-to-Speech

Run in **Google Cloud Shell** (console.cloud.google.com, the `>_` button), so your login stays in Google's environment.

1. In your project: APIs & Services → enable **Cloud Text-to-Speech API**. Set a small budget alert (Billing → Budgets).
   Check the current price per million characters of your voice type: our text is about 41,000 characters.
2. In Cloud Shell: "⋮ → Upload" `phrases.json` and `synth.py` (to the home folder).
3. See which Greek voices exist, then compare a few on the words the old voice garbled
   (prefer a `Chirp3-HD` voice if there is one, then `Neural2`, then `Wavenet`, then `Standard`):
   ```
   python3 synth.py --list
   python3 synth.py --voice <name from the list> --only "καλημέρα,ευχαριστώ,αύριο,τσάι,γάλα,Πού μένεις;,Ω"
   ```
   Each voice writes to its own `try_<voice>/` folder. Download and listen.
4. Full run (a few minutes), then zip and download (⋮ → Download):
   ```
   python3 synth.py --voice <the voice you chose>
   zip -rq audio.zip out
   ```
5. Give me `audio.zip` (put it in the project folder). I check every file with Whisper and use only the ones it hears correctly.
