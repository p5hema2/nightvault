---
kind: normative
purpose: How a ticket is made: its number reserved on the coordination branch, its place in its block, the filing worktree and its landing by its own pull request.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Filing a ticket

A ticket is filed by `tasks-new.mjs`, which [`/flow:ticket-new`][command] runs, never by hand. Work without a ticket
gets one first, landed before the work starts: `ticket-start.mjs` sees only tickets on `origin/<base>`.

## The number and the place

`tasks-new.mjs` reserves the number and the block place in one coordination commit; its JSDoc has the flags. A
reserved number whose ticket never lands stays spent until the operator drops it.

### Reserved numbers

A reservation two days old is warned of; the operator drops it (`worker.mjs reserved drop <ID>` or **Drop** on the
board).

## Where to file

A ticket that belongs to the work at hand may be filed on that work's branch and lands with it; one for a gap a
session finds may go into that work's commit. A ticket the work must wait for lands first, from a filing worktree.
Every other ticket is filed in a filing worktree, and `node .claude-flow/scripts/tickets/filing-open.mjs <slug>` is
the one route to one.

A ticket a worker files for its own work (a finding, a follow-up, a ticket that must come first) goes to the end of
its own block, one for another subject to the end of the block where it belongs. When no block fits, as for a bug, a
future feature or something the operator must sort, it is filed without `--block`: its `## Needs input` says so, it
is set to `needs-input`, and it lands in the [backlog](../3-pools/01-plan.md#outside-the-blocks).

## The commits and the landing

A ticket the operator asks for, or a change they ask for to an unclaimed ticket, is one board commit per ticket.

A filing worktree lands by its own pull request on the base branch, without the merge slot and without the gate: in it,
`git push -u origin HEAD`, which [`pre-push`](../setup/07-git-hooks.md#pre-push) lets through on the ticket check while
it changes only tickets, `gh pr create --fill`, then from a detached `HEAD`
`gh pr merge <number> --rebase --delete-branch --match-head-commit "$(git rev-parse HEAD)"`, so its commits land as
they are.

## A filing lands before its session ends

A lane's session lands its own filing before it ends; `end.mjs` refuses otherwise.

[command]: ../../../../.claude/commands/flow/ticket-new.md
