---
kind: normative
purpose: A lane takes tickets from its pools one after another and hands each to a worker session; its verbs steer it.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# Lanes

A lane takes tickets from its [pools](../3-pools/README.md) one after another and hands each to a worker session,
which carries it as [the worker](../5-worker/README.md) says. Its verbs steer it.

```mermaid
flowchart TD
  LANE["1 A lane<br/>id, feed and pools, window and runner"]
  START["2 Starting lanes<br/>the start gate, how a lane ends"]
  LIMITS["3 Lane limits<br/>machine, account, tickets per lane, week stop"]
  subgraph VERBS["its verbs"]
    PAUSE["4 Pause and resume"]
    STOP["5 Stop and finish"]
    ABORT["6 Abort and remove"]
    TELL["7 Telling a lane"]
  end

  LANE -->|"is started"| START
  START -->|"counted against"| LIMITS
  VERBS -->|"steer"| LANE
```

1. [A lane](01-lane.md)
2. [Starting lanes](02-start.md)
3. [Lane limits](03-limits.md)
4. [Pause and resume](04-pause-resume.md)
5. [Stop and finish](05-stop-finish.md)
6. [Abort and remove](06-abort-remove.md)
7. [Telling a lane](07-inboxes.md)
