---
description: Reports where the work stands, or where one ticket stands, for an operator away from the board — every block with its lanes and tickets, the account's usage, what landed and what is stuck. Use when the operator asks for the status or types `/flow:status [<block name>|<ticket ID>]`.
argument-hint: '[<block name or its unique prefix> | <ticket ID>]'
---
<!-- managed by the flow -- an update replaces this file -->

# Status

It reports and acts on nothing.

## Read

In the main checkout:

- the status: `node .claude-flow/scripts/lanes/worker.mjs status ['<block>']`;
- what a ticket's session did last: the last lines of the newest log in `.claude-flow/tickets/<ID>/logs/`, a link to its
  transcript, or the screen of its pane, `tmux capture-pane -p -t <pane>`;
- the windows: `tmux list-windows -F '#I #W'` ([which is which](../../../.claude-flow/rules/flow/4-lanes/01-lane.md));
- the tickets a lane skipped, with their reasons: `.claude-flow/runtime/<lane id>.skipped.json`;
- what landed: `git log origin/<base> --since='24 hours ago' --format='%h %cr %s'`;
- the memory: `free -g`.

**A ticket ID** narrows the report to that ticket: its row, claim, branch, session state and pane, last action.

## Report

A few lines and the status table. Below it:

- **Usage**, as `worker.mjs status` prints it ([how it is counted](../../../.claude-flow/rules/flow/5-worker/02-usage-check.md)).
- **Landed**: what landed, with its pull request numbers.
- **Stuck**:
  - every session the status lists as needing a person, with its state, its last write and the pane to open;
  - an orphaned line of the merge queue, which the next take clears
    ([orphaned lines](../../../.claude-flow/rules/flow/5-worker/14-queue.md#orphaned-lines));
  - a red gate in a log;
  - a ticket parked at `needs-input`;
  - an inbox the status marks `not read` or older than 7 days
    ([what to do](../../../.claude-flow/rules/flow/4-lanes/07-inboxes.md));
  - a ticket a lane skipped, with its reason ([why a lane skips](../../../.claude-flow/rules/flow/5-worker/01-take.md));
  - memory below the board's warning line (`WARN` in `.claude-flow/gui/resources.mjs`).

A remedy is the operator's: link it, do not run it.
