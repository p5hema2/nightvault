---
id: Task-13
title: 'Import view rebuilt: sources, sessions and events side by side, assigned by drag and drop, with flow arrows'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: L
estimate: 13000000
depends: [Task-9, Task-10]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/image-utils/src/import.ts, packages/types/src/ipc.ts, apps/desktop/src/preload/index.ts, apps/desktop/src/main/ipc-handlers.ts]
created: '2026-12-11T22:24+01:00'
statusdate: '2026-12-11T22:24+01:00'
touched: '2026-12-11T22:49+01:00'
---

# Task-13 · Import view rebuilt: sources, sessions and events side by side, assigned by drag and drop, with flow arrows

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Today the import view reads one card or folder, lists its sessions, and takes the event name in fields beside them
(Task-6, Task-9). Martin plugs in several cards and devices at once after a night, and wants to see where every file
goes. He designed the import screen in three rounds with Claude on 2026-12-11 and approved round 3: "Ansonsten ist es
in meinen Augen perfekt, in die Umsetzung geben" (Martin, 2026-12-11).

His core point: a source, a session and an event show THE SAME information (the devices; Videos, Fotos and Audio,
each a count and GB), only grouped differently: what is on the card, what of it falls into one time slice, what
arrives in one event. Arrows between the three columns show the way the files take.

The design is kept in [`docs/design/import/`](../../../docs/design/import/README.md):

- [`Main.dc.html`](../../../docs/design/import/Main.dc.html): the interactive draft, mock data. It loads the design
  tool's `support.js`, which is not kept there; the artifact on Martin's account shows it running:
  https://claude.ai/artifact/S1eK7bewGkw7T4TBdA98FQ;
- [`BRIEF-3.md`](../../../docs/design/import/BRIEF-3.md): the approved round 3, its ASCII sketches and rules (German);
- [`BRIEF.md`](../../../docs/design/import/BRIEF.md): the domain rules given for the design (German).

## User Story

As Martin, with several cards and devices plugged in at once, I want to tick the sources, see the sessions across all
of them and drag each session onto an existing or a new event of the target folder, with arrows showing where the
files go, so that one night's media from every device is imported in one pass.

## Acceptance Criteria

- **One box for all three columns:** a title, the device line ("Lumix, X8, DJI"), three fixed rows *Videos*, *Fotos*,
  *Audio*, each a count and GB in tabular figures and fixed columns, "–" in grey for none, and an optional hint line.
  Nothing else in a box.
- **Sources (left):** the removable drives plugged in are listed by themselves (Windows drive letters, macOS
  `/Volumes`, Linux `/media` and `/run/media`); a local folder is added through the column's ☰ *Ordner hinzufügen…*.
  Each source has a checkbox, a coloured dot, a title (drive and kind, or the folder's path), and the hint
  *schreibgeschützt* when it is. An unticked source is one greyed line.
- **Sessions (middle):** formed across all ticked sources together, with the gap set in the column's ☰ (a stepped
  slider from 1 min to 24 h, default 90 min). Title: the time span with the weekday, across midnight with the day
  ("Sa 05.12. 23:55 – So 03:20"); hints *klein* and *isoliert*. Files without a date: one note at the end, never
  copied.
- **Target (right):** the target folder is chosen in the column's ☰. Its existing events are listed by date: those the
  run involves first, the others folded under *Weitere im Ziel (N)*. An event box shows the totals AFTER the import,
  with "+new" per row in the accent colour. *Neues Event* is a drop zone; a new event has its name field in its title
  and the date of its earliest session. Naming and joining follow Task-6 and Task-9: a typed name joins an existing
  folder only within the gap (Task-9, answer B).
- **Assigning:** a session is dragged onto an event or onto *Neues Event*; a rubber-band arrow follows the pointer.
  A session without a target shows ○ at its right edge; clicking it, or the start of its arrow, opens the target
  picker, which also offers *Ohne Ziel*.
