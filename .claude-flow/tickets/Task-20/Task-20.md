---
id: Task-20
title: 'Import: a card swapped while the view is open is read anew, and the footer has a Neu einlesen button'
scope: [implementation]
type: bug
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3000000
depends: [Task-17]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts]
created: '2026-12-12T13:26+01:00'
statusdate: '2026-12-12T13:26+01:00'
touched: '2026-12-12T13:26+01:00'
---

# Task-20 · Import: a card swapped while the view is open is read anew, and the footer has a Neu einlesen button

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin, testing the import on Windows (2026-12-12):

> "Wenn ich den Datenträger wechsle, während das Importfenster läuft, wird die Zeile nicht importiert, nicht
> aktualisiert, und ich hätte gerne unten einen Neu-Einlesen-Knopf."

Task-13 reads every source anew only when the view opens and when a drive drops out of the list. The drive list is
polled every 4 s (`DRIVE_POLL_MS`), and a source is forgotten only when its PATH leaves the list. A card swapped in
the same slot keeps its letter: a swap between two polls, or a reader whose letter stays mounted with no card in it,
is never seen. The source row keeps the old card's read — its sessions, its label, its counts — and nothing new is
imported. On Windows the label is stale too: the PowerShell answer is kept until the set of letters changes.

This is also the case CLAUDE.md calls the danger of the import (a swapped card under a stale read). The copy and the
delete are safe against it (each file's size and mtime are checked against the read on the handle it is copied
from), so the harm is a run that refuses or copies the wrong card's view — but the view must not show it.

## User Story

As Martin, I want the import view to notice when I put another card into the same slot, and a button to read
everything anew, so that the sessions always show the card that is actually in the reader.

## Acceptance Criteria

- **A swap in the same slot is seen:** when the medium at a source's path is another one than the read was made of
  (another volume, even under the same letter and label), the view forgets that read and reads the source again if it
  is ticked, as it does for a drive pulled out: the old card's sessions go, its marks for deletion go, and a file
  keeps its target only where the new read finds it with the same size and capture time. The label and the
  read-only flag are those of the new card.
- **Within one poll:** a swap is seen at the next poll after the new card is mounted, also when it was quicker than
  the poll and also with a reader that keeps its letter while empty.
- **A *Neu einlesen* button in the footer**, left of *Prüfen*: it lists the drives again, forgets every read and reads
  the ticked sources anew, and counts the events of *Ziel* and *Share* again — what opening the view does. The
  assignments follow the same rule as above (kept only for the same file). While a read, *Prüfen* or *Kopieren* runs
  it is disabled.
- **The run's report goes:** a re-read is an edit in Task-13's sense (the old report described the old read); a
  standing *Originale löschen* is not lost silently. The button asks first while that offer stands, or is disabled
  then with the reason as its tooltip.
- **Nothing is written** to any source to find out (no probe file, no hidden marker).

## Demarcation

Touches: how the view notices a swapped medium, the drive listing's identity of a volume, a footer button. Not
touched: the copy's and the delete's guards (they stay as they are), the culler, the share and target readers beyond
being asked again.

## Developer Notice

**Model:** the view's `refreshDrives` / `forget` / `settleTargets` and the "a drive pulled out" effect in
`apps/desktop/src/renderer/src/components/ImportView.tsx`; `listDrives` / `windowsRemovable` / `posixRemovable` in
`apps/desktop/src/main/import.ts`.

- **First find out why it fails on Martin's machine** (Windows, his card readers): a swap quicker than 4 s, a letter
  that stays mounted while empty, or something else. Write the cause into the work log; the fix must cover it, not
  only the guess.
- **An identity per volume, cheap enough for every poll:** on Windows Node's `stat('X:\\').dev` is the volume serial
  number, which a format gives each card anew; on macOS and Linux the mount's `dev`. Carried in `ImportDrive` (e.g.
  `id`), the view compares it with the identity its read was made of and forgets the read when it differs. The
  PowerShell answer must be asked again when an identity changes, not only when the letters do, or the label and the
  read-only flag stay the old card's. Two cards with one serial (cloned) are not told apart — known limit, the
  copy's guards still hold.
- `readCard` replacing main's `lastRead` of that root is already right (only the newest read of a root counts).
- No real device serial numbers or volume serials in tests or fixtures.

**Estimate:** 3 M W at `high`, size S. Comparables: Task-4 (3.5 M estimated, 4.3 M actual: a guarded step across
view and main) and Task-17 (5 M, 4.6 M actual); one identity through the listing, its comparison in the view, a
button, plus finding the cause on Windows.

## UAT

**What to do:**

1. Open *Import* with card A in the reader, ticked; assign one of its sessions to an event.
2. Keep the view open, take card A out and put card B into the same reader quickly (under 4 s).
3. Wait a few seconds; then do it again slowly, back to card A.
4. With card A read, press *Neu einlesen* in the footer.
5. Press *Neu einlesen* while a read is running, and after a copy while *Originale löschen* is offered.

**What is correct:** after step 2 the source row shows card B's label and B's sessions within a few seconds, A's
sessions and assignment are gone; after step 3 A's sessions are back, and the assignment only if A is unchanged;
step 4 reads A again (progress shown) and keeps its assignments; step 5 is disabled while reading, and asks (or says
why not) while the delete is offered.

**What would be wrong:** card A's sessions still shown with card B in the slot; card B shown under A's label; a
*Prüfen* that plans A's files; any file written to a card; *Originale löschen* lost without a word.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
