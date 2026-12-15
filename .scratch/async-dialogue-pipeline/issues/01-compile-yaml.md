# 01: Compile and validate YAML scripts

**What to build:** Let an AI author write a dialogue script in YAML, list the pinned Wayu voices, and compile it to a validated transcript or actionable diagnostics.

**Blocked by:** None (can start immediately).

**Status:** resolved

## Answer

`compile` parses YAML into an immutable transcript, derives stable clip seeds, validates speakers/voices/values, aggregates diagnostics with source locations, and exposes the voice catalogue through the CLI.

- [ ] A valid script with speakers, stable clip IDs, speech and silence compiles to a transcript; default and explicit seeds are handled.
- [ ] Invalid YAML and invalid speakers, providers, voices, IDs and values produce actionable diagnostics with locations where available; JSON output and exit codes are usable by an AI.
- [ ] Wayu voices can be listed and validated without loading the model, using a catalogue verified against the pinned model.
- [ ] Tests exercise successful compilation and representative syntax and semantic failures through the public interface.
