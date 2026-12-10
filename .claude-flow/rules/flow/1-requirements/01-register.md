---
kind: normative
purpose: The register in docs.requirements — one line per requirement, its form and states, and how covers ties tickets to it.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The requirements register

The register, the file `docs.requirements` names ([the project's documents](../setup/05-config.md#documents-by-role)),
quotes the project's requirements where they stay, so each can be followed to its tickets.
[`/flow:requirements-to-tickets`](../../../../.claude/commands/flow/requirements-to-tickets.md) writes it.

## The form

Markdown: per feature a heading `## <feature>` and under it one table headed
`| ID | Class | Requirement | Source | When | State |`, each statement of the material one row. A `|` in a cell is `\|`.

| Column | Holds |
| --- | --- |
| ID | the material's own number where it is unique, else `R-<n>`: letters, digits and hyphens (`4.2` becomes `4-2`), never of a ticket ID's form; never renumbered, never reused |
| Class | `feature` (what the product does), `quality` (how well: speed, accessibility, security, operation), `constraint` (a fixed condition: a platform, a law, a system it talks to), `content` (texts, data or media it carries), `question` (what the material leaves open), `outside` (named by the material, not built by the project) |
| Requirement | a short quote of the material |
| Source | where the quote stands: the document and its section, page or screen |
| When | the material's own hint at when (a phase, a release, "later"), verbatim, else empty; no version, which is a ticket's `target_version` ([plan fields](../2-tickets/04-checks.md#plan-fields)) |
| State | only what the tickets cannot tell: `uncut: <reason>` (not cut into tickets yet), `out YYYY-MM-DD: <decision>` (decided against), `open` (waits for an answer before it is cut), `outside` (another party delivers it), `removed` (the material no longer holds it); `open`, `outside` and `removed` may carry `: <note>` |

## Covers

A ticket names the requirements it serves in `covers` ([its schema](../../../schemas/ticket.schema.json)). It covers
them while it is open or once it is delivered; a `dropped` or `deferred` ticket only names them.

**"Cut" is never written:** a requirement is cut when a ticket covers it; `requirements.mjs` names a state its tickets
contradict.

A requirement is **uncovered** when it has no state, is not of the class `question` or `outside`, and no ticket covers
it.

## The check

`.claude-flow/scripts/tickets/requirements.mjs` checks the register against the tickets, writes nothing, and lists the
rows changed since a commit for a rerun; its JSDoc says how.
