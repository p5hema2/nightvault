---
kind: normative
purpose: Who owns each path of the flow's layout in a project, whether the project edits it, and what an update of the flow does to it.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The flow in this project

The flow runs from its own files in this project's tree, beside the project's files. An update of the flow
([the init](rules/flow/setup/02-init.md)) replaces the flow's files. It never overwrites a file of the project's: it
brings one only where origin's base branch lacks it, and in one the base holds it only adds or puts right what the flow
needs.

| Path | Owner | Edit it | An update |
| --- | --- | --- | --- |
| `.claude-flow/scripts/`, `.claude-flow/gui/`, `.claude-flow/rules/flow/`, `.claude-flow/schemas/`, `.claude/commands/flow/`, `.claude/agents/flow/` | the flow | no | replaces the files that changed, adds the new ones and removes those the newer flow lacks |
| `.claude-flow/config.flow.yaml`, `.claude-flow/managed.json`, `.claude-flow/README.md`, `.claude-flow/.gitignore`, `.claude-flow/.ignore`, `.claude-flow/.gitattributes` | the flow | no | replaces them |
| `.claude-flow/config.project.yaml`, `.claude-flow/config.tickets.yaml` | the project | yes | brings each where origin's base branch has none; with `--update-config` adds each key of its template it lacks |
| `.claude-flow/rules/project/` | the project | yes | lays the missing skeleton of each rule `config.project.yaml` names there, as plain Markdown |
| the git hook folder: the one `git_hooks_dir` of `config.project.yaml` names, else the one `core.hooksPath` names, else `.claude-flow/hooks/` | the project | yes, below the flow's marked line, or in `git_hooks` of `config.project.yaml` | creates a missing hook file and puts the marked line first, below any shebang, where it is missing or out of place; nothing else |
| `.claude-flow/tickets/` | the project | through the flow's commands and the board | nothing |
| `.claude/settings.json` | the project | yes | registers the flow's session hooks it lacks and turns the plugin off, keeping the project's entries |
| `.claude/agents/` and `.claude/commands/` outside `flow/` | the project | yes | nothing |
| `CLAUDE.md` | the project | yes, outside the flow's section | adds the flow's section, or puts its current text between the markers, and nothing outside them |
| the ignore files of the project's formatters and linters | the project | yes | adds the line of each flow folder they lack |
| `.claude-flow/config.local.yaml` | this machine, never committed | yes | nothing |
| `.claude-flow/runtime/`, `.claude-flow/tickets/<ID>/logs/` | this machine, never committed | no | nothing |
