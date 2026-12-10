---
id: Task-8
title: 'GitHub Actions build only when releases.yml names a new version and its commit'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3000000
depends: []
touches: [.github/workflows/ci.yml, .github/workflows/build.yml, .github/scripts/release-entry.mjs, releases.yml, CLAUDE.md, README.md, .claude-flow/rules/project/DEPLOY.md, .claude-flow/rules/project/TESTING.md, apps/desktop/scripts/set-version.mjs, apps/desktop/scripts/validate-builder-config.mjs]
created: '2026-12-10T16:03+01:00'
statusdate: '2026-12-10T16:13+01:00'
touched: '2026-12-10T16:13+01:00'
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
  macOS or Windows job. (This short Ubuntu job is what criterion 3's "no runner at all" comes to for a push touching
  `releases.yml`: a `paths` filter cannot look at `version`; see the work log.)
- A refused entry (e.g. a `commit` not on `main`, or a version not above `1.9.0-rc.1`) fails in `decide` with the
  reason, and no macOS or Windows job starts.
- *Run workflow* on `CI` in the Actions tab still runs the checks on demand.

**What would be wrong:** a run on a normal merge or pull request, a tag before the checks passed, a release of a commit
not on `main`, a second definition of the checks.

## Needs input

## Work log

### 2026-12-10 — slice planned and built by the session (no area agent: agents.mjs lists none for code)

- **Shape.** `releases.yml` (`version`, `commit`), first entry `1.8.2` at `cef4d88a…` (= `v1.8.2`), so this merge
  releases nothing. `build.yml` keeps its name and packaging, its trigger becomes `push: main, paths: [releases.yml]`
  plus `workflow_dispatch`; a new first job `decide` (ubuntu, `fetch-depth: 0`) reads the entry of the push and of its
  `before`, as dnb-hub's `decide`. `checks` calls `ci.yml` by `workflow_call` with the entry's commit; `build-mac` /
  `build-windows` need it and check out that commit; `release` (the only job with `contents: write`) creates tag and
  Release together through `softprops/action-gh-release` (`tag_name`, `target_commitish`), so a failed run leaves no
  tag. `ci.yml`: only `workflow_dispatch` and `workflow_call` (input `ref`).
- **Reader.** `.github/scripts/release-entry.mjs`, no dependency: `entry` (comments and blank lines, exactly
  `version: <semver without +build>` and `commit: <7–40 hex>`, CRLF tolerated, anything else refused) and `newer`
  (semver 2.0.0 precedence). Technical decisions, mine: the version must be greater than the previous entry AND every
  `v*` tag, because a dispatch has no previous entry and a refused entry left in the file must not slip through one;
  an ambiguous short sha is refused by `git rev-parse --verify`; `set-version.mjs` gets the version as its argument
  (code unchanged, comment updated).
- **Checked on the machine.** actionlint 1.7.7 (docker `rhysd/actionlint`) over both workflows: clean. Prettier on the
  new and changed yml/mjs: clean. The `decide` step, extracted from `build.yml`, run in a scratch git repo over 16
  cases — introduction / zero `before` / reformat only → "nothing to release", exit 0, no outputs; rc.1 by short sha,
  dispatch, rc.2 after a tagged rc.1, rc.10 > rc.1, CRLF → outputs `version` and full `commit`; lower than a tag,
  beta < old rc.1, existing tag on dispatch, commit off main, unknown commit, extra key, `v`-prefixed version, missing
  `before` → exit 1 with the reason. `newer` against the semver spec's examples (alpha < alpha.1 < alpha.beta < beta
  < 2 < 11 < rc.1 < release): right in every pair.
- **Documents.** `CLAUDE.md` ("Release process", the `ci.yml` paragraph, the two guard-script mentions), `README.md`
  (Releasing), `DEPLOY.md`, `TESTING.md` (CI no longer on PRs), the comments of `set-version.mjs` and
  `validate-builder-config.mjs`.
- **Not done here, after the merge:** `gh workflow enable CI` (disabled on 2026-12-10), once `main` holds the new
  `ci.yml`. No external reviewer configured (`external-review.mjs --list` exit 3).

### 2026-12-10 — reviews of d1e833a (reviewer, security), round 1 fixed

- **Reviewer:** (1) `build-windows`'s stamp step ran in pwsh, where `$VERSION` is empty — every release would have
  failed there after the checks: `shell: bash` on both stamp steps. (2) The doc examples in `CLAUDE.md` and `README.md`
  carried a comment after a value, which the reader refuses: comments moved onto lines of their own, both examples run
  through `release-entry.mjs entry -` (accepted). (3) Criterion 3 says a push leaving `version` unchanged "starts no
  runner at all", the UAT a run whose first job ends "version unchanged": a `paths` filter cannot tell the two apart,
  so such a push starts the one short Ubuntu job `decide` and no macOS or Windows runner, as the UAT says — built that
  way, the criterion's text left as the operator wrote it. (4) "a failed run leaves no tag": true only before
  `release`; `CLAUDE.md` and the workflow's head now say so, and that a half-failed `release` needs its Release and
  tag deleted by hand. (5) No concurrency: see security (1).
- **Security:** (1) two runs of one version (a dispatch beside a push) could both pass `decide`, and softprops would
  update the first Release with the second's artifacts: `release` is serialised per version (`concurrency:
  release-v<version>`) and first refuses an existing tag or Release, a draft included (`gh api …/git/ref/tags/…`,
  `gh release view`; "not found" required, any other error refuses) — checked read-only against this repository:
  `v1.8.2` refused, `v9.9.9` absent. The double build minutes of such a dispatch are accepted, it is a person's
  click. (2) `git rev-parse` prefers a ref named like an abbreviated sha: the resolved sha must now start with the
  entry's `commit` — in the scratch repo a tag named like the prefix is refused, without it released.
- actionlint and prettier clean again.

### 2026-12-10 — second reviews of d436ff5 clean, UAT written

- Reviewer and security, second round over `git diff d1e833a d436ff5`: no defects; security notes a 2^28-prefix
  collision as the one theoretical case of its finding 2 left, not a finding. Gate (format, lint, typecheck, test,
  build) green on d1e833a; d436ff5 changes only workflows, Markdown and the ticket, re-checked by actionlint and
  prettier. UAT amended (the reformat run, a refused entry); `gh workflow enable CI` follows the merge.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 2fa4d5ed-1b53-4985-acbe-8133d01e7382 | main | Task-8 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 35 | 78 | 0 | 150,924 | 4,948,056 | 38,588 | 0 | 0 | 0:05:40.029 | 0:06:42.125 | 2026-12-10 15:05:05 | 2026-12-10 15:12:54 |
| a728cf6862e36032f | reviewer | Review Task-8 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 9 | 20 | 86,508 | 0 | 523,885 | 15,907 | 0 | 0 | 0:02:31.027 | 0:02:33.597 | 2026-12-10 15:09:32 | 2026-12-10 15:12:47 |
| a192931a2b7332fc8 | security | Security review Task-8 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 7 | 16 | 76,307 | 0 | 387,162 | 10,821 | 0 | 0 | 0:01:44.833 | 0:01:46.461 | 2026-12-10 15:09:38 | 2026-12-10 15:12:41 |
| **Total** |  |  |  |  |  |  |  | 51 | 114 | 162,815 | 150,924 | 5,859,103 | 65,316 | 0 | 0 | 0:09:55.889 | 0:11:02.183 | 2026-12-10 15:05:05 | 2026-12-10 15:12:54 |
