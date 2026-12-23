"""Listen on the mic and print WAKE whenever "hey jarvis" is heard.

Run by Jarvis (lib/voice.mjs). Needs openwakeword + sounddevice in the venv.

Env knobs:
  WAKE_THRESHOLD=0.5        detection confidence needed to fire
  WAKE_DEBUG=1             print the live score to stderr (for tuning)
  JARVIS_INPUT_DEVICE=...  mic device index or part of its name
                           (e.g. "MacBook Air Microphone")
"""
import os
import sys
import time

import numpy as np
import sounddevice as sd
from openwakeword.model import Model

SAMPLE_RATE = 16000
CHUNK = 1280        # 80 ms of audio per prediction
THRESHOLD = float(os.environ.get('WAKE_THRESHOLD', 0.5))
DEBUG = os.environ.get('WAKE_DEBUG') == '1'


def pick_device(wanted):
    """Accept a device index or a fragment of the device name."""
    if not wanted:
        return None
    if wanted.isdigit():
        return int(wanted)
    for i, d in enumerate(sd.query_devices()):
        if d['max_input_channels'] > 0 and wanted.lower() in d['name'].lower():
            return i
    return None


device = pick_device(os.environ.get('JARVIS_INPUT_DEVICE'))

# onnx inference (the tflite one needs extra runtime packages)
model = Model(wakeword_models=['hey_jarvis'], inference_framework='onnx')

with sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype='int16',
                    blocksize=CHUNK, device=device) as stream:
    print('READY', flush=True)
    last_print = 0.0
    while True:
        audio, _ = stream.read(CHUNK)
        scores = model.predict(np.squeeze(audio))
        score = scores.get('hey_jarvis', 0)
        if DEBUG and time.time() - last_print > 0.5:
            level = float(np.sqrt(np.mean(np.square(audio.astype(np.float64)))))
            print(f'level {level:6.1f}  score {score:.2f}', file=sys.stderr, flush=True)
            last_print = time.time()
        if score > THRESHOLD:
            print('WAKE', flush=True)
            model.reset()  # avoid re-firing on the same utterance
