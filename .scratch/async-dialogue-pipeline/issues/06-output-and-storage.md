# 06: Manage output destinations and retained storage

**What to build:** Give authors control over where finished audio is copied and over the job and cache data retained locally.

**Blocked by:** 03: Submit and inspect background jobs; 04: Reuse clips and regenerate selected speech.

**Status:** resolved

## Answer

Destination publication protects existing files, and explicit cache/job cleanup is tested.

- [x] A job retains its own output and optionally publishes it to a requested path; existing destination files are protected unless overwrite is explicitly requested.
- [x] A job reports completion only after the requested destination is successfully written; publication errors are visible.
- [x] Users can inspect cache size and explicitly clean retained job data and cache; data is not silently removed.
- [x] Tests cover output collisions, forced overwrite, publication failures and explicit cleanup.
