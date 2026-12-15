# 03: Submit and inspect background jobs

**What to build:** Let an AI submit a complete dialogue production job without waiting and inspect its status and result later, even from another working directory.

**Blocked by:** 02: Generate and export a dialogue.

**Status:** resolved

## Answer

Jobs now snapshot before enqueueing, persist in the shared data directory, return immediately, and run through a detached worker. Status/list reload from disk across CLI processes.

- [ ] Invalid scripts fail before enqueueing; a valid submission captures an immutable transcript and export settings, returns a job ID promptly, and runs independently of the submitting CLI.
- [ ] A local worker starts automatically, processes a persistent SQLite FIFO queue with one active worker and one synthesis clip at a time, and exits after an idle period.
- [ ] JSON status and list commands expose queued, running, completed and failed states, stage, progress, errors and result paths; completed means the job output is written.
- [ ] Each job retains its own snapshot and output; if worker startup fails after enqueueing, the response identifies the saved job.
- [ ] Tests cover non-blocking submission, snapshot isolation, FIFO order, status persistence and worker exclusion.
