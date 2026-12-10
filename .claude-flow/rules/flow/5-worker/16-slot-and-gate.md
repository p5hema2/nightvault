---
kind: normative
purpose: In the slot: rebase.mjs, the instance renewed, the gate and its proof, red gates, conflicts, the master run.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Rebase and gate in the slot

Once `take` returns 0 ([the queue](14-queue.md)) the session holds the merge slot. In the ticket's
worktree it rebases, renews the instance and gates, then [pushes](17-pull-request.md). A
landing the lane [readied](15-park.md#the-landing) starts at the gate. `rebase.mjs` and `merge-slot.mjs` run
unpiped: their exit code is the signal.

```mermaid
flowchart TD
  SLOT["The slot held<br/>take returned 0"]
  REB["rebase.mjs"]
  UP["The up hook<br/>none on the docs path"]
  REBUILD["What the rebuild hook printed"]
  OUT["Out of the slot<br/>abort and release,<br/>resolve, take again"]
  GATE["The gate<br/>hook.mjs gate"]
  PUSH["The push"]
  RED["Red<br/>one fix attempt in 10 minutes"]
  AWAY["Fixed outside the slot<br/>released, queued again"]
  BASE["The base fixed in the slot<br/>a commit of its own"]
  STUCK["At needs-input, naming the other ticket<br/>its code kept on its branch,<br/>only the ticket's update lands"]

  SLOT --> REB
  SLOT -->|"a landing the lane readied"| GATE
  REB -->|"exit 0"| UP --> GATE
  REB -->|"exit 3"| REBUILD --> GATE
  REB -.->|"a conflict in a hand-written file"| OUT
  GATE -->|"green"| PUSH
  GATE -.->|"red"| RED
  RED -->|"fixed"| GATE
  RED -.->|"still red"| AWAY
  RED -.->|"the base branch red itself"| BASE --> GATE
  RED -.->|"another ticket's work"| STUCK --> GATE
```

## The rebase

`node .claude-flow/scripts/gate/rebase.mjs` needs the slot and a clean tree. It rebases onto `origin/<base>`.
Exit **0**: the `up` hook, data as it was. Exit **3**: what the `rebuild` hook printed. On the docs path no instance
comes up.

## The gate

The gate is `git_hooks.pre-push` of `config.project.yaml`, run by `node .claude-flow/scripts/lanes/hook.mjs gate`. It
gates `HEAD`'s tree: all the branch lands is committed first, and a later change needs a gate of its own. It checks
every ticket, then runs the project's command with `FLOW_GATE_SCOPE`, `docs` when every changed path matches
`paths.docs_only`, else `full`. Green, it records the proof the flow's `pre-push` looks for.

The docs path is the project's own: its gate decides what a `docs` run checks and writes `docs` into the file
`FLOW_GATE_RAN` names, else the run counts as full. What it runs on each path the project's testing rules say
(`docs.testing`, "The gate").

## A conflict

A conflict in a hand-written file always leaves the slot, so the line behind lands first. At once:

1. `git rebase --abort`, then `merge-slot.mjs release --ticket <ID>`.
2. Outside the slot, the rebase the stop prints; resolve.
3. `take --ticket <ID>` again, at the end of the queue.

## A red gate

- **One fix attempt:** a second gate within 10 minutes; a rerun of a flaky suite counts.
- **Still red:** `release --ticket <ID>`, fix outside the slot, queue again at the end when green.
- **The base branch red itself**, on `origin/<base>` too: keep the slot, fix the base in a commit of its own that names
  the breaking one, and land; past 45 minutes, release and say so in the work log.
- **Another ticket's work**: [needs-input](07-analyse.md#when-the-ticket-cannot-go-on).

## The master run

`node .claude-flow/scripts/lanes/master-run.mjs run` runs the full gate on the newest `origin/<base>` in a worktree of
its own, so that partial gates pile no breakage up. It takes no slot and never starts by itself: the base branch's full
run is the pipeline's, a run by hand the operator's word. While the base is marked red, only its fix
queues (`take --ticket <ID> --fixes-base <tip>`).
