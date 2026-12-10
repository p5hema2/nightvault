---
kind: normative
purpose: The four places of the flow's files and settings, how scripts are started, and the flow's ignore files.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Where things live

No flow script imports the project's code. The flow reaches the project through the
[sandbox seam](../5-worker/05-instance-up.md), its hooks, and a few of its files loaded at run time when present (the
project's config, `config.project.yaml`).

## The four places

| Place | What lives there |
| --- | --- |
| **The flow's files**, a copy in the project's tree that the init brings and an update replaces, versioned on its own ([the plugin](01-plugin.md)) | the flow's code, board, vocabulary, commands, agents, rules, ignore files and README, in its three folders `.claude-flow/`, `.claude/commands/flow/` and `.claude/agents/flow/` |
| **The coordination branch** | only the state all machines share, written by the flow |
| **The base branch** | the code; every ticket, written by every landing; the project's settings for the flow, its rules, its git hook files and its own agents; the session hooks' registration in `.claude/settings.json`; `CLAUDE.md` |
| **This machine only**, never committed | `.claude-flow/runtime/` ([a lane](../4-lanes/01-lane.md)); `.claude-flow/config.local.yaml`, with the [lane limits](../4-lanes/03-limits.md) and [external reviewers](../5-worker/11-review.md#external-reviewers); `.claude-flow/tickets/<ID>/logs/`, the links to the sessions' transcripts and the process-optimizer's analysis; the `flow-*` files and `refs/flow/*` in the git dirs, the slot registry among them |

Every JSON file the flow keeps on this machine, in `.claude-flow/runtime/`, the git dirs and `~/.config/claude-flow/`,
ends in `.json` or `.jsonl` and has its schema in [`.claude-flow/schemas/`](../../../schemas/), through which alone it
is read and written; one that does not match is named with its field and read as an unreadable one.

The flow owns every path of its three folders but for the project's (`flowOwned` of `lib/flow-owned.mjs`).
`.claude-flow/README.md`, a file of the flow's, says for each path who owns it, whether the project edits it and what
an update does to it.

## How the flow starts its scripts

The flow starts and prints its scripts by their path, `node .claude-flow/scripts/…`, never through a package script of
the project (`roots.test.mjs` holds it).

## The flow's ignore files

`.claude-flow/.gitignore` keeps this machine's state out of git. A project's ignore line on a flow folder or a file
name such as `*.log` still keeps the copy out, and the init then makes no pull request; the init writes no root
ignore.

The build writes an `.ignore` and a `.gitattributes` into each of the three folders of the payload, never into the
flow's own repository.
