---
kind: normative
purpose: The flow's target picture, then the flow from above — requirements become tickets, tickets are planned in pools, pools go to lanes, lanes hand tickets to workers.
tier: always
---
<!-- managed by the flow -- an update replaces this file -->

# The flow

## The target picture

Every rule, check and line of code of the flow serves one of these points; what serves none goes.

- **Ticket:** one fixed form, as in [the example ticket](2-tickets/example-ticket.md). The frontmatter holds the
  status; the sections fill as the work goes.
- **Block:** tickets grouped under a free-text title, most often one vertical feature. A ticket does not know its
  block: the grouping stands in `PLAN.json` on the coordination branch, the same for every developer. A block has its
  title, an about and the order of its tickets; the blocks have an order. The backlog is every ticket in no block; the
  archive is an ordinary block the board shows below the backlog.
- **Pool:** a grouping of blocks or tickets for the lanes to work, like a notice board in the morning, and nothing
  more. Every pool is shared; a pool is a name and an ordered list. The board and `/flow:plan` fill it; `/flow:plan`
  only groups, it sorts nothing.
- **Lane:** looks at the notice board and works the tickets of its pools: its pools in the order of its list, each
  from the top. A block offers its open tickets by rank: bugs first, then `reopened`, then `todo`, each in block
  order; `prio` does not count. The lane takes the first ticket that is open, unclaimed, whose `depends` are at `uat`
  or `done`, and that fits the limits. While a ticket waits to land, the lane works on, up to its ticket limit.
- **Worker:** started by a lane or by hand. It brings its instance up, makes its worktree from the newest state of
  the development branch (`base_branch`, any name: main, master, develop …), works the ticket there, and rebases
  onto that branch before it lands.
- **Limits:** active tickets per machine, lanes per account, tickets per lane. At the five-hour line a lane waits; at
  the week stop it ends; an estimate that does not fit the rest of the week is skipped. A lane keeps its limits
  without exception; only Start alone passes them, for one ticket.
- **Growth:** a new rule, check or automation comes only on the operator's word, or because one of these points
  needs it to run without the operator. A review finding Claude solves by common sense is answered "not needed"; an
  incident is fixed, not answered with a guard.

## The way of a ticket

Requirements become tickets, tickets are planned in pools, pools go to lanes, and a lane hands each ticket to a worker
session that carries it to the merge. The operator answers what a worker parks and accepts what it lands: `done`, or
`reopened` for a lane to take again. A ticket that waits on a person is parked at `needs-input` for what only a person
can answer, supply or do; one that waits on other work is held back by its `depends`. The [index](INDEX.md) lists
every file and when to read it. The flow's ground rules stand in its section of
the project's `CLAUDE.md`.

```mermaid
flowchart TD
  SETUP["The flow in a project<br/>setup/"]
  REQ["Requirements<br/>1-requirements/"]
  TIC["Tickets<br/>2-tickets/"]
  POOL["Plan and pools<br/>3-pools/"]
  LANE["Lanes<br/>4-lanes/"]
  WORK["The worker<br/>5-worker/"]
  ACC["Answers and acceptance<br/>6-acceptance/"]
  BOARD["The board's pages<br/>board/"]

  SETUP -.->|"brings the flow into the project"| REQ
  REQ -->|"cut into"| TIC
  TIC -->|"planned in"| POOL
  POOL -->|"worked by, each ticket once its depends are met"| LANE
  LANE -->|"hands each ticket to"| WORK
  WORK -->|"parked at needs-input,<br/>landed at uat"| ACC
  ACC -->|"back to todo or reopened"| LANE
  BOARD -.->|"shows the work, steers the lanes"| LANE
```

- [Requirements](1-requirements/README.md)
- [Tickets](2-tickets/README.md)
- [Plan and pools](3-pools/README.md)
- [Lanes](4-lanes/README.md)
- [The worker](5-worker/README.md)
- [Answers and acceptance](6-acceptance/README.md)
- [The board's pages](board/README.md)
- [The flow in a project](setup/README.md)
- [How we write](writing.md)
