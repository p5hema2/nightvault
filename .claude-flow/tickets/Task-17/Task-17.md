---
id: Task-17
title: 'Import: a fourth column, the share folder, showing per event whether it is shared yet'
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
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/lib/flow-arrows.ts]
created: '2026-12-12T08:01+01:00'
statusdate: '2026-12-12T08:26+01:00'
touched: '2026-12-12T08:26+01:00'
---

# Task-17 · Import: a fourth column, the share folder, showing per event whether it is shared yet

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin's material goes through four places: the cards (sources), the sessions (where he assigns), the target
(`D:\Aufnahmen\Zu Bearbeiten`, where culling and editing start) and the share (`G:\Meine Ablage\Aufnahmen`, a Google
Drive folder shared with the DJs to download from). The import view of Task-13 shows the first three. He wants the
fourth beside them:

> "Diese Spalte ist dann meine Share-Ablage … Hat im Endeffekt dieselbe Darstellung wie Ziel. Hier soll erstmal noch
> kein Feature hinzukommen, welches irgendetwas hin und her kopiert … es gibt bis jetzt keine goldene Regel, was ich
> in den Share-Ordner übertrage … Allerdings … mindestens zu sehen, Event X hat im Ziel einen Ordner und hat im Share
> einen Ordner, beziehungsweise hat im Share noch keinen Ordner, dass ich weiß, okay, hier muss ich noch
> weiterarbeiten." (Martin, 2026-12-12)

The share holds the same `YYYY-MM-DD - Event` folders (21 on 2026-12-12), but laid out by hand: files straight in the
event folder (`2026-08-22 - Kunstland #10 Main - 1 - Silent Tip.mp3` and `.wav`), sub-folders per DJ (`Benksi`), and a
`desktop.ini` from Drive — not Task-10's `Photo`/`Video`/`Audio`/device layout.

## User Story

As Martin, I want the import view to show my share folder as a fourth column beside the target, with each event marked
as shared or not yet shared, so that I see at a glance which events I still have to work on and hand to the DJs.

## Acceptance Criteria

- **Fourth column *Share*:** right of *Ziel*, with the same header row (title · short info · ☰) and the same event
  boxes (title, devices where known, the three rows *Videos*, *Fotos*, *Audio* with count and GB). Its folder is chosen
  in its ☰ and remembered like the target folder; without one, the column says so and offers the choice.
- **Read only:** the column copies, moves, renames and deletes nothing, and accepts no drop.
- **Matching:** an event of the target and one of the share are the same event only when their folder names are
  identical, character for character; nothing is folded, not case, not `Überschall`/`Ueberschall`. A folder named
  slightly differently shows *noch nicht im Share* on one side and *nur im Share* on the other, and that is wanted:
  "Wenn etwas da nicht übereinstimmt, habe ich ganz einfach einen manuellen Task, dass ich die Ordner mal angleichen
  muss." (Martin, 2026-12-12)
- **Shared or not:** every target event box shows a hint *im Share* or *noch nicht im Share*; every share event box
  without a target counterpart shows *nur im Share*. A matched pair is drawn on one height where the layout allows, or
  linked by a thin grey line without an arrowhead (no data flow).
- **Order:** the share events matching the target's upper list first, the rest folded under *Weitere im Share (N)*,
  as the target folds its own.
- **Counting:** a share event's rows count its files by type, recursively, whatever its sub-folders are called;
  `desktop.ini` and hidden files are not counted.
- **Layout:** four columns fit at 1440 px and still at 1280 px without horizontal scrolling; the sticky header row and
  footer span all four.

## Demarcation

Touches: the import view's layout and arrows (a fourth column), reading a second root's events and their totals, the
matching of target and share events. Not touched: any copy to or from the share (no rule yet, by Martin's word), the
sessions, the run, the delete, renaming old folders (Task-12).

## Developer Notice

**Model:** the target column of Task-13 in `apps/desktop/src/renderer/src/components/ImportView.tsx` and its readers in
`apps/desktop/src/main/import.ts` (`listEvents`, `eventTotals` / `totalsOf`). The name folding of Task-9 is NOT used for
the matching: names compare exactly.

- **Totals by file, not by folder.** `totalsOf` counts the `Photo`/`Video`/`Audio` folders of Task-10's layout; a share
  event has none of them, so it needs the same totals counted per file by its type (`media.ts`), recursively.
- **G: is Google Drive for desktop, a streamed drive.** Listing and `stat` are served from Drive's metadata; reading a
  file's content downloads it. Read names and sizes only — no exifr, no ExifTool, no hashing, no thumbnails — and
  expect a listing to be slow or to fail when Drive is offline: the column then says so and the other three work on.
- The share folder is a setting of its own beside the target folder, not derived from it.
- No real device serial numbers anywhere: fixtures, tests, docs.

**Estimate:** 5 M W at `high`, size M. Comparables among the landed import tickets: Task-6 (the event proposal, 3.1 M
actual) and Task-13 (the three-column view, 13 M estimated). A fourth column reusing the target's box and readers,
plus per-file totals and the matching: Task-6 and about half again.

## UAT

**What to do:**

1. Open *Import* (toolbar). In the fourth column's header *Share* ☰ (or the column's *Share-Ordner wählen…* button
   if none is chosen yet) choose `G:\Meine Ablage\Aufnahmen`; the target ☰ stays on `D:\Aufnahmen\Zu Bearbeiten`.
