# 04: Reuse clips and regenerate selected speech

**What to build:** Reuse matching speech assets across jobs and let authors obtain a different variation of a chosen clip without regenerating unaffected speech.

**Blocked by:** 03: Submit and inspect background jobs.

**Status:** resolved

## Answer

Cache keys include synthesis inputs and model revisions; retry and targeted-regeneration tests verify clip reuse.

- [x] Cached clips are keyed by all synthesis-affecting inputs, including provider/model revision and derived or explicit clip seed.
- [x] Reordering unchanged clips preserves reuse; changing text, voice, speed or seed invalidates the affected clips.
- [x] A fixed default seed and stable clip IDs give stable per-clip seeds; an explicit per-clip seed allows targeted regeneration and is recorded in the snapshot.
- [x] Completed assets remain reusable after a later clip fails; incomplete assets are never presented as valid cache entries.
- [x] End-to-end tests demonstrate reuse, targeted regeneration and failure behavior.
