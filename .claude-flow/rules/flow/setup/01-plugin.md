---
kind: normative
purpose: The flow's repository builds the plugin: payload, managed line, record, versions, release, install, and its own specs and gate.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# The plugin

The flow is developed, tested and released in its own repository. There `build.mjs` of `scripts/plugin/` builds a
local Claude Code plugin, an install package whose `/flow:init` brings the flow into a project by the init's pull
request.

## What it carries

The plugin registers [`/flow:init`](../../../../.claude/commands/flow/init.md) alone, which runs only when typed.

`payload/` holds the flow's files at their project paths ([where things live](04-places.md)); nothing of the
repository's own ships (its configs, hook files, project rules, tickets, settings).

Each payload file but a JSON or SVG one carries the line `managed by the flow -- an update replaces this file`.

The record, `payload/.claude-flow/managed.json`, names the flow's version, the commit built from and every payload
file; `worker.mjs status` prints the version.

## What a build checks

A build empties its output folder and writes it anew; one with a problem exits 1, leaves no build and is built
again. In the payload's text it refuses:

- a Markdown link to a file the payload lacks ([documents by role](05-config.md#documents-by-role));
- a name of the project the flow grew up in, listed in `foreign-names.local.json` at the repository's root, untracked
  and never shipped: the text says "the project's …" instead.

## Versions and releases

The version is `version` in `scripts/plugin/manifest.json`, by semver, and every version is the operator's (the
repository's `CLAUDE.md`). `CHANGELOG.md` beside it holds `## Unreleased` on top, then a `## <version>` per release,
newest first. Each line is `- feat: …`, `- fix: …` or `- breaking: …`; a `breaking` line says what a project does
before it takes that version. The manifest names the newest section's version or, while `## Unreleased` stands on
top, one the operator aims at above it.

A release tags a commit that already names its version in the manifest and as the newest section.
`build.mjs --release <version>` builds it and tags it `flow-v<version>`, the section's lines as the message,
`breaking` lines first. It never pushes or publishes: it prints the commands for the operator's word, and the tag push
passes `pre-push`. The plugin never goes to a public marketplace.

## Installing it

`/plugin marketplace add <output folder>`, then `claude plugin install flow@flow-local --scope user`: the plugin is
the person's, never the project's. Its `/flow:init` runs the payload's init against the session's project; the init
run by its path needs no install. The init's pull request sets `flow@flow-local` false in the project's
`.claude/settings.json`, so a session there loads `/flow:init` from the project's copy.

## The repository's specs and gate

`.claude-flow/scripts/plugin/specs.mjs` runs the flow's specs without an install and is the repository's gate; its
JSDoc says how. Checks of a project's own settings are the project's specs.
