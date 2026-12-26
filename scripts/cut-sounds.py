"""Cut the Erika 5 recording into the sample bank used by lib/sound.ts.

usage: python cut-sounds.py WWS_Typewriter.ogg   (needs ffmpeg, numpy, scipy)
Source: https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg (CC BY 4.0)
"""
import json, subprocess, sys
import numpy as np
from scipy.signal import butter, sosfiltfilt

SR = 44100
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", sys.argv[1], "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, np.float32).astype(np.float64)
x = sosfiltfilt(butter(2, 55, "highpass", fs=SR, output="sos"), x)

DOWN = [1.405, 1.730, 3.285, 4.885, 5.260, 6.690, 7.075, 7.870, 8.240, 8.805, 10.705, 11.130, 12.380, 12.730,
        13.250, 13.595, 14.025, 15.540, 16.395, 16.775, 17.265, 17.910]
UP = [0.685, 1.560, 1.885, 3.450, 5.015, 5.395, 7.260, 8.025, 8.410, 8.960, 10.885, 12.555, 12.900, 13.440, 13.775,
      15.675, 16.575, 16.965, 17.430, 18.110]
SPACE = [2.390, 6.310, 9.300, 11.990, 15.915]
SPACE_UP = [2.530, 6.480, 9.435, 12.150, 16.035]
onsets = sorted(DOWN + UP + SPACE + SPACE_UP + [18.445])


def onset(t):
    """Sample just before the transient nearest t."""
    a = int((t - 0.012) * SR)
    seg = np.abs(x[a:a + int(0.035 * SR)])
    return a + int(np.argmax(seg > 0.18 * seg.max())) - int(0.0015 * SR)


def cut(t, most, loud):
    a = onset(t)
    after = [o for o in onsets if o > t + 0.03]
    end = min(a + int(most * SR), onset(after[0]) - int(0.004 * SR) if after else len(x))
    s = x[a:end].copy()
    fade = int(len(s) * 0.55)
    s[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    s[:40] *= np.linspace(0, 1, 40)
    body = s[: int(0.05 * SR)]
    return s * loud / np.sqrt(np.mean(body ** 2))


def bell():
    # The bell alone: only its own two partials, so the key struck with it is left out.
    s = x[int(18.43 * SR): int(19.15 * SR)]
    spec = np.abs(np.fft.rfft(s[4000:20000] * np.hanning(16000)))
    f = np.fft.rfftfreq(16000, 1 / SR)
    out = np.zeros_like(s)
    for lo, hi in ((2500, 4000), (6000, 7500)):
        band = (f > lo) & (f < hi)
        p = f[band][spec[band].argmax()]
        print("bell partial", round(p))
        out += sosfiltfilt(butter(2, [p - 90, p + 90], "bandpass", fs=SR, output="sos"), s)
    out[-8000:] *= np.linspace(1, 0, 8000) ** 2
    out[:200] *= np.linspace(0, 1, 200)
    return out * 0.6 / np.abs(out).max()


def piece(a, b, peak, fade_in=0.004, fade_out=0.05):
    s = x[int(a * SR): int(b * SR)].copy()
    i, o = int(fade_in * SR), int(fade_out * SR)
    s[:i] *= np.linspace(0, 1, i)
    s[-o:] *= np.linspace(1, 0, o) ** 2
    return s * peak / np.abs(s).max()


bank = {
    "down": [cut(t, 0.16, 0.08) for t in DOWN],
    "up": [cut(t, 0.13, 0.10) for t in UP],
    "space": [cut(t, 0.13, 0.10) for t in SPACE],
    "spaceUp": [cut(t, 0.12, 0.10) for t in SPACE_UP],
    "bell": [bell()],
    "slide": [piece(20.50, 21.20, 0.6, 0.02, 0.06)],
    "stop": [cut(21.545, 0.22, 0.10)],
}
gap = np.zeros(int(0.02 * SR))
chunks, table, at = [], {}, 0
for name, clips in bank.items():
    table[name] = []
    for c in clips:
        c = np.clip(c, -0.99, 0.99)
        table[name].append([round(at / SR, 5), round(len(c) / SR, 5)])
        chunks += [c, gap]
        at += len(c) + len(gap)
        print(name, f"{len(c)/SR*1000:.0f}ms peak {np.abs(c).max():.2f}")
pcm = (np.concatenate(chunks) * 32767).astype("<i2").tobytes()
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
                "-compression_level", "12", "public/sounds/erika-5.flac"], input=pcm, check=True)
with open("lib/samples.ts", "w") as f:
    f.write("// Written by scripts/cut-sounds.py: [start, length] in seconds within /sounds/erika-5.flac\n")
    f.write("export const SAMPLES: Record<string, [number, number][]> = " + json.dumps(table) + ";\n")
print("total", at / SR)
