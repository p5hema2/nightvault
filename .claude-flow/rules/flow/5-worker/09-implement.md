---
kind: normative
purpose: Test-driven build by the area agents and the integrator, the work log, and the commits' form.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Implement

The session builds the ticket in its worktree, in the role of
[`/flow:architekt`](../../../../.claude/commands/flow/architekt.md), which says who does which step.

- **Red, green, refactor** per acceptance criterion, as the project's testing rules (`docs.testing`) say, along the
  slice of its coding standards (`docs.coding_standards`, "Who builds which part"). Where a new test goes, the testing
  rules say.
- **The agents of the areas** the slice touches build their parts; the integrator follows only a parallel wave of
  two or more ([`/flow:architekt`](../../../../.claude/commands/flow/architekt.md) step 5).
- **The work log** grows as each step finishes, in the ticket's `## Work log`, written by the session
  ([the template](../2-tickets/example-ticket.md#the-fixed-form)). A screenshot or other file it shows goes into the
  ticket's `assets/` folder ([a ticket's files](../2-tickets/example-ticket.md#a-tickets-files)).

## Who builds which part

`node .claude-flow/scripts/lanes/agents.mjs`, run in the worktree, prints each area's agent and the roles; an area
without one is built by the session itself, said in the work log.

## Commits

A commit's subject is `type(scope): what the change does (Ticket-ID)`.

- **Type**: a Conventional Commits type.
- **Scope**: the part of the project the change touches, in lower case; several are separated by commas.
- **Subject**: English, lower case, the ticket ID in parentheses at the end. Its first line keeps to about 100
  characters, a recommendation no check enforces.
- No attribution lines.
