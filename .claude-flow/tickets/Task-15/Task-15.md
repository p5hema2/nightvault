---
id: Task-15
title: 'Import: preview of a session in an overlay, its photos as thumbnails, its videos and audio playable'
scope: [implementation]
type: feature
status: wip
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-13]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/renderer/src/hooks/useThumbnailWorker.ts, apps/desktop/src/main/protocol.ts]
created: '2026-12-12T07:45+01:00'
statusdate: '2026-12-12T08:06+01:00'
touched: '2026-12-12T08:18+01:00'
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
   `pnpm mock-card gopro-hero11 /tmp/mock-gopro`. *Import*, sources ☰ *Ordner hinzufügen…* all three.
2. On a Lumix session click *Vorschau*: the photos as thumbnails; open one large, step with ←/→, back to the grid.
3. On a session with a video, play it and seek. On an X8 session, play the take and seek to its middle.
4. Close with Esc, with ✕ and with a click outside; the ticks and assignments are as before. Drag a session after
   using its *Vorschau* button.
5. Plug in a real card with its lock switch on and preview a session of it; then plug in a writable one, preview a
   session and check in Explorer that no `.photo-culler-thumbs` folder appeared on it.

**What to expect:** every session shows its own photos, videos and takes; nothing appears on the card.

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

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 046573dd-5b4f-4f3d-a0cd-65ff6f4a818b | main | Task-15 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 65 | 130 | 0 | 226,949 | 12,550,184 | 54,190 | 0 | 0 | 0:09:56.378 | 0:11:52.756 | 2026-12-12 07:06:23 | 2026-12-12 07:18:10 |
| **Total** |  |  |  |  |  |  |  | 65 | 130 | 0 | 226,949 | 12,550,184 | 54,190 | 0 | 0 | 0:09:56.378 | 0:11:52.756 | 2026-12-12 07:06:23 | 2026-12-12 07:18:10 |
