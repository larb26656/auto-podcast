# Async dialogue pipeline map

## Decisions so far

- 2026-12-15: TypeScript owns compile, queue, cache, plan and rendering; deterministic provider is the default test seam.
- 2026-12-15: Tickets 01–08 resolved in dependency order. Implementation is in `src/core.ts` and `src/cli.ts`; tests are in `tests/core.test.js`.
- 2026-12-15: Code-review follow-up implemented persistent snapshots/assets/plans, detached workers, Python provider boundary, aggregated diagnostics, strict format checks, effective seed snapshots, readiness reporting, and explicit cleanup. SQLite was not added because this POC has no SQLite dependency; atomic file replacement is used for publication.
