---
id: Task-3
title: 'Import run: copy a camera card into its event folder with full MD5 verification and open it in the culler'
scope: [implementation]
type: feature
status: wip
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-2]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T15:18+01:00'
touched: '2026-12-10T15:26+01:00'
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

### 2026-12-10 — analysed: Task-2 is at uat on origin/main; gap (b) is already closed, gap (a) is open

No area agent exists (`agents.mjs`: "no agent for: code"), so the session builds every part itself. Task-2 already
closed rename-by-date's second gap with `perMemberDuplicates` and its test ("reports a RAW as new when only its JPEG
is already there"), so that criterion stands on Task-2's red-then-green test. The first gap is open: a file copied as
`…~bbbb.jpg` comes out `blocked` ("Zielname schon vergeben") on the next plan. The cut:

- `packages/image-utils/src/rename.ts`: in `planWith`, for an import, a member whose suffixed name holds the same
  content is a duplicate; a member already there under its plain name is not copied again under the group's suffix.
- `apps/desktop/src/main/import.ts`: `checkImport` (event name, targets inside the event's planned destinations, an
  existing ancestor, a real `wx` write probe, containment both ways by path and `(dev, ino)`, the MAX_PATH budget on
  Windows, no counter-style names, free space +2 %) and `executeImport` (the same preflight again, then
  `copyVerified` per file, five failures in a row stop).
- IPC `CHECK_IMPORT`, `EXECUTE_IMPORT`, push `IMPORT_PROGRESS`, throttled like the card read.
- `ImportView`: *Prüfen* and *Kopieren*, the check list, progress per file and bytes, the report; a clean run that
  copied something opens the event folder in the culler (`App` closes the view and calls `store.openFolder`). A run
  that copied nothing or had failures shows its report with *Im Culler öffnen* instead, so a second import can say
  "0 kopiert, 39 schon da" as the UAT asks. The plan is read again after every run.

### 2026-12-10 — built and green: verified copy, preflight, second import copies nothing

Test first for the planner: "reports a file as already there when its copy took a hash suffix the first time" was
red (`blocked`), and "copies no second JPEG under a suffix its RAW needs" was red (`hash-suffix` for the JPEG); both
green after the change. `main/__tests__/import-run.test.ts` on the Lumix mock, sessions 1 and 4 (39 files): every
target's MD5 equals its source and the mtime is kept; the second run copies 0 and reports 39 already there; a run
over a name pre-taken by another file copies under `~hash` and its second run copies 0; a name taken after the plan
fails that file and leaves the taker unchanged; seven missing sources stop after five with two not reached and
nothing left in the target; the check refuses target-in-source, source-in-target, counter names, MAX_PATH (win32
only), an invalid event name and a target outside the event folder. `import-view.test.ts`: Copy stays disabled until
a passing check, the request carries the card root, the event folder and the plan, a clean run calls the hand-off,
a run with 0 copied shows its report and re-plans. `pnpm format:check`, `lint`, `typecheck`, `test` green (desktop
448, image-utils 503, mock-card 15). Documents: `CLAUDE.md` (the import paragraph and a trap paragraph on the
verified copy), `README.md` (the shortcut line), `docs/nightvault-plan.md` (P1 gap a, P2, P3 hand-off marked).

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 066968a6-054a-43ae-a2b6-3bd06129892b | main | Task-3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 43 | 86 | 0 | 197,617 | 7,349,836 | 47,910 | 0 | 0 | 0:06:43.150 | 0:07:45.471 | 2026-12-10 14:18:24 | 2026-12-10 14:26:07 |
| **Total** |  |  |  |  |  |  |  | 43 | 86 | 0 | 197,617 | 7,349,836 | 47,910 | 0 | 0 | 0:06:43.150 | 0:07:45.471 | 2026-12-10 14:18:24 | 2026-12-10 14:26:07 |