2. Tick a card or add a folder whose session fits an event of the target, so the target's upper list shows it; unfold
   *Weitere im Ziel* and *Weitere im Share*.
3. Read the hints: every target event box shows *im Share* (its folder name exists in the share, character for
   character) or *noch nicht im Share*; every share box without a target folder of that name shows *nur im Share*.
   A folder spelled a little differently (case, `Ue`/`Ü`) counts as not matched on both sides.
4. Follow the thin grey lines between the *Ziel* and *Share* columns: they tie each pair, with no arrowhead.
5. Compare one share event's *Videos*, *Fotos* and *Audio* counts with Explorer (its DJ sub-folders included,
   `desktop.ini` not).
6. Resize the window to 1280 px wide: four columns, no horizontal scroll, header row and footer across all four.
7. Restart the app and open *Import*: the share folder is still chosen.
8. Pause Google Drive for desktop (offline), open *Import* again.

**What is correct:** four columns, the share read only — no drop zone, no number, nothing copied, renamed or deleted
in `G:`; the hints and lines as in steps 3 and 4; the counts as in Explorer; at step 8 the share column says
*… ist nicht lesbar: …* (or *lese …* while Drive answers) and the sources, sessions, target, *Prüfen* and *Kopieren*
work as before.

**What would be wrong:** a target event shown as shared while the share has no folder of exactly its name (or the
reverse); any write to the share; a horizontal scrollbar at 1280 px; an empty share column when Drive is offline that
reads as "nothing shared"; the share's counts never arriving while typing an event name.

## Needs input

## Work log

### 2026-12-12 — analysed and built: Task-13 at `uat` on origin/main; no question open

No code agent in the project (`agents.mjs`: "no agent for: code"), so the session builds every part itself. Design:
no new round — the column is the target's header and box as they are (`docs/design/import/BRIEF-3.md`, rule 1), read
only, laid out by the ticket's criteria; the design README says so. Technical decisions, by the architecture goal:

- **A channel of its own, `LIST_SHARE`:** `listEvents` answers an unreadable root with `[]`, right for a target typed
  half-way, wrong for a share on Drive, where offline is the common case and an empty column would read as "nothing
  shared". `listShare` returns `{ root, events, error? }`; both share one `eventFoldersIn` (readdir + folder-name
  parse). No span is read for a share: nothing needs it, and a streamed drive should be asked as little as possible.
- **Totals reuse `EVENT_TOTALS`:** `totalsOf` already counts every medium below a folder by extension, recursively,
  skipping hidden folders; `desktop.ini` is no medium. A share event has no `Photo/` etc., so its device line is `–`.
  Its totals are a state of their own (`shareTotals`), kept through a copy, which never touches the share.
- **Matching** is `name === name` on the folder name; hints only while the share listing is current and readable, and
  *nur im Share* only while the target's listing is current, so neither side ever shows a wrong hint.
- **Order:** the share's upper list follows the target's upper list (its existing events, in its order); the rest
  folds under *Weitere im Share (N)*, newest first, as the target folds its own.
- **Pairs:** a thin grey line without a head (`PairLink` in `flow-arrows.ts`, 1 px, `#6b7280`) wherever both boxes are
  shown; aligning heights was not built, as the lines answer the criterion in every case.
- **Layout:** tracks `1fr 1fr 1.25fr 1fr`, 48 px gaps, `max-w-[1600px]` on band, content and footer: the target's box
  carries a fifth figure (+new) and needs ~287 px. Measured on the built renderer with a stubbed `window.api`: 1280 px
  gives 258/258/322/258, 1440 px 296/296/369/296, no horizontal scroll and no clipped row. The *Quellen* ☰ menu is now
  anchored left, as a 330 px menu right-anchored in a 258 px first column ran off the screen.
