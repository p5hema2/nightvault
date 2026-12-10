---
kind: normative
purpose: PLAN.json on the coordination branch — blocks, their names and order, the archive, finished order, backlog, pending entries and plan edits.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The plan

The plan is `PLAN.json` on the coordination branch: the blocks in plan order, each one stream of work cut as the
planning rules say ([the cut](../1-requirements/02-cut.md)), with every ticket it ever held
([the target picture](../README.md#the-target-picture)). It is the overview and the order inside a block; what is
worked is a [pool's](02-pools.md).

## The file

Its shape is [its schema](../../../schemas/plan.schema.json); a file that cannot be read is fixed by hand
([a file that cannot be read](../setup/06-coordination.md#a-file-that-cannot-be-read)).

**A block's name is its key**, never a number, and says what the block holds (`Settings`). A command takes a block by
its name, its label `<Name>: <about>` or a unique prefix of its name, one quoted argument. A rename changes the name
in the plan and in the pools that list the block; no ticket names its block, so no ticket changes.

**The archive** is an ordinary block named `Archive`: a ticket is put into it and taken out by hand, and it is moved,
renamed or removed like any block. The board shows it below the backlog, wherever it stands in the plan.

## Changing it

The plan changes only through `plan-edit.mjs`, `tasks-new.mjs` or the board's Plan tab, one coordination commit each;
a lane follows at its next [take](../5-worker/01-take.md).

- **Blocks are made where their tickets are filed**: by
  [`/flow:requirements-to-tickets`](../../../../.claude/commands/flow/requirements-to-tickets.md), on the board or with
  `plan-edit.mjs`. They share as few `touches` paths as they can, so parallel lanes rarely meet in a merge conflict.
  A new block stands in no pool.
- **A ticket enters the plan** when filed, at the end of its block ([filing](../2-tickets/01-filing.md)), or by a
  move.
- **Only an empty block is removed**, pending entries counting; its entries in the pools go
  with it.

## The order inside a block

Finished tickets (`uat`, `done`, `dropped`) first, oldest first, then the rest in working order; a status flip writes
no plan, the landing sorts a finished ticket in. A reopened ticket keeps its row.

**A block is finished** when every ticket in it is `uat`, `done` or `dropped`.

## Outside the blocks

Derived, never stored: the **backlog** is every ticket on `origin/<base>` in no block, whatever its status. An entry whose ticket is not on `origin/<base>` yet is **pending**: no lane
takes it until its board commit lands.
