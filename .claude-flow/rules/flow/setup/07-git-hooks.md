---
kind: normative
purpose: The flow's marked hook line, the hooks path, pre-commit, commit-msg and pre-push rules, and the session hooks' registration.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The git hooks

Git has one file per hook; the project owns the files and its hook manager. The flow's part is
`.claude-flow/scripts/gate/flow-hook.mjs`. Each hook file it serves starts with one marked line, the first that is not
the shebang, a blank or a comment:

```sh
node .claude-flow/scripts/gate/flow-hook.mjs <event> "$@" || exit 1 # flow-hook: runs first; the project's steps follow
```

The flow's steps run first, and a red one stops the hook. The init puts the line first and touches no other line; the
project's tooling never removes or reorders it. No commit uses `--no-verify`, and no push but those
[`pre-push`](#pre-push) names. The base branch is never force-pushed.

## The hooks folder

The hook files are in `git_hooks_dir`, else in the folder a git config's `core.hooksPath` names, else in
`.claude-flow/hooks/`, which a session start and the init then set as `core.hooksPath`; while a hook file in git's own
folder would stop running, they leave it unset until its steps move into `git_hooks` or below the marked line.

## The project's steps

They are `git_hooks` of `config.project.yaml`. The flow writes its line into the file of each of its own events and of
every hook the map names. They run after the flow's steps, with the hook's arguments and stdin; `git_hooks.pre-push`
is the gate's command and runs only in [the gate](../5-worker/16-slot-and-gate.md#the-gate), never in the hook.

## What each event runs

What `flow-hook.mjs` runs at each event is in its JSDoc: `pre-commit` runs the ticket check and writes the Agent
Breakdown. `git_hooks.commit-msg` is the project's message check; no check holds a subject to a length.

## `pre-push`

The base branch takes landings only, the merge of a pull request, never a push. The hook refuses a push that deletes the
base on any remote or moves it on `origin`, and a push without a green gate
([the gate](../5-worker/16-slot-and-gate.md#the-gate)); a deletion alone passes. A push whose every tip changes, against
`origin`'s base branch, only files in the tickets folder needs no gate: the ticket check runs on the tickets it sends,
and passes it or refuses it, naming the ticket. So [a filing](../2-tickets/01-filing.md#the-commits-and-the-landing)
pushes with `git push -u origin HEAD`.

Pushed with `--no-verify`: the flow's own writes of the `coordination` branch and of a claim commit, and a ticket's own
branch at [`needs-input`](../5-worker/07-analyse.md#the-code-kept-at-needs-input). Never the base.

## The session hooks

[The init](02-init.md) registers the flow's session hooks (`account-mark`, `no-ask`, `no-glob-rm`)
in `.claude/settings.json`; `disableAllHooks: true` turns them off.

## When they are not in place

`flow-hook.mjs check` names each problem with its fix. While one stands,
[the gate](../5-worker/16-slot-and-gate.md#the-gate) and [a lane's start](../4-lanes/02-start.md#the-start-gate) refuse; the start also refuses while a session hook is not
registered or every hook is off. A missing file or line takes the init and the merge of its pull request.
