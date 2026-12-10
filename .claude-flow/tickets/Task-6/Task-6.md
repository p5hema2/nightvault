---
id: Task-6
title: 'One event from several cards: sessions of different devices that overlap in time go into the same event folder'
scope: [implementation]
type: feature
status: todo
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-5]
touches: []
created: '2026-12-10T14:10+01:00'
statusdate: '2026-12-10T14:10+01:00'
touched: '2026-12-10T14:11+01:00'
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

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
