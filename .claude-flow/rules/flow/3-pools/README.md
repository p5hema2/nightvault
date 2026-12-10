---
kind: normative
purpose: The plan shows every block in order; pools say what is worked and in what order.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# Plan and pools

The plan holds every block, each with its tickets in working order; it is the overview, and the order blocks are
worked in is a pool's. A pool names the tickets and blocks that lanes work, in its written order, and a lane works its
pools in the order of its list.

```mermaid
flowchart LR
  PLAN["1 The plan<br/>every block, its tickets in order"]
  POOLS["2 Ticket pools<br/>what is worked, in what order"]
  PLAN -->|"/flow:plan fills a pool<br/>with the blocks' tickets"| POOLS
```

1. [The plan](01-plan.md)
2. [Ticket pools](02-pools.md)
