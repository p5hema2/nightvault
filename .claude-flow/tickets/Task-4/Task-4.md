---
id: Task-4
title: 'Delete the originals on the card once their copy is verified'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3500000
depends: [Task-3]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T14:09+01:00'
touched: '2026-12-10T14:11+01:00'
---

# Task-4 · Delete the originals on the card once their copy is verified

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin's decision (`docs/nightvault-plan.md`): originals on the card may be deleted once they are verified against
the copy. rename-by-date does it as a separate two-click step (`legacy/rename-by-date/lib/rename-by-date.pl`
2284–2343) and removes the original's `._` sidecar; photo-culler's Execute deletes permanently with no undo
(`CLAUDE.md`).

## User Story

As Martin, I want to free the card after an import with one deliberate step, so that only files whose copy is verified ever leave the card.

## Acceptance Criteria

- After a copy, **Delete originals** is offered; it needs a second click and disarms itself after 6 s.
- Only files verified by Task-3's MD5 in this run are deleted; right before each `unlink` the copy is checked to exist
  with the same size; the original's AppleDouble `._` file goes with it.
- Files not imported (not ticked, unsupported, `PRIVATE/`, failed copies) stay; the report names how many were deleted,
  kept and failed.
- Test on the Task-1 mock: copy two sessions, corrupt one copy, delete → the corrupted one's original stays.

## Demarcation

Touches: IPC `DELETE_IMPORTED`, `apps/desktop/src/main/import.ts`, the import view's last step. Not touched: anything not verified in this run; empty folders on the card are left.

## Developer Notice

**Model:** the delete step of rename-by-date (2284–2343) and the Execute panel's confirmation (`ExecutePanel`). The verified set lives in main for the run; a restart forgets it, so delete is only offered in the run that copied.

## UAT

**What to do:** on a fresh `/tmp/mock-lumix` (Task-1, `--sessions 1`), import into `/tmp/zu-bearbeiten`, then *Delete
originals* twice.

**What is correct:** `DCIM/105_PANA` no longer holds the 5 imported files; `PRIVATE/` and all other files are
unchanged; the copies on the target are intact.

**What would be wrong:** a deleted original without a verified copy, or deletion after a single click.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
