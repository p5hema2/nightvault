---
id: Task-16
title: 'Import: mark a session or single files for deletion, so they are never copied and are deleted from the card with the originals'
scope: [implementation]
type: feature
status: uat
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 6000000
depends: [Task-15]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/types/src/ipc.ts, apps/desktop/src/preload/index.ts, apps/desktop/src/main/ipc-handlers.ts]
created: '2026-12-12T07:50+01:00'
statusdate: '2026-12-12T09:25+01:00'
touched: '2026-12-12T09:26+01:00'
---

# Task-16 · Import: mark a session or single files for deletion, so they are never copied and are deleted from the card with the originals

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Reading a real card in the import view (Task-13), Martin found sessions he does not want at all, such as photos and a
video of 12.11. he cannot place. *Ohne Ziel* keeps them out of the copy but leaves them on the card. He wants to mark
them for deletion, after looking at them in the preview (Task-15):

> "dass ich eine Session, die ich gar nicht übernehmen will, … zum Löschen vormarkieren kann … mit der Preview, dass
> ich da selektieren kann, löschen, also dass die gar nicht erst kopiert werden irgendwohin." (Martin, 2026-12-12)

Asked on 2026-12-12, he chose: the marked files are deleted from the card together with *Originale löschen* (not only
left out), and both a whole session and single files in the preview can be marked.

This changes a rule CLAUDE.md states: today *Originale löschen* removes only originals the run copied and verified by
MD5. After this ticket it also removes files the user marked for deletion, which have no copy anywhere.

## User Story

As Martin, I want to mark a session or single files of it for deletion in the import view, so that they are never copied
and are removed from the card when I delete the originals.

## Acceptance Criteria

- **Marking a session:** *Löschen* is a target like an event: a session can be dropped on a *Löschen* box at the end of the
  target column or picked from its target picker. It shows a red lane and arrow; its box reads e.g. "12 Fotos, 1 Video
  werden gelöscht".
- **Marking files:** in the preview overlay (Task-15) each photo, video and take can be ticked *Löschen*; a ticked file
  is shown struck through. Unticking it restores its session's target. A marked file is planned like a file of a
  *Löschen* session; the rest of its session keeps its target.
- **Never copied:** a marked file is not planned, not checked and not copied, and its companions (RAW, XMP, `.LRV`,
  `.THM`, the tracks and `.bin` of a take) are marked with it. The footer counts them apart: "N Dateien zum Löschen".
- **Deleted with the originals:** *Originale löschen* in the run's report also removes the marked files, and its
  confirmation names both counts ("N kopierte Originale und M markierte Dateien ohne Kopie"), two clicks within 6 s as
  today. A run that copies nothing but has marked files still offers it.
- **The same guards as the delete:** a marked file is deleted only when it is one the last read of its source found
  (`lastRead`) and its size and mtime are still what the read found, checked right before its `unlink`; its AppleDouble
  `._` twin goes with it. A file that fails a guard is reported and kept.
- **Read-only sources:** on a write-protected card marking is still allowed, the report says the files could not be
  deleted, and nothing else fails.
- The marks are kept per FILE like the assignments, so a new gap re-cuts the sessions without losing them, and dropped
  with a source that is pulled out.

## Demarcation

Touches: the import view's targets, footer and target picker, the preview overlay's tiles (Task-15), the plan's
exclusion of marked files, and the delete step in main. Not touched: how verified copies are deleted (Task-4), the
culler's Delete key and Execute, the folder delete. No delete of a marked file before the run's report: nothing is
removed while assigning.

## Developer Notice

**Model:** the delete of the originals in `apps/desktop/src/main/import.ts` (`deleteImported`, `lastRun`, `lastRead`,
`fromTheRead`) and its two-click offer in the report of `ImportView.tsx` (Task-4); the per-file target map of Task-13
(`Map<path, target>`, `splitByTarget`); the preview overlay of Task-15, which this ticket waits for.

- **Main decides what is deleted, never the renderer.** The marked paths reach main with the run
  (`ImportRunRequest`), main keeps them in `lastRun` beside the verified copies, and `deleteImported(runId)` deletes
  only those of them it can match to `lastRead` of one of the run's sources — a crafted path off the card is refused,
  as for a copy today. A file is in a run either as a copy or as marked, never both.
- **A file without a copy is the dangerous case.** The MD5 of a copy no longer stands between it and the `unlink`, so
  the size-and-mtime check against the read is the whole guard; keep it exact, as for the originals. Companions follow
  the planner's rule (`fromTheRead`), not a looser one.
