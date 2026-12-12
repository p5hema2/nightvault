---
id: Task-19
title: 'Import: rename an existing event folder of the target or the share in its box'
scope: [implementation]
type: feature
status: uat
prio: P2
target_version:
milestone:
released_in:
effort: M
estimate: 5000000
depends: [Task-18]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, packages/types/src/ipc.ts]
created: '2026-12-12T13:16+01:00'
statusdate: '2026-12-12T14:14+01:00'
touched: '2026-12-12T14:16+01:00'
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
7. Copy a session into an event (*Prüfen*, *Kopieren*) and, before *Originale löschen*, point at ✎ of that event; then
   press *Originale löschen* and rename it.
8. With `D:\Aufnahmen\Zu Bearbeiten` open in the culler behind the import, rename one of its event folders by case
   alone (`2026-11-13 - test` → `2026-11-13 - Test`), close the import and look at that folder in the culler.

**What is correct:** after step 2 both boxes show *im Share* and the grey line ties them; step 3 refuses with a reason
each time and Esc leaves the old name; step 4 keeps the session on the renamed event and *Prüfen* plans into the new
folder name; step 5 reports *Umbenennen nicht möglich: …* or succeeds, never half; at step 6 the folders carry the new
names with all their content, and the Drive folder is the same folder (its sharing unchanged); at step 7 the ✎ is
greyed with *… warten auf „Originale löschen“* until the delete has run, then renames; at step 8 the culler shows the
folder under its new name with its quality scores, and no folder of the old name has come back in the target.

Not run on a real machine by the lane (WSL, no display): the view is covered by the renderer tests, main's rename by
real temp folders on ext4. Worth watching on G: — a case-only rename there relies on the listing, not on the folder's
`ino`, which Drive for desktop may report as 0.

**What would be wrong:** a folder merged into another or replaced; a folder that vanishes from the column after a
rename; a session that loses its assignment; any other write to `G:` than the rename; a rename that silently fails.

## Needs input

## Work log

### 2026-12-12 — built in one slice by the session itself

- No area agent is configured (`agents.mjs`: none for `code`), so the session built it; no design draft round: the
  ✎ follows Task-18's folder button in the existing boxes (`docs/design/import/` unchanged, as for Task-18). Writing
  to the share is an architecture decision by ARCHITECTURE-GOAL; Martin made it in this ticket's intro, recorded in
  `docs/nightvault-plan.md` (Entscheidungen).
- Pure: `eventFolderNameProblem` and `folderNameKey` in `image-utils/import.ts` (the field and main ask the same).
- Main: `main/event-rename.ts`, channel `RENAME_EVENT_FOLDER`. The renderer names only the column; the handler reads
  the root from the settings (`getSession`). Refused: not a directory directly in that root named `YYYY-MM-DD - Event`,
  a bad name, a name another entry holds case/NFC aside, a destination that is not the folder itself (`isSameFile`,
  now exported from `rename.ts`). Short backoff (0, 150 ms) on EBUSY/EPERM/EACCES, then *in einem anderen Programm
  geöffnet oder schreibgeschützt (CODE)*. `importHolds` in `import.ts` refuses while a check or copy runs (a counter
  around both) and for a folder the last run's verified copies sit in until the delete takes them.
- View: `import/EventRename.tsx` (✎ right of the folder button, disabled with the reason; a controlled field). Esc is
  taken by the view's capture listener as a layer of its own, so it cancels the field and never closes the view.
  After a rename the listing is patched at once and read again; `e:<old>` targets are re-keyed; totals are re-keyed,
  not asked again (a rename moves every file — the notice's "asked again" would only re-walk a Drive folder for the
  same numbers). `DeleteOffer.folders` holds the folders the run copied into.
- Found while building: the culler behind the modal view keeps generating thumbnails, and `SAVE_THUMB_CACHE`'s
  `mkdir` would recreate a renamed folder under its old name, which the import then lists as an event. It now saves
  no thumbnail of an image that is gone, and App re-opens (folder shown at/below) or re-walks (folder inside the
  tree shown) the culler after a rename.
