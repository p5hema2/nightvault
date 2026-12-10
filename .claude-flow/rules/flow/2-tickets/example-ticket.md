---
id: Task-0
title: 'The template for a ticket — all twenty fields populated once'
scope: [docs, quality]
type: feature
status: done
statusnote: '2026-09-23, and the note explains what qualifies the status'
prio: P2
target_version: '1.2.0'
milestone: 'Design'
released_in: ['1.2.0']
effort: S
estimate: 4200000
mode: xhigh
ultracode: true
covers: [R-4, R-7]
depends: [Task-1, Task-6]
touches: [.claude-flow/rules/flow, .claude-flow/scripts/tickets/check-tickets.mjs]
created: '2026-09-23T09:12+02:00'
statusdate: '2026-09-23T17:40+02:00'
touched: '2026-09-23T17:40+02:00'
---
<!-- managed by the flow -- an update replaces this file -->

# Task-0 · The template for a ticket — all twenty fields populated once

> This file is not a ticket; [`/flow:ticket-new`][ticket-new] writes tickets in this form.

## The Fixed Form

Every ticket has this body, an empty one too; the headings stay when nothing stands under them yet.

```markdown
# Task-12 · the title

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro
## User Story
## Acceptance Criteria
## Demarcation
## Developer Notice
## UAT
## Needs input
## Work log
## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
```

Exactly these nine `##` headings, in this order; any other heading is a `###` inside one.

| Section | What goes in | Written |
| --- | --- | --- |
| Intro | Why the ticket exists: the finding or the need, measured, by file:line | at creation |
| User Story | `As a <role>, I want <goal>, so that <benefit>.`, technical tickets too ([the checks][checks]) | at creation |
| Acceptance Criteria | The goal: what must hold when done, best as a change to the code that must turn a test red | at creation |
| Demarcation | What is touched, and what explicitly is not | at creation |
| Developer Notice | First the model it builds on ([what a ticket builds on][model]), then files, traps, measurements | the model at creation, the rest then or during `wip` |
| UAT | The test instructions ([below](#uat-and-needs-input)) | before `uat` |
| Needs input | What a person must answer, supply or do: the open questions, and the one that stops the work ([below](#uat-and-needs-input)) | before `needs-input` |
| Work log | One `### YYYY-MM-DD — outcome` entry per step: evidenced, failures included, never rewritten, appended at its end, above `## Agent Breakdown` | during `wip`, as each step ends |
| Agent Breakdown | The agent runs ([below](#agent-breakdown)) | by the commit hook alone |

## UAT and Needs Input

At `uat` the work is finished and measured and waits for a person who clicks it: the one who did the work does not
declare it finished. `needs-input` waits on what only a person can give or do: an answer, an access, a key (never
the key itself in the ticket), a manual step.

```markdown
## UAT

**What to do:** one path through the UI, in steps somebody who did not write the code can follow.

**What is correct:** what has to be on the screen. Not "it works" — the actual expected state.

**What would be wrong:** the failure this change was made against.
```

A change nothing shows (a test, a guard, a refactor) says so under **What to do** and names the command that proves
it; it still goes through `uat`, with no made-up click path. A result that leaves the machine opens its `## UAT` with
a `**Publish:**` block ([its form](../5-worker/13-uat-written.md#a-result-that-leaves-the-machine)).

```markdown
## Needs input

**The question:** one sentence, answerable. Not "how should we handle X?"

**Option A / Option B:** what each costs, what each changes, and what each leaves open.

**My recommendation:** and why.
```

Every open question goes into this section; the status is for the one that stops the work. A question that can wait
sits here while the ticket stays `wip`. A question that blocks the next commit gets the three parts above, and only
then does the ticket go to `needs-input`.

An action a person must do carries only **The question:**, the action in one sentence, and its two answers, **done**
or **not yet**: no options, no recommendation. Which questions are a person's, [who decides what][analyse] says.

## Agent Breakdown

Written by the commit hook alone ([its worktree][worktree]); its columns are in the JSDoc of
`lib/agent-breakdown.mjs`. Two real runs, as the hook writes them:

```markdown
## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 698032a9-b544-43c0-8f21-ee6c3f4d0dbd | main | Task-12 | — | claude-opus-5-5 | xhigh | d28a9d705b9b2267 | — | 121 | 248 | 0 | 263,984 | 66,733,900 | 156,080 | 0 | 0 | 0:25:27.361 | 1:07:03.949 | 2026-09-29 10:09:34 | 2026-09-29 12:28:19 |
| a3e0ca0ca894dbf38 | reviewer | review:counting | review-agent-tokens | claude-opus-5-5 | xhigh | d28a9d705b9b2267 | — | 30 | 60 | 126,171 | 0 | 2,603,333 | 75,904 | 0 | 0 | 0:12:24.554 | 0:13:22.177 | 2026-09-29 10:10:01 | 2026-09-29 10:22:34 |
| **Total** |  |  |  |  |  |  |  | 151 | 308 | 126,171 | 263,984 | 69,337,233 | 231,984 | 0 | 0 | 0:37:51.915 | 1:20:26.126 | 2026-09-29 10:09:34 | 2026-09-29 12:28:19 |
```

## A Ticket's Files

A ticket is a folder, `.claude-flow/tickets/<ID>/`, that holds `<ID>.md` and, as it needs them, `assets/`,
`research/` and [`logs/`][session], nothing else.

- **`assets/`** holds what the work log or the UAT shows, linked as `assets/<file>`.
- **`research/`** holds the research written for this ticket alone.
- **A change to the user interface is shown.** When the ticket's branch changes a file that `paths.ui` of
  `config.project.yaml` names, `assets/` holds screenshots of it at the breakpoints it affects, linked from the work
  log or the UAT. Which breakpoints, and who takes them, the project's testing rules say (`docs.testing`).

## The Twenty Fields

The frontmatter above shows each field once, in the order the tools write them. [The ticket's schema][schema]
declares that order, which fields are required, each one's shape and what it means; [the ticket checks][checks-script]
say what `check-tickets.mjs` checks. The rules of a field stand where it is used: `id`, `scope`, `type`, `status` and
`prio` in [Statuses, types and scopes][statuses]; `effort`, `estimate`, `mode` and `ultracode` in
[the estimate][estimate]; `target_version`, `milestone` and `released_in` in [the plan fields][plan-fields]; `covers`
in [the register][register]. The tools write `created`, `statusdate` and `touched`, a hand never does.

A ticket carries no `kind:` and no other document metadata: its kind is its `status`.

[analyse]: ../5-worker/07-analyse.md#who-decides-what
[checks]: 04-checks.md#title-and-story
[checks-script]: 04-checks.md
[estimate]: 03-estimate.md#the-estimate
[model]: 04-checks.md#the-model
[plan-fields]: 04-checks.md#plan-fields
[register]: ../1-requirements/01-register.md#covers
[schema]: ../../../schemas/ticket.schema.json
[session]: ../5-worker/06-session.md#the-session
[statuses]: 02-statuses.md
[ticket-new]: ../../../../.claude/commands/flow/ticket-new.md
[worktree]: ../5-worker/04-worktree.md#one-checkout-per-session-one-worktree-per-ticket
