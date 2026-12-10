---
kind: normative
purpose: The lane's walk over its pools for the first ready ticket — bugs, reopened, todo; depends met; unclaimed; skips.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Take the ticket

Below its [ticket limit](../4-lanes/03-limits.md#a-lanes-ticket-limit), the lane takes with `ticket-start.mjs --next`,
then checks the [usage](02-usage-check.md) and [claims](03-claim.md).

## The walk

The lane walks its [pools](../3-pools/02-pools.md) and their blocks as [the target picture](../README.md#the-target-picture)
says, and takes the first ready ticket. A [handed-back](07-analyse.md#handing-back) ticket moves back by its `depends`
alone; nothing is re-sorted.

## Ready

A ticket is ready when:

- it is `todo` or `reopened` on `origin/<base>`;
- every one of its `depends` is at `uat` or `done` on `origin/<base>`;
- nobody claims or holds it ([one claim](03-claim.md)).

Unlanded `depends` that are this lane's parked tickets on one chain make it ready to stack
([stacking](04-worktree.md#stacking)).

## Skips

A refused claim, or an estimate that does not fit up to the week stop, makes the lane skip the ticket and take the next.
Skips for the fit are offered again when the pools run dry; when none fits, the lane ends with the reason `week`.
