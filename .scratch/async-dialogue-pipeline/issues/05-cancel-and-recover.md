# 05: Cancel and recover jobs

**What to build:** Let authors cancel work safely and recover jobs interrupted by worker failure without losing completed clip assets.

**Blocked by:** 03: Submit and inspect background jobs; 04: Reuse clips and regenerate selected speech.

**Status:** claimed

## Implementation status

Work is in progress; the acceptance criteria below are not all verified.

- [ ] A queued or running job can be cancelled; a running synthesis finishes its current clip before cancellation takes effect.
- [ ] An interrupted job is recovered when the worker restarts, reuses valid completed assets, and eventually reports its outcome.
- [ ] Invalid inputs and synthesis failures report actionable errors rather than retrying indefinitely.
- [ ] Tests exercise cancellation, worker interruption and recovery, including reuse of completed clips.
