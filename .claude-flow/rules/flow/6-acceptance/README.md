---
kind: normative
purpose: The operator's walks: answering parked questions and accepting landed tickets, each in a session of its own.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# Answers and acceptance

Two kinds of tickets wait for the operator: one a [worker](../5-worker/README.md) parked at `needs-input` on a
question, and one it landed at `uat`. The operator takes them through a walk with Claude, in a session of its own, for
one ticket or a whole block. The walk records what the operator says in the tickets and lands it on one branch. A
ticket answered or reopened goes back to the [lanes](../4-lanes/README.md); one accepted is `done`.

```mermaid
flowchart TD
  WALK["1 A walk<br/>a session, worktree and branch of its own"]
  NI["2 Answering questions<br/>/flow:needs-input"]
  UAT["3 The UAT<br/>/flow:uat"]

  WALK -->|"tickets parked at needs-input"| NI
  WALK -->|"tickets landed at uat"| UAT
  NI -.->|"the answers land,<br/>the walk ends"| WALK
  UAT -.->|"the decisions land,<br/>the walk ends"| WALK
```

1. [A walk](01-walk.md)
2. [Answering questions](02-needs-input.md)
3. [The UAT](03-uat.md)
