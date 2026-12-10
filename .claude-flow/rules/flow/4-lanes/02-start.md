---
kind: normative
purpose: Start all and a start of one lane, the start gate's questions, and why and how a lane ends.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Starting lanes

`worker.mjs start`, run inside tmux, opens [lanes](01-lane.md), each in its window of the current tmux session.

## Start all

Without a name, `start` starts this machine's lanes that have a list or hold work, skipping those that run, have
nothing to take, sit at the week reserve or would pass a [limit](03-limits.md). On a fresh machine a lane is given its
pools with `worker.mjs assign lane-1 <pool>` or on the board, then starts with `start lane-1`.

## Start one lane

`start lane-<n>` starts that lane; a lane with no pool and no work in hand is refused.

## The start gate

Starts and resumes refuse while the flow's [hooks](../setup/07-git-hooks.md#when-they-are-not-in-place) are not in
place.

A lane keeps its limits without exception: a start or resume of one lane is refused when the machine's or account's
[limit](03-limits.md) would be passed, or when the week reading is at the
[reserve line](../5-worker/02-usage-check.md) and the lane's first step is a new claim; Start all and Resume all skip
it. Only [Start alone](01-lane.md#a-lane-of-one-ticket) passes them, for its one ticket: it starts with a warning, and
its `ticket-resume` past a limit asks first (`--beyond-limit` answers yes).

## How a lane ends

A session gone without its end mark ([the end](../5-worker/20-end.md#the-lane-takes-over)) ends the lane as
`no-mark`, and a failed runner as `failed`: the runner's pane stays open, and `worker.mjs status` and the board name
the ticket and the reason. Its other end reasons, shown by `worker.mjs status`, are `finish`, `stop`,
`list-finished`, `nothing-ready`, `ticket-done`, `week` (no ready ticket fits up to the week stop) and `aborted`.

The five-hour line ends no lane: the lane waits for the window's reset and claims again.
