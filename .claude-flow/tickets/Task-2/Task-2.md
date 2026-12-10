---
id: Task-2
title: 'Import plan: read any card file by file, sort each file into DCIM, Audio or Video, and show its sessions with the target folder'
scope: [implementation]
type: feature
status: wip
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-1]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:44+01:00'
touched: '2026-12-10T14:59+01:00'
---

# Task-2 · Import plan: read any card file by file, sort each file into DCIM, Audio or Video, and show its sessions with the target folder

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Today a card is imported by `legacy/rename-by-date` (Perl, browser GUI); photo-culler only renames in place
(`packages/image-utils/src/rename.ts`, `apps/desktop/src/main/rename.ts`) and has no notion of a card, a session or an
event folder (`groupByTimestamp`, `packages/image-utils/src/grouping.ts:27`, is display grouping at 5 s). Martin's
decision (`docs/nightvault-plan.md`, "Entscheidungen"): the import is **device-agnostic**. It judges every file on its
own, and one card can hold photos, camera videos, video-camera files and audio at once.

## User Story

As Martin, I want to point nightvault at any card and see what is on it, sorted into sessions with the event folder each would go to, so that I can check the import before anything is written.

## Acceptance Criteria

- An **Import** entry (toolbar/menu) opens an import view outside `usePhotoStore`: a list of mounted drives with free
  space and a DCIM/SOUND hint, plus *Choose folder…*; it lists every drive, a card is never identified by its label.
- Reading a card walks it recursively, skips dot-folders, `PRIVATE/`, `.Trashes/`, `System Volume Information`,
  `$RECYCLE.BIN`, AppleDouble `._*` and the culler's own files, and **classifies each file by itself** (extension,
  MIME, `Make`/`Model`, `Originator`): photo → `DCIM/`; video whose `Make`/`Model` equals a photo camera seen on the
  card → `DCIM/`; other video → `Video/`; audio → `Audio/`; anything else is listed as *not imported* with its reason.
  Audio and video-camera files are only listed in this ticket; importing them is Task-5 and Task-7.
- Each file gets its capture-time name through the existing ladder (`packages/image-utils/src/naming.ts`).
- Files are split into **sessions by a 90-minute gap** (configurable 1–1440 min), across midnight, never dropped:
  sessions under 10 files are marked *small*, under 5 files and 6 h from both neighbours *isolated*; undated files form
  their own group.
- Martin ticks sessions, types the event name (validated for Windows: no `< > : " | ? *`, no trailing dot/space, no
  `CON`/`NUL`/…) and sees the target `D:\Aufnahmen\Zu Bearbeiten\YYYY-MM-DD - Event\{DCIM,Audio,Video}` with the
  date of the earliest ticked session; the root folder is a setting, defaulting to `D:\Aufnahmen\Zu Bearbeiten`.
- The plan per file (source → target name, *new*, *already there* or *hash suffix*) is shown; **nothing is written**.
- Tests on the Task-1 mocks: the Lumix mock gives its ten sessions with the recorded counts (5, 536, 210, 34, 2915, 30,
  26, 250, 2590, 786; `fixtures/cards/README.md`); the `--mixed` mock puts the JPGs and the Lumix MP4s under `DCIM`,
  the WAVs under `Audio`; `PRIVATE/` and `.Trashes/` give no entry.

## Demarcation

Touches: new pure `packages/image-utils/src/import.ts` (walk rules, classification, sessions, plan), a main-side
reader (tags via exifr/exiftool as the scan does), IPC `PLAN_IMPORT` with progress push, the import view. Not touched:
copying, deleting (Task-3, Task-4), the X8 start-time rule (Task-5), the culling view and its store.

## Developer Notice

**Model:** `planWith` and the namespace allocation in `packages/image-utils/src/rename.ts`, the scan's tag reads
(`packages/image-utils/src/scanner.ts`, `apps/desktop/src/main/exiftool.ts` `readTimestampTags`), `build_sessions` and
`enumerate` in `legacy/rename-by-date/lib/rename-by-date.pl` (365–410, 139–175) and its GUI flow. A new IPC channel
goes into `ipc.ts`, `preload/index.ts`, `ipc-handlers.ts` in that order (`CODING-STANDARDS.md`). Videos are dated by
exiftool at 28 ms each (`CLAUDE.md`): show progress. The Lumix MP4's QuickTime date is UTC; the ladder's EXIF rungs
come first and give local time (`fixtures/cards/README.md`).

## UAT

**What to do:** build `pnpm mock-card lumix-s5d /tmp/mock-lumix` and `pnpm mock-card lumix-s5d /tmp/mock-mixed --mixed`
(Task-1); `pnpm dev`, *Import*, choose `/tmp/mock-lumix`, read it; then the same with `/tmp/mock-mixed`.

**What is correct:** ten sessions with the counts above, the session of 2026-10-31 21:30 → 2026-11-01 00:09 as one
session of 2915 files; typing `Überschall` and ticking it shows `…\Zu Bearbeiten\2026-10-31 - Überschall\DCIM`; on
the mixed mock the WAVs show under `Audio` as *listed, imported by Task-5*; nothing on disk changed.

**What would be wrong:** a session cut at midnight, a file from `PRIVATE/` or `.Trashes/` in the plan, or a Lumix MP4
under `Video`.

