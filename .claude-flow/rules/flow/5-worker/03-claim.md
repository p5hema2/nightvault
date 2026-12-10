---
kind: normative
purpose: The claim is the only lock — one claim per ticket, made only by a lane's runner, what a claim is, a ticket given back, release and takeover.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Claim the ticket

The claim is the only lock: it makes a ticket one worker's, on every machine, before anything is set up. A ticket has
one claim, never two at once. Only a [lane](../4-lanes/01-lane.md)'s runner claims: `ticket-start.mjs <ID>`, run by
the runner of a lane of pools or of **Start alone**, for a ticket in any block or none, claims, then makes the
[worktree](04-worktree.md) and the [instance](05-instance-up.md); any other caller is refused. A reopen is no claim:
the fix is claimed by a lane whose pools name its block, or by Start alone. How the script is called, and its exit
codes, is its JSDoc.

## What a claim is

A claim is a commit on the ticket's own branch (`feat/<id>-<slug>`) that `origin/<base>` lacks and that moves the
ticket out of `todo`/`reopened`; deleting the remote branch releases it, as the [merge](18-merge.md) does. The exact
test: `ticket-start.mjs`'s JSDoc.

A ticket given back counts on no lane; a branch reading `needs-input` is no claim, and the next claim takes it over
under its own name ([the code kept](07-analyse.md#the-code-kept-at-needs-input)).

## Release and takeover

`ticket-start.mjs --release <ID>` hands back a claim that holds nothing but its claim commit;
`worker.mjs ticket-takeover <ID> --adopt|--discard` takes over or deletes another worker's claim — then remove the old
machine's worktree of it by hand.
