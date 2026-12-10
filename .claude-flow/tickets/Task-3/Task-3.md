---
id: Task-3
title: 'Import run: copy a camera card into its event folder with full MD5 verification and open it in the culler'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-2]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T15:35+01:00'
touched: '2026-12-10T15:35+01:00'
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

**What to do:** `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1,4`; `pnpm dev`; *Import* → *Ordner wählen…*
→ `/tmp/mock-lumix` → tick both sessions → event `Test` → *Zielwurzel* `/tmp/zu-bearbeiten` → *Prüfen* →
*Kopieren*. Then *Import* again (the card is still read, the sessions still ticked) → *Prüfen* → *Kopieren*. Once
more with a check that must fail: *Zielwurzel* `/tmp/mock-lumix` → *Prüfen*.

**What is correct:**
- *Prüfen* lists every check with a tick: Eventname, Ziele im Event-Ordner, Quellen auf der Karte, Zielpfad
  erreichbar, Ziel liegt nicht in der Quelle, Quelle liegt nicht im Ziel, keine Zähler-Namen im Ziel, Schreibprobe,
  freier Platz, and "39 Dateien, … zu kopieren"; *Kopieren* is greyed out until then.
- While copying, progress shows files and MB with the current file name, and *Schließen*/Escape do nothing.
- After the first copy the culling view opens on `/tmp/zu-bearbeiten/2026-09-27 - Test`, whose `DCIM/` holds 39 files
  named `2026-… HH-MM-SS-fff.jpg`/`.mp4`; `ls -l --time-style=full-iso` shows the same mtimes as the card's files.
- The second run stays in the import view: plan all *schon da*, report "0 kopiert und geprüft · 39 schon da",
  *Im Culler öffnen* opens the folder; `DCIM/` still holds 39 files.
- With the root inside the card, *Prüfen* shows ✗ "Ziel liegt nicht in der Quelle" and *Kopieren* stays greyed out;
  no `.photo-culler-probe-*` file appears on the card.

**What would be wrong:** a file overwritten, a copy reported verified without reading it back, a duplicate on the
second run, *Kopieren* enabled after a failed check, anything written onto the card.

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

### 2026-12-10 — review round 1: reviewer 9 findings, security 5; fixed but two, recorded

No external reviewer is configured (`external-review.mjs --list`: exit 3), so the two internal reviews ran on
f56f83b. Fixed:

- reviewer 1: a clean copy hands off without re-planning, so the import opened next showed the old plan with Copy
  enabled and its second run failed every `wx`. Now every run, and every opening of the view, plans again; test.
- reviewer 2: the read-back came from the cache with nothing flushed. `datasync()` before the read-back now; the
  limit (cache, not medium) is written in CLAUDE.md instead of the overclaim.
- reviewer 3: the write probe ran before the containment checks and so wrote onto a card. It runs only when both
  pass.
- reviewer 4 / security 2, 3: `targetFolder` must equal `dirname(targetPath)`, every copied `src` must lie under the
  source, and the event folder must be absolute without `..`; tests.
- reviewer 5: a check result arriving after the plan changed is dropped; during a copy the source and session panes
  are `inert`, not only click-proof.
- reviewer 7: the stop message no longer calls every failure "in a row".
- reviewer 8: a test where the failure comes after the `wx` create (a folder as source, POSIX); it fails without the
  cleanup, checked by disabling it.
- reviewer 9: `identity()` reads `stat` with `bigint`.
- security 1: containment runs from the deepest existing folder on the way to `DCIM`, by its real path; a `DCIM`
  linked into the card is refused (test, POSIX).
- security 5: the probe has a random part and is removed in a `finally`.
- reviewer, Task-4 note: an `already-there` entry whose holder is gone since the plan is reported failed.

Not fixed, recorded: reviewer 6 (a later file in the target taking a plain name, or a culled plain-name holder,
changes a group's suffix, so a re-import copies it again under the new one) needs a third card or a cull between two
imports of one card; outside this ticket's criteria. Security 4 (*already there* rests on `contentKey`, size + 64 kB,
not a full hash) is the Perl's own rule; CLAUDE.md now says Task-4 must compare full MD5s before deleting.

### 2026-12-10 — review round 2: every fix holds; four small points fixed

Both reviewers confirmed the round-1 fixes on 2702eb5. Fixed from round 2: the string fallback of the containment
check now compares the REAL paths as well, so a junction into a card without inodes is caught (security); the probe
is removed even when its `close` throws (security); a source off the card is its own check, "Quellen auf der Karte",
instead of being reported under the targets (reviewer); a rejected `executeImport` call is shown as the run's error
and the plan is read again (reviewer). Not added: a test for the re-plan on opening the view — the re-plan after a
run covers the round-1 defect.

### 2026-12-10 — round 3 clean; UAT written, flipped to uat

Reviewer and security both report no new defect on 1148f57 (three rounds). The UAT walks the acceptance's card in
the running app; the copy, the verification and the second run are also proven by `import-run.test.ts`.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 066968a6-054a-43ae-a2b6-3bd06129892b | main | Task-3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 76 | 162 | 0 | 245,629 | 15,712,725 | 71,053 | 0 | 0 | 0:10:04.326 | 0:12:21.769 | 2026-12-10 14:18:24 | 2026-12-10 14:35:13 |
| ace6be595f114f7d8 | reviewer | Review Task-3 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 34 | 72 | 144,376 | 0 | 3,301,535 | 33,104 | 0 | 0 | 0:05:27.483 | 0:05:43.865 | 2026-12-10 14:26:40 | 2026-12-10 14:35:03 |
| a93dd1d52802f2d53 | security | Security review Task-3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 15 | 34 | 96,398 | 0 | 1,111,068 | 16,154 | 0 | 0 | 0:02:39.631 | 0:02:43.011 | 2026-12-10 14:26:46 | 2026-12-10 14:35:03 |
| **Total** |  |  |  |  |  |  |  | 125 | 268 | 240,774 | 245,629 | 20,125,328 | 120,311 | 0 | 0 | 0:18:11.440 | 0:20:48.645 | 2026-12-10 14:18:24 | 2026-12-10 14:35:13 |
