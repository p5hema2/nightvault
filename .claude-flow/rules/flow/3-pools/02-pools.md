---
kind: normative
purpose: Named ordered lists of tickets and blocks that lanes work, shared through the coordination branch, and the pool verbs.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Ticket pools

A pool is a name and one ordered list of tickets and blocks of [the plan](01-plan.md). Every pool stands in
`POOLS.json` on the [coordination branch](../setup/06-coordination.md#its-files), the same on every machine, in the
shape of [its schema](../../../schemas/pools.schema.json).

**A lane of pools works only what stands in the pools of its [list](../4-lanes/01-lane.md#its-feed)**, in the order of
[the take](../5-worker/01-take.md), never the [plan](01-plan.md)'s blocks. A pool in no lane's list is worked by none,
and a block in no pool, a new one among them, runs once a pool names it. A single ticket of a pooled block is kept out
by setting it [`deferred`](../2-tickets/02-statuses.md).

Pools may share tickets, and lanes pools: the [claim](../5-worker/03-claim.md) decides. An edit of a pool or a list
counts from the next claim; a ticket in work stays.

[`/flow:plan`](../../../../.claude/commands/flow/plan.md) and the board fill and order a pool; which lanes take it is
the operator's.

## The pool verbs

`worker.mjs pool` lists, states, edits, renames and removes pools, and `pool order` prints the tickets a refill from
blocks gives, writing nothing; its usage says how.
