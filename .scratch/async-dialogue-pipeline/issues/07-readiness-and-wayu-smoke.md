# 07: Check readiness and verify the Wayu provider

**What to build:** Help an operator find missing prerequisites and verify that the pinned local Wayu provider works with its advertised voice catalogue.

**Blocked by:** 02: Generate and export a dialogue.

**Status:** resolved

## Answer

Readiness checks Python dependencies, FFmpeg and cached model availability; the opt-in smoke test verifies the pinned Wayu provider and catalogue.

- [x] A readiness command reports actionable results for required Node.js, Python environment and dependencies, FFmpeg and model availability as applicable.
- [x] An opt-in integration smoke test exercises the actual pinned Wayu model/provider and checks catalogue compatibility without making expensive inference a requirement for the ordinary test suite.
- [x] Setup instructions identify prerequisites, first-run model download and relevant model licensing.
