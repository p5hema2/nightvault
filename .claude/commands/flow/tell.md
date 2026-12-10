---
description: Leaves a standing instruction in the inbox of one lane or of every lane, for each new ticket session. Use when the operator types `/flow:tell <lane id|all> [--ticket <ID>] <text>`, or asks to tell the lanes something.
argument-hint: <lane id|all> [--ticket <ID>] <text>
---
<!-- managed by the flow -- an update replaces this file -->

# Tell lanes

Which inbox, who reads it when, and a running session: [Telling a lane](../../../.claude-flow/rules/flow/4-lanes/07-inboxes.md).

Write the text as one line in English, phrased as an instruction, by `node .claude-flow/scripts/lanes/worker.mjs tell`
with the command's target and ticket in front:

```bash
node .claude-flow/scripts/lanes/worker.mjs tell <all|lane-<n>> [--ticket <ID>] '<instruction>'
```

`--ticket <ID>` only makes the line go when that ticket lands: every session reads it until then, and a text for one
ticket's running session alone goes by `worker.mjs ticket-tell <ID>`. An inbox is emptied by hand.

**Report:** the file, its full content now, and when it is read.
