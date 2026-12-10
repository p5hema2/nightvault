---
kind: normative
purpose: A ticket behind another line parks; the lane works on, readies the landing and resumes the session when its line is first.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Park

A finished ticket whose line waits behind another in the [merge queue](14-queue.md) always parks, and the lane works
its next ticket, so the merge slot is the only limit of throughput. Parking has no limit of its own: the lane's
[ticket limit](../4-lanes/03-limits.md#a-lanes-ticket-limit) left the ticket room at its claim. A parked ticket keeps
its line.

```mermaid
flowchart TD
  PARK["The session parks<br/>end.mjs --parked"]
  NEXT["The lane opens its next ticket<br/>in a new session"]
  TAKE["The lane queues it again<br/>merge-slot.mjs take"]
  HOLD["Held<br/>its line released"]
  NI["At needs-input<br/>by the lane, the refusal its question"]
  REST["1 Rest<br/>the working session frozen, its instance down"]
  READY["2 Readying<br/>rebase.mjs, renew, up"]
  RESUME["3 Resume<br/>the parked session lands"]
  LIFT["4 Lift<br/>the working session thawed"]
  GONE["The record goes"]

  PARK --> NEXT
  PARK --> TAKE
  TAKE -->|"a failure: again after a backoff"| TAKE
  TAKE -->|"exit 0: the slot held"| REST
  TAKE -->|"a refusal: a fix wake"| REST
  TAKE -.->|"held"| HOLD
  TAKE -->|"the same refusal after a fix,<br/>or a third"| NI
  NI --> GONE
  NI -.->|"failed thrice"| HOLD
  REST --> READY --> RESUME
  REST -->|"a fix wake"| RESUME
  RESUME --> LIFT
  LIFT -->|"merged or at needs-input"| GONE
  LIFT -->|"the fix: parked again"| TAKE
  LIFT -.->|"no end mark"| HOLD
```

## The session parks

When `take --park` exits 11, the session does the steps `take` prints (the `down` hook, a work-log line and its
commit), lands and releases nothing, and ends with `end.mjs <ID> --parked` ([its checks](20-end.md#the-outcomes)). The
lane then opens its next ticket; claim, worktree and branch stay.

## The lane queues it again

The lane queues each parked ticket again with `merge-slot.mjs take`. A refusal wakes the session to fix the branch; the
same refusal after a fix, or a third in a row, puts the ticket [at needs-input by the lane](#needs-input-by-the-lane).

## Needs input, by the lane

The lane releases the line and runs `park-at-needs-input.mjs`, the route of
[the code kept at needs-input](07-analyse.md#the-code-kept-at-needs-input) with the refusal as the question, without a
session; a run that fails three times is held for a person. The operator answers with
[`/flow:needs-input`](../../../../.claude/commands/flow/needs-input.md).

## The landing

A lane runs one landing at a time: it rests the working session (frozen, instance down), readies the parked ticket
(`rebase.mjs`, `renew`, `up`) and resumes its session, so it runs one session and one instance at a time.

The resumed session lands from [the gate](16-slot-and-gate.md#the-gate) to [`end.mjs`](20-end.md), never `--parked`, and
brings no instance up unless `rebase.mjs --check` says the base moved again. A fix wake fixes the branch, runs no take,
push or merge, and ends `--parked` again, at any place of its line or with none.

Afterwards the lane thaws the working session and brings its instance up.

## The lane waits for its parked tickets

A lane out of work waits while a parked ticket of its own remains.
