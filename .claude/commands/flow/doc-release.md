---
description: What a Markdown document declares about itself — its kind, its frontmatter and its release stamp. Load before reading, writing, releasing or adding a Markdown document of the flow, or of a project that uses these rules.
---
<!-- managed by the flow -- an update replaces this file -->

# What a document declares about itself

Every tracked Markdown file of the flow carries a YAML frontmatter block that says **what kind of statement it
makes**; `.claude-flow/scripts/docs/build-docs-index.mjs --check` fails without it, and checks no project's files. A
project may use these rules for its own documents, and need not; the flow never relies on these fields there.

**Exempt**: what `EXEMPT` in `build-docs-index.mjs` lists (agents, commands, root README, CLAUDE.md, ticket template,
tickets).

## The five kinds

| `kind` | What it is | In a conflict with the code |
| --- | --- | --- |
| `current` | Describes the system as it is now — the architecture documentation, a package README. It ages. | **the code wins** |
| `normative` | A rule to follow — the guides, the board rules, an accepted decision record. | **the document wins**; code that contradicts it is a defect to file |
| `history` | A record of a past state — a design prompt, a superseded decision record. | neither; it is never corrected |
| `proposal` | An idea with no implementation yet. | neither |
| `generated` | Produced by a script. | the generator wins |

Between `current` and `normative`, ask which one has to change when the two disagree: if the document, it is
`current`; if the code, `normative`.

The fields, those each kind adds among them, their shape and what each means are
[the document's schema](../../../.claude-flow/schemas/document.schema.json). The generated maps print `purpose`, and
[the index](../../../.claude-flow/rules/flow/INDEX.md) `tier` too.

## Releasing a document

Only `kind: current` is released, and **the signature is the operator's**. Until then its frontmatter says
`doc-status: unverified`, the marker the check reads in the flow's own files.

Claude does not rewrite a marked document on suspicion and does not remove its warning block; where document and code
diverge, it puts both sides on the table with file:line. After the operator's decision the document is corrected, the
warning block goes if the operator says so, and the stamp is filled: `doc-status: verified` and the `checked-` fields.

`--check` fails once a file of `checked-against` carries a younger commit than `checked-at`.
