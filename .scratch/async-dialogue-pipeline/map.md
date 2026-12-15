# Async dialogue pipeline map

## Decisions so far

- 2026-12-15: TypeScript owns compile, queue, cache, plan and rendering; deterministic provider is the default test seam.
- 2026-12-15: Tickets 01–08 resolved in dependency order. Implementation is in `src/core.ts` and `src/cli.ts`; tests are in `tests/core.test.js`.
