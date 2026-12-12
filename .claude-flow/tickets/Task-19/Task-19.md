---
id: Task-19
title: 'Import: rename an existing event folder of the target or the share in its box'
scope: [implementation]
type: feature
status: todo
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-18]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/types/src/ipc.ts]
created: '2026-12-12T13:16+01:00'
statusdate: '2026-12-12T13:16+01:00'
touched: '2026-12-12T13:17+01:00'
---

# Task-19 · Import: rename an existing event folder of the target or the share in its box

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Task-17 shows the share beside the target and matches an event only by an identical folder name; a near miss shows
*noch nicht im Share* on one side and *nur im Share* on the other, and Martin said aligning the names is his manual
task. Having looked at it (2026-12-12):

> "Und ich möchte die Möglichkeit haben, auch bereits vorhandene Ordner, die existieren, für Ziel und Share
> umzubenennen. Ich habe festgestellt, dass einige Zuordnungen nicht passen und hätte gerne, dass ich diese direkt
> umbenennen kann."

So the manual task moves into the view: an existing event folder of the target or of the share is renamed in its box.
This lifts Task-17's "the share is read only" by exactly one action, a rename Martin starts himself; nothing else is
ever written to the share.

## User Story

As Martin, I want to rename an existing event folder of the target or of the share right in its box, so that target
and share events that belong together get the same name and match.

## Acceptance Criteria

- **Rename in the box:** every event box of *Ziel* and of *Share* that stands for an existing folder has a rename
  action (✎ in its header, beside Task-18's folder button). It turns the title into a field holding the whole folder
  name (`YYYY-MM-DD - Event`); Enter renames, Esc or leaving the field cancels. A draft has its name field already and
  no rename; *Löschen* has none.
- **Only a valid event folder name:** the new name must still read as `YYYY-MM-DD - Event` (`parseEventFolderName`),
  date included, so the folder stays in the column; it must hold no character Windows refuses in a name and no
  trailing dot or space. Otherwise the field says why and nothing is renamed.
- **Never onto another folder:** a name that another folder of the same root already has (case aside, as on NTFS) is
  refused with *Gibt es schon: …*; folders are not merged. A change of case alone is a real rename.
- **The folder is renamed in place, as a whole,** with everything in it; the box keeps its place, the column re-reads,
  and the pair hints of Task-17 follow at once (a name made identical shows *im Share* and the grey line).
- **Assignments follow:** sessions assigned to a target event that is renamed stay assigned to it under its new name;
  nothing has to be dragged again.
- **No rename while it could break a run:** not while *Prüfen* or *Kopieren* runs, and not for a folder the open run
  report copied into while it still offers *Originale löschen* (the delete checks each copy at its path); the action
  then says why.
- **A refusal is shown, not swallowed:** a folder held open by another program, a write-protected root or Drive
  offline gives *Umbenennen nicht möglich: …* and the box keeps its old name.

## Demarcation

Touches: a rename of one existing event folder of the target root or the share root, the view's re-read and its
assignments after it, CLAUDE.md's share paragraph (read only but for this rename). Not touched: renaming files inside
an event (the culler's rename), folders the columns do not list (old names without ` - `, Task-12's cleanup), cards
and added source folders (never written but by the copy and the delete), a copy to the share (still no rule),
suggesting a matching name (Martin chooses it).

## Developer Notice

**Model:** the culler's folder operations in `apps/desktop/src/main/ipc-handlers.ts` (main refuses what the renderer
should not offer: a path outside the opened tree, the root itself) and `renameNoReplace` in `main/rename.ts`; the
columns' readers `listEvents` / `listShare` in `apps/desktop/src/main/import.ts`.

- **Main decides what may be renamed:** the folder must be a direct child of the CURRENT target root or share root as
  the renderer's settings name it, a directory, and listed as an event folder; the new name goes through the same
  checks as in the criteria. A path from the renderer is input.
- **`fs.rename` replaces an empty directory silently on POSIX** and fails on Windows; check the destination does not
  exist first, and for a case-only rename ask the file system whether the occupant is the folder itself (`isSameFile`,
  `ino` + `dev`), as `renameNoReplace` does.
- **Windows refuses to rename a folder with a handle open inside it** (Explorer showing it — the folder button of
  Task-18 invites exactly that —, the culler, the indexer): report the `EPERM`/`EBUSY`, do not retry for long.
- **Google Drive for desktop:** a rename in `G:` is synced as a rename of the Drive folder; its ID and the DJs' links
  stay. Do not read the folder's content to do it.
- **The view's state is keyed by path:** the assignment map's targets, the event totals, the plan cache and
  `lastRead` of a source are not touched by a target rename except the targets naming the old folder path, which are
  re-keyed to the new one; the totals of the renamed folder are asked again.
- No real device serial numbers in tests or fixtures.

**Estimate:** 5 M W at `high`, size M. Comparables: Task-17 (5 M estimated, 4.6 M actual: two columns' readers and
the matching) and Task-16 (6 M, 7.9 M actual: a new action across view and main with guards); one guarded write in
main, an inline field and the re-keying in the view, lighter than Task-16.

## UAT

**What to do:**

1. Open *Import* with the target `D:\Aufnahmen\Zu Bearbeiten` and the share `G:\Meine Ablage\Aufnahmen`; find a pair
   that does not match (*noch nicht im Share* left, *nur im Share* right).
2. Press ✎ on the share's box, type the target's folder name exactly, press Enter.
3. Press ✎ on a target event box, type a name without the date (`Blacklist`), Enter; then the name of another
   existing event folder, Enter; then Esc.
4. Assign a session to a target event, rename that event, then press *Prüfen*.
5. Open an event folder in Explorer (Task-18's button) and rename it in the view while Explorer shows a folder inside it.
6. Check in Explorer and in Google Drive in the browser.

**What is correct:** after step 2 both boxes show *im Share* and the grey line ties them; step 3 refuses with a reason
each time and Esc leaves the old name; step 4 keeps the session on the renamed event and *Prüfen* plans into the new
folder name; step 5 reports *Umbenennen nicht möglich: …* or succeeds, never half; at step 6 the folders carry the new
names with all their content, and the Drive folder is the same folder (its sharing unchanged).

**What would be wrong:** a folder merged into another or replaced; a folder that vanishes from the column after a
rename; a session that loses its assignment; any other write to `G:` than the rename; a rename that silently fails.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
