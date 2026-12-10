---
id: Task-6
title: 'One event from several cards: sessions of different devices that overlap in time go into the same event folder'
scope: [implementation]
type: feature
status: uat
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-5]
touches: []
created: '2026-12-10T14:10+01:00'
statusdate: '2026-12-10T17:00+01:00'
touched: '2026-12-10T17:00+01:00'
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

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 8` and `pnpm mock-card tascam-x8 /tmp/mock-x8`; set the
   *Zielwurzel* to an empty folder.
2. *Import* → *Ordner wählen…* `/tmp/mock-lumix` → tick its session (2026-11-14) → event `Test` → *Prüfen* →
   *Kopieren*.
3. *Ordner wählen…* `/tmp/mock-x8` → tick the first session (2026-11-14 20:45 → 2026-11-15 02:45). Look under the
   event name, then click *Übernehmen* → *Prüfen* → *Kopieren*.
4. Tick the second session (2026-11-28) instead.
5. Clear the event name and type `Ueberschall` (or `test`); with an existing `… - Überschall` folder under the root,
   it is offered too.

**What is correct:**

1. —
2. `<root>/2026-11-14 - Test/DCIM/` holds 250 photos.
3. *Zur selben Zeit: 2026-11-14 - Test* with *Übernehmen*; after it the event name is `Test`, the target reads
   `…/2026-11-14 - Test/Audio` with *bestehender Ordner: es kommt nur dazu…*, the plan shows 21 new files. After the
   copy the folder holds `DCIM/` with the same 250 photos and `Audio/` with 21 files (7 takes × MIX, 3-4, .bin); the
   root holds only this one folder.
4. No proposal: that night has no event folder yet.
5. *Bestehende Namen* lists `Test` for `test`, `Überschall` for `Ueberschall`; a click puts it into the field.

**A deviation to know:** criterion 4 gives the X8 set as 20:45 – 03:22; the session shows 20:45 → 02:45, the START
of its last take, because sessions are cut by start times (Task-5). The proposal is the same either way.

**What would be wrong:** a second folder `2026-11-14 - …`, the X8's 2026-11-28 set proposed for the 2026-11-14 event,
or any file in `DCIM/` changed.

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

### 2026-12-10 — review round 1: `security` clean, `reviewer` three plausible findings fixed

- `security`: no finding (read-only channel, discloses less than `READ_CARD`; names validated before a path is built,
  main re-validates in the preflight). No external reviewer is configured (`external-review.mjs --list` exit 3).
- `reviewer` 1, a changed root judged against the old root's event list until the new one arrived: the list is now
  kept with the root it was read for and counts for nothing under another (test: typing a new root).
- `reviewer` 2, the folder's date was derived from the name equalling the proposal of the moment, byte for byte:
  a typed name now JOINS any event of that name (case and NFC aside) within the gap of a ticked session, that folder
  under its own date and spelling, so ticking a session nearer another folder no longer moves it, and `test` or a
  decomposed `Überschall` (exFAT on macOS) finds its folder (test: `test` joins `2026-11-13 - Test`, then session 1
  on the Gig folder is ticked and the target stays).
- `reviewer` 3, `Uberschall` did not find an on-disk `Ueberschall`: one folded key per name now (umlauts spelled out,
  accents stripped, `ae`/`oe`/`ue` folded), so all three spellings of the intro find each other.
- `reviewer` 4, a note: criterion 4 says the X8 set ends 03:22; the session ends at the START of its last take,
  02:45 (sessions are cut by start times, Task-5). The proposal is the same either way; the UAT names 02:45.
- Full checks green again: image-utils 552, desktop 473, build (CSS 40.6 kB, no WASI).

### 2026-12-10 — review round 2: one finding fixed, one not needed

- `reviewer` 1, the hint "bestehender Ordner" could claim a folder the path did not name: a folder of the session's
  date whose name matches (case and NFC aside) but that joins nothing by time was compared loosely and then written
  under the typed bytes — on NTFS an NFC and an NFD name are two folders. The path now takes that folder's spelling
  on disk too, and the hint compares exactly (test: a decomposed `Überschall` folder without capture-time names, typed
  `überschall`, plans into the folder on disk). The `sameEventName` comment no longer claims to be how NTFS compares.
- `reviewer` 2, a fragment starting inside a folded `ue` (`eberschall`) finds nothing: not needed — the field's hints
  still match whole names and prefixes.
- Full checks green: image-utils 552, desktop 474, build.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 34af7066-e9fb-421d-8829-5929c9d76040 | main | Task-6 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 60 | 128 | 0 | 203,790 | 10,609,994 | 47,089 | 0 | 0 | 0:06:48.338 | 0:09:02.998 | 2026-12-10 15:47:28 | 2026-12-10 16:00:19 |
| ada6e6f500cc2528d | reviewer | Review Task-6 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 12 | 28 | 112,841 | 0 | 904,924 | 24,277 | 0 | 0 | 0:03:58.518 | 0:04:01.049 | 2026-12-10 15:53:10 | 2026-12-10 16:00:10 |
| a2b0be572ab24fa6d | security | Security review Task-6 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 7 | 14 | 69,566 | 0 | 367,082 | 6,016 | 0 | 0 | 0:00:59.612 | 0:01:01.302 | 2026-12-10 15:53:17 | 2026-12-10 15:54:08 |
| **Total** |  |  |  |  |  |  |  | 79 | 170 | 182,407 | 203,790 | 11,882,000 | 77,382 | 0 | 0 | 0:11:46.468 | 0:14:05.349 | 2026-12-10 15:47:28 | 2026-12-10 16:00:19 |
