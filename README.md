# Async dialogue pipeline

This repository contains a TypeScript CLI/core for compiling YAML dialogue, queueing durable local jobs, caching deterministic speech assets, and rendering WAV or MP3. The default provider is deterministic and makes the pipeline testable without downloading model weights; the provider boundary is ready for the pinned Wayu adapter.

## TypeScript CLI

```sh
npm install
npm test
npm run cli -- voices
npm run cli -- compile dialogue.yml --json
npm run cli -- submit dialogue.yml --format mp3 --json
npm run cli -- status JOB_ID --json
npm run cli -- list --json
npm run cli -- readiness --json
```

Jobs and cache are retained in `$WAYU_DATA_DIR` or `~/.wayu-dialogue`. Use `clean --cache` or `clean --jobs` explicitly. Destination files are protected unless `--overwrite` is supplied. The YAML shape is `version: 1`, integer `seed`, `speakers` with `provider`, `voice`, `speed`, and an ordered `script` of `speech` or `silence` entries.

Submission is non-blocking: it snapshots the compiled transcript, enqueues a durable job, and starts a detached worker. Job state, generated assets, playback plan, and output are retained under the data directory and can be inspected from another working directory. The deterministic provider is used by default; set `WAYU_PROVIDER=python` to invoke the existing `render.py` boundary. `compile` returns structured diagnostics (including all detected validation errors), and omitted project seeds are normalized to the effective default seed in the snapshot.

The original Python Wayu renderer remains available below for model-backed experiments.

Render a transcript with Wayu-Paxa-TTS-Edge locally on CPU. `transcript.json` is the source of truth: `schemaVersion: 1`, integer `seed`, named `speakers` with model `voice` and `speed`, and ordered `clips` with unique stable IDs. A speech clip has `speaker` and nonempty `text`; a silence clip has integer `durationMs`. Clips are concatenated in order with no implicit gaps. Speed is restricted to 0.5–2.0 and silence to 0–600000 ms.

## Setup and use

Install [mise](https://mise.jdx.dev/getting-started.html), Git and network access; the first run downloads model weights from Hugging Face. From this directory:

```sh
mise trust
mise install
mise exec -- uv sync --locked --index https://download.pytorch.org/whl/cpu --default-index https://pypi.org/simple
mise exec -- uv run --no-sync python render.py transcript.json -o dialogue.mp3
mise exec -- uv run --no-sync python render.py transcript.json -o dialogue.wav
mise exec -- uv run --no-sync python render.py transcript.json -o dialogue.mp3 --force --no-cache
mise exec -- uv run --no-sync python render.py transcript.json -o ignored.mp3 --validate-only
```

MP3 output is mono 128 kbps; WAV is mono 24 kHz PCM 16-bit. The output extension selects the format. Existing output is not replaced unless `--force`; `--no-cache` bypasses both reading and writing the per-clip cache in `.cache/clips`. Cache keys include transcript content, speaker settings, derived seed, engine and model revision. Change the base seed or stable clip ID to change that clip's deterministic seed; reordering clips alone preserves it. Keep IDs stable across edits. Validation checks structure and values; model voice names are checked when loading the model for synthesis. Model revision is pinned to `8196688df56a8d08ccfa186505343adff412ab6b`, inference code to `07ab898d516649313926f0b843b809a962f993ad`, and dependencies are pinned in `uv.lock`.

The default output is `dialogue.mp3` if `-o` is omitted. TLTK 1.11 declares scikit-learn 1.2, which has no Python 3.12 wheel; this POC overrides it to 1.5.2 and explicitly adds pandas, which TLTK imports but does not declare. This combination is validated by the smoke test, not guaranteed compatible with every TLTK feature.

## Reproducibility and licensing

The per-clip seed reduces random variation, but identical bytes across PyTorch, FFmpeg, platforms, hardware or library versions are not guaranteed. Cache hits reuse the recorded PCM; changing dependencies without clearing the cache can reuse old audio. Cache stores text-derived speech locally and should be treated as potentially sensitive. Model downloads and Python dependencies require network access initially.

Wayu inference code is [Apache-2.0](https://github.com/wayu-research/wayu-tts-inference); [model weights are CC-BY-NC-4.0](https://huggingface.co/wayu-ai/wayu-paxa-tts-edge), requiring attribution and prohibiting commercial use. The model card also states that its acceptable-use terms apply. Review the licenses of dependencies and FFmpeg for the intended distribution. Generated speech should be identified as synthetic when listeners might reasonably be misled.

