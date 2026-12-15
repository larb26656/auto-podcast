# Async dialogue pipeline map

## Decisions so far

- TypeScript owns compilation, SQLite queue, cache, timeline and export. The real pinned Wayu Python provider is the default; deterministic synthesis is reserved for tests.
- The implementation is split into [`compiler`](../../src/compiler.ts), [`provider`](../../src/provider.ts), [`store`](../../src/store.ts), [`pipeline`](../../src/pipeline.ts) and [`CLI`](../../src/cli.ts).
- Issues [01](issues/01-compile-yaml.md), [02](issues/02-render-dialogue.md), [03](issues/03-background-jobs.md), [04](issues/04-cache-and-regenerate.md), [05](issues/05-cancel-and-recover.md), [06](issues/06-output-and-storage.md), [07](issues/07-readiness-and-wayu-smoke.md), and [08](issues/08-individual-pipeline-stages.md) describe the acceptance criteria and verification.
