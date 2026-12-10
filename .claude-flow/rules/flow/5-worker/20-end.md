---
kind: normative
purpose: A ticket with friction calls the process-optimizer first; end.mjs checks the outcome against origin and writes the end mark; the lane closes the pane and takes the next ticket.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# End the session

A lane's session always ends with `node .claude-flow/scripts/lanes/end.mjs <ID>`, run from the starting checkout. It
checks the outcome against `origin` and only then writes the end mark. Nothing a session says counts: what does not
hold is refused, naming what is missing; the session fixes that and runs it again. The session never closes itself.

## Friction

Before its end command, a session whose ticket hit friction calls
[`process-optimizer`](../../../../.claude/agents/flow/process-optimizer.md) with its ticket: it parked at `needs-input`, its gate went red more than once, it needed more than one review round, a
lane skipped it, or the session found a rule missing, wrong or in its way. A ticket without friction calls it not.

It writes one analysis file and nothing else: the session files no ticket and changes no rule from it, and names the
file in its report.

## The outcomes

| Outcome | Ends with | The state |
| --- | --- | --- |
| **merged** | `end.mjs <ID>` after the `teardown` hook | merged, at `uat`/`done` |
| **needs-input** | `end.mjs <ID>` after the `teardown` hook | at `needs-input`, its branch pushed ([the code kept](07-analyse.md#the-code-kept-at-needs-input)) |
| **parked** | `--parked` | clean, behind another line ([park](15-park.md#the-session-parks)) |
| **waits-for** | `--waits-for <ID> --note '<text>'` | open, the other ticket in `depends` ([handing back](07-analyse.md#handing-back)) |

## A filing session

A session the runner opened to land a filing ends with `end.mjs <first ticket> --filing`, which refuses while the
filing is open and writes the mark `filed`. One that cannot land it leaves the worktree as it is and runs `end.mjs <first ticket> --filing --note '<why it cannot land>'`: the mark `left`, with that reason, and
the lane names the filing as left open.

## The lane takes over

The lane closes the pane after the session's last turn, its report.

- **Merged, needs-input, parked, waits-for**: the lane [takes its next ticket](01-take.md).
- **A session gone without a mark** (a crash, an `/exit`, a pane closed by hand): the lane
  [ends](../4-lanes/02-start.md#how-a-lane-ends) with the reason `no-mark` and an error code. The runner's pane stays
  open, and `worker.mjs status` and the board name the ticket and the reason. Claim and worktree stay for a person to
  look at; the next start resumes the ticket in a fresh session.
