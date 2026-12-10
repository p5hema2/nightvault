---
kind: normative
purpose: The squash merge, the slot released, merge failures, and the main checkout fast-forwarded.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Merge and release

With the slot still held and the pull request [open](17-pull-request.md), the session sets the squash subject
`$SUBJECT`, checks it, merges and releases in one Bash call, in the ticket's worktree. Then it
[tears down](19-teardown.md).

```sh
SUBJECT='<type(scope): … (ID)>' && node .claude-flow/scripts/gate/rebase.mjs --check --subject "$SUBJECT" \
  && git switch --detach && gh pr merge <number> --squash --delete-branch --subject "$SUBJECT" \
  --match-head-commit "$(git rev-parse HEAD)" && node .claude-flow/scripts/lanes/merge-slot.mjs release --ticket <ticket-id>
```

- **One Bash call, chained by `&&`.** `$SUBJECT` lives only in that call, so the check and the merge take the same
  value. A refused check never merges, and a failed merge never releases the slot.
- **`--match-head-commit`** refuses a branch that changed after its gate. No merge goes without it.

Outside a lane, after the release, run `node .claude-flow/scripts/tickets/plan-edit.mjs landed <ID>…` for tickets taken
to `uat` or `dropped` ([the plan](../3-pools/01-plan.md#the-order-inside-a-block)).

Ticket branches squash. A branch the merge slot lands that names no ticket (a walk's, the board's
`board/edits-<time>`) merges by a rebase instead, from a detached `HEAD` as above, so its commits land as they are,
and no later than the head that was gated:
`git switch --detach && gh pr merge <number> --rebase --delete-branch --match-head-commit "$(git rev-parse HEAD)"`,
then the release. A filing lands the same way but [by its own pull request](../2-tickets/01-filing.md#the-commits-and-the-landing),
without the slot and the gate.

## When the merge fails

Read `gh pr view <number> --json state,mergeStateStatus,headRefOid`. Merged: release and [tear down](19-teardown.md).
Base or head moved: keep the slot, `git switch <branch>`, [rebase and gate](16-slot-and-gate.md) again — no fix
attempt. Blocked or no auth: `git switch <branch>`, release and park at `needs-input`.

## The release

`merge-slot.mjs release --ticket <ID>` gives a line up, `--all` every line of the lane.

## The main checkout follows the base branch

The release, the teardown and `end.mjs` fast-forward the main checkout, and nothing ever resets, stashes or switches
it.
