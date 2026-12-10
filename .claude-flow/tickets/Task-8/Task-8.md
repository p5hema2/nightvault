---
id: Task-8
title: 'GitHub Actions build only when releases.yml names a new version and its commit'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3000000
depends: []
touches: [.github/workflows/ci.yml, .github/workflows/build.yml, releases.yml, CLAUDE.md, .claude-flow/rules/project/DEPLOY.md]
created: '2026-12-10T16:03+01:00'
statusdate: '2026-12-10T16:03+01:00'
touched: '2026-12-10T16:03+01:00'
---

# Task-8 · GitHub Actions build only when releases.yml names a new version and its commit

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin's decision (2026-12-10): GitHub Actions minutes are limited, so nothing builds on its own any more. Today
`ci.yml` runs on every push to `main` and every pull request, on macOS and Windows (a lane's merge costs two runs, up
to 12 min each, macOS billed tenfold), and `build.yml` on every `v*` tag. A build happens only when Martin asks for a
release, the way dnb-hub does it: a pushed change to a release file naming the version and its commit
(`~/workspace/dnb-hub/infra/releases.yml`, `.github/workflows/deploy-prod.yml`, job `decide`). The local gate
(`git_hooks.pre-push` in `.claude-flow/config.project.yaml`) stays the check of every merge.

As an immediate stop, the workflow `CI` was disabled in GitHub on 2026-12-10 (`gh workflow disable CI`) and its queued
run cancelled; `Build & Release` is still active.

## User Story

As Martin, I want GitHub Actions to build only when I push a new version into `releases.yml`, so that my limited pipeline minutes go to releases and nothing else.

## Acceptance Criteria

- `releases.yml` at the repository root holds the release: `version: <semver>` (e.g. `1.9.0`, a prerelease such as
  `1.9.0-rc.1` allowed) and `commit: <7–40 hex digits>` on `main`. Its introduction is no release (the first entry is
  `1.8.2` at the commit `v1.8.2` points to, so nothing builds when this ticket merges).
- A push to `main` that changes the file's `version` starts one workflow: it checks the entry (the commit is on
  `main`, the tag `v<version>` does not exist yet, the version is greater than the previous entry's), runs the checks
  `ci.yml` runs today on macOS and Windows **at that commit**, packages the six artifacts as `build.yml` does today,
  creates the tag `v<version>` on the commit and publishes the GitHub Release. A refused entry fails in the first job,
  before any macOS or Windows runner starts.
- A push that leaves `version` unchanged (any other change to the file included) and every other push or pull request
  starts no runner at all (trigger `paths: [releases.yml]`, the way dnb-hub's prod workflow does).
- `ci.yml` keeps only `workflow_dispatch` (Martin's manual check) and is the one definition of the checks, which the
  release workflow calls (`workflow_call`), not a copy. The `v*` tag trigger is gone. The `CI` workflow is enabled again
  in GitHub once its push and pull-request triggers are gone from `main`.
- `CLAUDE.md` ("Release process", the `ci.yml` paragraph) and `.claude-flow/rules/project/DEPLOY.md` say how a release
  is asked for and that CI no longer runs on push or pull request.

## Demarcation

Touches: `.github/workflows/`, `releases.yml`, `scripts/set-version.mjs` (if it must read the version from the file
instead of `GITHUB_REF_NAME`), `CLAUDE.md`, `.claude-flow/rules/project/DEPLOY.md`. Not touched: the local gate and the
git hooks, the packaging itself (`electron-builder.yml`, the vendoring), the app. No server, no deploy target: the
GitHub Release stays the only one.

## Developer Notice

**Model:** dnb-hub's `deploy-prod.yml`, job `decide`: `on: push: branches: [main], paths: [releases.yml]` plus
`workflow_dispatch`; it reads the entry of the push's `github.event.before` with `git show "$BEFORE:releases.yml"`,
treats a missing file or an all-zero `before` as "no release", and ends with an empty output (no further job) when the
entry is unchanged. Do it the same here, small: a reader of two keys needs no YAML library (a strict line match in the
shell, or a few lines of Node with no dependency).

A tag pushed with `GITHUB_TOKEN` starts no other workflow, which is fine because nothing triggers on tags any more.
Create the tag only after the checks and the packaging passed, so a failed release leaves no tag behind and the same
entry can be retried by `workflow_dispatch`. A release is a pull request like any change (direct pushes to `main` are
refused): Martin asks for it, a session writes the entry, the PR merges, the push starts the workflow.

`set-version.mjs` today stamps from `GITHUB_REF_NAME`; the version now comes from the entry, through its explicit
argument (`node scripts/set-version.mjs <version>`).

The Windows run of PR #9 (Task-4) failed on `packages/mock-card/src/__tests__/write.test.ts:90` (vitest's 5 s
timeout); it is not this ticket's to fix, but the release's checks will meet it.

## UAT

**What to do:** after the merge, open https://github.com/p5hema2/nightvault/actions. Then ask a session for a release
candidate (`version: 1.9.0-rc.1`, `commit:` the current `main`) and let its pull request merge.

**What is correct:**
- The merge of this ticket and of every other ticket started no run; `gh workflow list` shows `CI` enabled again.
- The `releases.yml` merge started exactly one run: its first job names version and commit; then the checks on macOS
  and Windows, then the packaging; the tag `v1.9.0-rc.1` points to the named commit; the Release carries the six
  artifacts.
- A second PR that only reformats `releases.yml` starts a run whose first job ends with "version unchanged" and no
  macOS or Windows job.
- *Run workflow* on `CI` in the Actions tab still runs the checks on demand.

**What would be wrong:** a run on a normal merge or pull request, a tag before the checks passed, a release of a commit
not on `main`, a second definition of the checks.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
