---
kind: normative
purpose: The ticket's own worktree and branch beside the starting checkout, its name and stacking.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Make the worktree

Once the [claim](03-claim.md) stands, `ticket-start.mjs` makes the ticket's worktree; the
[instance](05-instance-up.md) comes up in it next.

## One checkout per session, one worktree per ticket

A session starts in a starting checkout: the main checkout, or a clone on another machine. It stays on the base
branch, and the lanes run their scripts from it. A ticket is started there, never from a worktree.

Every ticket gets a worktree of its own beside it, on its claim branch, never one per block. A second ticket, such as
a follow-up or a guard another ticket asks for, is built only on its own branch, never on the one at hand. Its text
may go into the work's commit; any other filing goes through `filing-open.mjs`
([Where to file](../2-tickets/01-filing.md#where-to-file)).

## The name

The folder is `../<project>-<block slug>-<ticket-id>`.

## The worktree

The start ends with `worktree: <dir>`. The lane opens its [session](06-session.md) in that folder, which works there
until the [teardown](19-teardown.md).

## Stacking

A ticket whose unlanded `depends` are all parked tickets of the lane, on one chain, stacks on the topmost
([Take the ticket](01-take.md#ready)). `rebase.mjs` moves it onto the base once that ticket lands
([the rebase](16-slot-and-gate.md#the-rebase)); a failed stacking step keeps the claim and names what to run.
