# Synthesizes every sound (no downloads), places them on the timeline, adds a soft music bed, writes out/sfx_mix.wav
import json, numpy as np, wave, random, sys
SR = 44100
rng = np.random.default_rng(7); random.seed(7)
def env(n, a=0.002, d=0.05, shape=4.0):
    t = np.arange(n) / SR
    e = np.exp(-t * shape / max(d, 1e-4))
    att = np.minimum(1, t / max(a, 1e-4))
    return e * att
def lp(x, fc):  # one-pole low-pass
    a = np.exp(-2 * np.pi * fc / SR); y = np.empty_like(x); s = 0.0
    for i, v in enumerate(x): s = (1 - a) * v + a * s; y[i] = s
    return y
def sine(f, n, ph=0.0): return np.sin(2 * np.pi * f * np.arange(n) / SR + ph)
def noise(n): return rng.standard_normal(n)

def s_click(pitch=1.0):
    n = int(SR * 0.05); nz = noise(n) * env(n, 0.0003, 0.004, 5) * 0.5
    tone = sine(1700 * pitch, n) * env(n, 0.0005, 0.02, 5) * 0.6 + sine(900 * pitch, n) * env(n, 0.0005, 0.03, 5) * 0.4
    return (nz + tone) * 0.55
def s_key(pitch=1.0):
    n = int(SR * 0.04); nz = noise(n) * env(n, 0.0002, 0.003, 5) * 0.35
    tone = sine(1150 * pitch, n) * env(n, 0.0004, 0.014, 5)
    return (nz + tone) * 0.40
def s_swipe():
    n = int(SR * 0.28); x = lp(noise(n), 3500) * np.sin(np.linspace(0, np.pi, n)) ** 2
    return x * 0.10
def s_pop(k):
    f0 = 520 * (2 ** ((k % 8) * 2 / 12))   # rising whole-tone steps, resets each chapter
    n = int(SR * 0.28); t = np.arange(n) / SR
    sweep = np.sin(2 * np.pi * (f0 * t + 0.5 * (f0 * 0.6) * t * t * 8))
    b = sine(f0 * 2, n) * 0.35
    return (sweep * 0.7 + b) * env(n, 0.002, 0.12, 4) * 0.34
def bell(f, dur, amp, partials=((1, 1.0), (2.76, 0.35), (5.4, 0.12))):
    n = int(SR * dur); x = np.zeros(n)
    for m, a in partials: x += sine(f * m, n) * a
    return x * env(n, 0.002, dur * 0.55, 4.5) * amp
def s_ding():
    out = np.zeros(int(SR * 1.6))
    for i, f in enumerate((784, 1175, 1568)):  # G5, D6, G6: bright, happy, finished
        b = bell(f, 1.3, 0.34 / (1 + 0.25 * i)); o = int(SR * 0.07 * i); out[o:o + len(b)] += b
    return out
def s_beep():
    n = int(SR * 0.13); x = np.sign(sine(2650, n)) * 0.25 + sine(2650, n) * 0.55
    return x * env(n, 0.001, 0.2, 0.9) * np.minimum(1, (n - np.arange(n)) / (SR * 0.01)) * 0.5
def s_whoosh(dur=0.7, f0=300, f1=7000, amp=0.5):
    n = int(SR * dur); x = noise(n); y = np.empty(n); s1 = 0.0; s2 = 0.0
    for i in range(n):
        fc = f0 * (f1 / f0) ** (i / n); a = np.exp(-2 * np.pi * fc / SR)
        s1 = (1 - a) * x[i] + a * s1; s2 = (1 - a) * s1 + a * s2; y[i] = s2
    e = np.sin(np.linspace(0, np.pi, n)) ** 1.5
    return y / (np.max(np.abs(y)) + 1e-9) * e * amp
def s_chapter():
    n = int(SR * 0.9); w = s_whoosh(0.7, 250, 6500, 0.45)
    sub = sine(62, n) * env(n, 0.004, 0.35, 5) * 0.55 + sine(124, n) * env(n, 0.004, 0.2, 5) * 0.2
    out = np.zeros(n); out[:len(w)] += w; out += sub; return out * 0.7
def s_banner(): return s_whoosh(0.45, 600, 4500, 0.22)
def s_riser():
    n = int(SR * 5.2); t = np.arange(n) / SR; ramp = (t / t[-1]) ** 2.2
    x = lp(noise(n), 4000) * ramp * 0.18 + sine(110 * 2 ** (t / t[-1] * 2), n) * ramp * 0.12
    hit = int(SR * 0.9); out = np.zeros(n + hit); out[:n] = x
    imp = sine(55, hit) * env(hit, 0.002, 0.6, 5) * 0.6 + lp(noise(hit), 1500) * env(hit, 0.001, 0.25, 5) * 0.5
    out[n:n + hit] += imp; return out * 0.8
