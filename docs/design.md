# Dialogue pipeline design

The source is a human-readable YAML script. TypeScript parses and validates it against the pinned provider voice catalogue and compiles an immutable transcript. Each speech or pause has a stable, unique ID. Speakers specify provider, voice and speed. A fixed default seed and clip ID produce a reproducible per-clip seed; an optional per-clip seed permits a new variation.

A local CLI submits jobs and returns an ID immediately. SQLite stores the snapshot, settings, status and progress in the application's data directory. A detached local worker processes the FIFO queue, one speech clip at a time, and exits after an idle period. It recovers interrupted jobs on restart, reusing completed cached clips. Cancellation takes effect after the current clip. Job failures retain completed cache entries and report the failing step. SQLite locking and a single-worker lock prevent duplicate execution.

The TypeScript core owns validation, queue, caching, timeline and rendering. A Python Wayu provider loads the pinned model once per worker and synthesizes clips on request. Cache keys include the synthesis inputs and pinned provider/model revisions. The voice catalogue is available without loading the model.

Once all assets are ready, the core builds a playback plan with typed timeline entries and measured durations. A renderer consumes this plan to export one MP3 or WAV per job. The design leaves room for future overlapping audio assets and BGM events; the first version supports sequential speech and silence. There is no dedicated player yet.

Each job retains its snapshot, plan and output in the shared data directory. An optional destination receives a copy, with no overwrite unless explicitly requested. CLI commands offer structured JSON, diagnostics and status. Jobs and cache remain until explicitly removed. Node.js, Python dependencies and FFmpeg are installed separately for the POC.
