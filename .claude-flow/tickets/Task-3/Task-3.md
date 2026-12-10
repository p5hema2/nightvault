---
id: Task-3
title: 'Import run: copy a camera card into its event folder with full MD5 verification and open it in the culler'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-2]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:09+01:00'
touched: '2026-12-10T14:11+01:00'
---

# Task-3 · Import run: copy a camera card into its event folder with full MD5 verification and open it in the culler

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

The rename executor renames in place with `fs.rename` (`apps/desktop/src/main/rename.ts:379`), which fails across
drives (card → D:) and verifies nothing. rename-by-date's executor (`legacy/rename-by-date/lib/rename-by-date.pl`
1819–2369) copies with a full MD5 and has two known gaps: a file that got a `~hash` suffix last time is reported as an
error on re-import (462–466), and a group whose JPG is already there skips its other members silently (458–472).

## User Story

As Martin, I want the planned import copied to D: with every byte verified and then opened for culling, so that I can start sorting right away and trust the copy.

## Acceptance Criteria

- **Check** runs the preflight without writing: free space (+2 %), a real write probe in the target, target not inside
  the source and source not inside the target by `(dev, ino)`, MAX_PATH budget on Windows, no counter-style `-N.` names
  in the target, a valid event name. A failed check blocks **Copy** with its reason.
- **Copy** streams each file in 1 MiB blocks, hashes the source while reading, creates the target with `wx` (never
  overwriting), reads the target back and compares MD5, restores the source's mtime with `utime`; a mismatch removes
  the copy and reports the file. Five failures in a row stop the run. Progress per file and bytes is shown.
- Photos and the photo camera's videos land in `<event>/DCIM/` (Task-2's classification).
- A **second import of the same card** into the same event copies nothing and reports every file as already there,
  including files that got a `~hash` suffix the first time, and a RAW whose JPG is already there is still copied
  (both rename-by-date gaps closed, each with a test that was red before).
- After a finished copy the event folder opens in the culling view.
- Tests on the Task-1 Lumix mock: copy → every target's MD5 equals its source; second run copies 0.

## Demarcation

Touches: `apps/desktop/src/main/import.ts` (preflight, copy, verify), IPC `EXECUTE_IMPORT` with progress, the
import view's Check/Copy steps, the hand-off to the culling view. Not touched: deleting originals (Task-4), audio
(Task-5), video cameras (Task-7), the in-place rename executor.

## Developer Notice

**Model:** `renameNoReplace`, `withFileLock` and the MAX_PATH check in `apps/desktop/src/main/rename.ts`; the copy and
preflight of rename-by-date (`copy_tick` 2144, preflight 1932–2083) and its rules in
`legacy/rename-by-date/doc/WINDOWS-SELFTEST.md` ("Nicht mehr verhandelbare Regeln"). `fs.statfs` for free space. The
culler's thumbnail and results files are created by the culling view afterwards, never by the import.

## UAT

**What to do:** `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1,4`; set the import root to `/tmp/zu-bearbeiten`;
*Import* → `/tmp/mock-lumix` → tick both sessions → event `Test` → *Check* → *Copy*; then run the same import again.

**What is correct:** `/tmp/zu-bearbeiten/2026-09-27 - Test/DCIM/` holds 39 files named `2026-… HH-MM-SS-fff.jpg`/`.mp4`
with the source mtimes; the culling view opens on it; the second run reports 0 copied, 39 already there.

**What would be wrong:** a file overwritten, a copy reported verified without reading it back, a duplicate on the
second run.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
