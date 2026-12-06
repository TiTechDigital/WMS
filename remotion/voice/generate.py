#!/usr/bin/env python3
"""Generates one ElevenLabs voice clip per script line → voice/audio/001.mp3 …
Run on YOUR computer (your API key never goes into the repo):
    export ELEVENLABS_API_KEY=...        # from elevenlabs.io → Profile → API keys
    export ELEVENLABS_VOICE_ID=...       # the voice you chose (Voices → copy ID)
    python3 voice/generate.py            # skips clips that already exist; re-run safely
Optional: ELEVENLABS_MODEL (default eleven_multilingual_v2), --only 007 to redo one line.
"""
import json, os, sys, time, urllib.request
key, voice = os.environ.get("ELEVENLABS_API_KEY"), os.environ.get("ELEVENLABS_VOICE_ID")
if not key or not voice: sys.exit("Set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID first.")
model = os.environ.get("ELEVENLABS_MODEL", "eleven_multilingual_v2")
here = os.path.dirname(os.path.abspath(__file__))
lines = json.load(open(f"{here}/lines.json"))
only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
os.makedirs(f"{here}/audio", exist_ok=True)
for i, l in enumerate(lines):
    out = f"{here}/audio/{l['id']}.mp3"
    if (only and l["id"] != only) or (not only and os.path.exists(out)): continue
    body = {"text": l["text"], "model_id": model,
            "previous_text": lines[i - 1]["text"] if i else "", "next_text": lines[i + 1]["text"] if i + 1 < len(lines) else "",
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.75, "style": 0.15, "use_speaker_boost": True}}
    req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128",
        data=json.dumps(body).encode(), headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    for attempt in range(3):
        try:
            open(out, "wb").write(urllib.request.urlopen(req, timeout=90).read()); print("ok", l["id"], l["text"][:50]); break
        except Exception as e:
            print("retry", l["id"], e); time.sleep(2 + attempt * 3)
    else: sys.exit(f"failed on line {l['id']}")
print("done")
