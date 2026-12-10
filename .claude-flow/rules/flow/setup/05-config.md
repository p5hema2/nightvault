---
kind: normative
purpose: config.project.yaml — where the flow meets the project, its schema, how its commands and hooks run, its base branch and its documents by role.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The project's config

`.claude-flow/config.project.yaml`, committed, is where the flow meets the project: the sandbox's verbs, the hooks,
the git hooks and the settings. The flow reads it from the **starting checkout**
([the seam](../5-worker/05-instance-up.md#the-seam)).
[The init](02-init.md) writes every command as `exit 0`, so a ticket runs through at once until the project sets its
own, as its testing rules (`docs.testing`) say.

[Its schema](../../../schemas/config.project.schema.json) names every key, its shape, what it means and what holds
while it is unset; a file that does not match it is refused. The flow's own reader, `lib/yaml.mjs`, takes no block
values (`|`, `>`). The flow's code names no path of the project: the paths it decides by are `paths`.

## Commands and hooks

`commands` maps a key to one shell string, run as `sh -c '<command> "$@"' <key> <arguments>`. The arguments are
appended as to a `package.json` script, so in `a && b` they go to `b`; a command that ends in `;`, `&`, `|| true` or a
pipe misroutes them and goes into a script. A key unset or `exit 0` does nothing and succeeds, its arguments dropped.
Every command runs with `FLOW_ROOT` (the flow's root), `FLOW_LANE` (inside a lane) and `FLOW_TICKET` (the session's
ticket, else the one the worktree's marker names) set.

A hook is a project step at a fixed point, in the ticket's worktree unless its command says otherwise; the schema
names each command's hook, when it runs, its input and what its exit does. `hook.mjs <name>` runs one; `--show`
prints its command. The hook `gate` is `git_hooks.pre-push`, run by [the flow's
gate](../5-worker/16-slot-and-gate.md#the-gate); `teardown` is the flow's own `lanes/teardown.mjs`
([tear down](../5-worker/19-teardown.md)). `instance_ports` and the `sandbox_<verb>` keys are
[the sandbox's verbs](../5-worker/05-instance-up.md#the-verbs); `git_hooks_dir` is the folder of the hook files
([the git hooks](07-git-hooks.md#the-hooks-folder)).

## Base branch

`base_branch` is read from the starting checkout, so a worktree agrees with it; the init sets it.

A ticket's worktree marker records its base. Tickets of another base would land on the wrong branch, so a change of
`base_branch` while they are in work is reported by `worker.mjs status` and the board, and refused, naming them, by the
start, claim and merge steps. Set the old value back, land them, then set the new one.

## Documents by role

The flow's rules, commands and agents name a project document by its role in `docs`, never by a link, which would
dangle in the plugin; [the build](01-plugin.md#what-a-build-checks) refuses one. A session's instructions are no role
but the project's `CLAUDE.md`.

The init's template names the five rule roles at their skeletons in `.claude-flow/rules/project/`
(`CODING-STANDARDS.md`, `ARCHITECTURE-GOAL.md`, `TESTING.md`, `DEPLOY.md`, `PLANNING.md`) and leaves `architecture`,
`designs` and `requirements` unnamed ([the init](02-init.md#what-the-pull-request-carries)).

A project writes its documents its own way. The docs check, `build-docs-index.mjs --check`, holds only the flow's own
files to the frontmatter of [`/flow:doc-release`](../../../../.claude/commands/flow/doc-release.md), and the flow
depends on no head of a project's document.
