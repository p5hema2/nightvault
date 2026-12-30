---
id: Task-21
title: 'Mock card: the mixed-card test no longer times out on the Windows runner'
scope: [quality]
type: bug
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: XS
estimate: 1500000
depends: [Task-1]
touches: [packages/mock-card/src/__tests__/write.test.ts]
created: '2026-12-30T22:03+01:00'
statusdate: '2026-12-30T22:07+01:00'
touched: '2026-12-30T22:07+01:00'
---

# Task-21 · Mock card: the mixed-card test no longer times out on the Windows runner

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin wants an installer of nightvault built by the release pipeline, as version `2.0.0-rc.1` (2026-12-30). A
release runs `ci.yml`'s checks on `windows-latest` and `macos-latest` before anything is packaged, and the last run
on the Windows runner (2026-12-10, run of `08934e4`) failed in `pnpm test`:

> `FAIL src/__tests__/write.test.ts > writeMockCard > writes the mixed card with only DCIM and SOUND` —
> `Error: Test timed out in 5000ms.` (the file took 14.9 s on that runner)

It is the only test in `packages/mock-card/src/__tests__/write.test.ts` (line 90) without the `60_000` timeout its
siblings pass: it writes a Lumix session and an X8 set to disk with ExifTool, which takes well over 5 s on a hosted
Windows runner. The same test passed in other runs, so it fails by the runner's speed, not by a defect of the mock.
A release whose checks fail leaves no tag and builds nothing, so this blocks the release.

## User Story

As Martin, I want the release checks on Windows to pass on a slow runner, so that a release I ask for builds its
installer instead of stopping in a test.

## Acceptance Criteria

- **The mixed-card test has room:** `writes the mixed card with only DCIM and SOUND` runs with the same timeout as the
  other tests of the file that write a card (`60_000`), and still asserts what it asserts today.
- **Nothing else changes:** no other test, no code of `packages/mock-card` and no assertion is touched.
- `pnpm test` is green.

## Demarcation

Touches: the one test's timeout in `packages/mock-card/src/__tests__/write.test.ts`. Not touched: the mock writer,
the other tests, `ci.yml`, the release itself (`releases.yml` is changed by its own pull request, after this lands).

## Developer Notice

**Model:** the sibling tests in the same file, which pass `60_000` as the third argument of `it`.

- The Windows runner cannot be reproduced on the lane's machine; the evidence is the run log quoted in the Intro.
  Do not raise vitest's global timeout: only this test writes a card without a timeout of its own.

**Estimate:** 1.5 M W at `high`, size XS. Comparables: Task-14 (1.5 M estimated, 1.9 M actual: a small, narrow
change with its checks) and the `quality` row of the starting table, small (1.5 M); one argument in one test and the
gate.

## UAT

**What to do:**

1. Ask for the release `2.0.0-rc.1` (its own pull request, after this ticket lands) and watch *Build & Release* in
   the Actions tab.

**What is correct:** the *Test* step of `build (windows-latest)` passes; `writes the mixed card with only DCIM and
SOUND` is listed as passed.

**What would be wrong:** that test timing out again, or any other test of the file failing.

## Needs input

## Work log

### 2026-12-30 — the mixed-card test has 60 s, reviews clean

- Lane-1: `writes the mixed card with only DCIM and SOUND` passes `60_000` as the third argument of `it`, as its
  siblings do; no assertion and no other test changed. No agent is listed for the area, so the session built it.
- `pnpm format:check`, `lint`, `typecheck` and `test` green here (mock-card 18 of 18, the mixed-card test in 112 ms).
  The hosted Windows runner cannot be reproduced on this machine: that it passes there is shown by the release's
  checks (UAT).
- Reviews of 8cde553: reviewer and security, no findings. No external reviewer is configured.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 446c82aa-4063-4ea8-ab2f-6507dccd4945 | main | Task-21 | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 8 | 18 | 0 | 101,499 | 793,534 | 3,000 | 0 | 0 | 0:00:28.994 | 0:00:42.252 | 2026-12-30 21:06:09 | 2026-12-30 21:07:00 |
| a5f664e2f7081a41c | reviewer | Review Task-21 one-line diff | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 3 | 6 | 63,420 | 0 | 111,188 | 1,426 | 0 | 0 | 0:00:13.409 | 0:00:14.301 | 2026-12-30 21:06:47 | 2026-12-30 21:06:59 |
| a7b9ed6d847a04732 | security | Security review of Task-21 | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 3 | 6 | 58,259 | 0 | 111,968 | 1,433 | 0 | 0 | 0:00:14.660 | 0:00:15.599 | 2026-12-30 21:06:50 | 2026-12-30 21:07:02 |
| **Total** |  |  |  |  |  |  |  | 14 | 30 | 121,679 | 101,499 | 1,016,690 | 5,859 | 0 | 0 | 0:00:57.063 | 0:01:12.152 | 2026-12-30 21:06:09 | 2026-12-30 21:07:02 |
