---
description: Walks the operator through tickets parked at `needs-input` — brief, criteria, work log, then each open question with its options, the recommendation and "I don't know" — records the answers and sends the ticket back to the open status it held, `todo` or `reopened`. With a block name it walks the block's parked tickets one after the other and lands the answers once. Use when the operator wants to answer open questions or types `/flow:needs-input [ticket-id|<block name>]`.
---
<!-- managed by the flow -- an update replaces this file -->

# Needs input

The operator answers, Claude leads, the same shape as [`/flow:uat`](uat.md). It runs as
[a walk](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md) (own worktree, ticket files only, ends with
`walk.mjs end`).

## Which tickets

- **`<ticket-id>`**, by its status on the base branch: walked at
  `needs-input`; at `uat` it belongs to [`/flow:uat`](uat.md); at any other status nothing is walked, and the session
  says which status it has.
- **`<block name>`:** [the block's walk](#a-blocks-walk).
- **Alone:** every ticket at `needs-input` (`grep -l '^status: needs-input' .claude-flow/tickets/*/*.md`), block by
  block in the plan's order (`node .claude-flow/scripts/tickets/plan-edit.mjs show`), then the backlog by ID.
- **A question is open** while no `**Answered` marker stands below it. A ticket without an open question is named,
  not walked.

## The steps, per ticket

Each step stands in full under its own heading, even when the question seems clear: the operator answers from what
they read here, not from memory.

1. **Brief:** the ticket, where it came from, its context and its user story, quoted.
2. **Acceptance criteria and demarcation**, each criterion named; "empty" when empty.
3. **The work log in short:** one line per block, what was built without the answer and what was found.
4. **The questions**, `n/N`, one per `AskUserQuestion` call, so that "I don't know" ends the ticket before the next:
   - each other ticket a question names (a duplicate, a dependency, a successor) comes first with steps 1 to 3, each
     under its own heading, so that the operator weighs tickets they have read, not names;
   - check its facts on the base branch; a contradiction corrects the recommendation, the ticket's own kept as an
     option;
   - the ticket's options, the recommendation first and marked "(Recommended)", and always "I don't know". An action
     the operator must do (an access, a key, a manual step) offers only "Done" and "Not yet" beside it. A question
     without options gets two or three and a recommendation, labelled Claude's draft; one asking for a fact gets
     "I'll answer in my own words", and the free text carries the answer. A secret's answer records only that it was
     given ([the template](../../../.claude-flow/rules/flow/2-tickets/example-ticket.md#uat-and-needs-input)).
5. **"Any other topics?"**, only for a ticket without "I don't know".

### A question that reads on its own

Each question and each option reads without the ticket at hand:

- **"What it is about"** opens the question's own text in the dialog, not a message before the call: two or three
  plain sentences on what is decided, in the words of the thing (the label, the mail, the switch), not of the ticket.
- **Each option** says in plain words what happens and what it costs: what changes, what stays, what is built or
  filed, what waits.
- **IDs, spec names, constants and statuses** come at most in brackets after the plain words: "the label 'Report' on
  the page (Task-24)", not "depends on Task-24".
- **The fixed words**, named here in English, are said in the operator's language like the rest: "What it is about",
  "(Recommended)", "I don't know", "Done", "Not yet", "I'll answer in my own words", "Any other topics?", "No, next
  ticket", "Stop the walk here".

## Answered

- Under each question: `**Answered by the operator, YYYY-MM-DD:**` and the answer in their words; one the session
  gives on their word is [a delegated answer](#a-delegated-answer).
- One [work log](../../../.claude-flow/rules/flow/2-tickets/example-ticket.md#the-fixed-form) entry,
  `### YYYY-MM-DD — questions answered`: the answers in short, one that changes the scope named so, and the other
  topics in the operator's words. A new wish among them becomes its own ticket, filed by `tasks-new.mjs`
  ([filing](../../../.claude-flow/rules/flow/2-tickets/01-filing.md)) and committed with the answered ticket
  ([the walk's commits](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md#commits-and-landing)).
- The ticket goes back to the open status it held, `todo` or `reopened`, by `flip-task-status.mjs --back <id>`
  ([statuses](../../../.claude-flow/rules/flow/2-tickets/02-statuses.md)). One an answer makes obsolete goes to
  `dropped` instead, with the reason, on the operator's explicit yes.
- Its Acceptance Criteria take the answers in when the ticket is next worked. An answered ticket in no block is named
  at the end, for its place in [the plan](../../../.claude-flow/rules/flow/3-pools/01-plan.md#changing-it).

## A delegated answer

A standing word of the operator's, in this conversation or by Remote Control ("take the recommendations", "decide
Task-12 as you think best"), lets the session answer the tickets and questions the word names, in the way it names.
It never reads "Answered by the operator".

- "The recommendations" covers only a recommendation the ticket gives, never one Claude drafted. A ticket with a
  question the word does not cover is left whole, as by ["I don't know"](#i-dont-know--the-ticket-is-left-whole), and
  so is one an answer would drop: a drop is never decided on such a word. A ticket with an open action is left whole too:
  only the operator knows it is done. The end names them.
- Steps are written out; no question is asked, and a block's walk goes on.
- The marker is `**Answered by Claude on the operator's word, YYYY-MM-DD:**`, then the answer and the word, quoted,
  with where and when: `(the operator, this conversation, 2026-11-25 14:10: "take the recommendations")`. The work log
  entry is `### YYYY-MM-DD — questions answered on the operator's word`, with the same quote, and the status goes back
  as under [Answered](#answered).

## "Not yet" — the action stays open

As [Answering questions](../../../.claude-flow/rules/flow/6-acceptance/02-needs-input.md) says; the end names it.

## "I don't know" — the ticket is left whole

"I don't know" moves the walk on without the ticket's other questions. Nothing of the ticket is written; it stays at
`needs-input` and the end names it.

## A block's walk

`/flow:needs-input <block name>` takes the block's tickets at `needs-input` on `origin/<base>` with an open question,
taken at the start in the block's order; one without an open question is passed over. With none, say so and end.

- Each gets [the steps](#the-steps-per-ticket), and is recorded and committed before the next begins.
- "Any other topics?" offers **No, next ticket** and **Stop the walk here**, the free text carrying a topic; after
  "I don't know" one question offers these two; after the last ticket, neither.
- The operator stops by that option or in any question's free text. A ticket with every question answered, "Not yet"
  included, is recorded; one with a question unanswered is left whole, as by "I don't know"; the tickets not reached
  stay untouched.
- The end names the tickets answered, left at "Not yet", left by "I don't know", left whole at the stop, not reached
  and passed over. What was recorded lands once
  ([commits](../../../.claude-flow/rules/flow/6-acceptance/01-walk.md#commits-and-landing)); nothing recorded, nothing
  lands.

## Not part of it

- **A technical question** is Claude's ([who decides](../../../.claude-flow/rules/flow/5-worker/07-analyse.md#who-decides-what)).
- **A UAT** belongs to [`/flow:uat`](uat.md).
