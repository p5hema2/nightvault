---
kind: normative
purpose: /flow:init brings the flow's files, config, hook files, settings, rule skeletons and ignore lines by one pull request.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The init

[`/flow:init`][command] runs `init.mjs` from the project's root: the plugin's runs its payload's copy, which
brings the flow's files; the project's own runs the project's copy, which brings none. The init works on the main
checkout of that folder, and the hook line it writes runs the project's own copy. Every tracked file it changes goes
into one pull request from `flow/init`, never into the checkout. It runs again without harm, and `--check` writes
nothing. Its call, lines and exit codes are in the JSDoc of `.claude-flow/scripts/plugin/init.mjs`.

A project on an older flow, from the old plugin or a copy, takes it out by hand first, as the README of the flow's
own repository says in its section "A project on an older flow": the init does not take it out, and only names an
older flow's ignore line where that line keeps the copy out. The steps of a hook file it keeps under `.git/hooks`, its
own or another tool's it wants, move into `git_hooks` of `config.project.yaml` in a commit landed on the base branch,
or below the marked line in `.claude-flow/hooks/` once the init's pull request is merged, and the file goes in each
clone: git runs none of that folder once `core.hooksPath` is set
([the hooks folder](07-git-hooks.md#the-hooks-folder)).

## What it refuses

The flow needs Linux or WSL2, git, Node 22.15+, tmux, `gh` logged in to a GitHub `origin` that allows squash and
rebase merges and lets the account push, and a claude.ai login for Remote Control. The init refuses before it writes
anything when one is missing; a missing tmux it only names, the login it never checks, and while origin lacks the base
branch it opens no pull request and names the push as left.

## What the pull request carries

- **The flow's files**: every file the running flow's `managed.json` lists, and that record; an update also removes
  what the new list lacks. No path the project owns is touched ([the layout](../../../README.md)).
- **The config files** the base lacks, `config.project.yaml` ([the project's config](05-config.md)) and
  `config.tickets.yaml` ([the vocabulary](../2-tickets/02-statuses.md#the-vocabulary-files)); a file the base holds is
  never overwritten.
- **The hook files**, each with the flow's marked line ([the git hooks](07-git-hooks.md)).
- **`.claude/settings.json`**: the flow's session hooks it lacks, after the project's entries, and `flow@flow-local`
  set false.
- **The rule skeletons**: one for each of the five rule roles whose path the config names in
  `.claude-flow/rules/project/` and the base lacks, on every run. A skeleton is plain Markdown and holds only what the
  project fills.
- **The ignore lines**: the flow's three folders in the ignore of each formatter or linter the root `package.json`
  runs that the init knows; any other the project ignores itself.
- **`CLAUDE.md`**: the flow's section between `<!-- flow:start … -->` and `<!-- flow:end -->`, since a session reads
  it first. Its text is `FLOW_SECTION` of `init-parts.mjs`.

## After it

The init names what the project supplies: the commands its config sets, where the lane limits come from, and how to
start the board and a lane. The operator merges the pull request by squash, runs `git pull`, runs the init again, then
runs it with `--check`, which names what is left. What the project then changes, its commands too, lands by pull
request: the pre-push hook refuses every push that moves the base branch. The project fills `config.project.yaml` and
adapts `config.tickets.yaml` and the rule skeletons; a session fills a skeleton only from the operator's word or from
what it finds in the project, naming the source. Lane limits that do not fit are set on each machine
([lane limits](../4-lanes/03-limits.md)).

[command]: ../../../../.claude/commands/flow/init.md
