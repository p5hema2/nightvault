---
id: Task-5
title: 'Import the X8 recorder: WAV takes into Audio, named by the start of each take'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-3]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T15:58+01:00'
touched: '2026-12-10T16:44+01:00'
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

**What to do:**

1. `pnpm mock-card tascam-x8 /tmp/mock-x8`; *Import* → `/tmp/mock-x8` → tick the first session → event `Test` →
   *Check* → *Copy*.
2. In the report, open the event folder in the culler; click a WAV, open it in the loupe, press `3`.
3. *Import* the same card again, first session, event `Test` → *Check*.

**What is correct:**

1. `…/2026-11-14 - Test/Audio/` holds 21 files: the first take is `2026-11-14 20-45-02-952 MIX.wav`,
   `… 3-4.wav` and `2026-11-14 20-45-02-952.bin`; each take's `.bin` sits beside its two WAVs; take 0054's files are
   named `2026-11-15 00-45-02-568 …` (see below). The second set (2026-11-28) is its own session and was not copied.
2. A WAV shows an audio tile with its extension, no stars and no quality badge; the loupe names the file and plays
   nothing; `3` rates nothing.
3. Every file is *already there*; nothing is copied.

**A deviation to know:** the criteria give take 0054 as `00:45:02.952`. The stated rule (`TimeReference ÷
SampleRate`) gives `00:45:02.568`, because the X8 splits a take every 3599.904 s, not every hour, so each following
take of a set starts 0.096 s earlier. The build follows the rule; the tests pin `.568`.

**What would be wrong:** a take named by its end (21:45:03) or dated 2026-11-16; a track without its label, or a
take's WAVs under two names; anything of the second set copied.

## Needs input

**The question:** how are the takes of the X8 named in `Audio/`?

**Option A:** `2026-11-14 20-45-02-952 MIX.wav` / `… 3-4.wav` / `… .bin`: capture-time stem as for photos, the track as
a suffix; sorts by time, the track readable.

**Option B:** `2026-11-14 20-45-02-952~0050_MIX.wav`: keeps the X8's take number; longer, sorts the same.

**My recommendation:** A, since the take number carries no meaning once the files are dated, and the format matches
the photos'.

**Answered:** Martin, 2026-12-10: option A.

## Work log

### 2026-12-10 — analysed, slice planned

- Prerequisites: Task-3 (and Task-1, Task-2, Task-4) are delivered on `origin/main` (the base of this branch).
- No area agent: `agents.mjs` lists none for `code`, so the session builds the slice itself. No external reviewer
  is configured (`external-review.mjs --list` exit 3): the reviews are `reviewer` and `security`.
- **The ticket's example for take 0054 is off by 0.384 s.** By the rule the criteria state (clock =
  `TimeReference ÷ SampleRate` mod 24 h, milliseconds kept), take 0054 starts 4 276 923 264 / 48 000 = 89 102.568 s →
  **2026-11-15 00:45:02.568**, not .952: the X8 splits a take every 3599.904 s, not every full hour, so each
  following take starts 0.096 s earlier on the clock (0050 .952, 0051 .856, … 0054 .568). The rule wins over the
  example; the tests pin .568 and say why. Take 0064 → 2026-11-28 23:03:31.952.
- The plan, by the architecture goal ("pure logic in `image-utils`, side effects in `main`"):
  - `naming.ts`: a BWF rung **above** the ladder that applies only when `TimeReference` and `SampleRate` are read
    (only a BWF WAV carries them); the date is the day of `DateTimeOriginal − Duration`, taken as the day whose
    clock time lies nearest that estimate, so a start a fraction of a second either side of midnight cannot slip a
    day. The photo ladder and its golden file stay as they are.
  - `rename.ts`: the files of a take share one base name: audio files of one folder named `<take>_<track>` with the
    same start form a take when there are two of them or a file `<take>.*` lies beside them; each is named
    `<stamp> <track>.<ext>`, the take's own `<take>.*` files travel as companions as `<stamp>.<ext>` (option A).
    Same allocator, so the import and an in-place rename in the culler name a take alike; moves keep their stems.
  - `media.ts`: audio becomes a `MediaKind`; the scanner lists it; `isImageFile` answers "a still the culler
    decodes, rates and scores", and the renderer's rating, scoring, thumbnail and loupe paths ask it where they
    asked `!isVideoFile`.
  - `import.ts` (both): `Audio` joins the planned destinations; the preflight checks every destination folder, not
    DCIM alone; the delete accepts a take's `.bin` as the companion it is.
  - `exiftool.ts`: the ladder read also takes `TimeReference`, `SampleRate` and `Duration` as numbers.

