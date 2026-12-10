---
kind: normative
purpose: What the ticket check holds a ticket to, and what models, titles, stories and plan fields must hold.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The ticket checks

The frontmatter is the only source of status, type, scope, priority, estimate, effort and dependencies; a sentence
"this is done" in the body is drift, and a question about the tickets is answered from the frontmatter. Tickets at
`uat`, `done` and `dropped` are records and keep their title.

`check-tickets.mjs` checks every ticket, in [the gate](../5-worker/16-slot-and-gate.md#the-gate), for exactly this:
its frontmatter matches [the ticket's schema](../../../schemas/ticket.schema.json), every ID in `depends` names
a ticket that exists, and the `##` sections stand in the fixed order of [the example ticket](example-ticket.md).
It checks nothing else.

## The model

The head of the Developer Notice names the model the ticket builds on (a pattern in the code, a design, a reference
implementation) by path, link or ticket ID, or says there is none; whoever implements the ticket follows it. A model
another ticket makes is named by that ticket's ID and its files, and that ticket goes into `depends`, so this one
waits for it.

## Title and story

A title is best kept to 100 characters, a recommendation that no script checks; a
[commit subject](../5-worker/09-implement.md#commits) words a longer one shorter.

At `todo`, `reopened`, `wip` and `needs-input` the user story is the one sentence
`As a <role>, I want <goal>, so that <benefit>.`

## Plan fields

`target_version`, `milestone` and `released_in` are the operator's words; none of them orders the work, which
[the pools](../3-pools/02-pools.md) do.

`ticket-set.mjs` sets, changes or empties `target_version` and [`covers`](../1-requirements/01-register.md#covers) on
many tickets in one commit on a [filing branch](01-filing.md).
