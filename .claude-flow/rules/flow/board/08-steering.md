---
kind: normative
purpose: Each capability's home, and what a session may run itself.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Steering from the board

## Each capability's home

Every capability of the flow has one home:

- **The board**: a script's verb, as a button.
- **A command**, `/flow:<name>`: what needs Claude.
- **A session's step**: what a Claude session runs itself: a ticket's session by [its steps](../5-worker/README.md),
  an [abort](../4-lanes/06-abort-remove.md) by the operator's session in the main checkout.

A session may call a read-only print, such as `worker.mjs status` or `usage`, directly. A board verb that changes
something, such as a pause, a stop or an abort, a session runs only on the operator's word, by the board's button or the
shell command its tooltip names. Work whose home is a `/flow:` command runs through that command, never by the script it
wraps: `tasks-new.mjs` behind [`/flow:ticket-new`](../../../../.claude/commands/flow/ticket-new.md) skips the prose and
the landing.