def s_shimmer():
    out = np.zeros(int(SR * 3.2))
    for i, f in enumerate((523, 659, 784, 1047, 1319, 1568, 2093)):
        b = bell(f, 1.6, 0.16, ((1, 1), (2, 0.25))); o = int(SR * 0.09 * i); out[o:o + len(b)] += b
    return out
def s_close():
    out = np.zeros(int(SR * 7))
    for i, f in enumerate((262, 330, 392, 523, 659, 784)):
        b = bell(f, 4.5, 0.2, ((1, 1), (2, 0.4), (3, 0.15))); o = int(SR * 0.12 * i); out[o:o + len(b)] += b
    sub = sine(65, len(out)) * np.exp(-np.arange(len(out)) / SR / 2.2) * 0.35; return out + sub

ev = json.load(open('out/events.json')); total = ev['total']
N = int(SR * (total + 8)); L = np.zeros(N); R = np.zeros(N)
def place(x, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i < 0 or i >= N: return
    x = x[: N - i]; gl = gain * (1 - max(0, pan)); gr = gain * (1 + min(0, pan))
    L[i:i + len(x)] += x * gl; R[i:i + len(x)] += x * gr
cache = {}
for e in ev['events']:
    ty, t = e['type'], e['t']
    if ty == 'click': place(s_click(random.uniform(0.94, 1.08)), t, 1.0, random.uniform(-.15, .15))
    elif ty == 'key': place(s_key(random.uniform(0.9, 1.15)), t, 0.9, random.uniform(-.08, .08))
    elif ty == 'swipe': place(cache.setdefault('sw', s_swipe()), t, 1.0)
    elif ty == 'pop': place(s_pop(e.get('n', 0)), t, 1.0)
    elif ty == 'ding': place(cache.setdefault('d', s_ding()), t, 0.95)
    elif ty == 'beep': place(cache.setdefault('b', s_beep()), t, 1.0)
    elif ty == 'chapter': place(cache.setdefault('c', s_chapter()), t, 0.9)
    elif ty == 'banner': place(cache.setdefault('bn', s_banner()), t, 0.8)
    elif ty == 'riser': place(cache.setdefault('r', s_riser()), t, 0.8)
    elif ty == 'shimmer': place(cache.setdefault('s', s_shimmer()), t, 0.9)
    elif ty == 'close': place(cache.setdefault('cl', s_close()), t, 0.9)

# ── music bed: warm pad + gentle plucks. A minor pentatonic feel, slow, 8s per chord ──
def note(m): return 440 * 2 ** ((m - 69) / 12)
chords = [(45, 57, 60, 64), (41, 53, 57, 60), (48, 55, 60, 64), (43, 55, 59, 62)]  # Am F C G
M = np.zeros(N); step = 8.0; nchunk = int((total + 4) / step) + 1
for ci in range(nchunk):
    ch = chords[ci % 4]; n = int(SR * (step + 3)); t = np.arange(n) / SR
    pad = np.zeros(n)
    for m in ch:
        for det in (-0.12, 0.0, 0.12):
            f = note(m) * 2 ** (det / 12)
            pad += sum(np.sin(2 * np.pi * f * h * t + det) / h for h in (1, 2, 3, 4)) * 0.5
    pad = lp(pad, 900) * np.minimum(1, t / 3.0) * np.minimum(1, (t[-1] - t) / 3.0) * (0.85 + 0.15 * np.sin(2 * np.pi * 0.12 * t))
    i = int(ci * step * SR); seg = pad[: N - i]; M[i:i + len(seg)] += seg
    # sparse plucks
    for k in range(4):
        m = ch[(k * 2) % 4] + 12 + (12 if k % 2 else 0); b = bell(note(m), 1.8, 0.5, ((1, 1), (2, 0.2)))
        o = int((ci * step + 1.0 + k * 1.9) * SR)
        if o < N: seg = b[: N - o]; M[o:o + len(seg)] += seg * 0.35
M /= (np.max(np.abs(M)) + 1e-9)
fade = np.minimum(1, np.arange(N) / (SR * 2.0)); tail = np.clip((total + 3 - np.arange(N) / SR) / 3.0, 0, 1)
bed = M * fade * tail * 0.0135
# duck the bed lightly under chapter hits and the closing chime
duck = np.ones(N)
for e in ev['events']:
    if e['type'] in ('chapter', 'riser', 'close', 'shimmer'):
        a, b = int(e['t'] * SR), int((e['t'] + 1.2) * SR); duck[a:b] = np.minimum(duck[a:b], 0.55)
bed *= lp(duck, 4)
L += bed; R += bed * 0.98
peak = max(np.max(np.abs(L)), np.max(np.abs(R))); g = 0.89 / peak
print('peak before norm', round(float(peak), 3), 'gain', round(float(g), 3))
L *= g; R *= g
n = int(SR * total); st = np.stack([L[:n], R[:n]], 1)
with wave.open('out/sfx_mix.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(st, -1, 1) * 32767).astype('<i2').tobytes())
print('written', n / SR, 's')
