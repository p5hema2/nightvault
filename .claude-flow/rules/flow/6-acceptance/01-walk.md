---
kind: normative
purpose: A walk's session, worktree, queue line and commits, opened from the board or by hand, and how it ends.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# A walk

A walk runs [`/flow:needs-input`](../../../../.claude/commands/flow/needs-input.md) or
[`/flow:uat`](../../../../.claude/commands/flow/uat.md) for one ticket or a block, in a session, worktree and branch
of its own. It claims nothing, so it runs on any machine.

## The worktree

The walk never works in the main checkout, where the runners take their scripts from. A UAT runs against the
environment that `uat` in [the config](../../../schemas/config.project.schema.json) names, a setting and not the
status of that name. Without it the acceptance runs locally, in the walk's own worktree.

By hand, the session runs
`node .claude-flow/scripts/lanes/walk.mjs open <needs-input|uat> [<ticket-id>|<block name>]` in the starting
checkout, then `EnterWorktree` with the path it prints.

## From the board

The board offers walks only while it runs inside tmux: `walk.mjs run` opens the session in a tmux window of its own,
with `/flow:<walk> <ID or block>`.

## Commits and landing

One commit per ticket, once it is recorded: its record and its flip, if any, and a ticket the walk files for it, both
IDs in the subject. A block's UAT walk commits as
[its command says](../../../../.claude/commands/flow/uat.md#6-the-record). After the last ticket the branch lands once
through [the merge slot](../5-worker/14-queue.md), by rebase; a walk that recorded nothing lands nothing.

It queues with `take --ticket` and the ticket it answered, the first when it answered several.

## The end

Once the branch has merged, or nothing was recorded, the session runs `walk.mjs end` in its worktree; opened by hand, it
leaves with `ExitWorktree` (`keep`) first and runs `walk.mjs end <its worktree>` from the starting checkout.
