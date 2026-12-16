# auto-podcast

![Pixel art of a robot wearing headphones beside a microphone and the words Auto Podcast](docs/images/auto-podcast.png)

Auto Podcast is a CLI that lets AI agents generate podcasts from structured dialogue through a deterministic workflow.

It turns structured YAML dialogue into local Thai speech with the Wayu model and assembles it into a WAV or MP3. Keep speakers, text, timing, and export settings in a script instead of manually recreating each clip and edit.

Stable entry IDs and seeds make the workflow reproducible, and matching speech clips can be reused from the cache when scripts are reordered or unchanged. Seeds reduce variation but do not guarantee bit-identical synthesized audio across environments. Submission runs asynchronously; jobs and cached speech clips live in `$AUTO_PODCAST_DATA_DIR`, or `~/.auto-podcast` by default.

## Prerequisites and installation

You need Node.js 24 or newer, Python 3.12, [uv](https://docs.astral.sh/uv/), Git, and FFmpeg on your PATH (with `libmp3lame` for MP3 output). The first synthesis also needs network access to download the pinned model weights. From the repository root:

```sh
npm ci
uv sync --locked --index https://download.pytorch.org/whl/cpu --default-index https://pypi.org/simple
npm run build
npm link
auto-podcast readiness --json
```

The Python command defaults to `.venv/bin/python` under the repository. Set `WAYU_PYTHON` to another Python 3.12 interpreter with the locked dependencies if needed. Readiness checks provider dependencies and FFmpeg; it does not perform synthesis.

### Linked CLI and agent skill

The `npm link` step makes `auto-podcast` available on your PATH; ensure the active npm global bin directory is on your PATH. This links the checkout into the active npm global prefix; keep the checkout, its built `dist`, Node dependencies, Python adapter, and `.venv` in place. Rebuild after source changes. The linked CLI resolves the adapter and default Python environment relative to the checkout, even when invoked from another directory. `WAYU_PYTHON` can select a different configured interpreter. FFmpeg must be available on PATH to both the CLI and its detached worker. This is a local checkout link, not a standalone installation; removing or moving the checkout breaks it.

The reusable skill is distributed at `skills/generate-podcast/SKILL.md`; linking the CLI does not install it. On the agent host, make the directory discoverable using that host's skill installation mechanism. For Codex, for example, copy or symlink `skills/generate-podcast` into `${CODEX_HOME:-$HOME/.codex}/skills/generate-podcast`, then start a new session so the skill catalogue can load it. Install and configure the CLI and dependencies on the host that will actually execute it; the skill itself does not provide a runtime or transfer files between hosts.

## Development

From the repository root, install the locked Node dependencies with `npm ci`. For provider integration and synthesis, also set up Python and FFmpeg as described in [Prerequisites and installation](#prerequisites-and-installation).

```sh
npm run build         # build the CLI to dist with tsdown
npm test              # build and run the Vitest suite
npm run typecheck     # check source and test TypeScript without emitting files
npm run lint          # run Biome and ESLint
npm run format        # format maintained JavaScript, TypeScript, and JSON
npm run format:check  # check formatting without changing files
```

Set `WAYU_SMOKE=1` when running `npm test` to include real model synthesis and the pinned voice catalogue check.

Use `npm run cli -- <command> [options]` to build and run the CLI, passing arguments after `--`; for example, `npm run cli -- readiness --json`. Paths passed to the CLI resolve from the current working directory, so use absolute paths for files outside the repository when running this script. Alternatively, run `npm run build` and then `node dist/cli.js <command> [options]`. Rebuild after source changes before using the linked command.

### Git hooks

Run `npm run hooks:install` to install the pre-commit hook, which checks staged files for formatting and lint errors. Fix errors and stage the changes before committing. If Git has a custom `core.hooksPath`, review your existing hooks before installing.

Run `npm run lint:padding:fix` to apply available ESLint whitespace fixes.

## Write a dialogue

From any working directory, save this as `dialogue.yml`. The commands below use files relative to that directory; use absolute paths to work with files elsewhere:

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

Each speaker requires `provider: wayu`, a listed voice ID, and a numeric speed from 0.5 to 2 inclusive; 1 is normal speed. Each script entry needs a unique non-empty ID. Speech references a speaker and non-empty text; silence uses an integer `durationMs` from 0 to 600000.

List production providers with `auto-podcast providers --json` and inspect voice IDs and names with `auto-podcast providers wayu --json`. `auto-podcast voices --json` is a compatibility alias for the Wayu catalogue.

### Defaults and optional YAML

Without export settings, output format defaults to `wav`, no destination is published, and overwrite defaults to `false`. The completed file remains in the job directory. Relative destination paths resolve against the current working directory.

For repeatable configuration, add these optional top-level fields to the example above:

```yaml
seed: 42
export:
  format: mp3
  destination: dialogue.mp3
  overwrite: false
```

The top-level integer `seed` defaults to 0. A speech entry can set its own integer `seed` to override its derived seed. Seeds reduce variation but do not guarantee identical audio across environments. CLI `--format` and `--output` take precedence over the corresponding YAML export settings; `--overwrite` enables replacement even when YAML sets `overwrite: false`.

## Create an MP3

```sh
auto-podcast compile dialogue.yml --json
auto-podcast submit dialogue.yml --format mp3 --output dialogue.mp3 --json
```

The `--format` and `--output` flags choose MP3 and publish it to `dialogue.mp3`; add `--overwrite` to replace an existing destination. `compile` validates the script and prints its compiled snapshot. `submit` snapshots it, queues the job and starts a detached worker; its response contains a `jobId`, not the finished audio. Replace `JOB_ID` below with that value:

```sh
auto-podcast status JOB_ID --json
```

Check until `status` is `completed`, `failed`, or `cancelled`. Status includes the stage, completed and total speech clips, and, on failure, an error with its stage and message. On completion, `output` is the generated file under the data directory; the requested destination is also published when specified. Jobs use a single worker and queued jobs are processed in order. Interrupted work can be recovered by starting `auto-podcast worker`; cached clips can be reused. Cancellation is requested with `cancel` and is checked between clips, so it may not stop a synthesis already in progress.

## Other commands

Use `auto-podcast --help` to list commands and `auto-podcast <command> --help` for their options. Invalid commands, missing arguments, and unknown options return JSON diagnostics and exit with code 2.

```sh
auto-podcast list --json             # list jobs
auto-podcast cancel JOB_ID --json    # request cancellation
auto-podcast cache --json            # cache file count and size
auto-podcast clean --cache --json    # remove cached clips
auto-podcast clean --jobs --json     # remove job records and stored outputs
```

Cleaning is refused while a worker is active. The provisional `generate dialogue.yml --json` command queues synthesis without rendering. For the provisional `render` command, save a compiled snapshot and a JSON object mapping speech IDs to the matching cached WAV paths from the generation job's `assets`, then run `auto-podcast render snapshot.json --assets assets.json --format mp3 --output dialogue.mp3`. Rendering requires all speech assets.

## Troubleshooting

- Run `readiness --json` and inspect `pythonError` or `ffmpeg` if dependencies are unavailable. Install the locked Python environment and ensure FFmpeg is on PATH. A false `modelCached` means the first synthesis needs network access.
- Run `compile` first for YAML and validation diagnostics, which may include a file, line and column. Check voice IDs, speaker references, unique clip IDs and speed ranges.
- Inspect `status JOB_ID --json` for a failed job's stage and error. If worker startup fails, run `auto-podcast worker` manually; it also processes queued or interrupted jobs.
- If publishing reports that the destination exists, choose another path or explicitly use `--overwrite`. Ensure the destination directory exists and is writable.
- Cached clips contain generated speech and may be sensitive. Use `clean --cache` when they are no longer needed; `clean --jobs` also removes stored job output files.

## Licensing

The Wayu model weights are [CC BY-NC 4.0](https://huggingface.co/wayu-ai/wayu-paxa-tts-edge), requiring attribution and prohibiting commercial use. The Wayu inference code is Apache-2.0. The package declares the ISC license in `package.json`; check the applicable licenses before use or distribution.

The application composes a registry of provider instances once per CLI invocation. Each instance supplies its voices, readiness, cache identity, synthesis, and cleanup; callers can inject their own registry. A worker reuses them across jobs and, on shutdown, finishes its active job, closes every provider, then releases its worker lock. Compilation can also accept preloaded catalogue data; the CLI collects catalogues only for providers referenced by speakers and reports catalogue failures with source locations.

## Breaking changes

New jobs and speech clips use `AUTO_PODCAST_DATA_DIR` or `~/.auto-podcast`. Previous `WAYU_DATA_DIR` and `~/.wayu-dialogue` data are neither read nor migrated or deleted. Recompile old snapshots that lack an explicit provider. Cached clips are regenerated with provider-specific identities. Readiness JSON now reports each provider under `providers` instead of Wayu-specific top-level fields. `voices` remains a compatibility alias for the Wayu voice catalogue; prefer `providers wayu`. `WAYU_PYTHON` configures the Wayu provider.

### Paxa Flash v2

Paxa is an optional cloud speech provider. Create `~/.config/auto-podcast/credentials.json` with `{"paxa":{"apiKey":"YOUR_API_KEY"}}`, and restrict its permissions (for example, `chmod 600 ~/.config/auto-podcast/credentials.json`). Keep this file out of version control. Wayu does not require this file. `auto-podcast providers paxa` lists the public Flash v2 voices; `auto-podcast readiness` checks the key with Paxa. Paxa requests may incur charges.

Set a speaker's `provider: paxa` and `voice: khanomkrok` (or another listed voice). Wayu and Paxa speakers may appear in the same dialogue. YAML speed values from 0.5 to 1 map directly; values above 1 map to `1 + (speed - 1) / 2`, so 2 becomes 1.5. Paxa synthesis sends each clip's text, voice and settings to Paxa. Its public voice list is cached for 24 hours in the data directory and an expired list is used with a warning if refresh fails. Audio clips are cached locally as usual.

Paxa does not accept the dialogue seed as a synthesis parameter; the same inputs may produce different audio on a cache miss. Preserve generated audio for reproducible output. The local cache and job records can contain dialogue and audio, so protect the data directory accordingly. See [Paxa's synthesis API](https://paxalabs.com/docs/api/text-to-speech) for current service and billing details.

### Provider API compatibility

Provider `voices()`, `readiness()`, `synthesize()` and `close()` return promises;
`cacheIdentity` remains a synchronous string. Await `collectCatalogues(source,
registry)` before calling the synchronous `compile(source, { catalogues })`.
The former `compile` registry option, `collectCataloguesAsync`, and
`readinessAsync` are replaced by `collectCatalogues` and async `readiness`.
Callers implementing custom providers must update their methods accordingly.
