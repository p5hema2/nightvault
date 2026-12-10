---
kind: normative
purpose: The machine and account lane limits, the lane's ticket limit, the week stop and the running-lanes beat.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Lane limits

The limits hold per machine and project, never committed: the `limits:` section of `.claude-flow/config.local.yaml` in
the main checkout ([where things live](../setup/04-places.md)). A change counts from the next start or claim; nothing
running is paused or stopped.

[Its schema](../../../schemas/config.local.schema.json) names each key, what it holds and its default.

## Machine and account

Both hold, so the smaller counts ([starting lanes](02-start.md)); neither enters the
[usage check](../5-worker/02-usage-check.md). [Start alone](01-lane.md#a-lane-of-one-ticket) passes them.

- **The machine** counts active tickets: working and landing sessions and starting lanes; parked, paused and stopped
  tickets count nothing. **The account** counts running lanes; its type, `pro`, `max5x` or `max20x`, is the usage
  reading's tier, a Team seat's that of its subscription.

## The week stop

From `week_stop` on, no ticket of that account type is claimed; what runs goes on.

## A lane's ticket limit

A lane holds at most `N` tickets, 3 by default: its id's entry in `tickets_per_lane`, else its `default`, else 3, so
`tickets_per_lane: 1` or `5` changes it. No other cap holds open claims ([the claim](../5-worker/03-claim.md)).

- **Held** is a ticket in work, waiting in the queue to land ([parked](../5-worker/15-park.md)) or landing.
- **Given back** is a ticket at [`needs-input`](../5-worker/07-analyse.md#parked-never-asked) or
  [handed back](../5-worker/07-analyse.md#handing-back): its claim is released, it counts no more.
- **At the limit** the lane claims nothing and waits, uncounted, until it holds fewer; the wait never ends it.

## Across machines

`RUNNING-LANES.json` on the [coordination branch](../setup/06-coordination.md#its-files) holds an entry per host with its
lanes and its `account_lanes` entry, written by `worker.mjs beat`; the account's limit is the smallest entry of the
hosts counted.
