---
description: Cuts a project's requirements into a register, blocks and tickets in six stages the operator approves. Use when the operator wants requirements, a specification, a click dummy, designs or a feature list turned into tickets, or types `/flow:requirements-to-tickets [<path or text>…]`.
argument-hint: '[<path or text>…]'
---
<!-- managed by the flow -- an update replaces this file -->

# Requirements to tickets

The run cuts what the material says, never a vision of its own, into blocks of tickets, each requirement followed to
its tickets or to the operator's decision. It runs the six stages of [the cut][cut], each ending in what it shows the
operator; before stage 5 nothing is committed or filed. Script paths are relative to `.claude-flow/scripts/`
([places][places]).

**The run decides what is not the operator's.** It asks only for the material, the approvals, the answers that block the
cut and, once each where the documents are silent, the slicing style, when designs come and where they are made. For a
document it writes whose role `docs` leaves unnamed, it asks once for the path and writes it into `config.project.yaml`
([config][config]); no default path. It makes and shows, never asks, the estimates, areas, models,
`depends`, the split and every technical choice ([who decides what][analyse]). Mode, Ultracode and `target_version` it
sets only on the operator's word ([estimate][estimate], [cut][cut]).

**The working sheet**, `.claude-flow/runtime/requirements/<slug>.md`, never committed, is written after every stage; a
found sheet resumes on the operator's word; it and the filing worktree go after the landing; a run ended early keeps them.

## 1. Ground

On a fresh base, the run reads, writing nothing:

- the plan, `tickets/plan-edit.mjs show`; what open tickets cover, `tickets/requirements.mjs check`, or without a
  register their titles, `covers` and Demarcation;
- the documents by role ([config][config]): the requirements, the planning rules and the designs, which the run
  writes, and the coding standards and the architecture, which it only reads; a role unnamed is noted (asked as above);
