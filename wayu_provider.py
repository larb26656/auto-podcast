#!/usr/bin/env python3
"""Line-delimited JSON synthesis service, with one model per worker."""
import base64
import contextlib
import io
import os
import signal
import threading
import time
import json
import sys

MODEL = "wayu-ai/wayu-paxa-tts-edge"
REVISION = "8196688df56a8d08ccfa186505343adff412ab6b"


def guard_parent():
    """Stop an orphaned model if its queue-owning worker dies."""
    parent = int(os.environ.get("WAYU_PARENT_PID", "0"))
    if not parent:
        return
    if sys.platform.startswith("linux"):
        import ctypes
        # Linux delivers SIGKILL even while native model code is running.
        if ctypes.CDLL(None, use_errno=True).prctl(1, signal.SIGKILL, 0, 0, 0) != 0:
            raise OSError(ctypes.get_errno(), "Could not protect the provider process")
        if os.getppid() != parent:
            os._exit(1)
    else:
        def watch():
            while os.getppid() == parent:
                time.sleep(0.1)
            os._exit(1)
        threading.Thread(target=watch, daemon=True).start()


def main():
    guard_parent()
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
                audio = model(
                    request["text"],
                    voice=request["voice"],
                    speed=request["speed"],
                    seed=request["seed"],
                )
                output = io.BytesIO()
                sf.write(output, audio, 24000, format="WAV", subtype="PCM_16")
            result = {"audio": base64.b64encode(output.getvalue()).decode("ascii")}
        except Exception as exc:
            result = {"error": str(exc)}
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
