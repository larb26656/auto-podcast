# Issue tracker: Local Markdown

Issues and specs live as Markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`.
- The spec is `.scratch/<feature-slug>/spec.md`.
- Each implementation issue is a separate file at
  `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`.
- Record triage state in a `Status:` line near the top of each issue;
  see `triage-labels.md` for the role strings.
- Append comments and conversation history under `## Comments`.

## Publish and fetch

When a skill says to publish to the issue tracker, create a file under
`.scratch/<feature-slug>/`, creating directories as needed. To fetch a
ticket, read the referenced path; the user will normally provide the path
or issue number.

## Wayfinding operations

- Map: `.scratch/<effort>/map.md`.
- Child tickets: `.scratch/<effort>/issues/NN-<slug>.md`, with `Type:`
  (`research`, `prototype`, `grilling`, or `task`) and `Status:`
  (`claimed` or `resolved`).
- Record dependencies in `Blocked by: NN, NN`. A ticket is unblocked when
  all listed tickets are resolved.
- Find the frontier by scanning for open, unblocked, unclaimed tickets;
  take the first by number.
- Claim a ticket by setting `Status: claimed` before working.
- Resolve it by appending `## Answer`, setting `Status: resolved`, and
  adding a gist and link under `## Decisions so far` in the map.
