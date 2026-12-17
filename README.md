# Auto Podcast

<p align="center">
  <img src="docs/images/auto-podcast-robot.png" alt="Auto Podcast pixel art robot wearing headphones beside a microphone" width="400">
</p>

Turn a YAML dialogue into a podcast with the `auto-podcast` CLI. Choose speakers, write their lines, and generate a WAV or MP3 file. The CLI can be used directly or by an AI agent.

- **Wayu**: local Thai speech synthesis.
- **Paxa Flash v2**: cloud speech synthesis (API key required; usage may incur charges).
- Mix providers in one script, add pauses, and reuse cached speech clips when possible.

## 1. Install

You need Node.js 24+, Python 3.12, [uv](https://docs.astral.sh/uv/), Git, and FFmpeg on your PATH. MP3 export requires FFmpeg with `libmp3lame`.

From the repository directory:

```sh
npm ci
uv sync --locked --index https://download.pytorch.org/whl/cpu --default-index https://pypi.org/simple
npm run build
npm link
auto-podcast readiness --json
```

Readiness checks dependencies; it does not generate audio.

`npm link` makes the command available on your PATH, but it still uses this checkout and its `.venv`. Keep them in place and run `npm run build` after changing the source.

## 2. Write a dialogue

Create `dialogue.yml`:

```yaml
version: 1
speakers:
  host:
    provider: wayu
    voice: m_young_clear
    speed: 1.0
  guest:
    provider: wayu
    voice: f_young_warm
    speed: 0.9
script:
  - type: speech
    id: greeting
    speaker: host
    text: "สวัสดีครับ ยินดีต้อนรับสู่รายการ"
  - type: silence
    id: pause
    durationMs: 500
  - type: speech
    id: reply
    speaker: guest
    text: "สวัสดีค่ะ ยินดีที่ได้มาพูดคุยกัน"
```

Each entry needs a unique `id`. Speech entries refer to a speaker; silence entries specify a duration in milliseconds. Speaker speed ranges from `0.5` to `2` (normal is `1`); silence can be `0`–`600000` ms.

See [Providers](#providers) for available voices and provider setup.

## 3. Generate audio

```sh
auto-podcast compile dialogue.yml --json
auto-podcast submit dialogue.yml --format mp3 --output dialogue.mp3 --json
```

`compile` validates the script. `submit` starts a background job and returns a `jobId`; the audio is not ready yet. Check the job using that ID:

```sh
auto-podcast status JOB_ID --json
```

When the status is `completed`, the requested file is available as `dialogue.mp3`. Status also reports the job's stored output path. If the job fails, inspect its error and stage. Relative paths are resolved from the directory where you run the command.

Use `--overwrite` to replace an existing destination. Without export settings or CLI options, the format defaults to WAV and the output stays in the job directory.

## Providers

List available providers and check their readiness:

```sh
auto-podcast providers --json
auto-podcast readiness --json
```

Choose a provider and one of its voices for each speaker. You can use Wayu and Paxa in the same dialogue.

### Wayu

Wayu generates Thai speech locally. It does not need an API key. The first synthesis downloads the model weights, so it needs an internet connection.

```sh
auto-podcast providers wayu --json
```

```yaml
provider: wayu
voice: m_young_clear
speed: 1.0
```

By default, Wayu uses `.venv/bin/python` in the repository. Set `WAYU_PYTHON` to use another Python 3.12 environment with the locked dependencies. See [License](#license) for restrictions on the Wayu model weights.

### Paxa Flash v2

Paxa generates speech through a cloud API. An API key is required and usage may incur charges.

Create `~/.config/auto-podcast/credentials.json`:

```json
{"paxa":{"apiKey":"YOUR_API_KEY"}}
```

Keep the key out of version control and restrict access, for example with `chmod 600 ~/.config/auto-podcast/credentials.json`.

List voices with `auto-podcast providers paxa --json`, then choose a listed voice for the speaker:

```yaml
provider: paxa
voice: khanomkrok
speed: 1.0
```

Text and voice settings are sent to Paxa; see its [API documentation](https://paxalabs.com/docs/api/text-to-speech) for service and billing details.

## Useful commands

```sh
auto-podcast --help
auto-podcast <command> --help
auto-podcast list --json
auto-podcast cancel JOB_ID --json
auto-podcast cache --json
auto-podcast clean --cache --json
auto-podcast clean --jobs --json
```

Jobs run one at a time. Cancellation is checked between clips. If a worker stops, run `auto-podcast worker` to process queued or interrupted jobs. Cleaning is refused while a worker is active; cleaning jobs also removes their stored output files.

Jobs and cached clips are stored in `~/.auto-podcast`, or the directory set by `AUTO_PODCAST_DATA_DIR`. They may contain dialogue and audio. Cached clips can be reused across runs. An optional top-level integer `seed` (default `0`) and per-speech seed help reduce Wayu variation but do not guarantee identical audio across environments. Paxa does not use the seed.

You can also put export settings in the YAML:

```yaml
seed: 42
export:
  format: mp3
  destination: dialogue.mp3
  overwrite: false
```

CLI `--format` and `--output` override YAML settings; `--overwrite` enables replacement.

## Use with an AI agent

Install the [generate-podcast skill](skills/generate-podcast/SKILL.md) in one of two ways:

**With [Skills CLI](https://skills.sh/):**

```sh
npx skills add larb26656/auto-podcast
```

Choose your agent when prompted.

**Or copy it manually:** Copy the `skills/generate-podcast` folder into your agent's skills folder. For Codex, copy it to `${CODEX_HOME:-$HOME/.codex}/skills/generate-podcast`, then start a new session.

Install the CLI and its dependencies on the machine where the agent runs. Installing the skill alone does not install the CLI or transfer files between machines.

## Troubleshooting

- **Dependencies unavailable:** run `auto-podcast readiness --json` and inspect its provider and FFmpeg results. A false `modelCached` means Wayu needs a download on its first synthesis.
- **Invalid script:** run `compile` and check the reported location, voice IDs, speaker references, unique IDs, and speed.
- **Job failed or stopped:** check `status JOB_ID --json` for its stage and error. If worker startup failed, try `auto-podcast worker`.
- **Output already exists:** choose another destination or explicitly use `--overwrite`. Make sure the destination directory exists and is writable.

## Development

```sh
npm run build
npm test
npm run typecheck
npm run lint
npm run format:check
```

Use `npm run dev -- <command>` to run the CLI directly from TypeScript without building (for example, `npm run dev -- voices`). Use `npm run cli -- <command>` to build and run from the checkout. Set `WAYU_SMOKE=1` for the real model synthesis and voice catalogue checks. Run `npm run hooks:install` to install the pre-commit hook; check any existing custom Git hooks first.

## License

The package declares the ISC license. Wayu model weights are [CC BY-NC 4.0](https://huggingface.co/wayu-ai/wayu-paxa-tts-edge): attribution is required and commercial use is prohibited. The Wayu inference code is Apache-2.0. Check the applicable licenses before use or distribution.

Jobs automatically retry provider rate and concurrency limits per clip. During a wait,
`status <jobId> --json` reports `progress.waiting` with the reason, retry time
(Unix milliseconds), and retry attempt; `cancel <jobId>` interrupts the wait.
Rate limits honor a provider's Retry-After header; missing headers and concurrency
limits use bounded backoff, with at most seven retries per clip. Identical
requests retain the same idempotency key. See Paxa's [rate limits](https://paxalabs.com/docs/rate-limits)
and [idempotency](https://paxalabs.com/docs/idempotency) documentation.

Providers signal failures with typed provider errors. The executor retries rate
and concurrency limits; it retries a temporary outage only when the provider
marks the request safe to repeat. Authentication, invalid request, and unknown
provider errors stop the job.
