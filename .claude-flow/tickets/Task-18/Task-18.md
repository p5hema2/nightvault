---
id: Task-18
title: 'Import: every box opens its folder in Explorer, Finder or the file manager'
scope: [implementation]
type: feature
status: wip
prio: P2
target_version:
milestone:
released_in:
effort: S
estimate: 2500000
depends: [Task-17]
touches: [apps/desktop/src/renderer/src/components/ImportView.tsx, apps/desktop/src/main/ipc-handlers.ts, packages/types/src/ipc.ts]
created: '2026-12-12T13:16+01:00'
statusdate: '2026-12-12T13:31+01:00'
touched: '2026-12-12T13:41+01:00'
---

# Task-18 · Import: every box opens its folder in Explorer, Finder or the file manager

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin, on the import view of Task-13 and Task-17 (2026-12-12):

> "Jede einzelne Box soll bitte die Möglichkeit bekommen, Open in Finder, Explorer, je nachdem, was auf dem System halt
> drauf ist."

Today a folder of the import view can only be reached by typing its path into Explorer. He wants it one click from
the box, to look into a card, an event folder or a share folder while assigning (and, with Task-19, while aligning
the names of target and share).

## User Story

As Martin, I want every box of the import view to open its folder in my system's file manager, so that I can look
into a card, an event folder or a share folder without searching for it.

## Acceptance Criteria

- **Every box that stands for a folder** has a small button in its header that opens that folder in the system's file
  manager: a source box its root (card or added folder), an event box of *Ziel* its event folder, an event box of
  *Share* its share folder. A session box has it too and shows the folder of its first file with that file selected
  (a session can span several folders of a card).
- **No button where there is no folder:** a draft (*Neues Event*, not yet created) and the *Löschen* box have none.
- **The label names the system's file manager:** *Im Explorer öffnen* on Windows, *Im Finder öffnen* on macOS,
  *Im Dateimanager öffnen* on Linux, as the button's tooltip and accessible name.
- **A folder that is gone** (card pulled, folder deleted, Drive offline) is not opened silently as nothing: the view
  says *Ordner nicht gefunden: …* and stays as it is.
- The button is no drag handle and no box click: pressing it neither starts a drag nor opens a picker or the preview.

## Demarcation

Touches: a button in the box headers of the import view, a main-process channel that opens a folder. Not touched: the
culler's reveal (`REVEAL_IN_FOLDER`, kept as it is), renaming (Task-19), anything that writes.

## Developer Notice

**Model:** the culler's `REVEAL_IN_FOLDER` handler in `apps/desktop/src/main/ipc-handlers.ts` (absolute path, `stat`
first, because `shell.showItemInFolder` is a silent no-op for a missing path).

- **`shell.openPath` on a FILE runs it** with its default program. A folder box must open only a path `stat` proves a
  directory; a path from the renderer is input. A session box uses `showItemInFolder` on its file, which selects and
  never runs it.
- `openPath` answers an error as a string (empty on success): pass it on.
- A Google Drive for desktop folder opens like any other: Explorer shows it from Drive's metadata.
- Adding the channel touches the three files in CLAUDE.md's order (`ipc.ts`, preload, `ipc-handlers.ts`).

**Estimate:** 2.5 M W at `high`, size S. Comparables: Task-14 (1.5 M estimated, 1.9 M actual) and Task-8 (3 M, 2.5 M
actual); a button on four box kinds and one guarded channel, with tests, sits between them.

## UAT

**What to do:**

1. Open *Import* with a card plugged in (or a folder added by ☰), the target `D:\Aufnahmen\Zu Bearbeiten` and the
   share `G:\Meine Ablage\Aufnahmen` chosen.
2. Press the folder button of a source box, of a session box, of an event box in *Ziel* and of one in *Share*.
3. Hover a button; then try to drag a session by its button.
4. Pull the card (or rename an event folder in Explorer) and press the button of its box before the view re-reads.

**What is correct:** step 2 opens Explorer at the card's root, at the folder of the session's first file with that
file selected, at the event folder, at the share folder; step 3 shows *Im Explorer öffnen* and starts no drag; step 4
says *Ordner nicht gefunden: …*. A draft and *Löschen* have no button.

**What would be wrong:** a button that opens the wrong folder or the folder's parent; a file opened in a player or
viewer instead of shown; nothing happening at step 4 without a message; a drag or a picker started by the button.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| eff37a1b-f8a8-4974-bc38-8d9b4a16f317 | main | Task-18 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 39 | 84 | 0 | 153,156 | 5,548,113 | 26,664 | 0 | 0 | 0:04:57.753 | 0:07:28.174 | 2026-12-12 12:31:30 | 2026-12-12 12:40:40 |
| a3675d4ca08378fc7 | reviewer | Review Task-18 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 15 | 32 | 88,663 | 0 | 1,040,143 | 11,676 | 0 | 0 | 0:02:18.011 | 0:02:23.342 | 2026-12-12 12:36:34 | 2026-12-12 12:40:42 |
| a273bf6401ecae518 | security | Security review Task-18 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 8 | 18 | 77,549 | 0 | 474,208 | 10,997 | 0 | 0 | 0:02:07.966 | 0:02:10.104 | 2026-12-12 12:36:40 | 2026-12-12 12:40:33 |
| **Total** |  |  |  |  |  |  |  | 62 | 134 | 166,212 | 153,156 | 7,062,464 | 49,337 | 0 | 0 | 0:09:23.730 | 0:12:01.620 | 2026-12-12 12:31:30 | 2026-12-12 12:40:42 |