### 2026-12-10 — built by the session, all checks green

- `naming.ts`: `bwfStart` and the rung above the ladder (`BWF_START_TAG = 'TimeReference'`); `TIMESTAMP_TAGS` and the
  golden file unchanged. `naming.test.ts`: takes 0050 (20-45-02-952), 0054 (2026-11-15 00-45-02-568), 0056 (reference
  past 2^32), 0064 (2026-11-28 23-03-31-952), a start just before midnight whose estimate lands after it, the
  fall-backs.
- `rename.ts`: `splitTake`, `findTakes` and the track label in the allocation and the companion pass. Tests: a take
  with its `.bin`, a one-track take found by its `.bin`, one suffix for a whole take, `Rec_1`/`Rec_2` and
  `Voice_001.mp3` and photos never grouped, a move keeps the stems.
- `media.ts`: `audio` is a `MediaKind`, `isImageFile`; the scanner lists audio without exifr. Renderer: rating
  (`setRating`), scoring, the scoreable/thumbable counters, the thumbnail loader, the neighbour prefetch and the loupe
  ask `isImageFile`; `ThumbnailCell` draws an audio tile without stars; the loupe names an audio file. Store test: a
  rating key over a photo and a WAV writes the photo only.
- Import: `Audio` planned; the preflight anchors, probes and tests containment for every destination (new test: an
  event `Audio` linked into the card is refused while its `DCIM` is real); `fromTheRead` accepts a track's `.bin`.
  `exiftool.ts` reads `TimeReference#`, `SampleRate#`, `Duration#` (checked by hand: `-fast2` still reaches them).
- Main tests on the real X8 mock with the real ExifTool: 26 WAVs into Audio dated by `TimeReference`, two sessions
  (2026-11-14: 14, 2026-11-28: 12), session 1 plans 21 files, take 0050's three under `2026-11-14 20-45-02-952`;
  a copy and delete of two takes leaves only `dr-1.sys` on the card. The test that a crafted request cannot delete an
  uncopied file now uses a video-camera clip, since audio is copied now.
- Documents: CLAUDE.md (intro, the videos trap, a new BWF/take trap), `docs/nightvault-plan.md` (option A under
  Entscheidungen), `fixtures/cards/README.md` (take 0054 is 24:45:02.568).
- Checks: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (image-utils 530, desktop 466, mock-card 15)
  and `pnpm build` (renderer CSS 40.6 kB, no WASI) green.

### 2026-12-10 — review round 1 of cae4074: 1 security and 9 reviewer findings, all fixed

`reviewer` and `security` read `cae4074` (no external reviewer configured).

