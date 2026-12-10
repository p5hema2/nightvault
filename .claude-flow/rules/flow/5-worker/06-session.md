---
kind: normative
purpose: The lane writes the work brief and opens one interactive session per ticket in a pane: its level, hooks that never wait.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Write the brief, open the session

The lane opens **one interactive Claude session per ticket**, in a pane below its runner
([the lane's window](../4-lanes/01-lane.md#its-window)), under Remote Control, so the operator can read along and
interrupt, at the machine or on the phone. The next ticket starts with a fresh context. The session works in the role
of [`/flow:architekt`](../../../../.claude/commands/flow/architekt.md) and carries its ticket to `uat`, merged into the
base branch, without pausing and without asking. It builds one ticket, the only one with an
[instance](05-instance-up.md), and analyses none ahead.

## The brief

The lane writes the session's first prompt to `.claude-flow/runtime/<lane id>.prompt` and passes it from there. The
brief names the ticket, its worktree and the starting checkout, and says how the session queues, parks, pauses, stops and ends; the [inboxes](../4-lanes/07-inboxes.md) follow it.

## The session

How `lane.mjs` starts `claude`, and its environment (`FLOW_LANE` ([the lane's id](../4-lanes/01-lane.md#its-id-and-name)),
`FLOW_TICKET` …), is its JSDoc. `FLOW_LANES_RUNNING` gives each command the number of lanes running on the machine;
what a project makes of it is for its testing rules (`docs.testing`).

- **Its level**: `--effort` and `--settings` from the ticket's [mode](../2-tickets/03-estimate.md#the-mode), else from
  `session` of `config.project.yaml`; with neither, the person's own default holds.
- **A credential never leaves the machine**: not into a commit, a ticket, a pull request or a prompt.
- **Stage and production move only on an explicit instruction** of the operator: no session deploys, publishes or
  changes an environment on its own.

## Never waiting for a person

Nothing in the flow answers a CLI dialog ([how a session is read](../board/01-watch.md#how-a-session-is-read)), and only the dialog
reaches the operator's phone. So a session never causes one: a question parks the ticket
([who decides what](07-analyse.md#who-decides-what)), and `no-ask.mjs` and `no-glob-rm.mjs` refuse what would open a
CLI dialog and name the safe form ([the session hooks](../setup/07-git-hooks.md#the-session-hooks)).
