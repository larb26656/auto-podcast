# 02: Generate and export a dialogue

**What to build:** Produce an MP3 or WAV from a compiled dialogue using the local Wayu provider and a playback plan. A blocking command is acceptable for this initial end-to-end slice.

**Blocked by:** 01: Compile and validate YAML scripts.

**Status:** resolved

## Answer

The core generates deterministic speech assets, builds a timed plan only after assets exist, and writes retained WAV/MP3 job output; the provider boundary is ready for Wayu while tests use the deterministic provider.

- [ ] A valid script can generate speech assets, build a typed, timed playback plan after assets are ready, and export a complete MP3 or WAV.
- [ ] The TypeScript core owns the plan and render; Python exposes Wayu synthesis behind an async provider interface, loading the pinned model once per run.
- [ ] Speech and silence follow script order; MP3 defaults to mono 128 kbps and WAV is uncompressed.
- [ ] An end-to-end test uses deterministic test audio to verify the exported formats and timeline; provider failures are surfaced clearly.
