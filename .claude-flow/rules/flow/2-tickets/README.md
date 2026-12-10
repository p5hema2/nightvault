---
kind: normative
purpose: What a ticket is, how it is filed, its statuses, its estimate and the checks that hold it to its form.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# Tickets

A ticket is one unit of work. It takes the form of the template, is filed with the architect's estimate, moves
through its statuses, and the checks hold it to its form.

```mermaid
flowchart LR
  template["The ticket template"] -->|"gives the form"| filing["Filing a ticket"]
  filing -->|"at todo, or needs-input"| statuses["Statuses, types and scopes"]
  filing -->|"with its estimate"| estimate["Estimate, size and mode"]
  statuses --> checks["The ticket checks"]
  estimate --> checks
```

- [The ticket template](example-ticket.md)
- [Filing a ticket](01-filing.md)
- [Statuses, types and scopes](02-statuses.md)
- [Estimate, size and mode](03-estimate.md)
- [The ticket checks](04-checks.md)
