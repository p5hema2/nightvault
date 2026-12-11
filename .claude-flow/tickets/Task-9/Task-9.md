---
id: Task-9
title: 'Name every session in one pass: an event and optionally an act per session or part of one, all copied in one run without reading the card again'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 8000000
depends: [Task-6]
touches: [packages/image-utils/src/import.ts, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/components/ImportView.tsx, packages/types/src/ipc.ts]
created: '2026-12-11T10:19+01:00'
statusdate: '2026-12-11T10:19+01:00'
touched: '2026-12-11T10:19+01:00'
---

# Task-9 · Name every session in one pass: an event and optionally an act per session or part of one, all copied in one run without reading the card again

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Today one import run takes ONE event name: the date comes from the earliest ticked session, everything ticked goes into
one event folder, and the next event means ticking another session, naming it, checking and copying again. After
*Originale löschen* the card is stale and has to be read again.

Martin's Lumix card is write-protected, so nothing is ever deleted from it and events pile up: the card holds four or
five events right now. He wants to name them all at once and copy them in one go. And he wants to back up the Lumix
DURING an event, act by act, straight into the event folder, sorted by DJ. The X8 and the video cameras run through
the whole event, so this is about the photo camera (Martin, 2026-12-11).

## User Story

As Martin, I want to give every session, or every part of a session, its own event name and optionally an act, and
copy all of them in one run, so that a card holding several events, or an event shot act by act, is sorted in one
pass without reading the card again.

## Acceptance Criteria

- Every session in the list has its own name: an event and an optional act. The Task-6 rules hold per row: an
  existing event within the gap is proposed, a typed name joins it, and the existing spellings are suggested. Only
  ticked rows are imported.
- A session can be split at a file: from that file on, it is a part of its own with its own name. Martin picks the
  file by seeing it (its thumbnail and capture time), because a DJ change is found by looking at the photos: both DJs
  in one frame, or half an hour of DJ 1 and then DJ 2 a few minutes later. A split can be undone. The gap rule keeps
  cutting sessions as today (Martin: "es kommt beides vor").
- Rows with the same event name (case and NFC aside, as in Task-6) go into ONE event folder. Its date is that of the
  earliest of those rows, unless the name joins an existing event. Rows with different event names go into
  different event folders, each dated by its own rows.
- An act is a subfolder of the event's `DCIM`: `<root>/YYYY-MM-DD - Event/DCIM/<Act>/`, for the photos and the photo
  camera's own videos of that row. `Audio` and `Video` stay at the event level, without the act (Martin chose this
  2026-12-11; the recorders run through the event). An act name passes the same check as an event name. A row
  without an act goes into `DCIM/` itself.
- *Prüfen* and *Kopieren* run once for all named, ticked rows. The report says per event folder (and act) what was
  copied. *Originale löschen* covers every copy of that run. No other row needs the card to be read again.
- Backing up during an event: the same card is read again after the next act. A file already copied into any folder
  of the same event (`DCIM/`, any `DCIM/<Act>/`, `Audio/`, `Video/`) counts as *schon da*, also when it now falls
  into a row with a different act or none. So a file never lands twice in one event folder.
- An event folder's time span (Task-6's proposal) also counts the capture-time names in its `DCIM/<Act>/`
  subfolders. An event shot act by act is still proposed for the next card of the night.

## Demarcation

Touches: the session list and the name fields, the split, the plan across several event folders, one run over all of
them, the report, already-there across an event's act folders. Not touched: how files are classified and named
(Task-2, Task-5), the copy's MD5 check (Task-3), the delete's rules (Task-4: still only this run's verified copies),
the video-camera import (Task-7), and G:.

## Developer Notice

**Model:** Task-6's `proposeEvent`, `sameEventName` and `suggestEventNames` per row instead of per run. The planner and
`executeImport` are run per target event folder and per act subfolder. Main still refuses any target outside the
planned destinations, so the act folders must be part of what main is told it may write. `lastRun` has to hold the
copies of all of them, so the delete covers the whole run. `listEvents` reads `DCIM/<Act>/` one level deep. On the
write-protected card the delete fails per file and the original is kept; that is unchanged here.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 8`. Set the *Zielwurzel* to an empty folder.
2. *Import* → *Ordner wählen…* `/tmp/mock-lumix`. Name two sessions of different dates `Eins` and `Zwei`.
3. Split a third session at a photo in its middle. Name both parts event `Drei`, acts `DJ A` and `DJ B`.
4. Tick these rows → *Prüfen* → *Kopieren*, once.
5. Without reading again, rename the part `DJ B` to act `DJ C` and copy again.

**What is correct:**

1. —
2. Each row shows its own target, `…/<date> - Eins/DCIM` and `…/<date> - Zwei/DCIM`.
3. Both parts show `…/<date> - Drei/DCIM/DJ A` and `…/DCIM/DJ B`; the files before the split go to `DJ A`.
4. One report. The root holds three event folders. `Drei` holds `DCIM/DJ A/` and `DCIM/DJ B/`, and between them every
   photo of that session exactly once.
5. Every file of that part is *schon da*; nothing is copied, `DJ C` is not created.

**What would be wrong:** a second run needed for the second event, a re-read required, a file in two act folders of one
event, or a folder dated by another event's session.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
