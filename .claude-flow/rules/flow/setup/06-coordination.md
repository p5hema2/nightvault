---
kind: normative
purpose: The orphan branch every machine agrees on: its files, plumbing reads and leased writes, and refusals.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The coordination branch

Git is the only state the machines share: no server, no database, no daemon. Besides the tickets on `origin/<base>`
and the claim branches, what two machines must agree on is a file on the orphan branch `coordination` of `origin`.
[The init](02-init.md) creates it when origin lacks it.

## Its files

| File | What it holds |
| --- | --- |
| `QUEUE.json` | the merge queue; its first line holds the slot ([the merge queue](../5-worker/14-queue.md)) |
| `RESERVED.json` | the ticket numbers handed out ([filing a ticket](../2-tickets/01-filing.md#the-number-and-the-place)) |
| `TICKET-CLAIMS.json` | who holds which ticket ([the claim](../5-worker/03-claim.md)) |
| `PLAN.json` | the plan ([the plan](../3-pools/01-plan.md)) |
| `POOLS.json` | the pools ([ticket pools](../3-pools/02-pools.md)) |
| `RUNNING-LANES.json` | the lanes each machine runs ([lane limits](../4-lanes/03-limits.md)) |
| `MASTER-RED.json` | the base-red mark, `null` while the base branch is green ([the master run](../5-worker/16-slot-and-gate.md#the-master-run)) |
| `USAGE.json` | each machine's tracked usage and its probe readings ([the usage check](../5-worker/02-usage-check.md)) |

Each file is JSON with its schema in [`.claude-flow/schemas/`](../../../schemas/), named after it in lower case
(`TICKET-CLAIMS.json`: `ticket-claims.schema.json`), and names it in its `"$schema"`. Every commit of the branch
carries those schemas in its folder `schemas/`, so an IDE checks a file opened from any checkout of the branch. The
first run of a flow that reads a branch still holding the text files of older versions switches it, in one commit
`coordination: the files become JSON, each with its schema`.

## Reading and writing

Only `coordination.mjs` reads and writes it, by git plumbing: each write is one leased commit,
`coordination: <what it did>`.

## A file that cannot be read

A command refuses a file that does not match its schema, naming the field, what was expected and what stands there;
the file is fixed by hand in a commit that changes only it, which [`pre-push`](07-git-hooks.md#pre-push) lets
through.

## A lost branch

When origin's branch is gone, rewritten or has lost a file since this repository saw it, every read and write refuses.
Restoring it is a person's decision: a session stops and reports, and never runs the restore or
`git update-ref -d refs/flow/coordination-seen` unasked.
