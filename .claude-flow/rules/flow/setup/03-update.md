---
kind: normative
purpose: A newer init replaces the flow's files; runners and takes follow the new code; a second clone needs nothing.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Updating the flow

A project updates the flow with the init of a newer plugin, run by its path from the project's root:
`node <plugin folder>/payload/.claude-flow/scripts/plugin/init.mjs`. The update comes in the init's pull request from
`flow/init`, beside what else of the init is due ([the init](02-init.md)).

## Runners and takes follow the flow's code

Running lanes and takes follow the new code once the [base branch](05-config.md#base-branch) on `origin` holds it,
each only while nothing holds it (a runner between tickets); the new code lifts no hold the operator set. One that
cannot says so and stays on the old code. How: the JSDoc of `lib/flow-code.mjs`.

## A second machine or clone

A clone brings its copy of the flow, the hook files, `config.project.yaml` and the session hooks' registration. There
is nothing to install and no init to run.
