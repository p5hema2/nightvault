---
argument-hint: '<ticket-id>… | <block name>'
description: Runs the UAT of a ticket at `uat` with the operator — brief, criteria, work log, one question per point of its `## UAT`, then the sign-off (reopen, done with a follow-up, done, or left at `uat`), recorded in the ticket and landed. With a block name, one walk and one sign-off for every ticket of the block at `uat`: an assessment of what is covered, a walk of the rest by area. Use when the operator asks for a UAT or types `/flow:uat <ticket-id>…` or `/flow:uat <block name>`.
---
<!-- managed by the flow -- an update replaces this file -->

# UAT

The operator's session, led by Claude, ending in a decision the ticket records; what the operator says is recorded
in their words, never a key, a password or a token they paste. Every `done` of the walk, a ticket's or a block's, is
[the operator's](../../../.claude-flow/rules/flow/2-tickets/02-statuses.md): only their explicit yes in its call
flips it, never a standing word. Several ticket IDs are walked in turn, each decided alone. A block name
([how it is given](../../../.claude-flow/rules/flow/3-pools/01-plan.md#the-file)) runs
[the block's walk](#a-blocks-walk).

## Before the session

- **At `uat` on `origin/<base>`**, else stop and say its status.
- **In [its own worktree](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md#the-worktree)**, against the UAT
  environment ([the config](../../../.claude-flow/schemas/config.project.schema.json)) or locally.
- A **point** is one bullet of "What is correct" in its `## UAT`; its evidence carries out
  "What to do" and rules out "What would be wrong".
- **Show each screenshot** ([where they sit](../../../.claude-flow/rules/flow/2-tickets/example-ticket.md#a-tickets-files))
  with its point; a missing one is a defect to name. One taken in the session goes into the same
  folder, linked from the round's entry.
- **Prepare each point's evidence, read-only**: `git show`, a grep, the named spec run alone (`docs.testing`), a
  request to the UAT environment. What only a write or a click shows takes its recorded proof, a covering spec or
  end-to-end test, or the red and green runs in the work log; without one, the point says so and the step is the
  operator's. Evidence never writes shared state; a publish step is no evidence.

## The five steps

Every question, its fixed answers included,
[reads on its own](needs-input.md#a-question-that-reads-on-its-own): what the operator looks at and what they should
see there, in plain words; "On the phone the buy button is fully in view (<ID>, criterion 3)", not "<ID> C3 OK?".

1. **Brief:** the ticket, its context and user story, in a few lines.
2. **Acceptance criteria and demarcation**, short.
3. **The work log in short:** one line per block.
4. **The guided walk**: one question per point, its evidence in the message right before it, with **OK** and
   **Not OK**; the free text says what is wrong, and a bare Not OK gets one follow-up.
   - **Deploys are said**: with a UAT environment, run `node .claude-flow/scripts/lanes/walk.mjs uat` before and after
     each call that asks points (its head gives `--since` and the exit codes); a deploy in between is said and waited
     out, and its points are asked again, never Not OK for it.
   - **"Any other topics?"** closes the points, in the last call or its own, for what the operator noticed beyond
     them. A ticket that publishes then asks [its publish steps](#a-result-that-leaves-the-machine).
5. **The decision**, in its own call: Claude recommends, the operator decides, and a choice they can make in the
   session joins this call. **"Would you sign the ticket as delivered?"**: **No**, reopen; **Yes, but more is
   wanted**, done with a follow-up; **Yes**, done; **Not yet**, left at `uat`
   ([when each holds](../../../.claude-flow/rules/flow/6-acceptance/03-uat.md#the-sign-off)), `done` only on
   their explicit yes here.

## A result that leaves the machine

A ticket whose `## UAT` opens with a `**Publish:**` block
([its form](../../../.claude-flow/rules/flow/5-worker/13-uat-written.md#a-result-that-leaves-the-machine)) is
published in its walk alone.

- **Its points come first**, on the prepared files in the walk's worktree, a page opened from its file.
- **Its steps follow "Any other topics?"**, before the decision, only when every point passed: nothing that fails a
  point goes out. A topic naming a flaw of it is a failed point, in a block's walk taken by
  [step 4](#4-a-failed-point) first.
- **One question per step**: what goes out, from which file, to where and who can see it there, with **Publish**,
  **Not now** or **Never**, in a block's walk also **Stop the walk here**. **Never** drops the step for good and
  counts as out. **Publish** for that step alone, with the session's own tool
  ([publishing](../../../.claude-flow/rules/flow/6-acceptance/03-uat.md#publishing)); a missing or failing tool is said.
- **A step goes out once**: one an earlier entry records as `Published:` or `Dropped:` is not asked again. After a
  reopen, the fix round keeps the `**Publish:**` block with each step out marked `(published in round N)` or
  `(dropped in round N)`, and a change to what went out is an update step of its own, in the same place.
- **A step not out blocks `done`** ([sign-off](../../../.claude-flow/rules/flow/6-acceptance/03-uat.md#the-sign-off)).

## Recording

Each round writes one [work log](../../../.claude-flow/rules/flow/2-tickets/example-ticket.md#the-fixed-form) entry,
above `## Agent Breakdown`:

```markdown
### YYYY-MM-DD — UAT round N: reopened | done with follow-up | done | left at uat

- Each point: OK, or Not OK and what is wrong; a screenshot the round takes, linked as `assets/<file>`.
- Each publish step: `Published: <what> → <where it went>, HH:MM`, `Dropped: <what>`, or `Not published: <why>`.
- Other topics.
- The decision, and why.
```

**Reopen.** Fold the findings into the Acceptance Criteria under `**UAT round N (YYYY-MM-DD), reopened.**` at their
top, rewriting the criteria they change. `## UAT` stays as it is: the fix round writes round N+1's when it is
finished ([its step](../../../.claude-flow/rules/flow/5-worker/13-uat-written.md)). Then
`flip-task-status.mjs reopened <id>`. **Claude does not start round N+1**: the
operator runs it later, and Claude goes on with its own work.

**Done with a follow-up** files the wish into the block it belongs to
([sign-off](../../../.claude-flow/rules/flow/6-acceptance/03-uat.md#the-sign-off)); the accepted ticket's entry names it. Both done outcomes end in `flip-task-status.mjs done <id>`, on the operator's explicit yes.

**The record lands first**, before a fix branch starts: one commit per ticket, landed once, as
[the walk](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md#commits-and-landing) says; a block's walk commits
as [its record](#6-the-record) says. Once the branch has merged, or nothing was recorded, the walk ends with
`walk.mjs end`, as [the walk](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md#the-end) says.

## A block's walk

`/flow:uat <block name>` takes the block's tickets at `uat` on `origin/<base>` (`plan-edit.mjs show`); one at
another status, signed off by an earlier walk say, stays out. They are fixed at the start
[as in `/flow:needs-input`](needs-input.md#a-blocks-walk); with none, say so and end.
[Before the session](#before-the-session) holds for each. A Not OK concerns its ticket alone.

### 1. The assessment

Read every ticket whole and judge each point on the base branch as it is now, naming a later ticket that changed or
superseded it. Each point gets one class and a one-line reason:

- **must see**: permissions and security, payments and invoices, data loss and migrations, the core flows its users
  walk, what the work log names as not checked, and every point of
  [a ticket that publishes](#a-result-that-leaves-the-machine), never stood for by another;
- **one for many**: points of one kind across tickets (the same dialog, list, or verb on another object); the one
  seen names every point it stands for, and stands for them only once seen OK;
- **covered**: a ticket a recorded run in its work log proves, a point a spec or end-to-end suite proves, a
  documents-only ticket that publishes nothing, a point an earlier block walk's entry saw OK. It names its proof,
  spec file and case, e2e suite and test, or work log entry (ticket and heading), checked on `origin/<base>`; a point
  without one is seen.

Must-see points rank security, money and data first, then the core flows, then the rest.

### 2. The plan

When the assessment skips or merges a point, show the plan, by area: what is seen and what each stands for, then what
is covered with its proof. Ask once, **Walk this plan** or **Change it**, and fold the change in. When every point is
must see, or there are few, say so in one line and start.

### 3. The walk, by area

The points come by area (page, flow, surface), not by ticket, in the plan's rank within each: each one a question as
in [the guided walk](#the-five-steps), its evidence and ticket IDs right before it, the deploy check included; a
one-for-many question names every point it stands for. The options: **OK**, **Not OK**, **Stop the walk here**.

### 4. A failed point

The next call asks per failure **"<the point> failed (<ID>): reopen, done and a bug, or left at `uat`?"**, without
done and a bug for a ticket whose publish step is not out.

- **Reopen**: recorded as in [Recording](#recording), and flipped to `reopened`. Its other points leave the walk; a one-for-many one among them returns each point
  it stood for.
- **Left at `uat`**: its entry names the failure in the operator's words; its other points leave the walk.
- **Done and a bug**: files a bug into the block it belongs to
  ([sign-off](../../../.claude-flow/rules/flow/6-acceptance/03-uat.md#the-sign-off)), its Intro naming the ticket and the failure in the operator's
  words; the ticket goes to `done`. Its other points stay; those unseen at the walk's end lapse with it.
- A failed one-for-many point fails for the ticket it was seen on; each point it stood for is then shown on its own.

### 5. The sign-off

Then come "Any other topics?", the publish steps and, in its own call, **"Would you sign <block name> off as
delivered?"**

- **Yes**: every ticket of the walk still at `uat` with no publish step left goes to `done`, seen, covered or stood
  for alike, unseen points unmarked.
- **Yes, but more is wanted**: the same, and a follow-up filed into the block.
- **No**: the operator names what is missing, one ticket's finding its failed point ([step 4](#4-a-failed-point)),
  any other a bug filed into the block, and the question is asked again for the tickets left. A second No leaves them
  at `uat`, the reason in each entry.

**Stop the walk here** ends the walk; what is decided stays. The normal sign-off question is then asked only for the
tickets with nothing left to see, and names them: every point to see seen OK, itself or through another, or none to see, and no
publish step left. The rest stay at `uat`, their entry naming the points seen OK, which the next walk counts as
covered.

### 6. The record

Each ticket of the walk gets one entry at the walk's end, a reopened one at its reopen: the round's entry
([Recording](#recording)), with

- the heading `### YYYY-MM-DD — Block UAT of <block name>: done | reopened (round N) | done with bug <ID>[, <ID>] | left at uat`;
- what was seen, covered (with proof) and stood for (with the point seen on `<ID>`).

A commit at each decision (a reopen; a done and a bug; the sign-off or stop), subject `docs(tasks): <what> (<IDs>)`.

## What is no UAT point

A technical or open domain question is no UAT point ([`/flow:needs-input`](needs-input.md)).