- the planning rules ([cut][cut]); the areas, `lanes/agents.mjs`; the estimate source ([estimate][estimate]);
- the material, the arguments or asked for: each source with its kind, size, whether git tracks it, and whether this
  is a [rerun](#a-rerun).

**Shown:** all of it. The operator confirms the sources.

## 2. Register

- **The draft stands uncommitted** in a filing worktree, `tickets/filing-open.mjs <slug>-<YYYYMMDD>` ([filing][where]).
- **Every statement becomes one line** of [the register][register], under the material's own feature grouping; each
  source's lines are shown when it is done. A source is named by its own title and section, or by its
  repository path where git tracks it, never by a path on this machine. A source outside git is read in place, never
  copied into the repository, a ticket or its `assets/`.
- **Only blocking questions**, without whose answer a feature cannot be cut, go to the operator, with options, costs
  and a recommendation; an answer becomes a register line; one left open marks its feature's lines open
  ([register][register]). Other questions go into the `## Needs input` of the ticket
  their work meets.

**Shown:** the register by source, the counts by class, the blocking questions, and lines that say the same thing,
merged with both sources.

## 3. Map and blocks

- **The map:** features in the order users go through them, each with what it needs.
- **The slicing style**, from the planning rules or asked once ([cut][cut]), the answer for `docs.planning`. **When
  designs come** and **where they are made** (a Design Artifact in Claude, [design][design], or the operator's tool),
  where the documents are silent, are asked once the cut has a design ticket; the answers go to `docs.planning` and
  `docs.designs`.
- **The blocks** ([plan][plan]): an existing block whose name and `about` hold the work takes it, else a new one.
- **How far:** the operator may cut only some blocks; the rest's lines become `uncut: <reason>`.

**Shown:** the map, the style and its source, the blocks, new or existing, with their `about`, their lines and an
existing block's tickets, and the paths several blocks touch.

## 4. Tickets per block

For each approved block, in process order: tickets a worker each carries to `uat` in one session, titled as
[`/flow:ticket-new`](ticket-new.md) says, written by [the template][template] and [the checks][checks], each with its
[estimate][estimate] and source and its `covers`.

- **A design ticket goes ahead where no model exists**: no pattern in the code, no design, no reference the material
  names. Scope `design`, it says in the material's words what the design must decide and leaves the form to the
  project. It stands first, and each ticket built on it names `**Model:** the design <ID> makes`. One serves its
  block; a model several blocks share is made once, first, in the block they share. A design that only gives the look
  is a ticket nothing depends on, so a later version can bring it.
- **A piece several tickets need** is built once, ahead of them ([the model][model]).
- **`depends`** follow the work, across blocks too. **Open domain or architecture questions** go into
  `## Needs input`.
- **Nothing twice, nothing dropped:** a line an open ticket serves is proposed for its `covers`, written in stage 5;
  a `wip` ticket is not written, the line named as served by it. Every other
  line of an approved block ends in a ticket's `covers` or a [state][register] with its reason.

**Shown, per block:** the tickets with all of the above and their level, the lines with a state, the `covers`
proposed. A block's approval enters its tickets into the plan.

## 5. Write

In the filing worktree, as [the cut][cut] says:

1. The register with its states, the planning and design answers, and the roles `config.project.yaml` lacked.
2. The new blocks, `tickets/plan-edit.mjs block-add`; a new block stands in no pool ([pools][pools]).
3. The tickets, `tickets/tasks-new.mjs … --block` ([filing][number]), each `depends` target first: the design tickets,
   then block by block.
4. The prose, by [the template][template]: the Intro quotes the covered lines with their IDs, the Developer Notice
   names the model and the estimate's source. A ticket with open questions then goes to
   `tickets/flip-task-status.mjs needs-input`.
5. One board commit per block, its files added by name: `docs(tasks): <block> cut from the requirements (<ID>, …)`, IDs
   in filing order, never a range. With no ticket filed, the register alone: `docs(requirements): <material> into the
   register`. Then each existing ticket's `covers` change by `ticket-set.mjs`, a commit each.
6. `tickets/check-tickets.mjs`; `requirements.mjs check`; `plan-edit.mjs show`.
7. One landing by its own pull request, as a filing lands ([filing][filing]).

A run that cannot go on lands what it filed, keeps the sheet and reports the rest. It never runs `plan-edit.mjs
pending --drop` ([plan][plan]).

## 6. Report

From `requirements.mjs check` on the landed base: requirements to tickets, blocks, design tickets, questions, the pull
request.
**Next:** a new block's tickets run once a pool holds them ([`/flow:plan`](plan.md)), the questions go to
[`/flow:needs-input`](needs-input.md), `uncut` lines wait.

## A rerun

Changed material starts again at stage 1, into the register the project holds, its IDs kept ([register][register]).
`requirements.mjs diff HEAD` in the filing worktree lists the lines added, changed and gone with their tickets. Stage 2 shows it; stage 4 proposes, per
affected ticket:

- **open:** edited, or dropped with `tickets/flip-task-status.mjs dropped` where its lines are gone;
- **`wip`:** named only; the operator may [`/flow:tell`](tell.md) it;
- **`uat` or `done`:** never rewritten; a follow-up ticket in the same block, its Intro naming its predecessor;
- **`dropped`:** nothing.

A new line whose feature was cut keeps that block. Each edit or drop is a commit of its own after the register's:
`docs(tasks): <change> after the requirements changed (<ID>)`.

[cut]: ../../../.claude-flow/rules/flow/1-requirements/02-cut.md
[register]: ../../../.claude-flow/rules/flow/1-requirements/01-register.md
[template]: ../../../.claude-flow/rules/flow/2-tickets/example-ticket.md
[where]: ../../../.claude-flow/rules/flow/2-tickets/01-filing.md#where-to-file
[number]: ../../../.claude-flow/rules/flow/2-tickets/01-filing.md#the-number-and-the-place
[filing]: ../../../.claude-flow/rules/flow/2-tickets/01-filing.md#the-commits-and-the-landing
[estimate]: ../../../.claude-flow/rules/flow/2-tickets/03-estimate.md
[checks]: ../../../.claude-flow/rules/flow/2-tickets/04-checks.md
[model]: ../../../.claude-flow/rules/flow/2-tickets/04-checks.md#the-model
[plan]: ../../../.claude-flow/rules/flow/3-pools/01-plan.md
[pools]: ../../../.claude-flow/rules/flow/3-pools/02-pools.md
[analyse]: ../../../.claude-flow/rules/flow/5-worker/07-analyse.md#who-decides-what
[design]: ../../../.claude-flow/rules/flow/5-worker/08-design.md
[config]: ../../../.claude-flow/rules/flow/setup/05-config.md#documents-by-role
[places]: ../../../.claude-flow/rules/flow/setup/04-places.md
