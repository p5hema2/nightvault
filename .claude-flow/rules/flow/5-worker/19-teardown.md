---
kind: normative
purpose: ExitWorktree, then the teardown hook removes only merged work; orphaned folders.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Tear down

After the [merge](18-merge.md) the session calls `ExitWorktree` with `action: keep`, which returns it to the starting
checkout and removes nothing: the teardown refuses to run inside the worktree it removes. There it runs the
[`teardown` hook](../setup/05-config.md#commands-and-hooks), `node .claude-flow/scripts/lanes/hook.mjs teardown <ID>`,
then [ends](20-end.md).

## The teardown

The hook is the flow's own `teardown.mjs`; a project adds nothing. It removes only merged work; `--force` discards the
rest.

## Orphaned folders

A worktree folder git no longer lists is **orphaned**. `worker.mjs status` lists them; `worker.mjs sweep` removes those
of delivered tickets.
