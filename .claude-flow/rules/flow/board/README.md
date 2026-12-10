---
kind: normative
purpose: The board in the browser and on the console: what the operator decided for it, and where the rest lives.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# The board's pages

The board: [`/flow:gui`](../../../../.claude/commands/flow/gui.md) opens it in the browser,
[`/flow:status`](../../../../.claude/commands/flow/status.md) reports the same work on the console.

- The board has no login; on a single-user workstation that is accepted.
- On the board the operator edits a ticket's body and its plan fields (`target_version`, `milestone`, `released_in`) at
  any status; the status only moves by the flow's paths.
- A removal on the board is the operator's own action; the rule that a session tears down only its own worktree binds
  sessions, not a click.

```mermaid
flowchart TD
  subgraph CONSOLE["on the console"]
    WATCH["1 Watching the work<br/>/flow:status"]
  end
  subgraph BROWSER["in the browser"]
    SERVER["2 The board server<br/>/flow:gui starts it"]
    STREAM["3 The stream and the commands"]
    subgraph PLANTAB["tab Plan"]
      PLAN["4 The Plan tab<br/>blocks and their tickets"]
      FIND["5 Finding a ticket"]
      POOLS["6 Pools and lanes"]
    end
    OVERLAY["7 The ticket overlay"]
    STEER["8 Steering from the board<br/>the verbs as buttons"]
    subgraph OTHERTABS["tabs Live, Needs input, UAT"]
      WORK["9 Work on this machine"]
      TABS["11 Live, Needs input and UAT"]
    end
    TOP["10 The top row and the overview<br/>above every tab"]
    PROG["12 How far a ticket is"]
    TOUR["13 The tour<br/>at the first start"]
  end

  SERVER -->|"the state, pushed"| STREAM
  STREAM -->|"drawn on the page"| TOP
  TOP --> PLANTAB
  TOP --> OTHERTABS
  PLAN -->|"sorted, filtered, folded"| FIND
  PLAN -->|"beside it"| POOLS
  PLANTAB -->|"a ticket row opened"| OVERLAY
  OTHERTABS -->|"a ticket row opened"| OVERLAY
  TABS -->|"in Live"| WORK
  PLANTAB -->|"a button clicked"| STEER
  OTHERTABS -->|"a button clicked"| STEER
  STEER -->|"each click a command"| STREAM
  PROG -.->|"a bar on a running ticket's row"| PLAN
  PROG -.-> TABS
  TOUR -.->|"through every area, once"| TOP
```

- [Watching the work](01-watch.md): the watcher and how a session is read.
- [Pools and lanes on the Plan tab](06-pools-lanes.md): the All lanes bar.
- [Steering from the board](08-steering.md): each capability's home.

What the board steers is told where it happens: the verbs in [Lanes](../4-lanes/README.md), a ticket's way in
[The worker](../5-worker/README.md), the walks in [Answers and acceptance](../6-acceptance/README.md).
