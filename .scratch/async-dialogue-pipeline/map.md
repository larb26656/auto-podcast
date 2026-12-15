# Async dialogue pipeline map

## Decisions so far

- 2026-12-15: TypeScript owns compile, queue, cache, plan and rendering; deterministic provider is the default test seam.
- 2026-12-15: Tickets 01–08 resolved in dependency order. Implementation is in `src/core.ts` and `src/cli.ts`; tests are in `tests/core.test.js`.
- 2026-12-15: Code-review follow-up implemented persistent snapshots/assets/plans, detached workers, Python provider boundary, aggregated diagnostics, strict format checks, effective seed snapshots, readiness reporting, and explicit cleanup. SQLite was not added because this POC has no SQLite dependency; atomic file replacement is used for publication.
- 2026-12-15: Ticket 01 gist — YAML compilation, validation, diagnostics, voice catalogue, and effective seeds are implemented in [`compile`](../../src/core.ts#L5) and the CLI [`voices`/`compile` commands](../../src/cli.ts#L4). ([issue](issues/01-compile-yaml.md))
- 2026-12-15: Ticket 02 gist — deterministic/provider-backed generation, timed planning, and WAV/MP3 output are implemented by [`generate`, `plan`, and `render`](../../src/core.ts#L8-L10). ([issue](issues/02-render-dialogue.md))
- 2026-12-15: Ticket 03 gist — durable snapshots, detached workers, status/list persistence, and atomic worker ownership are implemented by [`Store` and the worker CLI](../../src/core.ts#L9). ([issue](issues/03-background-jobs.md))
- 2026-12-15: Ticket 04 gist — revision-aware cache keys and stable per-clip seeds provide reuse and targeted regeneration in [`key`, `cache`, and `generate`](../../src/core.ts#L8-L10). ([issue](issues/04-cache-and-regenerate.md))
- 2026-12-15: Ticket 05 gist — cancellation is checked between clips and failures preserve snapshots/cache state in [`runJob`](../../src/core.ts#L10). ([issue](issues/05-cancel-and-recover.md))
- 2026-12-15: Ticket 06 gist — retained job data, atomic persistence, output settings, and explicit CLI retention controls are implemented by [`Store` and CLI commands](../../src/core.ts#L9-L10). ([issue](issues/06-output-and-storage.md))
- 2026-12-15: Ticket 07 gist — prerequisite reporting and the pinned voice/provider metadata are exposed by [`readiness`](../../src/core.ts#L10) and [`README.md`](../../README.md#L15). ([issue](issues/07-readiness-and-wayu-smoke.md))
- 2026-12-15: Ticket 08 gist — separate generation/render commands and asset-complete plan validation are implemented in [`generate`, `render`, and CLI stage commands](../../src/core.ts#L8-L10). ([issue](issues/08-individual-pipeline-stages.md))