- **Arrows:** on the left, one lane per source in its colour, branching to every session that holds its files, one
  arrowhead per session; on the right, the sessions of an event merge into one lane in the event's colour with one
  arrowhead. Crossings show a small gap; hovering a box highlights its paths and fades the rest. Sources and events
  use two separate colour sets. The arrows follow resizing, scrolling and every change of ticks, gap and assignment.
- **Layout:** one scroller for the whole page; a sticky header band with one row per column (title · short info · ☰),
  all of equal height; a sticky footer with the totals in the same Videos/Fotos/Audio form, "N Sessions ohne Ziel",
  *Prüfen* and *Kopieren*.
- **Run:** *Prüfen* and *Kopieren* run once over every assignment (Task-9's run), the report per event folder,
  *Originale löschen* under Task-4's rules.

## Demarcation

Touches: the import view, reading several sources at once and merging them into one session list, listing the
plugged-in removable drives, the totals of an existing event folder. Not touched: how files are classified and named
(Task-2, Task-5), the MD5 copy (Task-3), the delete's rules (Task-4), the folder layout inside an event (Task-10),
telling two X8 or two H6 apart (Task-11), moving old event folders (Task-12). The draft's phone layout (tabs, the dot
notation `●A ●B → ●1`) was only for viewing the draft on a phone: the app builds the desktop layout alone.

## Developer Notice

**Model:** the draft [`Main.dc.html`](../../../docs/design/import/Main.dc.html) with
[`BRIEF-3.md`](../../../docs/design/import/BRIEF-3.md) in `docs/design/import/` is the design source of this ticket.
Its numbers are mock data. The run builds on Task-9's `ImportRunRequest.events` and `eventGroups`
and on Task-10's device folders; the existing `ImportView.tsx` keeps its state, outside `usePhotoStore`.

- Known gaps of the draft: the narrow-width footer says "N Dateien · GB" instead of the three-type form — use the
  three-type form everywhere; an added fifth source gets the letter "E" beside drive `E:` — a source's letter must not
  collide with a drive letter.
- New in main: reading several sources in one go and merging them into one session list; listing the removable drives
  plugged in, per platform. An event box's totals need each existing event's files counted and sized per type, which
  `listEvents` (names only, by `readdir`) does not give today.
- No real device serial numbers anywhere: fixtures, tests, docs.

**Estimate:** 13 M W at `high`, size L. The comparables are the import's landed tickets: Task-2 (the card read, the
classification and the first session view, 7 M actual), Task-5 (the X8 import, 8.5 M), Task-6 (the event proposal,
3.1 M). This is a whole view rebuilt with drag and drop and computed SVG arrows, plus two new readers in main, so about
Task-2 and Task-6 together (10 M) and a third again.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix` and `pnpm mock-card tascam-x8 /tmp/mock-x8`. Choose an empty folder as
   the target in the target column's ☰.
2. *Import* → sources ☰ *Ordner hinzufügen…* `/tmp/mock-lumix`, then `/tmp/mock-x8`; tick both.
3. Drag one session onto *Neues Event*, name it `Eins`; drag a second session of another night onto *Neues Event*,
   name it `Zwei`; leave the rest without a target. Hover a source, then an event.
4. Set the gap in the sessions ☰ to 6 h, then back to 90 min. Resize the window and scroll.
5. *Prüfen* → *Kopieren*.

**What is correct:**

1. —
2. Two source boxes, each with its devices and the three rows; the sessions are formed across both, each source's lane
   branching to the sessions holding its files.
3. The sessions of `Eins` merge into one arrow at the `Eins` box, `Zwei` likewise; each event shows its totals after
   the import with "+new"; the unassigned sessions show ○ and the footer "N Sessions ohne Ziel". Hovering highlights
   that box's paths only.
4. The sessions re-cut and the arrows follow at once; resizing and scrolling never leave an arrow detached from its
   box.
5. One report with a line per event folder; both folders hold the files of their sessions.

**What would be wrong:** a box with other contents than title, devices, three rows and a hint; an arrow pointing at
the wrong box or left behind on scroll or resize; a run per event; a typed name joining a folder outside the gap.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
