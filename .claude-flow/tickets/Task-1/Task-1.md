---
id: Task-1
title: 'Mock cards built from the recorded Lumix and X8 cards, for tests and for acceptance'
scope: [quality]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 4000000
depends: []
touches: [fixtures/cards, packages/mock-card, package.json]
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:41+01:00'
touched: '2026-12-10T14:41+01:00'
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

**What to do:** from the repository root, `pnpm mock-card lumix-s5d /tmp/mock-lumix --limit 20`,
`pnpm mock-card tascam-x8 /tmp/mock-x8` and `pnpm mock-card lumix-s5d /tmp/mock-mixed --mixed --sessions 8`; then
read with the ExifTool the repository already holds (`legacy/rename-by-date/mac/` is not in the repository):
`perl node_modules/.pnpm/exiftool-vendored.pl@13.59.2/node_modules/exiftool-vendored.pl/bin/exiftool -s -DateTimeOriginal -SubSecTimeOriginal -Model /tmp/mock-lumix/DCIM/105_PANA/P1055805.JPG`
and `… -n -s -TimeReference -Originator -Duration /tmp/mock-x8/SOUND/261114_0050_MIX.wav`; `ls -la /tmp/mock-x8/SOUND`.

**What is correct:** the folders `DCIM/105_PANA` … `113_PANA`, `PRIVATE/…`, `.Trashes/…` resp. `SOUND/`, `SOUNDPAD/`,
`UTILITY/` exist; the photo reads `2026:09:27 01:53:58`, `558`, `DC-S5D`; the WAV reads `3585741696`,
`TASCAM Portacapture X8`, `3599.904`; the X8 files carry the recorded mtimes (`261114_0050_MIX.wav` 2026-11-14
21:45:02); `/tmp/mock-mixed` holds only `DCIM/` and `SOUND/`, `SOUND/` the 21 files of takes 0050–0056. A second run
into the same folder is refused (`… is not empty`). The whole Lumix card (no `--limit`) takes seconds and ~660 MB.

**What would be wrong:** a mock whose tags differ from the recorded row, one that needs the real card, a write into
a folder that is not empty, or half an X8 take under `--limit`.

## Needs input

## Work log

### 2026-12-10 — analysed: a package of its own, every file built by hand, no new dependency

- The builder is the new workspace package `packages/mock-card` ("the script's own package" of the criteria), not
  `image-utils`: Node 22.23 runs its TypeScript directly (type stripping), so `pnpm mock-card` needs no build step,
  and its relative imports name their `.ts` files, which `image-utils`' extension-less imports do not. Root script:
  `"mock-card": "node packages/mock-card/src/cli.ts"`. No area agent exists (`agents.mjs`): the session built it.
- Files are written byte by byte, not with ExifTool writes: no tool at build time, and the 7515-file Lumix mock takes
  2 s (658 MB) instead of minutes. ExifTool's own readers (exiftool-vendored.pl 13.59, `RIFF.pm`, `QuickTime.pm`,
  `Panasonic.pm`) decided each layout:
  - JPEG: `ImageSize` is the frame header's, so the JPEG is a real 6000×4000 grey image; one-bit Huffman codes keep it
    at ~94 kB. sharp/libjpeg-turbo decodes it to 72 000 000 bytes of 128.
  - MP4: the EXIF (`SubSecDateTimeOriginal` local, `Make`, `Model`) sits in `udta/PANA` at 0x10, where
    `Panasonic::PANA` finds `FFD8 FFE1 … Exif`; padded to 0x640 because the table's `ThumbnailTest` warns on a
    shorter atom. No frames: there is no encoder (no ffmpeg, CLAUDE.md), so the MP4 does not play.
  - WAV: ExifTool's `Duration` is the `data` chunk's DECLARED length ÷ bytes per second (`RIFF.pm` `Duration2`,
    `RIFFDataLen`); the chunk declares the recorded length and holds 0.1 s. Task-5 computes the start date as
    `DateTimeOriginal − Duration`, and takes 0053 and 0064 began the day before they ended, so a short duration
    would date them wrongly.
  - Every file carries a note with its path (JPEG comment, MP4 `free`, WAV `JUNK`, filler line): the two tracks of an
    X8 take have identical tags, and identical bytes would read as duplicates to a hash.
- Sessions: media sorted by the capture-time ladder (zone dropped), a gap of more than 90 min starts the next. The
  Lumix gives 5, 536, 210, 34, 2915, 30, 26, 250, 2590, 786 — Task-2's counts —, the X8 14 and 12. `--limit` counts
  media; the X8's `.bin` follows its take by stem; `PRIVATE/`, `.Trashes/`, `dr-1.sys` are always written.
