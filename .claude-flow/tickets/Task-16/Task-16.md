---
id: Task-16
title: 'Import: mark a session or single files for deletion, so they are never copied and are deleted from the card with the originals'
scope: [implementation]
type: feature
status: wip
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 6000000
depends: [Task-15]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/types/src/ipc.ts, apps/desktop/src/preload/index.ts, apps/desktop/src/main/ipc-handlers.ts]
created: '2026-12-12T07:50+01:00'
statusdate: '2026-12-12T08:47+01:00'
touched: '2026-12-12T09:00+01:00'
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
   /tmp/mock-gopro`; *Import*, add both folders, target an empty folder.
2. Drop one session on *Löschen*. Assign another to *Neues Event* `Eins`, open its *Vorschau* and tick two photos and
   the video *Löschen*. Change the gap to 6 h and back: the marks stay.
3. *Prüfen* → *Kopieren*: the marked files are not in `Eins`; the report offers *Originale löschen* with both counts.
4. *Originale löschen* twice: the copied originals and the marked files (with their RAW and `.LRV`) are gone from the
   mock folders; everything else is still there.
5. Plug in the Lumix card with its lock switch on, mark a session, run: the report says it could not delete them.

**What to expect:** marked files never arrive in an event folder and are removed only by *Originale löschen*.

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

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 85c4c126-24e3-4485-bb08-b92936ed5a90 | main | Task-16 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 56 | 112 | 0 | 264,650 | 11,940,137 | 61,266 | 0 | 0 | 0:10:31.713 | 0:12:26.687 | 2026-12-12 07:47:36 | 2026-12-12 07:59:57 |
| **Total** |  |  |  |  |  |  |  | 56 | 112 | 0 | 264,650 | 11,940,137 | 61,266 | 0 | 0 | 0:10:31.713 | 0:12:26.687 | 2026-12-12 07:47:36 | 2026-12-12 07:59:57 |
