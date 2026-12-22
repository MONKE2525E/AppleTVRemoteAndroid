#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy"]
# ///
"""Reports how far apart three recorded speakers play.

measure.py recording.wav [--each]

The recording has six channels, two for each speaker. Each half second is lined
up against speaker 1 by cross-correlation, to a fraction of a sample. Positive
means later than speaker 1.
"""
import sys
import wave

import numpy as np

path = sys.argv[1]
with wave.open(path) as f:
    rate, channels = f.getframerate(), f.getnchannels()
    data = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").reshape(-1, channels)
speakers = [data[:, i * 2].astype(float) for i in range(channels // 2)]
window, reach = rate // 2, rate // 4


def lag(a, b):
    """How many samples b is behind a, and how sure that is (1 is a perfect match)."""
    n = 1 << (2 * window).bit_length()
    c = np.fft.irfft(np.conj(np.fft.rfft(a, n)) * np.fft.rfft(b, n), n)
    c = np.concatenate([c[-reach:], c[: reach + 1]])
    i = int(np.argmax(c))
    fraction = 0.0
    if 0 < i < len(c) - 1:
        left, peak, right = c[i - 1], c[i], c[i + 1]
        bottom = left - 2 * peak + right
        fraction = 0.5 * (left - right) / bottom if bottom else 0.0
    return i - reach + fraction, c[i] / np.sqrt((a @ a) * (b @ b))


offsets = [[] for _ in speakers]
for start in range(0, len(data) - window, window):
    parts = [s[start : start + window] for s in speakers]
    playing = [np.sqrt(np.mean(p**2)) > 100 for p in parts]
    row = []
    for i in range(1, len(speakers)):
        if playing[0] and playing[i]:
            samples, sure = lag(parts[0], parts[i])
            if sure > 0.5:
                offsets[i].append(samples / rate * 1000)
                row.append(f"{samples / rate * 1000:+.3f} ms")
                continue
            row.append("unclear")
        else:
            row.append("silent" if not playing[i] else "-")
    if "--each" in sys.argv:
        print(f"{start / rate:6.1f}s  speaker 1 {'on ' if playing[0] else 'off'}  " + "  ".join(f"{i + 2}: {r}" for i, r in enumerate(row)))

for i, values in enumerate(offsets[1:], start=2):
    if not values:
        print(f"speaker {i}: nothing to compare")
        continue
    v = np.array(values)
    print(
        f"speaker {i} vs 1: median {np.median(v):+.3f} ms, 95% within {np.percentile(np.abs(v), 95):.3f} ms, "
        f"worst {np.abs(v).max():.3f} ms, {len(v)} half-second windows"
    )
pair = [abs(a - b) for a, b in zip(offsets[1], offsets[2])] if len(offsets) > 2 else []
if pair and len(offsets[1]) == len(offsets[2]):
    spread = np.array([max(a, b, 0) - min(a, b, 0) for a, b in zip(offsets[1], offsets[2])])
    print(f"all three: median spread {np.median(spread):.3f} ms, 95% within {np.percentile(spread, 95):.3f} ms, worst {spread.max():.3f} ms")
