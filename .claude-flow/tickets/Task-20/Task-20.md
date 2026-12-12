---
id: Task-20
title: 'Import: a card swapped while the view is open is read anew, and the footer has a Neu einlesen button'
scope: [implementation]
type: bug
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3000000
depends: [Task-17]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts]
created: '2026-12-12T13:26+01:00'
statusdate: '2026-12-12T13:56+01:00'
touched: '2026-12-12T13:56+01:00'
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
step 4 reads A again (progress shown) and keeps its assignments; step 5 is disabled while reading, and asks while the
delete is offered (*Neu einlesen? Nochmal klicken*; a second click reads anew), after which *Originale löschen* is
still offered. On screen: *Neu einlesen* stands in the footer between *Bericht* (when shown) and *Prüfen*, styled like
*Prüfen*, amber while it asks; a reader with no card in it is no longer listed among the sources (its letter comes
back with a card). Use the 64 GB card as one of A and B: its volume serial is 0, so it is told by its folders' time.

**What would be wrong:** card A's sessions still shown with card B in the slot; card B shown under A's label; a
*Prüfen* that plans A's files; any file written to a card; *Originale löschen* lost without a word.

## Needs input

## Work log

- 2026-12-12 Lane-1: **Cause, on Martin's machine** (this WSL host is it: two USB "Generic MassStorageClass"
  readers, F: a FAT32 64 GB card, H: an exFAT 256 GB card). The view forgets a read only when the drive's PATH leaves
  the list, and on Windows the list is PowerShell's `Get-Volume`, which keeps a letter with no medium in it: the empty
  CD drive E: here is listed (`Size 0`, `OperationalStatus Unknown`) while `stat`/`statfs` on it fail, and an empty
  card reader is a volume of the same kind. So a card taken out never left the list, its read was never forgotten,
  and the next card in the slot showed the old card's sessions — a slow swap as much as a quick one. A swap inside one
  poll (4 s) was not seen either, since nothing told two media under one letter apart. Not reproduced with a card
  taken out (that is the operator's hand; UAT step 2/3), the empty CD drive is the evidence.
- **The identity**: the volume serial, `stat().dev`. A first version asked `vol X:` where `dev` was 0, on the guess that
  Node misreports FAT32; the reviewer showed F:'s serial really is 0 (`vol` and `fsutil` print 0 too), so that spawn
  added nothing. Now a card with serial 0 is told by its size and the earliest birth time among its root's entries
  (`mediumId`, `earliestEntry`; F: holds only `System Volume Information`, created at its first mount here). Free
  space was tried in round 2 and dropped: Windows writes to a fresh FAT volume after mounting, and the delete moves it,
  so a card was read twice, and a written serial-0 fixed disk re-asked PowerShell every poll. Only letters a medium answers are listed (an empty reader is no source), and
  PowerShell is asked again when a letter or an id changes. macOS/Linux: the mount's `dev` plus its size, not its free
  space (Spotlight indexes a fresh mount); Linux's `dev` is the reader's and macOS reuses disk numbers, so a same-size,
  same-label swap within one poll stays unseen there (CLAUDE.md says so).
- **View**: `shownSources` keeps path → id; a drive gone or with another id loses its read and its marks, and so does a
  folder source below it; targets settle as before (`forget`/`settleTargets`, kept only for the same size and capture
  time). *Neu einlesen* (left of *Prüfen*) runs what opening runs (`readAnew`: forget every read, recount events,
  re-plan, list drives) plus the share listing, and is an edit (the report goes); disabled while a ticked source reads,
  a check or a copy/delete runs.
- **The delete's offer**: kept through *Neu einlesen* (its own state; main deletes by `lastRun`, never by the view's
  read), and the button asks first while it stands, as the criterion says: one click arms it (*Neu einlesen?
  Nochmal klicken*, `DISARM_MS`), the second reads anew — not sooner than `MIN_CONFIRM_MS`, as on the delete. (A first version did not ask; the review held it to the
  criterion.)
- Review round 1 on 42eb07b: security clean; reviewer findings fixed — the FAT32 identity (above), a failed read
  overwriting the saved file list in `forget` (another card then kept the old targets), a folder source on a drive that
  comes back left on its failed read, the offer criterion, the Windows listing untested (`import-drives.test.ts`). Left
  as is: a failed `stat` of a mounted card counts as the card pulled (its marks go, as for a pulled card) — rare, and
  telling the two apart would need a second probe of the same kind. No external reviewer is configured.
- Review round 2 on 6ba24f5: security clean; reviewer findings fixed — free space in the serial-0 id (above), a
  double-click getting past the question (`MIN_CONFIRM_MS`), the armed label naming a report that may be gone.
- Review round 3 on 45c41f1: no confirmed defect. Two plausible limits recorded, not built for: serial-0 cards of one
  size whose camera wrote no folder creation time share an id (CLAUDE.md says so, like cloned cards); a failed root
  `readdir` of a serial-0 card flips its id for one poll — one extra read and its marks, the kind of round 1's
  accepted failed `stat`.
  Security on 45c41f1: the root scan `stat`-ed each entry, following a link on a prepared volume (NTFS with serial 0)
  to a network share unasked — now `lstat` (fixed in round 3). Its uncapped entry count is a cost of a crafted root
  only; left.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 4f8515f4-e5c2-4474-9a9e-d0e77c992250 | main | Task-20 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 43 | 100 | 0 | 66,066 | 9,963,509 | 36,658 | 0 | 0 | 0:06:51.321 | 0:09:58.199 | 2026-12-12 12:41:21 | 2026-12-12 12:56:49 |
| a89c8d27fb3876f58 | reviewer | Review Task-20 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 25 | 56 | 128,517 | 0 | 2,281,514 | 30,566 | 0 | 0 | 0:05:59.061 | 0:06:06.644 | 2026-12-12 12:41:46 | 2026-12-12 12:56:26 |
| a5bc0d20e2cddc856 | security | Security review Task-20 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 17 | 40 | 170,812 | 0 | 1,270,889 | 11,706 | 0 | 0 | 0:02:23.138 | 0:02:27.298 | 2026-12-12 12:41:51 | 2026-12-12 12:56:32 |
| **Total** |  |  |  |  |  |  |  | 85 | 196 | 299,329 | 66,066 | 13,515,912 | 78,930 | 0 | 0 | 0:15:13.520 | 0:18:32.141 | 2026-12-12 12:41:21 | 2026-12-12 12:56:49 |
