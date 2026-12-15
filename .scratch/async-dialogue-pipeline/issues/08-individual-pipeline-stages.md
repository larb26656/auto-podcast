# 08: Run individual pipeline stages

**What to build:** Let an AI run generation and rendering independently of the complete job, while retaining the same snapshots, assets and playback-plan semantics.

**Blocked by:** 03: Submit and inspect background jobs; 04: Reuse clips and regenerate selected speech.

**Status:** resolved

## Answer

Generation and rendering are separate persisted stages; assets and playback plans are retained on the job, and plan construction requires all assets.

- [x] An author can submit generation separately and inspect its job status and resulting assets.
- [x] An author can request rendering separately from a specified compiled snapshot and matching available assets, selecting MP3 or WAV.
- [x] A playback plan is created only when every required asset is present; missing assets produce actionable errors.
- [x] Tests verify stage-by-stage operation and consistency with the complete pipeline.

## Comments

- Added atomic worker ownership via an exclusive lock file, distinct generation/render CLI paths, saved job IDs with actionable worker-start errors, and YAML diagnostics with file/line/column where available.
- Added focused tests for worker exclusion, missing assets, and diagnostic locations.
