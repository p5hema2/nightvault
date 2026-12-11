---
id: Task-12
title: 'Move the event folders Martin already has from the old layout (DCIM, DJI, SOUND, ZOOM…, loose files) into Photo, Video and Audio with a folder per device'
scope: [implementation]
type: feature
status: todo
prio: P3
target_version:
milestone:
released_in:
effort: M
estimate: 6000000
depends: [Task-10]
touches: []
created: '2026-12-11T12:10+01:00'
statusdate: '2026-12-11T12:10+01:00'
touched: '2026-12-11T12:10+01:00'
---

# Task-12 · Move the event folders Martin already has from the old layout (DCIM, DJI, SOUND, ZOOM…, loose files) into Photo, Video and Audio with a folder per device

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Task-10 imports into `Photo/`, `Video/` and `Audio/`, each with a folder per device (`<name> <serial>`). The event
folders Martin already has use the layouts that came before it, seen on 2026-12-11:

- `D:\Aufnahmen\Zu Bearbeiten\<event>\` with `DCIM/` (Lumix photos and videos, named by rename-by-date), `DJI/`
  (Pocket 3 clips), `SOUND/` (X8 takes, camera names like `260718_0103_MIX.wav`);
- loose files at the event's top: DJI clips (`2026-10-31 - Überschall`), X8 takes and `ZOOM0001…` folders of the Zoom H6
  (`2026-10-11 - Blacklist`);
- `G:\Meine Ablage\Aufnahmen\<event>\` with `DCIM/` and act folders inside it (`DCIM/Keepah`, `DCIM/Eskei`), `CAM_001/`
  (Osmo 360 `.OSV` + `.LRF`), `raw/`, and the finished mixes at the top (`<event> - 1 - Muse.wav/.mp3/.mp4`).

Martin wants to be able to move them to the new layout (2026-12-11). Backlog: not scheduled.

## User Story

As Martin, I want my existing event folders moved into the new layout, so that old and new events are sorted the same
way.

## Acceptance Criteria

- Martin picks an event folder (or a parent of several) and gets a preview: every file, where it is, where it goes
  (`Photo|Video|Audio/<device>/`), judged by Task-10's rules from the file's own tags. Nothing moves before he confirms.
- A move, never a copy and never a delete: the culler's own planner (`planMoves`), so companions travel, nothing is
  overwritten, and the results file and the thumbnail cache follow.
- Files are not renamed by this; a file still under its camera name is shown as such (renaming stays the culler's
  rename).
- Empty old folders are removed after the move; a folder that still holds anything stays.

## Demarcation

Touches: a preview and a move of existing event folders. Not touched: the import (Task-10), renaming event folders
(the old names without ` - `, a separate cleanup), the finished mixes unless Martin decides otherwise (Needs input).

## Developer Notice

**Model:** Task-10's classification and device names, the culler's `planMoves`/`executeRename`. G: is a Google Drive
folder: a move there is re-synced.

## UAT

## Needs input

**The questions** (when the ticket is scheduled):

1. Act folders Martin made by hand inside `DCIM/` (`DCIM/Keepah`): keep them below the device folder
   (`Photo/Lumix S5D <serial>/Keepah/`), or flatten them?
2. The finished mixes at the event's top (`<event> - 1 - Muse.wav/.mp3/.mp4`): leave them where they are?
3. D: only, or G: as well?

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
