#!/usr/bin/env python3
"""Places every voice clip (voice/audio/NNN.mp3) on the 10:00 timeline, mixes it with the sound effects,
lowers the effects slightly while someone is speaking, and writes out/stokka-10min-final.mp4.
    python3 voice/assemble.py [--sfx-gain -3]      # dB for effects under the voice (default -3)
Needs: ffmpeg, numpy. Run from the remotion/ folder after out/stokka-10min.mp4 and out/sfx_mix.wav exist."""
import json, os, subprocess, sys, numpy as np, wave
SR = 44100
lines = json.load(open("voice/lines.json")); total = 600.0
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
subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", "out/sfx_mix.wav", "-i", "out/voice_track.wav", "-i", "out/stokka-10min.mp4", "-filter_complex", flt,
    "-map", "2:v", "-map", "[a]", "-c:v", "copy", "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-shortest", "out/stokka-10min-final.mp4"], check=True)
print("wrote out/stokka-10min-final.mp4")
