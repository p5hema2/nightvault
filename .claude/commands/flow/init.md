---
description: Takes the flow into the project this session runs in, or keeps it in place, by running the init, whose pull request from `flow/init` the operator merges; `--check` only reports, `--update-config` adds the template keys the config files lack. Use when the operator types `/flow:init [--check] [--update-config]`, or asks to take the flow into a project or set it up.
argument-hint: '[--check] [--update-config]'
disable-model-invocation: true
---
<!-- managed by the flow -- an update replaces this file -->

# Take the flow into this project

The init puts the flow's part of the project in place and names what the project supplies itself. What it sets at
once, what its pull request carries, what it refuses and what follows the merge are in
[The init](../../../.claude-flow/rules/flow/setup/02-init.md); an update of the flow is in
[Updating the flow](../../../.claude-flow/rules/flow/setup/03-update.md).

## Run it

From the root of the project's working tree:

```bash
node .claude-flow/scripts/plugin/init.mjs $ARGUMENTS
```

- Before the first run without `--check`, run it once with `--check`.
- When a `present; never overwritten` line names `--update-config`, ask the operator once whether the init adds the
  keys it names; on a yes, add `--update-config` to the run.
- Do nothing beyond the init. Each item left is the operator's, and its line names the fix.

**Report:** every `[init]` line as printed, the exit code, each item left with its fix, and the next step.
