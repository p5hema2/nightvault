---
id: Task-15
title: 'Import: preview of a session in an overlay, its photos as thumbnails, its videos and audio playable'
scope: [implementation]
type: feature
status: uat
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-13]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/renderer/src/hooks/useThumbnailWorker.ts, apps/desktop/src/main/protocol.ts]
created: '2026-12-12T07:45+01:00'
statusdate: '2026-12-12T08:41+01:00'
touched: '2026-12-12T08:43+01:00'
---

# Task-15 · Import: preview of a session in an overlay, its photos as thumbnails, its videos and audio playable

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin read a card in the import view (Task-13) and found sessions he could not place: content of the Blacklist
festival, content of 27.09., and no memory of which event they belong to. Today the only way to find out is to open the
card in Explorer and look by hand. He wants to look into a session right where he assigns it:

> "Bei den Sessions hätte ich gerne einen kleinen Button namens Preview … eine Möglichkeit, dass ich bei einer Session
> mir das entsprechend direkt irgendwie in einer Preview angucken kann … die Bilder in klein, mal ein Video starten,
> eine Audio starten … oder als Overlay, was wahrscheinlich besser wäre … dass wir allgemein Overlay machen."
> (Martin, 2026-12-12)

He named a hover preview, a panel right of the target column, and an overlay, and leaned to the overlay. This ticket
builds the overlay, opened by a button, because hover does not exist on touch and a panel beside three columns has no
room.

## User Story

As Martin, I want to open a preview of a session in the import view and see its photos, play its videos and its audio
takes, so that I can tell which event a session belongs to without opening the card by hand.

## Acceptance Criteria

- **The button:** every session box has a small *Vorschau* button. It does not start a drag, and clicking the
  session box elsewhere does what it does today.
- **The overlay:** *Vorschau* opens an overlay over the import view, titled with the session's time span and device
  line as in its box. It closes by ✕, by Esc and by a click outside it; the import view behind it keeps its state
  (ticks, assignments, scroll).
- **Photos:** the session's photos as a grid of thumbnails in capture order, each with its time. A click shows the photo
  large in the overlay, with ←/→ to the neighbours and back to the grid.
