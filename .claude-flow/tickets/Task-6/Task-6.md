---
id: Task-6
title: 'One event from several cards: sessions of different devices that overlap in time go into the same event folder'
scope: [implementation]
type: feature
status: wip
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-5]
touches: []
created: '2026-12-10T14:10+01:00'
statusdate: '2026-12-10T16:47+01:00'
touched: '2026-12-10T16:52+01:00'
---

# Task-6 · One event from several cards: sessions of different devices that overlap in time go into the same event folder

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

At one event Martin records with several devices: the Lumix card and the X8 card both hold 2026-11-14 evening and
2026-11-29 night (`fixtures/cards/README.md`). Imported one card at a time, each would ask for its own event and could
end up in two folders, or under different spellings (`Überschall`, `Ueberschall`, `Uberschall` in `D:\Aufnahmen`).

## User Story

As Martin, I want a second card from the same night to land in the event folder the first card created, so that one event stays one folder.

## Acceptance Criteria

- When a ticked session overlaps in time (with the gap rule) an existing event folder under the import root, that
  event is proposed with its name and date; Martin can accept or type a new one.
- The event name field suggests existing event names (accent- and case-insensitive match), so `Ueberschall` offers
  `Überschall`.
- Importing into an existing event adds files to its `DCIM/`, `Audio/`, `Video/` without touching what is there
  (Task-3's no-overwrite and already-there rules).
- Test on the Task-1 mocks: import the Lumix session of 2026-11-14 as `Test`, then the X8 → the X8 session 2026-11-14
  20:45 – 2026-11-15 03:22 proposes `2026-11-14 - Test`.

## Demarcation

Touches: the import plan's event proposal, the event name field. Not touched: G: (the overview is a later block), renaming existing folders.

## Developer Notice

**Model:** Task-2's sessions and target preview; the existing folders are read with `readdir` only. The overlap needs the session's time span from Task-2 and a folder's span from its files' names (`YYYY-MM-DD HH-MM-SS-fff`).

## UAT

**What to do:** as in the last acceptance criterion, with `/tmp/mock-lumix` (`--sessions 8`) and `/tmp/mock-x8`.

**What is correct:** the X8 import proposes `2026-11-14 - Test`; after the copy that folder holds `DCIM/` with 250
photos and `Audio/` with the takes.

**What would be wrong:** a second folder `2026-11-14 - …` or an X8 session proposed for an event of another night.

## Needs input

## Work log

### 2026-12-10 — analysed, slice planned

- Prerequisites: Task-5 (in `depends`) is at `uat` on `origin/main`, Task-2 and Task-3 are delivered there.
- No area agent: `agents.mjs` lists none for `code`, so the session builds the slice itself.
- No architecture question: the event folder layout and the names stay as they are; the import only offers a folder
  that is already there. One new IPC channel (`LIST_EVENTS`), read-only.
- Decided by the architecture goal: the overlap is the session gap rule applied across the two cards (a session and an
  event folder are one event when the distance between their spans is at most the gap, overlap included); the nearest
  wins. A folder's span comes from its files' capture-time names in `DCIM/`, `Audio/`, `Video/`, read by `readdir`
  alone (Developer Notice); a folder without such names is never proposed. The proposal is a button, not a silent
  fill-in ("Martin can accept or type a new one"). Choosing the proposed name takes the folder's own date, so a set
  begun after midnight still lands in the folder of the evening. The name match uses two keys per name (umlauts
  spelled out and stripped, accents and case ignored), so `Ueberschall` and `Uberschall` both find `Überschall`.

### 2026-12-10 — built and green

- `packages/image-utils/src/import.ts`: `parseEventFolderName`, `captureSpan`, `proposeEvent`, `suggestEventNames`
  (12 new unit tests). `apps/desktop/src/main/import.ts`: `listEvents(root)`, behind `LIST_EVENTS`.
- `ImportView`: the root's events are listed (debounced, again after a copy); a ticked session that lies within the
  gap of one shows *Zur selben Zeit: 2026-11-14 - Test* with *Übernehmen*; the name field shows *Bestehende Namen*;
  the target says when the folder already exists (`bestehender Ordner: es kommt nur dazu…`).
- Acceptance on the Task-1 mocks (`main/__tests__/import-events.test.ts`, real ExifTool, real copy): the Lumix
  session 8 (250 photos) imported as `2026-11-14 - Test`; the X8 set 2026-11-14 20:45 → 2026-11-15 02:45 (the starts
  of its first and last take) proposes `2026-11-14 - Test`, the set of 2026-11-28 proposes nothing; its 21 files land
  in `Audio/`, `DCIM/` keeps its 250 files at their sizes, and the root holds one folder.
- `pnpm format:check`, `lint`, `typecheck`, `test` (image-utils 550, desktop 471, mock-card 15) and `build` green;
  renderer CSS 40.6 kB, no WASI line.
- Documents: `CLAUDE.md` (the Import paragraph), `docs/nightvault-plan.md` (P3, the name suggestions ✅).

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 34af7066-e9fb-421d-8829-5929c9d76040 | main | Task-6 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 38 | 76 | 0 | 167,229 | 5,824,023 | 29,863 | 0 | 0 | 0:04:18.060 | 0:05:14.327 | 2026-12-10 15:47:28 | 2026-12-10 15:52:39 |
| **Total** |  |  |  |  |  |  |  | 38 | 76 | 0 | 167,229 | 5,824,023 | 29,863 | 0 | 0 | 0:04:18.060 | 0:05:14.327 | 2026-12-10 15:47:28 | 2026-12-10 15:52:39 |