- Update CLAUDE.md's import traps ("*Originale löschen* … removes the originals this run copied and verified, nothing
  else"; "Deleting the originals trusts main's record of the run") with the new rule and its guard.
- No real device serial numbers anywhere: fixtures, tests, docs.

**Estimate:** 6 M W at `high`, size M. Comparables among the landed import tickets: Task-4 (the delete of verified
originals with its guards), Task-6 (the event proposal, 3.1 M actual) and Task-15 (the preview overlay, 5 M
estimated). A new target and marks in the view, the plan's exclusion and an extension of Task-4's delete with its
tests: about Task-6 twice.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1,2,3 --limit 15` and `pnpm mock-card gopro-hero11
   /tmp/mock-gopro`; *Import*, add both folders with ☰, target an empty folder.
2. The target column ends in a red box *Löschen*. Drop one session on it (or pick *Löschen* in its port's picker): its
   port and arrow turn red, the box counts its files ("N Fotos … werden gelöscht"), the footer says "N Dateien zum
   Löschen".
3. Assign another session to *Neues Event* `Eins`, open its *Vorschau* and tick *Löschen* on two photos and the video:
   the tiles are dimmed and struck through, a RAW goes with its JPEG. Change the gap to 6 h and back: the marks stay.
   Untick one photo: it goes back to `Eins`.
4. *Prüfen* lists *Zum Löschen markiert — N Dateien, nicht kopiert*. *Kopieren*: the marked files are not in `Eins`;
   the report offers *Originale löschen (N geprüft kopiert, M markiert)*; the first click asks "… und M markierte
   Dateien ohne Kopie (davon K Begleitdateien)".
5. Second click: the copied originals and the marked files, with their RAW, `.THM` and `.LRV`, are gone from the mock
   folders; every other file, the unmarked sessions and `Eins` included, is still there.
6. Mark only a session, nothing assigned: *Prüfen* and *Kopieren* run (no event folder made), the delete is offered.
7. Add a folder named like the archive (`/tmp/2025-03-01 Gig` holding a mock card) as a source, mark a session:
   *Prüfen* fails with "liegt in einem Ordner mit Datum (Archiv?)".
8. With a real card: mark a session, pull the card — the marks are gone; put it back — nothing is marked. With its
   lock switch on, mark a session and run: the report names each file *schreibgeschützt*, nothing else fails.

**What to expect:** marked files never arrive in an event folder and are removed only by *Originale löschen*, together
with the companions the planner would carry with them.

**What would be wrong:** a marked file in an event folder; a marked file or a file next to it (an unmarked RAW's
sidecar, a `notes.txt`) deleted that was not marked; marks surviving a pulled card; *Kopieren* enabled while a session
waits for a target folder that is not chosen.

## Needs input

## Work log

### 2026-12-12 — analysed: Task-15 at `uat` on origin/main; no question open

Martin's decision of 2026-12-12 in the Intro settles the one architecture question (a delete the app did not do
before); it is recorded in `docs/nightvault-plan.md` ("Entscheidungen"). The project has no code agent (`agents.mjs`:
"no agent for: code"), so the session builds every part itself. No new design round: as Task-17 did, the *Löschen* box
takes the target column's own boxes and Tailwind classes, measured against the criteria. Technical decisions, by the
architecture goal:

- **A mark is a target:** `'d'` in the view's per-file `targets` map, beside `e:<path>` and `n:<id>`. So `splitByTarget`
  keeps it through a new gap, the parts give the red lane and arrow, `runGroups` plans nothing for it (`specOf` → null),
  and *Ohne Ziel* lifts it. Unticked in the preview, a file takes the target most of its session's other files have.
- **What is marked together:** `markKey` in `image-utils` (pure, tested): photos or videos of one folder and stem — a
  RAW with its JPEG — and the tracks of one take. Non-media companions (XMP, THM, LRV, LRF, `.bin`) are found in MAIN,
  from the walk's own file list (`lastRead.facts`) by the planner's rule (`companionStem`, the test `fromTheRead` now
  shares), and only where no unmarked medium has as long a stem on the file and the run does not plan it.
- **Main decides:** `ImportRunRequest.marked` (optional, so no old caller changes); the preflight refuses a mark that is
  also planned or outside the sources, and lets a run of marks alone through without an event folder;
  `executeImport` keeps the marks with their size and mtime as read in `lastRun.marked` and reports their count
  (`ImportRunResult.marked`); `deleteImported` compares size and mtime exactly before each `unlink`, takes the `._`
  twin, reports a path the read never found, and words a refused unlink (EROFS, EPERM, EACCES) as write-protected.
  `ImportDeleteResult.marked` counts what went.

### 2026-12-12 — built and tested: *Löschen* target, preview ticks, marked delete in main

- `ImportView.tsx`: the *Löschen* box at the end of the target column (drop zone `d`, "12 Fotos, 1 Video werden
  gelöscht"), its tile in `TargetPicker`, a red port and lane, "N Dateien zum Löschen" in the footer, the marks sent
  with the check and the run, a check reset by a new mark, an empty plan so marks alone can be checked and run, the
  offer after a run with marks and no copy; a drive pulled out drops its files' marks.
- `SessionPreview.tsx`: a *Löschen* tick under every photo and video tile, in the large view and on every take (all its
  tracks); a ticked file is struck through and red.
- `RunSheet.tsx`: "Originale löschen (N geprüft kopiert, M markiert)"; armed "Wirklich N kopierte Originale und M
  markierte Dateien ohne Kopie endgültig aus … löschen?"; the report counts the marked ones apart.
- Tests: `image-utils` `markKey`; main `import-delete.test.ts` +6 on real mock cards (a marked session with its XMP
  deleted and an unmarked photo's XMP kept, a run of marks alone, changed / touched / gone / never-read marks kept and
  reported, a mark that is also planned refused, a GoPro clip with THM and LRV and an X8 take with its `.bin`, a
  write-protected folder reporting every file); renderer `import-view.test.ts` +6 (picker, drop, marks alone, gap and
  pulled drive, preview tick and untick, RAW and take tracks). `pnpm format:check`, `lint` (no new warning),
  `typecheck`, `test` (mock-card 18, image-utils 584, desktop 546) and `build` green; renderer CSS 49 kB, no WASI.
- `CLAUDE.md`: the import overview and the delete trap name the marks and their guard.

### 2026-12-12 — reviewed f64a901 (first review): reviewer 7 findings, security 1; all fixed in round 1

No external reviewer is configured (`external-review.mjs --list`: exit 3), so the two internal reviews ran.

- **Security, low:** a run of marks alone had no event folder for the containment checks, so the archive, added as a
  source by mistake, could lose marked files with no copy. Fixed: the preflight refuses a marked file inside a
  `YYYY-MM-DD - Event` folder (a card never has one); tested.
- **Reviewer 1, marks of a pulled drive kept** when the view was closed or the drive's read was under way: the drop
  looked at finished reads only. Fixed: by path, every mark below a source that is gone; the test reproduces the
  closed view with a read still on its way, and fails on the old rule.
- **2, CLAUDE.md** still said only verified copies are deleted, and that `fromTheRead`'s wider take rule is safe because
  of the MD5: both lines updated.
- **3, take rule for marked companions** wider than the planner (`Rec_1.wav`/`Rec_2.wav` at two times carried a
  `Rec.idx`): `lastRead` keeps each medium's capture stamp, and a marked file's companions take a take's stem only where
  its tracks share one start, as `findTakes`; tested, and the test fails without it.
- **4, *Prüfen* without a target folder** while sessions wait for events ran the marks alone: now locked while no root
  is chosen and any session points at an event; tested.
- **5, footer and confirmation counts** differed by the companions: the confirmation says "(davon K Begleitdateien)";
  tested.
- **6, a check landing after a new mark** enabled *Kopieren*: a check holds only for the marks it was asked with.
- **7, the "every owner marked" branch** untested: a sidecar a marked JPEG shares with its unmarked RAW stays; the test
  fails with `some` for `every`.

Checks green again: format, lint (no new warning), typecheck, test (desktop 550, image-utils 584, mock-card 18), build.

### 2026-12-12 — reviewed 8fd5fe5 (round 1's second review): reviewer 2 findings, security 1; all fixed in round 2

- **Security, low:** the event-folder refusal missed an archive of another layout — this machine's older event folders
  are `YYYY-MM-DD Name`, without ` - `. Fixed: a mark in any folder named by a date (`DATED_FOLDER`) refuses the run; no
  recorded card (`fixtures/cards/*.json`) has such a folder; tested with both layouts. Reading the stored target and
  share roots in `main/import.ts` was weighed and left: it would pull electron-store into every import test. The known
  limit (files directly in an archive root, or behind a link) is written into CLAUDE.md.
- **Reviewer 1:** *Kopieren* still ran a checked run of marks after a session was sent to a draft with no target folder:
  `waiting` now locks the copy too; the test clicks *Prüfen* first.
- **Reviewer 2:** a drive leaving the list dropped the marks of a folder source below it that is still shown: a mark
  goes only when no remaining source holds its file; tested, and the test fails without it.

Checks green: format, lint (no new warning), typecheck, test (desktop 551, image-utils 584, mock-card 18), build.

### 2026-12-12 — reviewed 6101264 (round 2's second review): security clean, reviewer 2 findings; both fixed in round 3

- **Security:** clean; the documented limit of the dated-folder rule judged acceptable for this threat model (a user's
  mistake on the own machine; every mark is an explicit act, and the size and mtime check still stands).
- **Reviewer 1, medium:** round 2's keeping of folder-source marks below a vanished drive brought back the swapped card:
  a folder source like `E:\DCIM` lies on the pulled card, its marks stayed, and another card's files at the same paths
  came up marked. Reverted to round 1's rule — every mark below a vanished drive goes, folder sources on it included;
  a drive that only drops out of the list while mounted costs marks, never a file. The test now asserts the drop.
- **Reviewer 2, low:** CLAUDE.md's known limit now says any folder of the archive not named by a date
  (`Zu Bearbeiten`, the root itself) is not caught.

Checks green: format, lint (no new warning), typecheck, test (desktop 551, image-utils 584, mock-card 18), build.

### 2026-12-12 — reviewed 0187fc0 (round 3's second review): no defect; UAT written, at uat

- **Reviewer:** the fix is right; two low points. The folder-source test now asserts the mark before the pull, so a
  marking regression cannot pass it. The other, older than this ticket: a folder source on a pulled card keeps its
  read (its sessions show until the folder is ticked off), so a mark made again lands on another card's paths — main's
  exact size and mtime check before each unlink refuses those files; left as it is.
- `## UAT` rewritten to the built behaviour (the *Löschen* box, preview ticks, the companion count, marks alone, the
  dated-folder refusal, a pulled or locked card). No screenshot: `paths.ui` is not set (TESTING.md).

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 85c4c126-24e3-4485-bb08-b92936ed5a90 | main | Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 107 | 226 | 0 | 477,106 | 27,594,130 | 104,448 | 0 | 0 | 0:33:34.227 | 0:40:30.269 | 2026-12-12 07:47:36 | 2026-12-12 08:25:46 |
| ab72c4ed350fcb93a | reviewer | Review Task-16 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 31 | 62 | 150,233 | 0 | 3,213,177 | 32,299 | 0 | 0 | 0:06:26.074 | 0:06:34.791 | 2026-12-12 08:00:50 | 2026-12-12 08:07:00 |
| a9d7a9b5c3cbf2d75 | security | Security review Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 17 | 34 | 94,094 | 0 | 1,247,711 | 15,968 | 0 | 0 | 0:03:11.323 | 0:03:15.956 | 2026-12-12 08:00:53 | 2026-12-12 08:03:54 |
| adfd0c5955b3905c7 | reviewer | Re-review Task-16 fixes | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 23 | 46 | 102,223 | 0 | 1,824,575 | 20,276 | 0 | 0 | 0:04:03.145 | 0:04:09.399 | 2026-12-12 08:13:45 | 2026-12-12 08:17:37 |
| ac7dc33b8909e6a06 | security | Security re-review Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 20 | 78,302 | 0 | 599,716 | 8,432 | 0 | 0 | 0:01:40.942 | 0:01:43.628 | 2026-12-12 08:13:50 | 2026-12-12 08:15:23 |
| a0cca708eeb7cb158 | reviewer | Round 3 review Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 21 | 42 | 77,702 | 0 | 1,397,868 | 13,142 | 0 | 0 | 0:02:44.449 | 0:02:50.188 | 2026-12-12 08:19:30 | 2026-12-12 08:22:10 |
| a58816625e014305e | security | Round 3 security Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 9 | 18 | 65,119 | 0 | 484,464 | 5,643 | 0 | 0 | 0:01:11.851 | 0:01:15.532 | 2026-12-12 08:19:34 | 2026-12-12 08:20:46 |
| a79b235b5fe698199 | reviewer | Round 3 re-review Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 6 | 12 | 62,283 | 0 | 293,471 | 5,405 | 0 | 0 | 0:01:03.167 | 0:01:04.629 | 2026-12-12 08:24:03 | 2026-12-12 08:24:59 |
| **Total** |  |  |  |  |  |  |  | 224 | 460 | 629,956 | 477,106 | 36,655,112 | 205,613 | 0 | 0 | 0:53:55.178 | 1:01:24.392 | 2026-12-12 07:47:36 | 2026-12-12 08:25:46 |
