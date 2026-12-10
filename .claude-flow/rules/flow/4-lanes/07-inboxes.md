---
kind: normative
purpose: Standing instructions in inboxes, /flow:tell, and ticket-tell typing into a running session through its guard.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Telling a lane

A lane opens a fresh session for each ticket, so what its sessions should know waits in an inbox. What a session that
runs now must know is typed into it, through a guard.

## The inboxes

An inbox is a `*.md` file of `.claude-flow/runtime/`: machine-local, never in git.

| File | Read by |
| --- | --- |
| `all.md` | every lane, at each ticket start |
| `lane-<n>.md` | that lane, while it is defined on this machine |
| `ticket-<id>.md` | the next session of that ticket, in any lane, while the ticket is open on the base branch |

At each ticket start the lane puts `all.md`, its own inbox and the ticket's into the session's
[prompt](../5-worker/06-session.md). A session already running does not see a later line.

A line bound to a ticket (`--ticket <ID>`) goes once that ticket lands; any other line stays until the operator deletes
it or empties the inbox by hand. A bound line still reaches every session that reads the inbox until then; a text for
one ticket's running session alone goes by `worker.mjs ticket-tell <ID>`. `worker.mjs sweep` also removes inboxes no
lane or ticket here reads.

## A standing instruction

[`/flow:tell`](../../../../.claude/commands/flow/tell.md) appends a dated line with `worker.mjs tell` to `all.md` or a
lane's inbox, bound to a ticket with `--ticket <ID>`.

## Telling a running session

`worker.mjs ticket-tell` (the board's **Tell**) types a text into the ticket's running session through the guard; a
text it refuses, it names.

With no session running, or with `--inbox`, the text becomes a bound line in the inbox of the lane that claims the
ticket here, else in `ticket-<id>.md`.

## The guard

A keystroke into an open dialog is an *answer*, and its default is often the dangerous one. So `resume`, `stop` and
`ticket-tell` type only through `tellSession` in `worker.mjs`; `pause` and the board type nothing themselves. Never type
into a session with `tmux send-keys`: it skips the guard.

It types only while no dialog shows and sends Enter only when nothing appeared after the text.
