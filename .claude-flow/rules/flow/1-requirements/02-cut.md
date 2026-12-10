---
kind: normative
purpose: The staged cut of a project's requirements into blocks and tickets, the planning rules it follows, and its commits.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Cutting requirements into tickets

[`/flow:requirements-to-tickets`][command] cuts a project's requirements (documents, a click dummy, partial designs, a
list) into blocks and tickets. The command holds each stage's steps; this page holds the rules they follow.

## The stages

Six stages (ground, register, map and blocks, tickets per block, write, report), each shown to the operator; the next
starts only on their word. The command holds their steps.

The cut sets a `target_version` only where the operator names one in the run, for the tickets they name it for. It
proposes no version and no `milestone`.

## The planning rules

How a project cuts and delivers its work is its own. The flow imposes none of it. The project writes it as prose in
its planning document, `docs.planning` ([the project's documents](../setup/05-config.md#documents-by-role)). The cut and
[`/flow:plan`](../../../../.claude/commands/flow/plan.md) read it before they cut tickets or fill pools. It says:

- **the slicing style** and its reasons: vertical (a feature end to end), horizontal (a layer or a part of the
  system at a time), or mixed, and where which;
- **the pool layout** and who takes the pools: a pool per block, per stream of blocks, per person, or per person and
  stream ([pools](../3-pools/02-pools.md));
- **when designs come** against the versions: ahead of the version that builds them, with it, or after its function;
- **how a version is accepted**: by whom, against what, and what becomes of the tickets it did not finish.

A skill asks the operator only what the document does not say, each point once where it needs it, and records the
answer there.

## The commits

- **One board commit per block**, the register in the first.
- **A `covers` added to an open ticket**, and each edit or drop a rerun proposes, is a commit of its own after the
  register's.
- **The new blocks and the tickets' places** are coordination commits, written as they are filed.
- **The cut lands once**, by a rebase merge.

[command]: ../../../../.claude/commands/flow/requirements-to-tickets.md
