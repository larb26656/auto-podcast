---
name: generate-podcast
description: Create a YAML dialogue and generate a podcast with the auto-podcast CLI, tracking the job through delivery.
---

# Generate a podcast

Use the installed `auto-podcast` CLI on a host where it and its dependencies are configured. Consult the project's published README or documentation for setup, supported YAML, output options, and troubleshooting; a source checkout is not required to use this skill. Check `auto-podcast readiness --json`, `auto-podcast providers --json`, and `auto-podcast providers <provider> --json` for available providers and their actual voice IDs; do not invent IDs. Choose voices appropriate to the user's request.

Create a YAML file with `version: 1`, a `speakers` mapping containing each speaker's provider, voice, and speed, and a `script` of uniquely identified speech and optional silence entries. Speech needs a speaker and non-empty text; silence uses `durationMs`. Use the README for constraints and optional seed and export settings. For example, save the following as `dialogue.yml`. These Wayu voices are in the project's catalogue; check that `wayu` and both IDs are available on the execution host first, and substitute listed provider and voice IDs if necessary.

```yaml
version: 1
speakers:
  host:
    provider: wayu
    voice: m_young_clear
    speed: 1.0
  guest:
    provider: wayu
    voice: f_young_warm
    speed: 0.9
script:
  - type: speech
    id: greeting
    speaker: host
    text: "สวัสดีครับ ยินดีต้อนรับสู่รายการ"
  - type: silence
    id: pause
    durationMs: 500
  - type: speech
    id: reply
    speaker: guest
    text: "สวัสดีค่ะ ยินดีที่ได้มาพูดคุยกัน"
```

Compile and fix diagnostics before submitting:

```sh
auto-podcast compile dialogue.yml --json
auto-podcast submit dialogue.yml --format mp3 --output dialogue.mp3 --json
# Replace JOB_ID with the jobId returned by submit.
auto-podcast status JOB_ID --json
```

In the submit command, choose the requested format and destination. Relative paths resolve from the command's working directory. Do not overwrite existing files without authorization. Capture the returned job ID: a queued response means accepted, not completed. Poll `auto-podcast status <jobId> --json` until completed, failed, or cancelled. On completion, deliver the requested destination or the status output path in a form accessible to the user; verify it exists. If it is not accessible from the user's environment, explain where it resides and arrange an authorized transfer.

On failure, report the stage and actionable error, and consult readiness and the README. Do not claim success or repeatedly resubmit a failed or uncertain job. If startup failed, inspect the existing job and use the documented worker recovery path before creating another. Avoid exposing sensitive script content or credentials in diagnostics, and do not delete caches or job records without authorization.
