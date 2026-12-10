---
kind: normative
purpose: Before a claim the measured usage must be below its line, and a lane's estimate must fit the rest up to the week stop. W, probe, week total.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Check the account's usage

The workers of a machine share its Claude account and the account's two windows, five hours and a week. Two things
refuse a lane's [claim](03-claim.md) from its pools: **the account's measured usage reaching its line, and an estimate
that does not fit in the rest up to the week stop.**

## W and the readings

Every usage figure, estimate and total is in W, the weighted token: a token weighs its model's list price for its kind
in the installed Claude Code's catalog, Opus 5.5 input being 1 W.

The lane reads both windows with a one-word Haiku probe.

## The week total

The week total is a fixed, rough value per subscription, never measured; `worker.mjs usage --week-total` overrides it.

The tier in `~/.claude.json` sets the subscription (`SUBSCRIPTIONS`):

| Tier names | Subscription | Week total | Reserve |
| --- | --- | ---: | ---: |
| `max_20x` | Max 20x | 640 M | 4 % |
| `max_5x`, or none of these | Team / Max 5x | 404 M | 10 % |
| `pro` | Pro | 81 M | 10 % |

The week's line is the account type's `week_stop` ([lane limits](../4-lanes/03-limits.md#the-week-stop)), 100 % minus the reserve
by default; the five hours' is always 100 % minus the reserve.

## The claim check

- **The stop.** The claim is refused at or above the week's line or the five hours', naming the window, the percentage
  and the line. At the week's the lane ends with the reason `week`; at the five hours' it waits for the reset and
  claims again.
- **The fit.** A lane's claim from its pools whose estimate exceeds the remainder, the rest up to the week stop, is
  refused ([skips](01-take.md#skips)).
- **[Start alone](../4-lanes/01-lane.md#a-lane-of-one-ticket)**, a claim of the lane `ticket-<id>`, goes ahead past
  both lines and the fit, with a warning naming each and its numbers.

## The usage report

`worker.mjs usage` prints the windows, the open claims and the
[control report](../2-tickets/03-estimate.md#the-control-report).

## At the limit

At the five-hour limit the session waits for the reset (`autoContinueAtUsageLimit`); the lane gives up its
[queue](14-queue.md) lines until then.
