#!/usr/bin/env python3
"""Places every voice clip (voice/audio/NNN.mp3) on the 10:00 timeline, mixes it with the sound effects already in the video,
lowers the effects slightly while someone is speaking, and writes <video>-final.mp4 next to it.
    python3 voice/assemble.py --video ~/Downloads/stokka-10min-sfx.mp4 [--sfx-gain -3]
Needs: ffmpeg, python3, numpy (pip install numpy). Run from the remotion/ folder (so voice/lines.json is found)."""
import json, os, subprocess, sys, numpy as np, wave
SR = 44100
lines = json.load(open("voice/lines.json")); total = 600.0
video = sys.argv[sys.argv.index("--video") + 1] if "--video" in sys.argv else "out/stokka-10min-sfx.mp4"
final = video.rsplit(".", 1)[0] + "-final.mp4"
os.makedirs("out", exist_ok=True)
sfx_gain = float(sys.argv[sys.argv.index("--sfx-gain") + 1]) if "--sfx-gain" in sys.argv else -3.0
def load(path, atempo=1.0):
    f = "silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=1:stop_threshold=-45dB:stop_duration=0.25"
    if atempo > 1.001: f += f",atempo={atempo:.3f}"
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-af", f, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32)
N = int(SR * (total + 3)); V = np.zeros(N, dtype=np.float32); t = 0.0; missing = []; report = []
for l in lines:
    p = f"voice/audio/{l['id']}.mp3"
    if not os.path.exists(p): missing.append(l["id"]); continue
    x = load(p); d = len(x) / SR
    start = max(l["start"], t); drift = start - l["start"]
    if drift > 0.5 or d > l["slot"] + 0.6:               # running late → speak a little faster (max 1.15x)
        k = min(1.15, max(1.0, d / max(l["slot"] + 0.4, 1.0))); 
        if k > 1.001: x = load(p, k); d = len(x) / SR
    i = int(start * SR); V[i:i + len(x)] += x[: N - i]; t = start + d + 0.12; report.append((l["id"], round(start, 2), round(drift, 2), round(d, 2)))
if missing: print(f"WARNING: {len(missing)} clips missing (e.g. {missing[:5]}). Generate them first.")
late = [r for r in report if r[2] > 1.0]
print(f"placed {len(report)} lines, last ends at {t:.1f}s; lines more than 1s late: {late}")
V /= max(1e-6, np.max(np.abs(V))) / 0.9
with wave.open("out/voice_track.wav", "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(V[: int(SR * total)], -1, 1) * 32767).astype("<i2").tobytes())
flt = (f"[0:a]volume={sfx_gain}dB[s];[1:a]asplit=2[v][vk];[s][vk]sidechaincompress=threshold=0.03:ratio=3:attack=10:release=300[sd];"
       "[v]alimiter=limit=0.9[vv];[sd][vv]amix=inputs=2:normalize=0,acompressor=threshold=0.15:ratio=2.5:attack=5:release=200,alimiter=limit=0.9[a]")
subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", video, "-i", "out/voice_track.wav", "-filter_complex", flt,
    "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-shortest", final], check=True)
print("wrote", final)
