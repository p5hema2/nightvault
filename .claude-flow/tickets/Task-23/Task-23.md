---
id: Task-23
title: 'Import: the share column is removed, because events are imported straight into the share'
scope: [implementation]
type: feature
status: uat
prio: P2
target_version:
milestone:
released_in:
effort: S
estimate: 3000000
depends: [Task-19]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/lib/flow-arrows.ts, packages/types/src/ipc.ts]
created: '2026-12-30T22:55+01:00'
statusdate: '2026-12-31T01:23+01:00'
touched: '2026-12-31T01:23+01:00'
---

# Task-23 · Import: the share column is removed, because events are imported straight into the share

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin, 2026-12-30, after an overview of his event folders on D: and G:: new events are imported **straight into
the share** from now on (the import's target root becomes `G:\Meine Ablage\Aufnahmen`, a Google Drive for desktop
folder), and D: (`Zu Bearbeiten`) is no longer the target for new events. Target and share are then one folder, so
the fourth column of the import view (Task-17, the read-only SHARE) shows the target a second time. Asked what that
column should show then, he chose: **remove it** (over "point the share setting at D:" and "rebuild it as an
archive column").

## User Story

As Martin, I want the import view without the share column, so that it shows sources, sessions and the target once,
now that the target is the share.

## Acceptance Criteria

- **Three columns:** the import view shows sources, sessions and the target's events; no share column, no pair lines
  (`PairLink`) between target and share, and no *noch nicht im Share* / *nur im Share* marks.
- **Its setting and channel go:** the share root setting (`importShareRoot`) is no longer read, offered or written;
  `LIST_SHARE` and its handler, preload wiring and `ElectronAPI` member are removed. A stored value of the setting in
  an existing `session.json` does no harm (it is ignored).
- **What stays:** the target's events, their totals (`EVENT_TOTALS`), the folder button (Task-18) and the rename of a
  target event folder (Task-19) work as before; `RENAME_EVENT_FOLDER` keeps the target only (its share branch goes).
- **Nothing on disk changes:** no folder or file of the target, the old share setting's folder or a card is touched.
- `CLAUDE.md`'s import paragraphs no longer describe a share column; its rules about a streamed Drive folder (names
  and sizes only, `ino` 0 on a case-only rename) stay where they now apply: the target is that Drive folder.
- `pnpm test`, `pnpm typecheck` and `pnpm lint` are green; the tests of the share column are removed or turned into
  tests of the target where they guard something the target still needs.

## Demarcation

Touches: the share column and everything that exists only for it. Not touched: the import's copy, check and delete,
the target column, Task-12 (moving old event folders), the event folder name scheme Martin wants later
("Datum - Event - Location - Ort", not decided yet).

## Developer Notice

**Model:** Task-17's work log and diff (the column was added there) and Task-19's share branch of
`RENAME_EVENT_FOLDER`; remove what they added for the share, keep what the target uses.

