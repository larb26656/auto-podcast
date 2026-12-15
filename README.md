# Async dialogue pipeline

Compile YAML dialogue, generate local Thai speech with Wayu, and export a WAV or MP3. Jobs and clips are retained in `$WAYU_DATA_DIR` or `~/.wayu-dialogue`.

## Setup

Node.js 24 or newer, Python 3.12, FFmpeg and uv are required. Install dependencies and build:

```sh
npm ci
uv sync --locked --index https://download.pytorch.org/whl/cpu --default-index https://pypi.org/simple
npm test
```

The first Wayu synthesis downloads model weights. `WAYU_PYTHON` can point to another Python interpreter with the locked dependencies. `readiness` checks imports and FFmpeg.

```yaml
version: 1
speakers:
  host: {provider: wayu, voice: m_young_clear, speed: 1}
script:
  - {type: speech, id: greeting, speaker: host, text: สวัสดีครับ}
  - {type: silence, id: pause, durationMs: 250}
```

```sh
node dist/cli.js voices --json
node dist/cli.js compile dialogue.yml --json
node dist/cli.js submit dialogue.yml --format mp3 --output dialogue.mp3 --json
node dist/cli.js status JOB_ID --json
node dist/cli.js cancel JOB_ID --json
node dist/cli.js list --json
node dist/cli.js cache --json
node dist/cli.js clean --cache --json
node dist/cli.js clean --jobs --json
```

Submission snapshots the script and starts a detached worker. `--overwrite` permits replacing an existing destination. The `generate` command stops after synthesis; `render` accepts a compiled snapshot and a JSON mapping of clip IDs to the matching cached WAV paths reported by generation via `--assets`. These stage interfaces are provisional. Set `WAYU_SMOKE=1` when running the tests to exercise real model synthesis and compare the voice catalogue with the pinned model revision.

The model weights are [CC-BY-NC-4.0](https://huggingface.co/wayu-ai/wayu-paxa-tts-edge), requiring attribution and prohibiting commercial use. The inference code is Apache-2.0. Seeds reduce variation but do not guarantee identical output across environments. Cache files contain generated speech and should be treated as potentially sensitive.