## Needs input

## Work log

### 2026-12-10 — analysed: Task-1 is at uat on origin/main; the slice is cut, built by the session

No area agent exists (`agents.mjs`: "no agent for: code"), so the session builds every part itself. The cut:

- `packages/image-utils/src/import.ts`, pure: the walk rules, `classifyCard` (MIME where a reader gave one, else the
  extension; a video goes to `DCIM` when its `Make`/`Model` equals a photo's on the card), `buildSessions` (the
  Perl's `build_sessions`, gap clamped 1–1440), the event name check (`validateComponent`) and path, and
  `planImport`, which runs the rename planner's own allocation (`planWith`, exported as `planCaptureNames`) with
  the target per destination. Only `DCIM` is planned; `Audio` and `Video` are listed (Task-5, Task-7).
- `apps/desktop/src/main/import.ts`: drives (`statfs` per drive letter, `/Volumes`, `/media`, `/mnt`), the card
  reader (exifr for stills with `Make`/`Model`, exiftool for videos and audio with `MIMEType`/`Originator`), and
  the plan against the target's listing, reusing the rename's `listDirectories` and `contentKey`.
- IPC: `LIST_DRIVES`, `READ_CARD` with its progress push `READ_CARD_PROGRESS`, `PLAN_IMPORT`. Reading and planning
  are two channels because the plan is recomputed for every tick and every keystroke of the event name, and the
  read of the card (exiftool for each video) must not run again for those.
- Settings `importRoot` (default `D:\Aufnahmen\Zu Bearbeiten`) and `importGapMinutes` (90) in the session store.
- `ImportView` beside the culler, its state its own; *Import* in the toolbar and File → Import… (Ctrl/Cmd+I).
- Tests: the pure module in image-utils; the reader on full Lumix and mixed mocks written by the mock-card CLI as
  a child process (an import of its `.ts` source breaks `tsc -b`'s composite project: TS6307/TS5097, tried).

The rename-by-date gaps (re-import of a `~hash` file, RAW beside an existing JPG) are Task-3's criteria and stay
open here: the plan shows what the planner computes today.

### 2026-12-10 — built and green: the import view reads a card, cuts its sessions and plans DCIM

Built by the session (no area agent). Test first for the pure part: `import.test.ts` in image-utils (walk rules,
classification, sessions with midnight, small/isolated, the undated group, the gap clamp, the event name and
path, new / already there / hash suffix, a RAW carried along, Audio and Video not planned), all green.

On the Task-1 mocks (`apps/desktop/src/main/__tests__/import.test.ts`, real files, real exifr and ExifTool, 9 s):
the full Lumix mock reads 7382 media files into DCIM in ten sessions of 5, 536, 210, 34, 2915, 30, 26, 250, 2590,
786; the 2915 run is 2026-10-31 21:30 → 2026-11-01 00:09; `P1055859.MP4` is named 2026-10-09 21-54-52-566 from
its EXIF (local), not its UTC `MediaCreateDate`; nothing of `PRIVATE/` or `.Trashes/` is listed. The `--mixed`
mock gives the JPGs and the 75 MP4s to DCIM, the 26 WAVs (`TASCAM Portacapture X8`) to Audio and lists the 13
`.bin` as not imported. A plan into a temp event folder writes nothing (the folder does not exist after), and a
copy already there and a different file on a name give *already there* and *hash suffix*.

`import-view.test.ts` walks the view against a stubbed `window.api`: the session across midnight, *Überschall*
ticked → `D:\Aufnahmen\Zu Bearbeiten\2026-10-31 - Überschall\DCIM`, the WAV listed under Audio, `CON` refused.

Decided by the session, by the architecture goal: Ctrl/Cmd+Shift+O for File → Import… (Ctrl/Cmd+I is the info
panel's); A: and B: are not probed for drives (a floppy probe stalls); the walk enters `PRIVATE` only for
`PRIVATE/AVCHD` (`docs/nightvault-plan.md` P1); the X8's `.bin` stays *not imported* until Task-5.

Gate commands run by hand: format:check, lint (the 7 warnings that were there), typecheck, test (image-utils 498,
desktop 437, mock-card 15), build (renderer CSS 40 kB, no WASI, no `node:fs` in the renderer bundle).

### 2026-12-10 — documents: CLAUDE.md and the plan say the new state

`CLAUDE.md`: the import in "What this is", a trap on judging every file and on the two channels, a trap on why
the main tests write their mocks through the CLI, `/tree` and `/import` in the renderer's deep aliases.
`docs/nightvault-plan.md`: the photo-camera-video rule moved from the open questions to the decisions (Task-2).

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| ad8178b8-3e56-48a3-a608-f75a8a8f45b7 | main | Task-2 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 82 | 164 | 0 | 271,532 | 18,093,972 | 91,489 | 0 | 0 | 0:13:05.960 | 0:14:40.122 | 2026-12-10 13:44:32 | 2026-12-10 13:59:07 |
| **Total** |  |  |  |  |  |  |  | 82 | 164 | 0 | 271,532 | 18,093,972 | 91,489 | 0 | 0 | 0:13:05.960 | 0:14:40.122 | 2026-12-10 13:44:32 | 2026-12-10 13:59:07 |
