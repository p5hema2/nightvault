---
id: Task-9
title: 'Several events on one card: an event name per session, all copied in one run without reading the card again'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 4000000
depends: [Task-6]
touches: [packages/image-utils/src/import.ts, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/components/ImportView.tsx, packages/types/src/ipc.ts]
created: '2026-12-11T10:19+01:00'
statusdate: '2026-12-11T10:19+01:00'
touched: '2026-12-11T10:28+01:00'
---

# Task-9 · Several events on one card: an event name per session, all copied in one run without reading the card again

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Today one import run takes ONE event name: the date comes from the earliest ticked session and everything ticked goes
into one event folder. A card that holds several events, because a backup was forgotten in between, takes one run per
event: tick a session, name it, check, copy, and again for the next. After *Originale löschen* the card is stale and
has to be read again before the next event.

Martin's Lumix card is write-protected, so nothing is deleted from it and events pile up: it holds four or five events
right now. He wants to name them all and copy them in one go (Martin, 2026-12-11).

## User Story

As Martin, I want to give every session on a card its own event name and copy all of them in one run, so that a card
holding several events is sorted in one pass without reading it again.

## Acceptance Criteria

- Every session in the list has its own event name. The Task-6 rules hold per session: an existing event within the
  gap is proposed, a typed name joins it, and the existing spellings are suggested. Only ticked sessions are imported.
- Sessions with the same event name (case and NFC aside, as in Task-6) go into ONE event folder, dated by the earliest
  of them unless the name joins an existing event; sessions with different names go into different event folders,
  each dated by its own sessions. Each session shows the event folder it goes to.
- *Prüfen* and *Kopieren* run once for all named, ticked sessions. The report says per event folder what was copied.
  *Originale löschen* covers every copy of that run, under Task-4's rules.
- Nothing in between needs the card to be read again.

## Demarcation

Touches: the session list and its name fields, the plan across several event folders, one check and one copy over
all of them, the report. Not touched: splitting a session or sorting by act (Martin: later, in the culler), how files
are classified and named (Task-2, Task-5), the copy's MD5 check (Task-3), the delete's rules (Task-4), the
video-camera import (Task-7), and G:.

## Developer Notice

**Model:** Task-6's `proposeEvent`, `sameEventName` and `suggestEventNames` per session instead of per run. The planner
runs per target event folder. Main still refuses any target outside the planned destinations, so every event folder of
the run is part of what main is told it may write, and `lastRun` holds the copies of all of them.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 8`. Set the *Zielwurzel* to an empty folder.
2. *Import* → *Ordner wählen…* `/tmp/mock-lumix`. Name three sessions of three different dates `Eins`, `Zwei` and
   `Eins`, and tick them.
3. *Prüfen* → *Kopieren*, once.
4. Without reading again, tick a fourth session, name it `Vier`, *Prüfen* → *Kopieren*.

**What is correct:**

1. —
2. The first and third session show `…/<date of the first> - Eins/DCIM`, the second `…/<its date> - Zwei/DCIM`.
3. One report. The root holds two event folders: `Eins` with the photos of both its sessions, `Zwei` with its own.
4. A third folder `<its date> - Vier`; the first three sessions are *schon da* if ticked again.

**What would be wrong:** a run per event, a re-read required, a third folder for the second `Eins`, or a folder dated
by another event's session.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
