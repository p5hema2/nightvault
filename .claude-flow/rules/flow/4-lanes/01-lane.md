---
kind: normative
purpose: A lane's id, name, feed and pool list, its tmux window and runner, its runtime files, and the single-ticket worker.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# A lane

A lane takes ticket after ticket from its **feed** and hands each to a session of its own
([the worker](../5-worker/README.md)). **A ticket is built only by a lane**: a lane of pools or **Start alone**, never
by a session that claims it for itself. **A block is no lane's property**: any number of lanes, on any machines, work
one block, each on a different ticket; the ticket's [claim](../5-worker/03-claim.md) is the one lock. A lane is also
called a worker, and a lane of one ticket its ticket's own worker; a session a lane's runner opens is a worker's
session.

## Its id and name

A lane is named `<host>/<lane id>`, the host being the hostname of its first run; a claim's `Claimed-on:` carries it,
and so does every status line. The id is independent of the feed:

- `lane-<n>`, a lane of pools, the next free number from 1 when + Lane on the board opens it; `ticket-<id>`, a lane
  of one ticket. Both stand in `FLOW_LANE` of the runner and its sessions.
- `session-…` for another Claude session, and for a plain terminal an id kept in `$(git rev-parse --git-dir)/flow-lane.json`:
  they file tickets and land board commits, and claim none.

A `lane-<n>` may carry a display name (`worker.mjs name`); files and claims keep the id.

A lane's verb names a lane by its id or a block (`worker.mjs lane <block>` prints which lanes a block reaches); with
neither, every lane of this machine.

## Its feed

The feed is `list`, an ordered list of pools, or `ticket`, one ticket (`feeds` of
[`config.flow.yaml`](../2-tickets/02-statuses.md#the-vocabulary-files)).

**A lane of pools works its list** of [pools](../3-pools/02-pools.md) in order, set by `worker.mjs assign` or the
board and read at its next claim, and kept per machine; never configured, it has no pool. With no pool left it takes
nothing new, lands what it holds and ends.

## Its window

A lane is one tmux window, `<project>-<lane id>` (`<project>-<ticket-id>` for one ticket). Its top pane runs the
runner `lane.mjs`, plain Node, which claims each ticket and opens its [session](../5-worker/06-session.md) in a pane
below; a third pane holds a parked ticket's landing ([park](../5-worker/15-park.md#the-landing)).

**Without GitHub a lane waits**: when `origin` does not answer, the runner waits a minute and tries again; nothing is
claimed, queued or landed meanwhile.

## Its runtime files

A lane's files lie in `.claude-flow/runtime/` of the main checkout, never committed; what each file holds is in
[its schema](../../../schemas/).

## A lane of one ticket

**Start alone**, `worker.mjs ticket-start <ID>` or the board's **Start alone**, opens the lane `ticket-<id>` on a
`todo` or `reopened` ticket, also while a lane builds another ticket of its block: the only start of a ticket outside
a pool. It claims the ticket, works it to its merge and ends, taking no next. It asks nothing: past the machine's or
the account's [lane limit](03-limits.md), the usage's reserve lines or the fit it goes ahead, each named in a warning
([the claim check](../5-worker/02-usage-check.md#the-claim-check)). Its verbs are the lane's with `ticket-` and the ID;
the lanes pass its ticket over.
