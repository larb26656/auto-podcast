# 08: Run individual pipeline stages

**What to build:** Let an AI run generation and rendering independently of the complete job, while retaining the same snapshots, assets and playback-plan semantics.

**Blocked by:** 03: Submit and inspect background jobs; 04: Reuse clips and regenerate selected speech.

**Status:** resolved

- [ ] An author can submit generation separately and inspect its job status and resulting assets.
- [ ] An author can request rendering separately from a specified compiled snapshot and matching available assets, selecting MP3 or WAV.
- [ ] A playback plan is created only when every required asset is present; missing assets produce actionable errors.
- [ ] Tests verify stage-by-stage operation and consistency with the complete pipeline.
