---
description: Files a new ticket — tasks-new.mjs reserves its number and places it at the end of the right block in one coordination commit; then its prose, landed as a board commit. Use when the operator asks for a new ticket or types `/flow:ticket-new <title> --scope <scope>`.
argument-hint: <title> --scope <scope> [--block <name>] [--type <type>] [--prio <prio>] [--mode <level>] [--ultracode|--no-ultracode] (the estimate is the architect's)
---
<!-- managed by the flow -- an update replaces this file -->

# New ticket

This command makes one ticket and puts it into the plan. What a ticket is:
[Tickets](../../../.claude-flow/rules/flow/2-tickets/README.md).

1. **The block.** The block the operator names, else the one that fits, saying which and why; when none fits (a bug, a
   future feature, something the operator must sort), no `--block`: backlog at `needs-input`
   ([where to file](../../../.claude-flow/rules/flow/2-tickets/01-filing.md#where-to-file)).
   `node .claude-flow/scripts/tickets/plan-edit.mjs show` lists the blocks.
2. **The fields**, each in the shape and meaning of [the ticket's schema](../../../.claude-flow/schemas/ticket.schema.json);
   type and scope follow [Statuses, types and scopes](../../../.claude-flow/rules/flow/2-tickets/02-statuses.md#id-type-and-scope).
3. **The estimate** is yours, the architect's; the operator types none. It, the size and the mode follow
   [Estimate, size and mode](../../../.claude-flow/rules/flow/2-tickets/03-estimate.md).
4. **Look, show it, then file it.** Find its [model](../../../.claude-flow/rules/flow/2-tickets/04-checks.md#the-model).
   Show the ticket with its estimate's comparables, then file it without waiting, where
   [Filing a ticket](../../../.claude-flow/rules/flow/2-tickets/01-filing.md#where-to-file) says, with
   `node .claude-flow/scripts/tickets/tasks-new.mjs '<title>'` and the fields as its flags (its JSDoc names them).
5. **The prose**, in the form of [the ticket template](../../../.claude-flow/rules/flow/2-tickets/example-ticket.md):
   each section it writes at creation. A backlog ticket is then flipped to `needs-input`
   (`node .claude-flow/scripts/tickets/flip-task-status.mjs needs-input <ID>`). Check it with
   `node .claude-flow/scripts/tickets/check-tickets.mjs`.
6. **Land it** from a filing worktree as the board commit `docs(tasks): <what the ticket asks> (<ID>)`, by its own
   pull request without the merge slot and the gate, as
   [Filing a ticket](../../../.claude-flow/rules/flow/2-tickets/01-filing.md#the-commits-and-the-landing) says; one
   filed on the branch of the work it belongs to lands with that work.

**Report:** the ID, the title, the scope, the block and its place in it or the backlog, its mode and Ultracode, and
the pull request or the branch it lands with.
