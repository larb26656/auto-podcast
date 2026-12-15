# Async dialogue production pipeline

Status: ready-for-agent

## Problem Statement

An AI author needs to write and correct dialogue, generate local Thai speech, and deliver an audio file without blocking while a slow model runs. The existing Python proof of concept validates a JSON transcript, synthesizes and caches clips, and renders audio in one synchronous command. It does not provide a script compiler, persistent background jobs, a shared playback plan, or an AI-oriented interface.

## Solution

Provide a TypeScript core and CLI that compile a readable YAML script, submit non-blocking local jobs, generate reusable speech assets through a Python Wayu provider, create a playback plan, and export MP3 or WAV. The AI can inspect validation errors, job progress and results, correct scripts, cancel jobs, and regenerate selected speech without repeating unaffected work.

## User Stories

1. As an AI author, I want to write dialogue in readable YAML, so that I can create and revise scripts easily.
2. As an AI author, I want YAML syntax errors with source locations, so that I can repair malformed scripts.
3. As an AI author, I want semantic diagnostics with codes and locations, so that I can correct invalid scripts automatically.
4. As an AI author, I want compilation to reject unknown speakers, so that invalid dialogue does not enter the queue.
5. As an AI author, I want compilation to reject unknown providers and voices, so that synthesis is not started with invalid settings.
6. As an AI author, I want stable unique IDs for dialogue and pauses, so that edits and reordering can be tracked.
7. As an AI author, I want duplicate and missing IDs reported, so that cache and seed behavior remain predictable.
8. As an AI author, I want each speech entry to correspond to one clip, so that I can decide its boundaries.
9. As an AI author, I want to insert timed silence, so that I can control pauses.
10. As an AI author, I want to assign provider, voice and speed to speakers, so that their speech is consistent.
11. As an AI author, I want to list available Wayu voices without loading the model, so that I can choose valid voices before compilation.
12. As an AI author, I want to compile separately, so that I can fix a script before submitting synthesis.
13. As an AI author, I want to submit a complete production job with one command, so that the pipeline can run unattended.
14. As an AI author, I want the submission command to return a job ID without waiting for audio generation, so that I can continue other work.
15. As an AI author, I want separate stage commands, so that I can inspect and run individual parts of the workflow.
16. As an AI author, I want a job to preserve its compiled snapshot, so that later script edits do not alter queued work.
17. As an AI author, I want queued jobs processed in submission order, so that work proceeds predictably.
18. As an operator, I want a worker started automatically, so that I need not manage a permanent service.
19. As an operator, I want the worker to exit after an idle period, so that it does not run forever unnecessarily.
20. As an operator, I want one active worker by default, so that concurrent submissions do not duplicate jobs or exceed the synthesis limit.
21. As an operator, I want synthesis limited to one clip at a time by default, so that CPU and memory usage stay manageable.
22. As an operator, I want an async provider interface, so that later providers or stronger machines can support controlled concurrency.
23. As an AI author, I want to query a job by ID, so that I can determine whether it is queued, running, completed, failed or cancelled.
24. As an AI author, I want progress including the current clip and completed count, so that I can understand a long-running job.
25. As an AI author, I want structured errors and a failing clip or stage, so that I can diagnose and retry failures.
26. As an AI author, I want to list past jobs, so that I can find work across working directories.
27. As an AI author, I want job status retained across CLI invocations, so that I can return later.
28. As an AI author, I want a clear error and job ID when worker startup fails after enqueueing, so that I can recover without unknowingly submitting duplicates.
29. As an AI author, I want interrupted jobs recovered on worker restart, so that completed work is not lost.
30. As an AI author, I want a cancellation command, so that unnecessary work can stop after the active clip completes.
31. As an AI author, I want completed speech clips cached, so that unchanged dialogue does not need resynthesis.
32. As an AI author, I want only clips affected by text or synthesis settings regenerated, so that revisions are efficient.
33. As an AI author, I want reordering alone to preserve reusable clip audio, so that editing the sequence is inexpensive.
34. As an AI author, I want a default seed managed by the system, so that I do not have to specify it for normal work.
35. As an AI author, I want to control a seed for an individual clip, so that I can request and reproduce a different variation without changing the whole script.
36. As an AI author, I want seed and model identity included in cache decisions, so that inappropriate audio is not reused.
37. As an AI author, I want successful clip assets retained after a failure, so that a new job can reuse them.
38. As an AI author, I want a playback plan built only after required assets exist, so that rendering has all required inputs.
39. As a future player developer, I want the plan to describe typed timeline entries and timing, so that playback and rendering share the same interpretation.
40. As an AI author, I want MP3 export, so that I can deliver a compact audio file.
41. As an AI author, I want WAV export, so that I can use uncompressed audio in further production.
42. As an AI author, I want to select one export format per job, so that each job has a clear result.
43. As an AI author, I want each job to retain its own output, so that it remains accessible by job ID.
44. As an AI author, I want an optional destination path with explicit overwrite permission, so that existing files are protected.
45. As an AI author, I want completed to mean the requested output was written successfully, so that status is trustworthy.
46. As an AI author, I want JSON output and meaningful exit codes, so that tools can reliably consume CLI results.
47. As an operator, I want an environment readiness check, so that missing Node, Python dependencies or FFmpeg are actionable.
48. As an operator, I want to inspect cache size and explicitly clean retained data, so that storage remains manageable.
49. As a future feature developer, I want the timeline to admit audio assets and BGM events later, so that the initial design does not prevent richer audio.

