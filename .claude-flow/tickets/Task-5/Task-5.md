---
id: Task-5
title: 'Import the X8 recorder: WAV takes into Audio, named by the start of each take'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-3]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:09+01:00'
touched: '2026-12-10T14:20+01:00'
---

# Task-5 · Import the X8 recorder: WAV takes into Audio, named by the start of each take

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

The X8 writes takes as `SOUND/YYMMDD_NNNN_MIX.wav`, `_3-4.wav` and `.bin` (`fixtures/cards/tascam-x8.json`).
`NNNN` is a running number, not a time. ExifTool's `DateTimeOriginal` for these WAVs is the **end** of the take, and
`TimeReference` is the start counted from midnight of the day the set began, running past 24 h (take 0054: 24:45:02;
`fixtures/cards/README.md`). The ladder in `packages/image-utils/src/naming.ts` would name a WAV by its end, and WAV is
not a media type in `packages/image-utils/src/media.ts`.

## User Story

As Martin, I want the recorder's takes copied into the event's Audio folder under the time each take started, so that I can find each artist's set by time.

## Acceptance Criteria

- `wav` becomes an audio kind in `media.ts`; the culling view lists audio without rating or scoring it.
- A BWF WAV is dated by its **start**: clock time = `TimeReference ÷ SampleRate` modulo 24 h (milliseconds kept),
  date = that of `DateTimeOriginal − Duration`. A WAV without `bext` falls back to the ladder.
- The files of a take (`_MIX.wav`, `_3-4.wav`, `.bin`) share one base name and travel together, named capture-time
  stem + track (Martin, 2026-12-10, option A): `2026-11-14 20-45-02-952 MIX.wav`, `2026-11-14 20-45-02-952 3-4.wav`,
  `2026-11-14 20-45-02-952.bin`.
- Audio lands in `<event>/Audio/` through Task-3's verified copy; sessions use the same gap rule.
- Tests on the Task-1 X8 mock: take 0050 → 2026-11-14 20:45:02.952, take 0054 → 2026-11-15 00:45:02.952, take 0064 →
  2026-11-28 23:03:31.x; the two sets are two sessions.

## Demarcation

Touches: `media.ts`, a BWF start-time reader, the classification and naming of audio, the copy into `Audio/`. Not touched: the photo ladder and its golden test (a WAV rule is a new rung for audio only).

## Developer Notice

**Model:** `naming.ts` (ladder, `parse_stamp` port) and Task-2's classification; `exiftool-vendored` reads `TimeReference`,
`SampleRate`, `Duration`, `DateTimeOriginal` (`fixtures/cards/README.md` lists the values). File name format is an
architecture decision (`ARCHITECTURE-GOAL.md`), hence *Needs input*.

## UAT

**What to do:** `pnpm mock-card tascam-x8 /tmp/mock-x8`; *Import* → `/tmp/mock-x8` → tick the first session → event
`Test` → *Check* → *Copy*.

**What is correct:** `…/2026-11-14 - Test/Audio/` holds 21 files, the first three named after 20:45:02.952; the
`.bin` beside its WAVs; take 0054's files dated 2026-11-15 00:45.

**What would be wrong:** a take named by its end (21:45:03) or dated 2026-11-16.

## Needs input

**The question:** how are the takes of the X8 named in `Audio/`?

**Option A:** `2026-11-14 20-45-02-952 MIX.wav` / `… 3-4.wav` / `… .bin`: capture-time stem as for photos, the track as
a suffix; sorts by time, the track readable.

**Option B:** `2026-11-14 20-45-02-952~0050_MIX.wav`: keeps the X8's take number; longer, sorts the same.

**My recommendation:** A, since the take number carries no meaning once the files are dated, and the format matches
the photos'.

**Answered:** Martin, 2026-12-10: option A.

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