- **The share root** is `importShareRoot` in the session store, default `''`: the column then says so and offers the
  choice. Choosing it is no edit of the import (the run's report stays).

Checks green: format:check, lint (no new warning), typecheck, test (desktop 520, image-utils 582, mock-card 18), build.
No external reviewer is configured (`external-review.mjs --list`: exit 3).

### 2026-12-12 — reviewed e9c4b7d (the slice): reviewer and security; round 1 fixed

`security`: no finding. `reviewer`, four findings:

1. **Fixed:** `shownDrafts` was a new array on every render, so `mainList` and both totals lists were too, and every
   render (a hover, a read's progress) cancelled the totals walk and started it again — on Drive seconds per event,
   for ever. Now a `useMemo`, which fixes the target's counts as well. A test re-renders while a share walk hangs and
   asserts one request (five without the fix).
2. **Fixed:** a reopened view showed the last opening's share hints as current; the listing is cleared as each read
   starts, so the column says *lese …* and no hint shows until the new one is in. Tested.
3. **Fixed:** CLAUDE.md still put the target "on the right".
4. **Not needed:** the Windows *hidden* attribute. Node reads it only through a native addon (refused by CI); the
   ticket's case, `desktop.ini`, is no medium and never counted, and dot-names and dot-folders are skipped.

The reviewer's open question: a draft (*Neues Event*) gets no share hint — it has no folder yet, so there is nothing
to have shared; the criterion's "target event box" is read as the boxes of existing folders.

### 2026-12-12 — reviewed e245773 (round 1's fix): reviewer; round 2 fixed

1. **Fixed:** the memo stopped the restart on a plain render, not on an edit — a name typed or a session assigned
   made the totals lists anew with the same paths, and each keystroke dropped the walk on its way and started it again.
   Both lists (target and share) are now held by value (`useByValue`, as `groupsKey` does for the groups); the test
   types a draft's name while a share walk hangs and asserts one request (ten without).
2. **Fixed:** the share listing is now forgotten in the effect's cleanup (the view closing, the root changing), so the
   next opening cannot paint one frame of the last one's hints.

### 2026-12-12 — reviewed 55ef198 (round 2's fix): reviewer; clean, UAT written

No defect to fix. Two notes kept as known: the reopen test pins "no stale hint while the share is read again", not
the single frame before the effect runs (the fix to the cleanup holds by construction); and a walk still on its way is
asked again when the SHOWN set really changes (unfolding *Weitere im Share* while the upper list's walk hangs) — a
bounded cost on a user action, older than this ticket on the target side, not in the criteria.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 864334e2-be1d-4311-a55e-d96b7c4031e4 | main | Task-17 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 74 | 158 | 0 | 422,859 | 14,655,075 | 56,028 | 0 | 0 | 0:09:36.224 | 0:13:21.773 | 2026-12-12 07:07:27 | 2026-12-12 07:25:57 |
| a281aa3a0ecce51c5 | reviewer | Review Task-17 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 20 | 93,430 | 0 | 696,931 | 11,211 | 0 | 0 | 0:02:10.801 | 0:02:13.754 | 2026-12-12 07:16:42 | 2026-12-12 07:18:38 |
| a9e927d6ea6a5b260 | security | Security review Task-17 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 6 | 12 | 74,891 | 0 | 309,292 | 4,232 | 0 | 0 | 0:00:51.613 | 0:00:53.422 | 2026-12-12 07:16:47 | 2026-12-12 07:17:30 |
| a164c6a9c0e3d377a | reviewer | Re-review Task-17 fix | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 9 | 18 | 70,132 | 0 | 498,269 | 8,427 | 0 | 0 | 0:01:37.121 | 0:01:39.603 | 2026-12-12 07:21:18 | 2026-12-12 07:22:41 |
| a7602907ea37da805 | reviewer | Round 3 review Task-17 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 7 | 14 | 63,862 | 0 | 342,055 | 7,303 | 0 | 0 | 0:01:26.508 | 0:01:28.535 | 2026-12-12 07:24:22 | 2026-12-12 07:25:38 |
| **Total** |  |  |  |  |  |  |  | 106 | 222 | 302,315 | 422,859 | 16,501,622 | 87,201 | 0 | 0 | 0:15:42.267 | 0:19:37.087 | 2026-12-12 07:07:27 | 2026-12-12 07:25:57 |
