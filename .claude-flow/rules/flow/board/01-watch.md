---
kind: normative
purpose: The watching session, which builds no ticket, and how a session is read.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Watching the work

Away from the board, a Claude session in the main checkout, the watcher, watches the lanes and reports now and then.
The operator starts it by hand, in the tmux window `<project>-watcher`, and has it run `/loop 30m /flow:status`.

The watcher, as every main session, talks about the project, files and rewrites tickets, and starts a ticket with
[Start alone](../4-lanes/01-lane.md#a-lane-of-one-ticket); it builds none, as only a lane does.

No time limit ends a session, and nothing in the flow acts on a quiet one. A session that waits, for a background
task, an answer or a usage limit, is left alone; only the board and the watcher show it.

## How a session is read

A session with a dialog open, or silent for 15 minutes, is listed as needing a person. Nothing in the flow answers a
dialog: open its pane and answer.
