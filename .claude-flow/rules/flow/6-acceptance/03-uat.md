---
kind: normative
purpose: /flow:uat walks a ticket's UAT points, publishes on the operator's word, and ends in reopen or done.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The UAT

A ticket at `uat` has merged and waits for the operator's acceptance. The operator runs its UAT with
[`/flow:uat`](../../../../.claude/commands/flow/uat.md), in [a walk](01-walk.md) of its own, against the project's UAT
environment, or locally without one. Claude leads it, as the command says. A block name walks the block's tickets at
`uat` together ([the block's walk](../../../../.claude/commands/flow/uat.md#a-blocks-walk)).

## The sign-off

**"Would you sign the ticket as delivered?"**

- **No → reopen**, when a point fails an acceptance criterion, or a finding changes the deliverable before anything
  relies on it. The findings join the Acceptance Criteria and the ticket goes from `uat` to `reopened`, and it ends
  at `uat` once more.
- **Yes, but more is wanted → done with a follow-up**, when what was delivered is accepted and the finding is a new
  wish that stands on its own. The wish becomes a ticket, its Intro naming the accepted ticket and quoting the
  finding; the UAT entry names the new one.
- **Yes → done**, when nothing is left.
- **Not yet → left at `uat`**, for the reason the operator gives. Its entry names it, a publish step not out after
  **Not now** or a failed tool included, and the next walk asks it.

A follow-up or a bug the walk files goes to the block it belongs to, technically or by subject: the walked ticket's
block, another block, or the backlog when none fits.

`done` is [the operator's alone](../2-tickets/02-statuses.md): Claude sets it only on their word in the walk.

## Publishing

A publish step of [a result that leaves the machine](../5-worker/13-uat-written.md#a-result-that-leaves-the-machine)
goes out only on the operator's **Publish** for that step: nothing goes out before it or beyond it. The flow has
no publishing tool of its own.
