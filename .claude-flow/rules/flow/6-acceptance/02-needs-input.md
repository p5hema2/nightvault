---
kind: normative
purpose: /flow:needs-input walks parked tickets, records the answers and sends each back to its open status.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Answering questions

A worker parks a ticket at `needs-input` on what only a person can answer, supply or do
([Analyse](../5-worker/07-analyse.md)). The operator answers it with
[`/flow:needs-input`](../../../../.claude/commands/flow/needs-input.md), in [a walk](01-walk.md) of its own, opened by
the board's **Answer** or by hand.

The walk writes the answers into the ticket's `## Needs input`, sends the ticket back to the open status it held
([Statuses](../2-tickets/02-statuses.md)) and lands its branch, so a lane can take the ticket again.

What a person must supply or do stands as the question, answered **done** or **not yet**
([the template](../2-tickets/example-ticket.md#uat-and-needs-input)). **Done** answers it like any question. **Not
yet** keeps the action open and leaves the ticket at `needs-input` for the next walk; the walk's other answers are
recorded all the same, and the ticket's commit holds its record without a flip
([commits](01-walk.md#commits-and-landing)).
