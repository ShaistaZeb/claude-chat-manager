"""Makes the two sounds: a soft rising pair when Claude needs you, one low note when it is done."""
import math, os, struct, wave
RATE = 22050
def note(freq, at, length, total):
    out = [0.0] * int(RATE * total)
    for i in range(int(RATE * length)):
        t = i / RATE
        shape = min(1, t / 0.012) * math.exp(-t * 6 / length)
        s = math.sin(2 * math.pi * freq * t) + 0.25 * math.sin(4 * math.pi * freq * t) + 0.08 * math.sin(6 * math.pi * freq * t)
        k = int(RATE * at) + i
        if k < len(out): out[k] += s * shape
    return out
def save(name, notes, total):
    mix = [sum(v) for v in zip(*(note(*n, total) for n in notes))]
    peak = max(map(abs, mix))
    with wave.open(os.path.join(os.path.dirname(__file__), "../media", name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(v / peak * 0.7 * 32767)) for v in mix))
save("needs-you.wav", [(659.25, 0, 0.5), (987.77, 0.16, 0.8)], 1.0)
save("done.wav", [(523.25, 0, 0.8)], 0.85)
