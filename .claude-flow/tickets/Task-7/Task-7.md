---
id: Task-7
title: 'Import video cameras (DJI, GoPro) into Video with their proxy and companion files'
scope: [implementation]
type: feature
status: dropped
statusnote: 'Superseded by Task-10 (Martin, 2026-12-11): the video cameras are imported there, into Video/<device>'
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-3]
touches: []
created: '2026-12-10T14:10+01:00'
statusdate: '2026-12-11T11:55+01:00'
touched: '2026-12-11T11:55+01:00'
---

# Task-7 · Import video cameras (DJI, GoPro) into Video with their proxy and companion files

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin's video cameras (DJI, earlier GoPro) go into `<event>/Video/`, separate from the Lumix's videos in `DCIM/`
(`docs/nightvault-plan.md`). Their companion files travel along: DJI `.LRF` (proxy) and `.OSV`, GoPro `.LRV` and
`.THM`, which Martin uses to find something in a long video quickly. Examples on disk:
`D:\Aufnahmen\Zu Bearbeiten\2026-10-31 - Überschall` (`DJI_20261031222524_0002_D.MP4`) and
`G:\Meine Ablage\Aufnahmen\2026-10-31 - Eskei83 Club Tour` (MP4, LRF, OSV). No video card is recorded in
`fixtures/cards/` yet.

## User Story

As Martin, I want my video cameras' clips and their proxies imported into the event's Video folder, so that I can scrub through them quickly next to the photos and audio.

## Acceptance Criteria

- Video files Task-2 classifies as video-camera files land in `<event>/Video/` with their capture-time names.
- `.LRF`, `.OSV`, `.LRV`, `.THM` with the same stem as a video travel with it under the same base name.
- DJI's and GoPro's dates are checked against the recorded card (local time or UTC) and named in local time.
- Tests on a mock card built from the recorded video card (Task-1's builder extended).

## Demarcation

Touches: classification and companions for video cameras, the copy into `Video/`, the mock builder for the new card. Not touched: Lumix videos (stay in `DCIM/`).

## Developer Notice

**Model:** Task-2 and Task-3; GoPro chapters (`GX01…`, `GX02…`) have different stems and so different times, which is fine (`legacy` analysis).

## UAT

## Needs input

**The question:** Martin provides a video camera card (DJI) to be recorded into `fixtures/cards/` like the Lumix and X8 cards.

**Answers:** done / not yet.

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
