#!/usr/bin/env python3
"""Line-delimited JSON synthesis service, with one model per worker."""
import base64
import contextlib
import io
import json
import sys

MODEL = "wayu-ai/wayu-paxa-tts-edge"
REVISION = "8196688df56a8d08ccfa186505343adff412ab6b"


def main():
    model = None
    for line in sys.stdin:
        try:
            request = json.loads(line)
            with contextlib.redirect_stdout(sys.stderr):
                if model is None:
                    import soundfile as sf
                    from huggingface_hub import snapshot_download
                    from wayu_tts import ThaiTTS
                    model = ThaiTTS.from_pretrained(
                        snapshot_download(repo_id=MODEL, revision=REVISION), device="cpu"
                    )
                audio = model(request["text"], voice=request["voice"], speed=request["speed"], seed=request["seed"])
                output = io.BytesIO()
                sf.write(output, audio, 24000, format="WAV", subtype="PCM_16")
            result = {"audio": base64.b64encode(output.getvalue()).decode("ascii")}
        except Exception as exc:
            result = {"error": str(exc)}
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
