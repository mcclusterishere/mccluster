"""Speak a batch of lines with Kokoro (open-weight TTS, runs on CPU via ONNX).

Usage: python kokoro_tts.py --model kokoro-v1.0.int8.onnx --voices voices-v1.0.bin --jobs jobs.json

jobs.json is a list of {"text": ..., "voice": "af_heart", "speed": 1.0, "lang": "en-us", "out": "path.wav"}.
The model loads once for the whole batch. Prints one JSON line per finished job.
Needs: pip install kokoro-onnx soundfile
"""
import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--jobs", required=True)
    args = parser.parse_args()

    try:
        from kokoro_onnx import Kokoro
        import soundfile as sf
    except ImportError as error:
        print(json.dumps({"event": "kokoro_missing", "error": str(error)}), flush=True)
        return 3

    with open(args.jobs, "r", encoding="utf-8") as handle:
        jobs = json.load(handle)

    kokoro = Kokoro(args.model, args.voices)
    voices = set(kokoro.get_voices()) if hasattr(kokoro, "get_voices") else None
    failed = 0
    for job in jobs:
        voice = job.get("voice") or "af_heart"
        if voices is not None and voice not in voices:
            voice = "af_heart"
        try:
            samples, rate = kokoro.create(
                job["text"], voice=voice, speed=float(job.get("speed", 1.0)), lang=job.get("lang", "en-us")
            )
            sf.write(job["out"], samples, rate)
            print(json.dumps({"event": "line_done", "out": job["out"], "voice": voice, "seconds": len(samples) / rate}), flush=True)
        except Exception as error:  # keep going; the caller falls back per line
            failed += 1
            print(json.dumps({"event": "line_failed", "out": job["out"], "error": str(error)}), flush=True)
    return 0 if failed == 0 else 2


if __name__ == "__main__":
    sys.exit(main())
