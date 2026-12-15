# 01: Compile and validate YAML scripts

**What to build:** Let an AI author write a dialogue script in YAML, list the pinned Wayu voices, and compile it to a validated transcript or actionable diagnostics.

**Blocked by:** None (can start immediately).

**Status:** resolved

## Answer

YAML compilation validates scripts and source-located diagnostics; the pinned voice catalogue is verified by the opt-in model smoke test.

- [x] A valid script with speakers, stable clip IDs, speech and silence compiles to a transcript; default and explicit seeds are handled.
- [x] Invalid YAML and invalid speakers, providers, voices, IDs and values produce actionable diagnostics with locations where available; JSON output and exit codes are usable by an AI.
- [x] Wayu voices can be listed and validated without loading the model, using a catalogue verified against the pinned model.
- [x] Tests exercise successful compilation and representative syntax and semantic failures through the public interface.