- The target now IS a streamed Google Drive folder. Check that nothing of the target path reads a file's content where
  the share path only read names and sizes (the plan's 64 kB `contentKey` of files already there does read content —
  that is the import's own need and stays; only note it in the work log).
- Look out for code shared by the two columns (`EventBox`, the totals request, the arrows' layout in
  `lib/flow-arrows.ts`): keep the target's half working, drop only the share's.

**Estimate:** 3 M W at `high`, size S. Comparables: Task-17 (5 M estimated, 4.6 M actual: it built this column) and
Task-18 (2.5 M, 2.7 M actual: a narrow change across main, preload and view); taking a column out across the same
files, with its tests and `CLAUDE.md`.

## UAT

**What to do:**

1. In the app set the import's target to `G:\Meine Ablage\Aufnahmen` (if not done yet) and open *Import* with a
   card in the reader.
2. Look at the columns; rename one event of the target with ✎ and back; open one event's folder with its button.
3. Open the settings or the ☰ menu of the view.

**What is correct:** three columns — sources, sessions, target — and the arrows between them; no share column, no
grey pair lines; renaming and the folder button work on the target; nowhere a share folder can be chosen.

**What would be wrong:** an empty fourth column or a gap where it was, a leftover *Share* button or text, a target
event that lost its totals, ✎ or folder button.

## Needs input

## Work log

### 2026-12-31 — the share column is gone, the target's half unchanged

Built by the session itself (no area agent in this project), after Task-17's and Task-19's diffs.

- **View:** column, header menu, hints, totals, pair lines and `importShareRoot` removed from `ImportView`; the layout is
  Task-13's again (three equal columns, 1200 px), so each column is wider at 1280 px than the target's was. `FlowLayer`
  and `lib/flow-arrows.ts` lost `PairLink`, `PAIR_COLOR` and the thin stroke. *Neu einlesen* names sources and target.
- **Main, preload, types:** `LIST_SHARE`, `listShare`, `ShareListing` and `EventColumn` removed;
  `RENAME_EVENT_FOLDER` takes folder and name, its root always `importRoot` from the settings. A stored
  `importShareRoot` is neither read nor removed (a test holds it).
- **Kept from Task-17, now for the target:** `useByValue` and the memoised drafts, so a slow walk on Drive is not
  restarted by an edit. Tests turned into target tests: totals asked once, an event laid out by hand counted by type,
  a rename by case alone.
- **Content read on the target, now a streamed drive:** listing and totals take names and sizes only. The plan's
  `contentKey` reads 64 kB of a file already there on a name collision, and the copy reads its own copy back; both are
  the import's need and stay.
- **Left open, not in this ticket:** `LIST_EVENTS` gives an empty list for an unreadable root, so with Drive offline the
  target says *Noch keine Events in …*; only the removed share column said why.
- **Checks:** `pnpm typecheck`, `pnpm lint` (0 errors), `pnpm format:check` and `pnpm test` green. No external reviewer is
  configured.

### 2026-12-31 — reviewed, one document fixed

The `reviewer` and the `security` agent read `3107deb`; neither found a defect in the code. The security agent also
loaded a session file with an old `importShareRoot` in the installed `conf`: it loads, and the key stays unread.

- **Fixed:** `docs/nightvault-plan.md`, section 3, still named `D:\Aufnahmen\Zu Bearbeiten` as the target. The overview's
  (P5) dependence on "finished = on G:" is recorded there under *Offene Fragen*; it blocks nothing here.
- **Not changed, for Martin:**
  - The culler writes `.photo-culler-results.json` and `.photo-culler-thumbs/` beside the photos, so opening an imported
    event now puts them into the share.
  - *Originale löschen* rests on a copy read back from the local drive; it does not prove that Google Drive has uploaded
    it.
  - While a slow Drive is being listed the target says *Noch keine Events in …*, as it does when Drive is offline.
  - `ARCHITECTURE-GOAL.md` still reserves writing to `G:\Meine Ablage\Aufnahmen` for the operator; this ticket is that
    decision for the import.

### 2026-12-31 — second review clean, at uat

The `reviewer` read the fix (`3107deb..895b396`): settled, nothing new. The `## UAT` stands as filed.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 573d8db5-5e7f-46e3-8115-02edf647664b | main | Task-23 | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 21 | 46 | 0 | 257,229 | 4,322,852 | 25,331 | 0 | 0 | 0:03:10.871 | 0:04:59.533 | 2026-12-31 00:17:12 | 2026-12-31 00:23:18 |
| a4267b49a18e4e361 | reviewer | Review Task-23 slice | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 8 | 18 | 156,169 | 0 | 787,763 | 9,671 | 0 | 0 | 0:01:26.572 | 0:01:28.033 | 2026-12-31 00:21:45 | 2026-12-31 00:23:29 |
| af98377ea9b855792 | security | Security review Task-23 | — | claude-opus-5-6 | high | d89259d46c805f58 | — | 5 | 10 | 92,391 | 0 | 298,865 | 5,284 | 0 | 0 | 0:00:43.512 | 0:00:44.504 | 2026-12-31 00:21:49 | 2026-12-31 00:22:27 |
| **Total** |  |  |  |  |  |  |  | 34 | 74 | 248,560 | 257,229 | 5,409,480 | 40,286 | 0 | 0 | 0:05:20.955 | 0:07:12.070 | 2026-12-31 00:17:12 | 2026-12-31 00:23:29 |
