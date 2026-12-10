---
id: Task-2
title: 'Import plan: read any card file by file, sort each file into DCIM, Audio or Video, and show its sessions with the target folder'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-1]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:09+01:00'
touched: '2026-12-10T14:11+01:00'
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

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