- **Videos:** each video as a tile with its poster frame where Chromium can decode one (the culler's rule), else the
  film-strip tile; a click plays it in the overlay, with seeking.
- **Audio:** each take as a row with its start time and length, and a player to play and seek it. A take of several
  tracks (Task-5's `findTakes`) is one row, playing its `MIX` track, else its first.
- **Large sessions:** a session of a thousand photos opens at once and fills in as thumbnails arrive; only what is on
  screen is decoded.
- **Nothing on the source:** opening a preview writes nothing to the card or folder it reads from, no thumbnail cache
  and no results file. A write-protected card previews like any other.

## Demarcation

Touches: the session box in the import view, a new preview overlay, and the thumbnail path for files that are only
being looked at. Not touched: how sessions are formed, assigned, planned, copied or deleted (Task-9, Task-13, Task-3,
Task-4); the culler's own grid, loupe and its thumbnail cache. No rating, rotating, deleting or renaming in the preview.
Previews of a source or an event box are not asked for.

## Developer Notice

**Model:** the import view of Task-13 (`apps/desktop/src/renderer/src/components/ImportView.tsx`) for the session box and
its state; the culler's thumbnail path (`hooks/useThumbnailWorker.ts`, `lib/video-poster.ts`, `ThumbnailCell.tsx`) and
`app://` (`main/protocol.ts`, `lib/app-url.ts`) for decoding and streaming; no design draft.

- **The cache must not reach the card.** `useThumbnailWorker` saves every thumbnail it makes through `saveThumbCache`,
  which writes `.photo-culler-thumbs/` beside the photo, i.e. onto the card. The preview needs that path without the
  save (and without `LOAD_THUMB_CACHE` creating anything); a write-protected card otherwise fails it, a writable one
  gets a folder it never had. The embedded preview (`checkMpfPreview`) is the fast path for camera JPEGs and RAWs.
- **Audio is played here for the first time.** The loupe only names an audio file (CLAUDE.md, "Videos are listed …").
  `app://` already answers Range requests, so an `<audio>` element can seek a one-hour WAV without loading it.
- Whatever the main process reads or streams for the preview is limited to the files of the sources the last
  `readCard` read (`lastRead`), as the copy is; a renderer path outside them is refused.
- No real device serial numbers anywhere: fixtures, tests, docs.

**Estimate:** 5 M W at `high`, size M. Comparables among the landed import tickets: Task-6 (the event proposal, a
contained addition to the view, 3.1 M actual) and Task-13 (the whole view rebuilt, 13 M estimated). This is one overlay
reusing the culler's decoders, plus the cache-free thumbnail path and an audio player, so Task-6 and about half again.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1,2,3 --limit 15`, `pnpm mock-card tascam-x8 /tmp/mock-x8` and
   `pnpm mock-card gopro-hero11 /tmp/mock-gopro`; `pnpm dev`, *Import*, sources ☰ *Ordner hinzufügen…* all three.
2. Tick a session, assign it somewhere (drag or port), then click *Vorschau* on a Lumix session: the overlay opens over
   the view. Click a photo: it shows large; step with ← and →, also with the ‹ › buttons; back with *← Übersicht* or
   Esc. Scroll down a long grid first, open a photo there and go back: the grid is where it was.
3. *Vorschau* on an X8 session: each take is one row (`261114_…_MIX.wav · 2 Spuren`) with its start time and length;
   play it and drag the player's position to the middle. On a GoPro session, click a video tile.
4. Close with Esc, with ✕ and with a click on the dark area outside; the ticks, the assignment and the scroll of the
   view are as before, and the focus is back on *Vorschau*. Drag a session by its box after using its *Vorschau*.
5. Real media: add a folder with real camera clips (MP4/MOV) and a real X8 card or folder, preview a session, play a
   clip and seek in it. Then plug in a real card with its lock switch on and preview a session; then a writable card,
   preview a session and check in Explorer that no `.photo-culler-thumbs` folder appeared on it.

**What is correct:** every session shows its own videos, photos and takes, photos as thumbnails with their time;
the large photo steps through the session's photos in capture order; a real clip plays and seeks in the overlay, a
take plays and seeks without loading the whole file first; Esc closes the large view first, then the overlay, never
the import view; a write-protected card previews like any other; nothing appears on any card.

**What would be wrong:** a `.photo-culler-thumbs` folder on a card, or an error on a write-protected one; the import
view closing, or losing a tick or an assignment, when the overlay closes; a drag starting from *Vorschau*; a take
shown once per track; thumbnails of a long session flickering or never arriving.

Note on the mocks: the mock MP4s carry no frames (`fixtures/cards/README.md`), so in steps 1–4 a video tile shows its
extension with *nicht lesbar* and the player plays nothing — the same as the culler shows for them; and a mock WAV holds
0.1 s of sound under the length it declares. Playing and seeking need the real media of step 5.

## Needs input

## Work log

### 2026-12-12 — analysed: Task-13 at `uat` on origin/main; no question open

The project has no code agent (`agents.mjs`: "no agent for: code"), so the session builds every part itself. No design
draft, as the Developer Notice says: the overlay follows the import view's own boxes and Tailwind classes (coding
standards, "The design source"). Technical decisions, by the architecture goal:

- **Read-limited by `lastRead`, in main:** a new `isReadMedia(path)` in `main/import.ts` answers whether the last read of
  any source found the file. Both ways the preview reads go through it: a new channel `READ_PREVIEW_THUMB_SOURCE`
  (the embedded-preview reader `readThumbSource`, behind the check) and a new host `app://preview/…` in
  `main/protocol.ts` (403 otherwise). `app://file/…` stays the culler's, unchanged; no existing contract moves.
- **No cache on the card:** `useThumbnailWorker` gains `lookOnly`, which skips `loadThumbCache` and `saveThumbCache`
  and reads through the channel above, its whole-file retry included (an edge no preview has, never `READ_FILE`), and
  the video poster through `app://preview`. The culler's path is untouched.
- **Audio:** `app://` streams audio by its ranges as it does video, with audio content types; a take is one row
  (`previewOf` in `image-utils`, grouping `<take>_<track>` of one folder and start, as `findTakes`), playing `MIX`,
  else the first track by name; its length from the read's `Duration` tag, else from the element.
- **Large sessions:** the tiles ask for a thumbnail only while on screen (an `IntersectionObserver` per tile, 200 px
  margin), and report what is on screen as the hook's visible range, so that is decoded first. 1000 plain tiles are
  cheap DOM; a virtualizer was not needed.
- **RAW, HEIC and undecodable containers** get the culler's placeholder tile with their extension and are never read.

### 2026-12-12 — built and tested: overlay, read-limited preview path, audio streaming

- `SessionPreview.tsx` (new): the overlay over the import view, titled with the session's span and device line;
  videos, photos, takes; a photo or clip large with ←/→ and *← Übersicht*; ✕, Esc (large view first, then the
  overlay, never the view behind: a window capture listener) and a click on the backdrop close it. *Vorschau* is a
  button in the session box, which `useSessionDrag` already ignores, so it starts no drag.
- Found and fixed in the shared hook: a tile mounted in the same commit as the hook's owner asked before the worker
  pool existed (a child's effect runs first) and stayed queued for ever; `initWorkers` now hands the queue to the new
  workers. The test that pins it fails without the line.
- Tests: `previewOf` (image-utils), `lookOnly` and the early request (thumbnail-worker), `isReadMedia` and
  `app://preview` on a real temp card with a 206 for a WAV range (`import-preview.test.ts`, new), the overlay in
  `import-view.test.ts` (title, tiles, no cache or `readFile` call, ←/→, Esc order, backdrop, no drag).
- Green: `pnpm format:check`, `pnpm lint` (the 6 warnings are all older), `pnpm typecheck`, `pnpm test` (image-utils
  583, desktop 520, mock-card 18), `pnpm build` (renderer CSS 48 kB, no WASI line). CLAUDE.md: the audio sentence, the
  preview's paragraph in the import part, and a trap paragraph after the `app://` one.

### 2026-12-12 — review round 1 of 4e8e071: reviewer 7 findings, security 1 low; all fixed

No external reviewer is configured (`external-review.mjs --list`: exit 3), so the two internal reviews ran.

- **Reviewer 1, cache thrash past 700 photos:** every tile asked `getThumbnail` on every render, making the LRU order
  the DOM order, so the cache evicted the tiles on screen and re-read them from the card in a loop. Only a tile on
  screen asks the cache now; off screen it shows the loading state.
- **Reviewer 2, scroll lost on return:** the grid is hidden, not unmounted, under the large view.
- **Reviewer 3, scrolled-past tiles decoded, video priority:** `useThumbnailWorker` gains `cancelRequest(id)`, which takes
  back a request still queued; a tile cancels when it leaves the screen. The order now follows the grid (videos
  first, then photos).
- **Reviewer 4, `rootMargin` without effect:** the `IntersectionObserver`'s root is the overlay's scroller.
- **Reviewer 5, stale comments:** `protocol.ts` and CLAUDE.md now say the culler's images do not come through `app://`,
  and the preview's large photo does, off a card nothing writes to.
- **Reviewer 6, preview after a pulled or swapped drive:** `forget` closes a preview whose files were in a forgotten
  read.
- **Reviewer 7, focus behind the overlay:** the overlay is portaled into the body and the import view is `inert` while
  it is open.
- **Security 1, whole-file reads of clips:** `READ_PREVIEW_THUMB_SOURCE` takes stills only (`isImageFile`).
- Tests added: `cancelRequest`, the inert view, the preview closing on a pulled drive. Green: format, lint (6 older
  warnings), typecheck, test (desktop 522, image-utils 583, mock-card 18), build.

### 2026-12-12 — review round 2 of 743d535: security none, reviewer 3 low; all fixed

- **Security:** no new finding; round 1's low finding confirmed fixed. It noted that a ☰ source can be a folder the
  culler rates in, so "a card nothing writes to" was too broad (the reviewer's point 3 too).
- **Reviewer 1, the on-screen fixes untested in the view:** `import-view.test.ts` stubs an `IntersectionObserver`:
  the observers are rooted at the overlay's scroller with the 200 px margin, nothing is read before a tile is on
  screen, and a tile scrolled past before its turn is never read. Each assertion fails with its fix taken out (checked
  by hand for the root and the cancel). Asking the cache only on screen is pinned by its comment, not by a test: jsdom
  draws no canvas to tell a cached tile from a loading one.
- **Reviewer 2, focus not given back:** closing gives the focus back to the *Vorschau* that opened it; the large view
  focuses *← Übersicht*, and back in the grid the focus (and with it the scroll) is on the tile shown last, stepped to
  by ←/→ or not. Tested.
- **Reviewer 3, the lock wording:** `protocol.ts` and CLAUDE.md now say why the large photo goes unlocked (the import
  writes nothing to a source, the culler waits behind the modal view) and name the one clash left.
- Green: format, lint (6 older warnings), typecheck, test (desktop 524, image-utils 583, mock-card 18), build.

### 2026-12-12 — review round 3 of 50c908f: security none, reviewer 3 low; all fixed

- **Reviewer 1, focus not given back under `pnpm dev`:** StrictMode ran the overlay's mount effect twice, the second
  time with the focus already on ✕, so the close gave it back to ✕. The import view now keeps the *Vorschau* that
  was clicked and focuses it in an effect once the preview is gone, after the commit that lifts `inert`.
- **Reviewer 2, the `hardwareConcurrency` spy not restored:** the preview tests' `afterEach` restores the mocks.
- **Reviewer 3, a fixed 20 ms wait that could only pass falsely:** gone; a freed worker takes its next request within
  the message, so the "never read" assertion follows at once.
- Green: format, lint (6 older warnings), typecheck, test (desktop 524, image-utils 583, mock-card 18), build.

### 2026-12-12 — round 3 of 341bd5b clean; UAT written, at `uat`

The reviewer found no defect in the round-3 fixes (`50c908f..341bd5b`); security's round 3 was clean already. The
`## UAT` replaces the one written at creation: steps on the three mocks, then real media for playing and seeking and
real cards for the write-protection and no-cache checks, as the mocks' MP4s carry no frames.

### 2026-12-12 — slot left on a conflict, rebased onto Task-17, queued again

`rebase.mjs` stopped on one hunk in `import-view.test.ts`: Task-17 (`fc8e2b3`, the share column) and this ticket each
appended a `describe` at the end of the file. Resolved by keeping both, outside the slot as the rule says (released,
rebased onto `origin/main`). Green after it: `pnpm typecheck`, the view, thumbnail-worker and preview suites (64), the
image-utils import suite (66).

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 046573dd-5b4f-4f3d-a0cd-65ff6f4a818b | main | Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 119 | 254 | 0 | 303,833 | 28,778,833 | 92,957 | 0 | 0 | 0:17:39.496 | 0:22:36.431 | 2026-12-12 07:06:23 | 2026-12-12 07:43:03 |
| a61171320a0935779 | reviewer | Review Task-15 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 34 | 68 | 143,023 | 0 | 3,664,223 | 36,385 | 0 | 0 | 0:07:05.149 | 0:07:16.079 | 2026-12-12 07:18:56 | 2026-12-12 07:25:49 |
| a75501ceedad4ceaa | security | Security review Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 15 | 30 | 90,634 | 0 | 1,111,940 | 11,909 | 0 | 0 | 0:02:23.596 | 0:02:28.213 | 2026-12-12 07:19:03 | 2026-12-12 07:21:17 |
| aac864c6ae55f3e00 | reviewer | Re-review Task-15 fixes | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 16 | 32 | 114,524 | 0 | 1,328,255 | 21,185 | 0 | 0 | 0:04:03.375 | 0:04:07.613 | 2026-12-12 07:29:36 | 2026-12-12 07:33:24 |
| ac0792db3b269a790 | security | Security re-review Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 4 | 8 | 62,492 | 0 | 164,346 | 2,336 | 0 | 0 | 0:00:29.878 | 0:00:30.762 | 2026-12-12 07:29:40 | 2026-12-12 07:30:02 |
| a79f2b85278103a6e | reviewer | Round 3 review Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 20 | 73,922 | 0 | 594,767 | 11,182 | 0 | 0 | 0:02:03.858 | 0:02:06.488 | 2026-12-12 07:36:38 | 2026-12-12 07:38:32 |
| afd5066c5168b7ab4 | security | Round 3 security Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 3 | 6 | 55,982 | 0 | 105,266 | 1,393 | 0 | 0 | 0:00:18.507 | 0:00:19.050 | 2026-12-12 07:36:41 | 2026-12-12 07:36:56 |
| a63f4c74c588efe0d | reviewer | Round 3 re-review Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 13 | 26 | 73,353 | 0 | 821,446 | 6,667 | 0 | 0 | 0:01:23.579 | 0:01:26.839 | 2026-12-12 07:40:27 | 2026-12-12 07:41:46 |
| **Total** |  |  |  |  |  |  |  | 214 | 444 | 613,930 | 303,833 | 36,569,076 | 184,014 | 0 | 0 | 0:35:27.438 | 0:40:51.475 | 2026-12-12 07:06:23 | 2026-12-12 07:43:03 |
