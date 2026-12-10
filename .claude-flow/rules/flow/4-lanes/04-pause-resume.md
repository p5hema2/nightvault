---
kind: normative
purpose: Pause freezes a lane's sessions where they stand without a commit; resume carries them on or reopens them.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Pause and resume

`worker.mjs pause` holds a worker where it stands, at once; `resume` carries it on in the same session, its context
intact. Neither makes a commit: worktree, branch and claim stay, and the ticket stays `wip`.

```mermaid
flowchart LR
  WORK["A session at work<br/>its ticket wip"]
  PAUSED["Paused<br/>marks set, commands frozen, instance down"]
  ON["Carried on<br/>the same session, its context intact"]
  REOPEN["Reopened<br/>by the runner, claude --resume"]
  QUEUE["Queued again<br/>a landing session's ticket"]
  GONE["Thrown away"]
  WORK -->|"pause"| PAUSED
  PAUSED -->|"resume, pane alive"| ON
  PAUSED -->|"resume, pane gone"| REOPEN
  PAUSED -->|"resume, landing pane gone"| QUEUE
  PAUSED -.->|"abort"| GONE
```

`ticket-pause` and `ticket-resume` act on one ticket's worker.

## Pause

Pause leaves the merge slot's holder alone, its gate must finish; it takes the session out of the merge queue,
freezes its commands (never its `claude` process) and takes the instance down. The steps are in the JSDoc of
`worker.mjs`.

**A paused session starts nothing**: its new commands are refused with `lane paused -- wait for resume`.

## Resume

Resume carries a paused session on in its pane, its instance up again; with the pane gone the runner reopens it with
`claude --resume`, and a landing session's ticket is queued again. A lane with nothing paused or stopped has its
finish taken back ([Stop and finish](05-stop-finish.md#taking-a-finish-back)).
