---
id: Task-22
title: 'Release 2.0.0-rc.1: the first release with the import, as Windows and macOS installers'
scope: [infrastructure]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: XS
estimate: 1500000
depends: [Task-21]
touches: [releases.yml]
created: '2026-12-30T22:06+01:00'
statusdate: '2026-12-30T22:12+01:00'
touched: '2026-12-31T01:15+01:00'
---

# Task-22 · Release 2.0.0-rc.1: the first release with the import, as Windows and macOS installers

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin, 2026-12-30, after a local installer was built under WSL: a build through the existing GitHub pipeline is
better — he wants the release `2.0.0-rc.1`. It is the first release since `v1.8.2` (2026-08-31) and the first with
the import (Task-1 to Task-20). The repository is public: the Release and its installers are public, and
`build.yml` sets no prerelease flag, so `2.0.0-rc.1` may show as *Latest* — Martin was told and chose it.

How a release is asked for: `CLAUDE.md`, "Release process", and `.claude-flow/rules/project/DEPLOY.md` — a pull
request that changes `version` and `commit` in `releases.yml`, landed like any change; `build.yml` then checks on macOS
and Windows, packages, tags `v2.0.0-rc.1` and publishes the Release with its six artifacts.

## User Story

As Martin, I want an installer of nightvault built and published by the release pipeline, so that I install a
version with a number that names the commit it was built from, checked on Windows and macOS.

## Acceptance Criteria

- **The entry:** `releases.yml` holds `version: 2.0.0-rc.1` and `commit:` the full sha of the newest commit on
  `origin/main` when this ticket is built — it holds Task-21's fix of the Windows test timeout. Nothing else in the
  file changes but its comments, if at all.
- **The reader accepts it:** `.github/scripts/release-entry.mjs` reads the entry without an error (version above
  `1.8.2` and every `v*` tag; commit on `main`).
- **Nothing else changes:** no version in any `package.json` (`apps/desktop` stays `0.0.0-dev`), no workflow, no tag
  pushed by hand.
- After the merge, the run of *Build & Release* is reported in the work log: its URL and how it ended. A run that
  fails is reported with the failing step, not retried blindly; a failure in the checks is a ticket of its own.

## Demarcation

Touches: `releases.yml` only. Not touched: the workflows, the app's name (`productName` stays *Photo Culler*), signing,
`package.json` versions.

## Developer Notice

**Model:** the last entry of `releases.yml` (`1.8.2`) and the commit that wrote it; the rules in `CLAUDE.md`,
"Release process" (two keys, a comment on a line of its own, `commit` 7 to 40 lowercase hex, full sha preferred).

- Task-21 must have landed first (this ticket depends on it): without it the Windows checks may time out in the
  mock-card test and the release builds nothing.
- The run starts on the merge of this ticket's pull request; it takes about 15 to 20 minutes. Check it with
  `gh run list --workflow build.yml` and `gh run view`.

**Estimate:** 1.5 M W at `high`, size XS. Comparables: Task-8 (3 M estimated, 2.5 M actual: it built the pipeline this
only feeds) and Task-14 (1.5 M, 1.9 M actual: a narrow change with its checks); two lines and a run to watch.

## UAT

**What to do:**

1. Open https://github.com/p5hema2/nightvault/actions and the run of *Build & Release* this merge started.
2. When it is green, open https://github.com/p5hema2/nightvault/releases and download
   `Photo.Culler-2.0.0-rc.1-win-x64-setup.exe`; install it on the Windows PC (close a running test copy first; the
   unsigned installer needs *Weitere Informationen* → *Trotzdem ausführen*).
3. Start it from the Start menu and open *Import* once.

**What is correct:** one run, its first job naming `2.0.0-rc.1` and the commit; the checks pass on macOS and Windows;
the tag `v2.0.0-rc.1` points to the named commit; the Release carries the six artifacts; the installed app starts,
shows the Photo Culler icon and the import view with its four columns.

**What would be wrong:** no run, a run that stops in `decide`, a tag without a Release or a Release missing an
artifact, an installed app that does not start.

## Needs input

## Work log

### 2026-12-30 — the entry names 2.0.0-rc.1 at 0857aa9, reviews clean

- Lane-1: `releases.yml` holds `version: 2.0.0-rc.1` and `commit: 0857aa9121c8e60b7484de45d65120b986c910cf`, the tip
  of `origin/main` and Task-21's fix. Nothing else changed. No agent is listed for the area, so the session wrote it.
- `release-entry.mjs` reads the entry, and `newer` accepts it against `1.8.2` and every `v*` tag; the commit is on
  `main`; no tag or Release `v2.0.0-rc.1` exists.
- `pnpm format:check`, `lint`, `typecheck`, `test`, `build`, `validate:builder` and `verify:path-order` green here. The
  hosted Windows and macOS runners are not reproduced here: the release's own checks are their first run since the
  import was built, and a red one publishes nothing.
- Reviews of e97ac74: reviewer and security, nothing that blocks. Corrected from them: the installer's name in the UAT
  (GitHub writes the space of an asset name as a dot). No external reviewer is configured.
- Security named three low findings older than this ticket and outside it, left as they are: a real lens serial in
  `packages/image-utils/src/__tests__/focus.test.ts` (public since `v1.8.0`, not in the app), the operator's own folder
  as the default `importRoot` in `apps/desktop/src/main/store.ts`, and third-party actions in `build.yml` pinned to
  tags, not to a sha.

### 2026-12-31 — v2.0.0-rc.1 is published, on the run's second attempt

- Merged as d929bde. The run of *Build & Release*: https://github.com/p5hema2/nightvault/actions/runs/52841150915.
- **Attempt 1 failed** in `checks / build (macos-latest)`, before its first step: GitHub had no macOS runner for it for
  15 minutes ("The job was not acquired by Runner of type hosted even after multiple attempts", capacity constraints).
  The Windows checks passed, Task-21's test among them; packaging and release were skipped, no tag was created.
- The cause lay with GitHub, not in the code, so the lane re-ran the failed jobs once (`gh run rerun --failed`).
- **Attempt 2 is green:** the macOS checks, both packagings and `release`. The tag `v2.0.0-rc.1` points to 0857aa9, and
  https://github.com/p5hema2/nightvault/releases/tag/v2.0.0-rc.1 carries the six artifacts. It shows as *Latest*.
  The installers were not started here: that is the UAT.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 37a99552-49c6-4d55-a96d-f33d609450db | main | Task-22 | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 9 | 20 | 0 | 116,056 | 993,096 | 3,892 | 0 | 0 | 0:00:36.815 | 0:00:49.837 | 2026-12-30 21:09:57 | 2026-12-30 21:12:23 |
| a5e5848750f45a152 | reviewer | Review Task-22 release entry | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 8 | 16 | 111,837 | 0 | 600,288 | 10,641 | 0 | 0 | 0:01:29.769 | 0:01:43.774 | 2026-12-30 21:10:40 | 2026-12-30 21:12:16 |
| a3433237e0589f380 | security | Security review Task-22 entry | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 9 | 18 | 106,560 | 0 | 741,366 | 11,107 | 0 | 0 | 0:01:33.225 | 0:01:52.544 | 2026-12-30 21:10:44 | 2026-12-30 21:12:27 |
| **Total** |  |  |  |  |  |  |  | 26 | 54 | 218,397 | 116,056 | 2,334,750 | 25,640 | 0 | 0 | 0:03:39.809 | 0:04:26.155 | 2026-12-30 21:09:57 | 2026-12-30 21:12:27 |
