---
description: Turns blocks into pools. `pool <name> <Block>…` fills or refills a pool with the blocks' tickets still to build, block by block, shown against what the pool holds and written on the operator's word; `/flow:plan` alone shows the blocks and the pools. Use when the operator wants a pool for one or more blocks, or types `/flow:plan [pool <name> <Block>…]`.
argument-hint: pool <name> <Block>…
---
<!-- managed by the flow -- an update replaces this file -->

# Plan

`/flow:plan` turns blocks into [pools](../../../.claude-flow/rules/flow/3-pools/02-pools.md). It sorts no ticket into
a block ([the plan](../../../.claude-flow/rules/flow/3-pools/01-plan.md)).

- `/flow:plan` shows the blocks and the pools with their lanes, then the form that would act on them.
- `/flow:plan pool <name> <Block>…` fills or refills the pool `<name>` from the blocks named.

## Before the run

On a fresh base branch (`git pull --ff-only`):

- **Read the ground:** the blocks with `node .claude-flow/scripts/tickets/plan-edit.mjs show`, the pools and their
  lanes with `node .claude-flow/scripts/lanes/worker.mjs pool`.
- **Read the planning rules**, `docs.planning` of `config.project.yaml`
  ([planning rules](../../../.claude-flow/rules/flow/1-requirements/02-cut.md#the-planning-rules)).

## The pool layout

The run lays the pools out as the planning rules say. Where they say nothing of the pools, it asks once, with what each
layout costs here and its recommendation, and records the answer in the planning document's section on the pools.
That change is landed as one `docs(planning): …` commit from a filing worktree
([filing](../../../.claude-flow/rules/flow/2-tickets/01-filing.md#the-commits-and-the-landing)).
With no `docs.planning` in `config.project.yaml`, the run asks once for the document's path and writes it there in the
same worktree.

## `/flow:plan pool <name> <Block>…`

`<name>` is a pool name, free text (one quoted argument). Each block is named by its name or a unique start of it; the
run takes them in the order named.

1. **The order:** `node .claude-flow/scripts/lanes/worker.mjs pool order <name> <Block>…` prints the blocks' tickets
   still to build, block by block, each block in plan order, nothing sorted by depends, and the line that writes them;
   it writes nothing.
2. **Shown against what the pool holds.**
3. **Written on the operator's word** with the last line printed: `worker.mjs pool <name> replace <ID> …`, or, with
   nothing left to build, `remove` of what the pool holds, which leaves it empty (`--clear` removes it, on the
   operator's word alone). The operator may reorder the pool on the board; a refill puts back the block order, which
   the run says before it writes.
4. **The lanes:** the run names the lanes that take the pool and those that do not, and prints
   `node .claude-flow/scripts/lanes/worker.mjs assign <lane id> append <name>` (or `prepend`, ahead of its other
   pools; the name quoted for the shell as the last line of step 1 quotes it), to run on the operator's word on each
   machine whose lanes take it: a lane's list is its machine's own.

A ticket filed after the fill is not in the pool. On the operator's word it is appended with
`worker.mjs pool <name> append <ID>`.

## The report

Each pool written and its lanes, the lines for other machines, what was shown but not written.
