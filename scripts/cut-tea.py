"""Cut the tea recordings into public/sounds/tea.flac, used by lib/sound.ts.

usage: python cut-tea.py FOLDER   (macOS afconvert, numpy, scipy; run from the repository root)
FOLDER holds these Freesound files, all CC0, named by their number:
  641192.mp3, 613616.mp3  "Drinking Tea" by RyanKingArt
  320139.mp3              "Drink Sip and Swallow" by OwlStorm
"""
import json, os, subprocess, sys, tempfile, wave
import numpy as np
from scipy.signal import butter, sosfiltfilt

SR = 44100
tmp = tempfile.mkdtemp()


def load(name):
    out = f"{tmp}/{name}.wav"
    subprocess.run(["afconvert", "-f", "WAVE", "-d", f"LEI16@{SR}", "-c", "1", f"{sys.argv[1]}/{name}.mp3", out], check=True)
    with wave.open(out) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2") / 32768
    return sosfiltfilt(butter(2, 70, "highpass", fs=SR, output="sos"), x)


def loudness(s):
    """Level of the busiest 100 ms."""
    n = int(0.1 * SR)
    return np.sqrt(np.convolve(s ** 2, np.ones(n) / n, "valid").max())


def cut(x, a, b, level, fade_in, fade_out):
    s = x[int(a * SR): int(b * SR)].copy()
    i, o = int(fade_in * SR), int(fade_out * SR)
    s[:i] *= np.sin(np.linspace(0, np.pi / 2, i)) ** 2
    s[-o:] *= np.cos(np.linspace(0, np.pi / 2, o)) ** 2
    s *= level / loudness(s)
    return np.tanh(s / 0.7) * 0.7


five, one, owl = load("641192"), load("613616"), load("320139")
bank = {
    # The end of each slurp, where the tea actually comes: the long breath before it is left out.
    "sip": [cut(five, a, b, 0.07, 0.18, 0.05) for a, b in ((0.80, 1.64), (3.84, 4.68), (6.58, 7.42), (9.74, 10.58), (12.56, 13.38))],
    "swallow": [cut(one, 2.46, 2.92, 0.075, 0.02, 0.08), cut(five, 1.97, 2.52, 0.075, 0.02, 0.08),
                cut(five, 10.96, 11.42, 0.075, 0.02, 0.08), cut(owl, 0.94, 1.36, 0.075, 0.02, 0.08)],
}
gap = np.zeros(int(0.03 * SR))
chunks, table, at = [], {}, 0
for name, clips in bank.items():
    table[name] = []
    for c in clips:
        table[name].append([round(at / SR, 5), round(len(c) / SR, 5)])
        chunks += [c, gap]
        at += len(c) + len(gap)
        print(name, f"{len(c) / SR * 1000:.0f}ms peak {np.abs(c).max():.2f}")
with wave.open(f"{tmp}/tea.wav", "wb") as w:
    w.setparams((1, 2, SR, 0, "NONE", ""))
    w.writeframes((np.concatenate(chunks) * 32767).astype("<i2").tobytes())
subprocess.run(["afconvert", "-f", "flac", "-d", "flac", f"{tmp}/tea.wav", "public/sounds/tea.flac"], check=True)
with open("lib/tea-samples.ts", "w") as f:
    f.write("// Written by scripts/cut-tea.py: [start, length] in seconds within /sounds/tea.flac\n")
    f.write("export const TEA_SAMPLES: Record<string, [number, number][]> = " + json.dumps(table) + ";\n")