## Implementation Decisions

- TypeScript owns script parsing, semantic validation, compilation, queue and job state, cache policy, playback-plan construction, and rendering. Python is a local Wayu synthesis provider behind an async interface, rather than the core.
- YAML defines version, optional seed, speakers and an ordered script of speech and silence entries. Speech entries have stable IDs, speakers and text; pauses have stable IDs and durations. Voice and speed are speaker-level in this scope; a clip may explicitly override its seed for regeneration.
- A pinned, built-in Wayu voice catalogue powers listing and compile-time validation without loading the model. Verify it against the pinned model; keep catalogue and model revision aligned. Preserve the POC's model and inference pins and account for its noncommercial model license.
- Derive per-clip seed from the fixed default or specified project seed and stable ID, unless explicitly overridden. Record relevant settings in the snapshot. Seed reduces variation but does not guarantee identical output across environments.
- A submit operation compiles first. Invalid input returns diagnostics immediately and does not enqueue a job. Valid jobs capture immutable transcript and render settings before returning an ID. JSON diagnostics include file, location where available, stable code and message.
- Persist FIFO queue, snapshot, job state and progress in local SQLite. Start a detached worker on demand; allow it to exit when idle. Ensure only one worker owns the queue and only one clip is synthesized at a time by default. Design the async provider boundary to allow future bounded concurrency.
- A job may cover generate through render; individual pipeline stages are also accessible. Record status, current stage, progress, error and output paths. If enqueue succeeds but starting the worker fails, return the saved job ID and an actionable error.
- On worker restart recover interrupted jobs and reuse valid completed assets. Do not endlessly retry input or synthesis failures. Cancellation is cooperative after the active clip, retaining completed cache entries.
- Cache based on all audio-affecting inputs including text, voice, speed, per-clip seed and provider/model revision. Publish assets safely only when complete. Reordering does not invalidate unchanged assets.
- Playback plan entries carry explicit types, assets and timing based on measured durations. Initial behavior is sequential speech and silence. Structure the plan to admit future asset and BGM events without promising a particular future schema.
- Export one selected format per job: MP3 defaults to mono 128 kbps as in the POC; WAV is supported. Retain the output under the job and optionally copy to a requested path; reject an existing destination unless explicitly forced. A job completes only after requested output publication succeeds.
- Keep job data and cache in an application data directory accessible from any working directory. Provide status/list, cache size and explicit cleanup operations. Do not silently delete data.
- Provide machine-readable CLI output and exit codes, human-readable diagnostics, and a readiness check. Node.js, Python environment and FFmpeg are prerequisites in this POC. No network service is required.

## Testing Decisions

- Good tests exercise observable behavior and contracts rather than private implementation. Prefer one high-level CLI/job seam with a deterministic test TTS provider in place of expensive model inference; exercise the real compiler, queue, worker, cache, plan and renderer through it. Verify real output format and duration where appropriate.
- Cover invalid YAML and semantic errors, stable snapshot and voice validation, FIFO submission and non-blocking return, concurrency exclusion, status and progress, cancellation, interrupted-worker recovery, cache reuse and targeted regeneration, output overwrite behavior, and MP3/WAV exports.
- Add a small integration smoke test for the actual Python Wayu provider and pinned voice catalogue when model resources are available; it can be opt-in because model inference is expensive. Check provider compatibility through its observable request/result contract.
- The current POC documents a manual smoke test and has no source test suite in the repository. Use its transcript validation, cache behavior and MP3/WAV output as behavioral prior art rather than relying on cached Python bytecode.
- The proposed primary seam and optional real-provider smoke test are presented for user review.

## Out of Scope

- A dedicated player or graphical editor; audio can be reviewed with an existing player.
- Actual breathing sounds, BGM, volume automation, overlapping tracks or a final schema for those future features.
- Hosted services, network APIs, webhooks, remote TTS providers and a permanently installed daemon.
- Multiple simultaneous export formats per job, automatic sentence splitting, speaker-level per-clip voice/speed overrides, and priority scheduling.
- A fully packaged end-user installer and bit-identical audio across machines or dependency versions.

## Further Notes

The existing POC already produces MP3/WAV, derives per-clip seeds, uses pinned Wayu revisions and caches clips. Its current JSON input and monolithic Python renderer are prior art, not evidence the new YAML/TypeScript pipeline is implemented. The model weights are CC-BY-NC-4.0; confirm licensing for the intended use. The previously created design document is a concise overview; this spec records the fuller agreed behavior.
