---
id: Task-1
title: 'Mock cards built from the recorded Lumix and X8 cards, for tests and for acceptance'
scope: [quality]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 4000000
depends: []
touches: [fixtures/cards, packages/image-utils/src/__tests__]
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:09+01:00'
touched: '2026-12-10T14:11+01:00'
---

# Task-1 · Mock cards built from the recorded Lumix and X8 cards, for tests and for acceptance

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin accepts the Import block against mock data, not real cards (`.claude-flow/rules/project/PLANNING.md`). The
structure and metadata of his real Lumix DC-S5D and TASCAM X8 cards are recorded in `fixtures/cards/lumix-s5d.json`
(7515 files) and `fixtures/cards/tascam-x8.json` (40 files), with what they show in `fixtures/cards/README.md`. Nothing
turns them into a card on disk yet, so no import ticket can be tested or accepted.

## User Story

As Martin, I want a mock card on disk that looks exactly like my real Lumix or X8 card, so that I can accept every import step without touching a real card.

## Acceptance Criteria

- `pnpm mock-card <card> <dir>` (root script) writes a mock of `lumix-s5d` or `tascam-x8` into `<dir>`: every
  folder of `dirs` (empty ones too) and every file of `files` at its `path`, with its `mtime` set.
- Media files are small but real and carry the recorded tags, so ExifTool and exifr read them back as recorded:
  a JPEG with `DateTimeOriginal`, `SubSecTimeOriginal`, `OffsetTimeOriginal`, `Make`, `Model`; an MP4 with the EXIF
  tags **and** the QuickTime `MediaCreateDate` in UTC as on the real card; a WAV with a `bext` chunk (`Originator`,
  origination date/time = the take's end, `TimeReference`) and the recorded `SampleRate`, channels and bits.
- Non-media files (`PRIVATE/**`, `.Trashes/**` with its `._*` and `.photo-culler-thumbs`, `*.bin`, `dr-1.sys`) exist
  with their names and mtimes; content is filler.
- Options `--sessions <n,…>` (only the given sessions by 90-minute gap, numbered from 1) and `--limit <n>` (at most n
  files per session) keep a mock small; the default writes every file.
- A third mode `--mixed` writes the X8's `SOUND/` and the Lumix's `DCIM/` onto one card, for the device-agnostic
  import.
- A test in `packages/image-utils` (or the script's own package) builds a small mock of each card in a temp folder and
  reads every file's tags back equal to the recorded row.

## Demarcation

Touches: a mock builder (script + library), its test, `package.json` script entry. Not touched: the app, the importer,
the recorded JSON files (read only). No real card is read.

## Developer Notice

**Model:** the recorded format in `fixtures/cards/README.md`. Writing tags: `exiftool-vendored` is already a dependency
of `apps/desktop` (`apps/desktop/src/main/exiftool.ts`); a minimal JPEG/MP4 can be a fixed tiny base file whose tags
are written per copy. The WAV `bext` chunk is plain RIFF and can be written by hand (layout: `fixtures/cards/README.md`,
"TASCAM Portacapture X8"). Mind the X8 quirk: `TimeReference` runs on past 24 h within a set (take 0054 = 24:45:02).
The flow's file rules: no native addon (CI guard).

## UAT

**What to do:** `pnpm mock-card lumix-s5d /tmp/mock-lumix --limit 20` and `pnpm mock-card tascam-x8 /tmp/mock-x8`, then
`perl legacy/rename-by-date/mac/exiftool -s -DateTimeOriginal -SubSecTimeOriginal -Model /tmp/mock-lumix/DCIM/105_PANA/P1055805.JPG`
and `… -TimeReference -Originator /tmp/mock-x8/SOUND/261114_0050_MIX.wav`.

**What is correct:** the folders `DCIM/105_PANA` … `113_PANA`, `PRIVATE/…`, `.Trashes/…` resp. `SOUND/`, `SOUNDPAD/`,
`UTILITY/` exist; the photo reads `2026:09:27 01:53:58`, `558`, `DC-S5D`; the WAV reads `3585741696` and
`TASCAM Portacapture X8`.

**What would be wrong:** a mock whose tags differ from the recorded row, or one that needs the real card.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
