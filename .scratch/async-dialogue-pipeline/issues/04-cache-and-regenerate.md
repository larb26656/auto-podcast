# 04: Reuse clips and regenerate selected speech

**What to build:** Reuse matching speech assets across jobs and let authors obtain a different variation of a chosen clip without regenerating unaffected speech.

**Blocked by:** 03: Submit and inspect background jobs.

**Status:** resolved

## Answer

Cache keys include synthesis inputs, revisions, and per-clip seeds, so stable IDs preserve reuse while text, settings, or seeds target regeneration; assets are published atomically after synthesis.

- [ ] Cached clips are keyed by all synthesis-affecting inputs, including provider/model revision and derived or explicit clip seed.
- [ ] Reordering unchanged clips preserves reuse; changing text, voice, speed or seed invalidates the affected clips.
- [ ] A fixed default seed and stable clip IDs give stable per-clip seeds; an explicit per-clip seed allows targeted regeneration and is recorded in the snapshot.
- [ ] Completed assets remain reusable after a later clip fails; incomplete assets are never presented as valid cache entries.
- [ ] End-to-end tests demonstrate reuse, targeted regeneration and failure behavior.
