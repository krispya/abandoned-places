# Makes the station announcements heard once the place has begun to forget.
#
#   python announcements.py <voice.onnx> <folder>
#
# The voice is Piper's en_US-ljspeech-medium, which was trained from scratch on the LJ Speech
# recordings. Both are in the public domain. Needs piper-tts, numpy and ffmpeg.
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

voice, out = sys.argv[1], Path(sys.argv[2])
RATE = 22050
rng = np.random.default_rng(4)

# What is said, with silences in seconds. Each time there is less of it.
LINES = {
    'arriving': ['Now arriving, at.', 0.35, 'West Dublin.', 0.3, 'Pleasanton.'],
    'pleasanton': ['West Dublin.', 0.9, 'Pleasanton.', 1.4, 'West Dublin.'],
    'unfinished': ['Now arriving, at.', 2.6, 'Now arriving, at.'],
}


def say(text):
    path = '/tmp/announcement.wav'
    subprocess.run(
        [sys.executable, '-m', 'piper', '-m', voice, '-f', path, '--length-scale', '1.12'],
        input=text.encode(), check=True, capture_output=True,
    )
    with wave.open(path) as file:
        assert file.getframerate() == RATE
        return np.frombuffer(file.readframes(file.getnframes()), np.int16) / 32768


def band(x, low, high):
    spectrum = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    spectrum *= 1 / np.sqrt(1 + (low / np.maximum(f, 1)) ** 6) / np.sqrt(1 + (f / high) ** 6)
    return np.fft.irfft(spectrum, len(x))


def chime():
    t = np.arange(int(1.5 * RATE)) / RATE
    x = np.zeros_like(t)
    for start, f in ((0, 587.3), (0.42, 466.2)):
        s = np.maximum(t - start, 0)
        for partial, level in ((1, 1), (2, 0.24), (3.01, 0.1)):
            x += (t >= start) * level * np.sin(2 * np.pi * f * partial * s) * np.exp(-s * 4.2) * np.minimum(s * 90, 1)
    return 0.3 * x


def train(seconds):
    t = np.arange(int(seconds * RATE)) / RATE
    swell = np.exp(-(((t - 0.62 * seconds) / (0.2 * seconds)) ** 2))
    rumble = band(rng.standard_normal(len(t)), 28, 170)
    rail = band(rng.standard_normal(len(t)), 700, 1500) * (0.6 + 0.4 * np.sin(2 * np.pi * 1.7 * t))
    return swell * (rumble / rumble.std() * 0.05 + rail / rail.std() * 0.005)


def room(x, tail):
    n = int(tail * RATE)
    t = np.arange(n) / RATE
    late = band(rng.standard_normal(n), 120, 1500) * np.exp(-t * 6.9 / tail) * np.minimum(t * 14, 1)
    late /= np.sqrt((late**2).sum())
    impulse = 0.95 * late
    # The same voice from the next speakers down the platform.
    for delay, level in ((0.0, 0.5), (0.093, 0.42), (0.211, 0.31), (0.347, 0.2), (0.52, 0.12)):
        impulse[int(delay * RATE)] += level
    size = len(x) + n
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(impulse, size), size)


for name, parts in LINES.items():
    pieces = [chime(), np.zeros(int(0.25 * RATE))]
    for part in parts:
        pieces.append(np.zeros(int(part * RATE)) if isinstance(part, float) else say(part))
    dry = np.concatenate(pieces)
    horn = band(np.tanh(3.2 * band(dry, 380, 2600)) / 2.2, 320, 2900)
    wet = room(horn, 4.6)
    wet = band(wet / np.abs(wet).max(), 60, 2100)
    mixed = 0.75 * wet + train(len(wet) / RATE)
    mixed *= np.minimum(1, (len(mixed) - np.arange(len(mixed))) / (0.8 * RATE))
    mixed *= 0.8 / np.abs(mixed).max()
    raw = (mixed * 32767).astype(np.int16).tobytes()
    subprocess.run(
        ['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-',
         '-b:a', '56k', str(out / f'{name}.mp3')],
        input=raw, check=True,
    )
    print(name, round(len(mixed) / RATE, 1), 's')