- **Security:** a medium the import only lists (a `Video` clip `ZOOM0001.MOV` beside `ZOOM0001_LR.WAV`, or `IMG_1.MOV`
  beside `IMG_1.JPG`) travelled as a companion into Audio/DCIM and became deletable. Fixed twice: the import's plan
  drops every unplanned medium from the source listings (never from a target's), and `fromTheRead` refuses a companion
  that is card media itself. Tests: the plan carries neither clip; a forged companion entry is copied, not deleted.
- **Re-run stripped a named take's labels** → `splitTake` also recognises the generated `<stamp>[~hash] <track>` stem;
  tests: a named take and a suffixed one are `unchanged` on the next run.
- **`TimeReference` with no time of day (0, free-run)** → `bwfStart` gives null beyond 60 s from
  `DateTimeOriginal − Duration`, the ladder names it; test.
- **A photo and a voice memo of one stem shared one target folder; a photo made a voice memo a take** → the group
  key includes the target folder; a take's own file must be a non-media file; tests.
- **Info panel read a focused WAV (and video) whole and showed stars** → `useFullImage` and the stars only for
  `isImageFile`.
- **`~hash` before a track label reported `new`** → `HASH_SUFFIX` accepts a following space; test.
- **A companion could be planned twice** → `claimed`, one entry per companion; test.
- **`fromTheRead` wider than CLAUDE.md said** → not narrowed (only an MD5-verified copy is ever deleted, and media are
  now refused); CLAUDE.md states the rule as it is.
- **`LONGEST_NAME` too short for track names** → the MAX_PATH budget takes the longest planned name.
- **A move left the take's `.bin` behind** → a move finds takes by name alone and carries the `.bin`, keeping every
  name exactly; tests for card and named takes.
- Known limit, kept: renaming ONE track of a take alone takes the `.bin` with it, and the other track is a lone file
  afterwards. The culler's folder rename takes the whole take.
- Checks green again: format, lint (the 7 existing warnings), typecheck, test (image-utils 539, desktop 467, mock-card
  15), build.

### 2026-12-10 — review round 2 of 7a50a88: security clean, 3 minor reviewer findings fixed

- `security` on `cae4074..7a50a88`: its finding closed, nothing new; one robustness note — `Math.max(...copies)` in
  the MAX_PATH budget overflows the stack past ~125 000 entries → a `reduce`.
- `reviewer`: 7 of 9 fixed; the fixes for 3 and 6 left three defects, all fixed:
  - a photo's XMP and THM followed a voice memo of its stem into Audio (the `claimed` set gave them to the first
    group) → `ownerOf`: the group of the member whose whole name the companion carries, else a group not all audio,
    else the first; test.
  - a move grouped a dictaphone's `Rec_1`/`Rec_2` by name and a collision suffixed both → a move needs the take's own
    file (`.bin`) to form a take; test.
  - the import dropped only the unplanned media it was sent → it drops every medium it was not asked to plan from
    the source listings; test.
- Checks green: format, lint, typecheck, test (image-utils 542), build.

### 2026-12-10 — review round 3 of 5462295: security clean, 1 reviewer finding fixed

- `security` on `7a50a88..5462295`: nothing new; the robustness note is closed.
- `reviewer`: the three round-2 defects closed; `ownerOf` listed every group's companions before allocation, cubic in
  the folder — a re-run over a named JPEG+RAW folder of 2000 took 412 s (16 ms on the base) → a stem-to-groups index,
  ownership settled only for a stem with rivals, companions listed again only for a group that renames. Measured with
  the reviewer's shape: 500 → 13 ms, 2000 → 37 ms.
- Checks green: format, lint, typecheck, test, build.

### 2026-12-10 — review round 3 clean; ready for UAT

- `reviewer` on `5462295..a733346`: the perf finding closed (re-run 2000 → 12 ms; 14 ms on the base), the round-2 cases
  still right, nothing new. Its note on `companionOwner` sitting under `companionsOf`'s doc comment: moved.
- `security` on the same diff: nothing; its correctness note (the stem index lower-cased while matching is
  case-sensitive, so `IMG_1`/`img_1` could make a companion stay behind) → the index keys the stem as written.
- Not this ticket, for the operator: a FIRST rename of a large JPEG+RAW folder takes ~98 s for 2000 pairs, on the base
  as well (`companionsOf` searches every stem for each RAW) — a follow-up if wanted.
- Checks green: format, lint, typecheck, test (image-utils 542, desktop 467, mock-card 15), build.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1b6f87ec-b5b9-43e8-b1be-6e99629aad19 | main | Task-5 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 148 | 312 | 0 | 471,895 | 34,691,263 | 122,092 | 0 | 0 | 0:32:56.641 | 0:39:11.024 | 2026-12-10 14:58:31 | 2026-12-10 15:44:04 |
| a280f156951558b55 | reviewer | Review Task-5 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 60 | 126 | 241,845 | 0 | 8,718,992 | 59,031 | 0 | 0 | 0:09:06.709 | 0:23:46.187 | 2026-12-10 15:11:07 | 2026-12-10 15:43:47 |
| a77142643f3ac5d9b | security | Security review Task-5 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 34 | 74 | 417,065 | 0 | 3,428,211 | 27,175 | 0 | 0 | 0:04:24.057 | 0:04:38.857 | 2026-12-10 15:11:15 | 2026-12-10 15:37:43 |
| **Total** |  |  |  |  |  |  |  | 242 | 512 | 658,910 | 471,895 | 46,838,466 | 208,298 | 0 | 0 | 0:46:27.407 | 1:07:36.068 | 2026-12-10 14:58:31 | 2026-12-10 15:44:04 |