- Safety: the target must be absent or empty, every file is opened `wx`; a relative `<dir>` resolves against
  `INIT_CWD`, where the command was typed, not the repository root pnpm runs it in.
- `exiftool-vendored` and `exifr` are devDependencies of the new package, at the versions the lockfile already holds
  (only an `importers` entry was added): not a new dependency of the app.

### 2026-12-10 — built and tested: 14 tests green

`packages/mock-card/src/__tests__/write.test.ts` builds Lumix sessions 1 and 6 (35 media incl. one MP4, 133
non-media), the whole X8 card and a mixed card in a temp folder, and reads every recorded tag back equal with
ExifTool (`useMWG: false`, as the recording was read; numbers with `#`), the JPEGs also with exifr; every mtime equals
the recorded one. `card.test.ts` checks the session counts, the selection and the mixed card. Lint, typecheck green.
Documents: `fixtures/cards/README.md` ("Building a mock card"), `CLAUDE.md` (Commands, shared packages),
`.claude-flow/rules/project/TESTING.md`.

### 2026-12-10 — reviewed 19ab65b: security clean, five findings of the reviewer fixed

- `reviewer` and `security` read 19ab65b; no external reviewer is configured (`external-review.mjs --list`, exit 3).
  Security: no finding.
- Fixed: (1) turbo replayed a cached green after a fixture edit — `packages/mock-card/turbo.json` adds
  `$TURBO_ROOT$/fixtures/cards/**` to the test inputs; (2, 3) `--limit` counted media only and an odd limit split an
  X8 take — it now counts FILES, as the criterion says, in whole takes (`_MIX.wav` + `_3-4.wav` + `.bin`), the
  earliest first while they fit; tests for both; (4) CLAUDE.md and TESTING.md name `packages/mock-card` under
  `pnpm test`; (5) CLAUDE.md's toolchain line says `pnpm mock-card` needs Node >= 22.18. The ladder comment says why
  `FileModifyDate` is left out.
- Not changed: the 90-minute session cut will exist twice once Task-2 builds its own in `image-utils`; this package
  cannot import `image-utils` (Node runs it without a build, and `image-utils` imports without extensions). The mock's
  cut is a test-data selector, and its counts are pinned by the test against README's.
- The UAT used `legacy/rename-by-date/mac/exiftool`, which git ignores (it lives on the card); it now names the
  vendored ExifTool of the repository.

### 2026-12-10 — second review of 0917399: clean, flipped to uat

`reviewer` read `git diff 19ab65b 0917399`: no defect; it ran every UAT step and each claim held, and turbo 2.8.17
lists `fixtures/cards/**` as test inputs. One note, kept by design: a limit smaller than a session's first take
writes none of that session (`--mixed --sessions 8 --limit 2`), because the limit takes the earliest takes in a run
and never half a take, as the README says.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 663ea29d-407f-4109-b0ac-30a532ee8e2a | main | Task-1 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 63 | 132 | 0 | 245,036 | 11,275,896 | 80,991 | 0 | 0 | 0:12:00.183 | 0:13:00.903 | 2026-12-10 13:21:56 | 2026-12-10 13:41:40 |
| a6b8e739acc5bf576 | reviewer | Review Task-1 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 17 | 34 | 119,902 | 0 | 1,438,887 | 31,018 | 0 | 0 | 0:04:57.321 | 0:05:03.611 | 2026-12-10 13:33:10 | 2026-12-10 13:38:00 |
| abc19713782351bfd | security | Security review Task-1 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 5 | 10 | 68,565 | 0 | 220,458 | 4,817 | 0 | 0 | 0:00:45.738 | 0:00:46.971 | 2026-12-10 13:33:16 | 2026-12-10 13:33:54 |
| ae12ec78572dff276 | reviewer | Re-review Task-1 fixes | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 14 | 28 | 67,316 | 0 | 762,176 | 11,064 | 0 | 0 | 0:01:40.173 | 0:01:50.946 | 2026-12-10 13:39:50 | 2026-12-10 13:41:32 |
| **Total** |  |  |  |  |  |  |  | 99 | 204 | 255,783 | 245,036 | 13,697,417 | 127,890 | 0 | 0 | 0:19:23.415 | 0:20:42.431 | 2026-12-10 13:21:56 | 2026-12-10 13:41:40 |