- Tests: `main/__tests__/event-rename.test.ts` (7, real temp dirs: in place with content, refusals, empty and
  case-variant folders never replaced, case-only rename, root/child/file/other-root refused, held, gone, read-only
  root), `import-delete.test.ts` (`importHolds` during and after a run, case aside, freed by the delete),
  `import-view.test.ts` (6: share rename matches, refusals and Esc/blur, assignments follow and *Prüfen* plans the
  new path, blocked while checking and for the offered folder, main's refusal shown, no ✎ on draft/Löschen/source/
  session), `image-utils` (2). format:check, lint (no new warnings), typecheck, test (586 + 574 + 18), build green.

### 2026-12-12 — review round 1 on 4c370be, fixed

- Reviews: `reviewer` and `security` on 4c370be (no external reviewer configured: `external-review.mjs --list` exit 3).
- Fixed: (1) a draft that joined the renamed event by name (Task-9) stayed a draft and would have planned a new folder
  under the old name — every file the run plans into the folder now follows it; (2) the plan cache was reused for a
  path whose folder changed — a target rename bumps `planRevision` (also re-lists the events); (3) a case-only rename
  under a culler that still scores could write `images: {}` over the renamed folder's results file (held score for
  the old spelling, released over the reloaded results) — `writeFolder` writes nothing for a folder it neither loaded
  nor lists an image in, test red without it; (4, security 2) the hold was one-way and asked once — `renaming` now
  refuses check and copy while a rename runs, and `held` is asked again right before `rename`; (5) the delete was not
  held in main — `deleteImported` counts as a run; (6) a second ✎, *Prüfen* and *Kopieren* are disabled while main
  renames; (7) a case-only rename no longer needs `isSameFile` (Drive may report `ino` 0): the listing has just shown
  no other entry of that key.
- Left as recorded: the moment between the destination check and `rename` (security 1, low): POSIX replaces only an
  EMPTY directory, Windows refuses, and no no-replace exists for directories.

### 2026-12-12 — review round 2 on d357544, round 3

- Round 2: `security` clean (its finding 2 fixed both ways; finding 1 stands as recorded); `reviewer` confirmed all seven
  fixes and found one cosmetic slip: during *Originale löschen* the disabled ✎ said *Prüfen oder Kopieren läuft* — it
  now says *Löschen läuft*.

### 2026-12-12 — rebased onto Task-20 (06dcb60), conflicts settled outside the slot

- `rebase.mjs` stopped on two additive conflicts, the slot released: `ImportView.tsx` (Task-20's `DISARM_MS,
  MIN_CONFIRM_MS` import beside this ticket's `EventRename` import; Task-20's `canReread`/`rereadAll` beside this
  ticket's `canCopy`, which keeps `!renaming?.pending`) and `import-view.test.ts` (both new `describe` blocks kept).
  Task-20's `shareRevision` leaves the rename's own share re-read as it was. Typecheck, format and the import suites
  (114) green.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 2fed6897-34b6-4d58-86c9-de764f40ef75 | main | Task-19 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 109 | 230 | 0 | 290,648 | 25,626,188 | 79,313 | 0 | 0 | 0:15:28.276 | 0:20:09.237 | 2026-12-12 12:47:49 | 2026-12-12 13:15:40 |
| a442a1f6a033c23b6 | reviewer | Review Task-19 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 37 | 78 | 299,221 | 0 | 3,942,313 | 38,288 | 0 | 0 | 0:07:38.653 | 0:07:48.724 | 2026-12-12 13:00:10 | 2026-12-12 13:13:41 |
| a5fd4145bd9dd8bfe | security | Security review Task-19 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 14 | 30 | 168,230 | 0 | 888,094 | 13,723 | 0 | 0 | 0:02:44.557 | 0:02:48.396 | 2026-12-12 13:00:17 | 2026-12-12 13:12:28 |
| **Total** |  |  |  |  |  |  |  | 160 | 338 | 467,451 | 290,648 | 30,456,595 | 131,324 | 0 | 0 | 0:25:51.486 | 0:30:46.357 | 2026-12-12 12:47:49 | 2026-12-12 13:15:40 |
