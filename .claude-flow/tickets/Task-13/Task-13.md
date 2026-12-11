---
id: Task-13
title: 'Import view rebuilt: sources, sessions and events side by side, assigned by drag and drop, with flow arrows'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: L
estimate: 13000000
depends: [Task-9, Task-10]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/image-utils/src/import.ts, packages/types/src/ipc.ts, apps/desktop/src/preload/index.ts, apps/desktop/src/main/ipc-handlers.ts]
created: '2026-12-11T22:24+01:00'
statusdate: '2026-12-12T00:40+01:00'
touched: '2026-12-12T00:40+01:00'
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

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1,2,3 --limit 15`, `pnpm mock-card tascam-x8 /tmp/mock-x8`
   and `pnpm mock-card gopro-hero11 /tmp/mock-gopro`. *Import* → target column ☰ → *Ändern…*: an empty folder.
2. Sources ☰ *Ordner hinzufügen…* `/tmp/mock-lumix`, then `/tmp/mock-x8`, then `/tmp/mock-gopro`. Plug in a real
   card, once writable and once with its lock switch on (the card is only read; nothing is copied from it).
3. Drag one session onto *Neues Event*, name it `Eins`; drag a session of another night onto *Neues Event*, name it
   `Zwei`; drag a third session onto the `Eins` box. Leave the rest without a target. Hover a source, a session, an
   event. Click a session's ○ and pick *Ohne Ziel*, then the target again.
4. Sessions ☰: set the gap to 6 h, then back to 90 min. Resize the window down to 1000 px wide and scroll.
5. *Prüfen* → *Kopieren*. Close the report sheet; open it again with *Bericht*.
6. *Originale löschen* in the report, twice within 6 s (on the mock folders only).
7. Close the import, take the real card out, put it back, open *Import* again.

**What is correct:**

1. —
2. Each source a box with its devices and the three rows Videos, Fotos, Audio; a folder titled by its name. The real
   card is listed by itself as `<letter>: <label>`, and with the lock on it says *schreibgeschützt*; the sessions are
   formed across every ticked source, each source's lane branching to the sessions holding its files.
3. The sessions of `Eins` merge into one arrow at the `Eins` box, `Zwei` likewise; each event shows its rows with
   "+N" for what arrives; the unassigned sessions show ○, the footer "N Sessions ohne Ziel". Hovering highlights that
   box's paths and fades the rest. *Ohne Ziel* takes the session's arrow away.
4. The sessions re-cut and keep their targets; the arrows follow at once; resizing and scrolling never leave an arrow
   detached from its box.
5. One report with a line per event folder; each folder holds `Photo`/`Video`/`Audio` per device with the files of
   its sessions. After the copy `Eins` and `Zwei` stand as existing events (no "neu" box beside them), "nichts Neues".
6. The mock folders lose exactly the files copied; the sources are read again.
7. The card is read again; the sessions shown are the card's as it is now.

**What would be wrong:** a box with other contents than title, devices, three rows and a hint; an arrow pointing at
the wrong box or left behind on scroll or resize; a run per event; a typed name joining a folder outside the gap; any
file written onto the real card; a write-protected card without *schreibgeschützt*.

## Needs input

## Work log

### 2026-12-11 — analysed: Task-4, -6, -9 and -10 at `uat` on origin/main; no question open

The project has no code agent (`agents.mjs`: "no agent for: code"), so the session builds every part itself. The
design source is `docs/design/import/` (`Main.dc.html`, `BRIEF-3.md`). Technical decisions, by the architecture goal:

- **Assignment by file, not by session:** a drop gives every file of the session its target (`Map<path, target>`), so a
  new gap that re-cuts the sessions keeps each file's target, as the draft keeps it per block. A session holding files
  of several targets shows an arrow to each.
- **Joining stays Task-9's `eventGroups`, live:** a new event's parts go through `eventGroups` under its typed name on
  every render, so a part within the gap of an existing event of that name points at that event at once, and the rest
  shares one new folder dated by the earliest. The draft's "Enter commits the join" is not built: the arrows always
  show where the files go, and nothing hidden happens at *Prüfen*.
- **Several sources:** the renderer reads each ticked source with the existing `readCard`, one after the other, and
  merges the files for `buildSessions`; main keeps the last read PER ROOT (`lastRead` a map), and `ImportRunRequest`
  carries `sources[]`, so the preflight and the delete hold every copy to one of the sources read.
- **Removable drives:** Windows by one PowerShell `Get-Volume`/`Get-Partition`/`Get-Disk` read (DriveType Removable,
  label, read-only), run only when the set of mounted letters changes; macOS `/Volumes` without the boot volume, Linux
  `/media/<user>` and `/run/media/<user>`; read-only there by `access(W_OK)` = `EROFS`. Nothing is written to probe.
- **Event totals:** a new read-only channel `EVENT_TOTALS` counts and sizes the media of the event folders shown (the
  involved ones; the folded ones only once unfolded), by extension over the whole folder, old layout included.
- **The source dot carries no letter**, so it cannot collide with a drive letter (the draft's known gap).
- **Undated files** are one note and never part of the run; the old "tick undated" option goes.

### 2026-12-12 — built: the three columns, drag and drop, the arrows; driven in the app against mock cards

Built by the session (no code agent). Main: `listDrives` per platform (Windows: `parseWindowsVolumes` over one
PowerShell read, cached by the set of mounted letters), `lastRead` per root, `ImportRunRequest.sources[]` in the
preflight, the copy and the delete, and `EVENT_TOTALS`. `image-utils`: `GAP_STEPS`, `deviceLabel`, `splitByTarget`,
`runGroups`. Renderer: `ImportView` rebuilt with `components/import/` (`MediaBox`, `TargetPicker`, `RunSheet`,
`useSessionDrag`, `FlowLayer`) and `lib/flow-arrows.ts`, `lib/import-format.ts`.

Run in the Electron app (Playwright, WSLg) against `pnpm mock-card` copies of the Lumix (3 sessions), the X8 and the
GoPro in the scratchpad: three sources read one after the other, eight sessions across them, two dragged onto
*Neues Event* and one dropped on the draft, named, *Prüfen* → *Kopieren* → 18 files in `Photo`/`Video` per device →
*Originale löschen* removed exactly those 18 from the mock folders. Found and fixed on the way:

- After a copy the drafts stood beside the folders they had become; a copied draft's files now point at the folder
  itself. The run's report now goes with an edit the user makes (a counter), not with that.
- A draft whose files all join an existing event took a number and an arrow of its own; numbers go to boxes files
  arrive at.
- A folder source showed its whole path, truncated to the useless start; it shows its name, the path as a tooltip.
- Pre-existing, outside the view: `updateSession` failed every write of a fresh profile, because electron-store refuses
  the `undefined` of a `lastFolderPath` never set — the import's root and gap were not saved there. It now leaves unset
  fields out (`store.test.ts`).

A mistake of the session, reported as it is: while checking how read-only is detected, it created and at once removed
an empty file `.probe-test` on the LUMIX card plugged in as `F:` (`touch` + `rm`), before deciding that nothing may be
written to probe. Nothing else on the card was touched; the code writes nothing to a source to probe it.

Read-only on Windows is unverified against a write-protected card: the card plugged in was writable
(`PartRO`/`DiskRO` false); the UAT asks for one.

### 2026-12-12 — review round 1 of 6c0402e: reviewer and security; no external reviewer is set

`external-review.mjs --list` exits 3: none configured, so the reviewer and the security agent only. Fixed:

- **A swapped card kept the last card's read** (reviewer, high): a source was read once and never again, so card B in
  card A's slot, a reset counter repeating the paths, would have been planned under A's names and its originals
  deleted after a copy into A's event. Now the view reads every source anew when it opens and drops the read and the
  targets of a drive that is pulled out; main keeps each medium's size and mtime in `lastRead` and the copy refuses a
  file that is not what the read found (`import-run.test.ts`, "another card in the slot").
- **The drive poll** (both): no new listing while one runs, in the view and in main; a failed PowerShell answer is
  kept like a good one until the letters change; the list only replaces the drives when it changed. PowerShell is
  started by its full path under `%SystemRoot%` (security: a bare name is looked up in the working directory first).
- A touch swipe scrolls again (`touch-pan-y`, not `touch-none`); two drafts of one name show one numbered box, the
  other says "ein Ordner mit Event N"; *Kopieren* is locked while a new event has no valid name; a read's progress no
  longer throws the plans away; the events' totals are counted anew on each open; `deviceLabel` takes a serial from
  eight characters, so `DJI FC3582` keeps its model.
- CLAUDE.md said Task-9's re-cut of a stopped copy still happened; since a copied draft's files point at the folder
  it made, that re-cut is left only where not one file reached the folder. The paragraph now says so.

Not changed: `lastRead` is not cleared by a swap in main (security, note) — the size-and-mtime check now covers that
case; that main cannot tell which drive is a card is as before (security, pre-existing).

### 2026-12-12 — review round 2 of 804bd2c: reviewer and security

Fixed:

- **Companions and *already there* skipped the swap check** (both): `lastRead` now holds the size and mtime of every
  file the walk saw, not only the media; the copy compares them on the handle it reads (`copyVerified`'s `accept`), so
  no swap fits between check and copy (security); an *already there* entry is compared too, so another card's file is
  never reported safe; a file the walk never saw is copied but not counted for the delete (`import-delete.test.ts`,
  "copies a sidecar put on the card after the read, and keeps it").
- **An older read of a root ending last** overwrote or cleared main's record: only the newest read of a root counts.
- **Reopening threw every assignment away** (reviewer), against CLAUDE.md's word that a copied draft's files go to its
  folder next time: a re-read now keeps a file's target when the file at that path has the same size and capture
  time, and drops it otherwise — the same card keeps its assignments, a swapped one with repeated paths takes none.
- A failed PowerShell answer is asked again after a minute instead of kept for the session; an empty `SystemRoot`
  falls back to `C:\Windows`.

### 2026-12-12 — review round 3 of ee6632f: security clean, reviewer three low findings, fixed without a fourth round

The flow allows three rounds; the last findings were low and are fixed here, reviewed by no one else: a read's result
is accepted against the newest state again (inside the updater), and which targets a re-read keeps is settled by an
effect once the read has finished; a failed read keeps the targets, the next read that succeeds decides
(`import-view.test.ts`); CLAUDE.md names the minute after which a failed PowerShell answer is asked again. Not done:
a test that an older read of a root ending after a newer one changes nothing (`readSerial`) — the order of two real
reads cannot be fixed in a test without a seam built for it alone.

Checks: `pnpm format:check`, `lint` (0 errors), `typecheck`, `test` (desktop 512, image-utils 582, mock-card 18),
`build`; driven once more in the app against the mock cards: 18 files copied, the drafts turned into their folders.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 766c60e1-24b4-414c-9701-49f2b1305a79 | main | Task-13 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 170 | 352 | 0 | 636,643 | 40,005,475 | 203,966 | 0 | 0 | 0:35:53.703 | 0:42:28.077 | 2026-12-11 22:51:15 | 2026-12-11 23:40:36 |
| a9e60615b6a111f82 | reviewer | Review Task-13 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 31 | 62 | 166,485 | 0 | 3,632,050 | 34,436 | 0 | 0 | 0:06:55.592 | 0:07:03.430 | 2026-12-11 23:19:31 | 2026-12-11 23:26:11 |
| a9bdf0088ad9d9d8e | security | Security review Task-13 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 12 | 24 | 91,625 | 0 | 824,803 | 14,360 | 0 | 0 | 0:02:46.252 | 0:02:49.365 | 2026-12-11 23:19:40 | 2026-12-11 23:22:15 |
| a2281b8701eaaa80a | reviewer | Re-review Task-13 fix round | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 15 | 30 | 85,908 | 0 | 1,034,107 | 14,320 | 0 | 0 | 0:02:56.037 | 0:03:00.025 | 2026-12-11 23:31:14 | 2026-12-11 23:33:58 |
| a2706980b9195cc19 | security | Security re-review Task-13 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 4 | 8 | 64,139 | 0 | 167,375 | 4,987 | 0 | 0 | 0:00:59.745 | 0:01:00.564 | 2026-12-11 23:31:20 | 2026-12-11 23:32:08 |
| a47d32b02d29446fa | reviewer | Round 3 review Task-13 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 20 | 77,570 | 0 | 594,986 | 9,945 | 0 | 0 | 0:02:05.086 | 0:02:07.601 | 2026-12-11 23:37:08 | 2026-12-11 23:39:03 |
| aa09ca6b73398f890 | security | Round 3 security Task-13 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 5 | 10 | 61,737 | 0 | 228,816 | 5,725 | 0 | 0 | 0:01:09.958 | 0:01:11.095 | 2026-12-11 23:37:13 | 2026-12-11 23:38:15 |
| **Total** |  |  |  |  |  |  |  | 247 | 506 | 547,464 | 636,643 | 46,487,612 | 287,739 | 0 | 0 | 0:52:46.373 | 0:59:40.157 | 2026-12-11 22:51:15 | 2026-12-11 23:40:36 |
