---
kind: normative
purpose: How the flow comes into a project and where its parts live: plugin, init, update, config, coordination branch, git hooks.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# The flow in a project

The flow runs from a copy of its files in the project's own tree. The flow's repository builds them into a plugin,
whose [`/flow:init`](../../../../.claude/commands/flow/init.md) brings them into a project by one pull request from
`flow/init` that the operator merges.

```mermaid
flowchart TD
  PLUGIN["1 The plugin<br/>built in the flow's repository"]
  INIT["2 The init<br/>/flow:init, one pull request from flow/init"]
  UPDATE["3 Updating the flow<br/>a newer flow's init"]
  PLACES["4 Where things live<br/>four places"]
  CONFIG["5 The project's config<br/>config.project.yaml"]
  COORD["6 The coordination branch<br/>the state every machine shares"]
  HOOKS["7 The git hooks<br/>the flow's marked line first"]

  PLUGIN -->|"/flow:init runs its payload's init"| INIT
  INIT -->|"run again by a newer flow"| UPDATE
  INIT -->|"lays each part in its place"| PLACES
  PLACES -->|"the project's settings"| CONFIG
  PLACES -->|"the shared state"| COORD
  PLACES -->|"the hook files"| HOOKS
```

1. [The plugin](01-plugin.md)
2. [The init](02-init.md)
3. [Updating the flow](03-update.md)
4. [Where things live](04-places.md)
5. [The project's config](05-config.md)
6. [The coordination branch](06-coordination.md)
7. [The git hooks](07-git-hooks.md)

Once the init's pull request is merged, the project's requirements become tickets as
[Requirements](../1-requirements/README.md) says.
