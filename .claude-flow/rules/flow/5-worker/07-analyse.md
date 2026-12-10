---
kind: normative
purpose: The ticket and its prerequisites, who decides what, and how a ticket that cannot go on ends: parked for a person, its code kept on its branch, or handed back.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Analyse

The session's first step, in the role of [`/flow:architekt`](../../../../.claude/commands/flow/architekt.md): read the
ticket, settle its open questions and check that the work it stands on is delivered.

## Who decides what

| Question | Decides | What happens |
| --- | --- | --- |
| **Domain**: what the product should do, where the ticket does not say | the operator | [parked](#parked-never-asked) |
| **Architecture** | the operator | parked; once decided, into the project's documents ([Write the documents](10-docs.md)), then the implementation |
| **Every other technical question** | Claude | by the project's architecture goal (`docs.architecture_goal`, "How the rest is decided") and coding standards (`docs.coding_standards`); the reasoning goes into the work log |

By default an architecture decision is a new service or store, a dependency that is hard to leave, or a change of a
contract other parts rely on. The project's architecture goal
(`docs.architecture_goal`, "What is an architecture decision") may add to that list or take from it.

What the project reserves to the operator, such as its environments and servers, stands in the hard limits of its
CLAUDE.md and moves only on the operator's word.

## Parked, never asked

A worker's session never asks: no `AskUserQuestion`, no turn ended to wait for an answer.

What only a person can answer, supply or do parks the ticket at `needs-input`: a domain or architecture answer, an
access, a key, a manual step, work from elsewhere. The question, or the action as the question, goes into
`## Needs input`, in the form of [the ticket template](../2-tickets/example-ticket.md#uat-and-needs-input). The session
then [ends cleanly](#when-the-ticket-cannot-go-on), and the question stands on the base branch,
[its code kept](#the-code-kept-at-needs-input) on its branch. The operator answers it with
[`/flow:needs-input`](../../../../.claude/commands/flow/needs-input.md); an answered ticket goes back to the open
status it held, `todo` or `reopened`.

## The prerequisites

Before building, every ticket the work stands on must be at `uat` or `done` on `origin/<base>`, whether its `depends`
name it or not, unless the ticket is [stacked](04-worktree.md#stacking) on it. If one is on `origin/<base>` and neither
delivered nor `dropped`, the ticket is handed back at once, so little is lost.

## When the ticket cannot go on

At any step, a ticket that cannot go on ends cleanly, never in a silent stop. The session names the reason in the
ticket, writes into the work log what happened so far, and sets the status:

- `needs-input` when a person must answer, supply or do something ([parked](#parked-never-asked));
- its open status kept, `todo` or `reopened`, with the other ticket in its `depends`, when it waits for another
  ticket's work ([handing back](#handing-back)).

It never sets `deferred`. A step needed only in operation goes into the UAT or the Developer Notice and holds nothing
up. A red gate in [the slot](16-slot-and-gate.md#a-red-gate) that comes from another ticket's work and cannot be
fixed in this one, in the working session or a landing session, parks the ticket at `needs-input`, naming that ticket
in `## Needs input`.

## The code kept at needs-input

Whatever parks a ticket at `needs-input`, a question, another ticket's red gate or [three review rounds](12-fix.md#rounds),
its code is never dropped, and its branch is never merged:

1. Only the ticket's file lands, on a board branch off `origin/<base>` through the merge slot, the ticket's own queue
   line released first.
2. The teardown refuses and names the one push that skips the gate, onto the ticket's own branch only, never the base;
   the session runs exactly that, then the teardown again, and [ends](20-end.md).

A branch whose ticket reads `needs-input` on it is no claim, and the next claim of the answered ticket takes it over
under its own name, the kept code merged onto the base branch ([the claim](03-claim.md#what-a-claim-is)). The branch
goes when the ticket lands.

Kept code that conflicts with the base branch is claimed all the same: the start brings the conflict into the worktree,
and the session settles it first, as [a conflict at landing](16-slot-and-gate.md#a-conflict), naming the files and its
decision in the work log.

## Handing back

From the starting checkout run `end.mjs <ID> --waits-for <other ID> --note '<what the next taker needs>'`: it writes the
ticket's update and prints how to land it. Land that as printed, then run the same command again; it cleans up and
writes the end mark.

Only the session that works the ticket hands it back; a landing session lands it or parks it at `needs-input`.

Nothing of the thrown-away work is kept: the note is what the next taker gets.
