---
kind: normative
purpose: How a project's requirements become a register and are cut into blocks and tickets.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# Requirements

```mermaid
flowchart LR
  REG["1 The requirements register<br/>one line per requirement of the material"]
  CUT["2 The cut<br/>blocks and tickets"]
  REG -->|"in stages the operator approves"| CUT
  CUT -.->|"each ticket's covers names its lines"| REG
```

[`/flow:requirements-to-tickets`](../../../../.claude/commands/flow/requirements-to-tickets.md) runs both.

1. [The requirements register](01-register.md)
2. [Cutting requirements into tickets](02-cut.md)
