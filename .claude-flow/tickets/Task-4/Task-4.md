---
id: Task-4
title: 'Delete the originals on the card once their copy is verified'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: S
estimate: 3500000
depends: [Task-3]
touches: []
created: '2026-12-10T14:09+01:00'
statusdate: '2026-12-10T15:55+01:00'
touched: '2026-12-10T15:55+01:00'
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

**What to do:** `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 1`; `pnpm dev`; *Import* → *Ordner wählen…* →
`/tmp/mock-lumix` → tick the session → event `Test` → *Zielwurzel* `/tmp/zu-bearbeiten` → *Prüfen* → *Kopieren*.
Before deleting, note the card: `find /tmp/mock-lumix -type f | sort > /tmp/before.txt`. In the report's panel click
*Originale löschen* once and wait 7 s; then double-click it; then click it once, wait about a second, and click again.

**What is correct:**
- After the copy the import view stays on its report ("5 kopiert und geprüft", *Im Culler öffnen*); below it the panel
  says what is deleted and offers *Originale löschen (5 geprüft kopiert)*.
- One click turns it red: "Wirklich 5 Originale endgültig aus /tmp/mock-lumix löschen? Nochmal klicken"; after 6 s it
  falls back on its own. A double-click arms it but does not delete.
- The confirmed delete reports "5 Originale gelöscht · 0 behalten (schon da oder nicht kopiert)"; the button is gone,
  the card column says "Originale gelöscht — neu einlesen…", and *Prüfen*/*Kopieren* stay greyed out until the card is
  read again.
- `DCIM/105_PANA` no longer holds the 5 imported files; `diff <(find /tmp/mock-lumix -type f | sort) /tmp/before.txt`
  shows exactly those 5 lines and nothing under `PRIVATE/` or `.Trashes/`; the 5 copies in
  `/tmp/zu-bearbeiten/2026-09-27 - Test/DCIM` are intact and open in the culler via *Im Culler öffnen*.
- Optional, on a fresh mock: after the copy, append a byte to one copy in the target, then delete — that original
  stays and is listed "Größe weicht von der geprüften Kopie ab — nicht gelöscht".

**What would be wrong:** a deleted original without a verified copy, deletion after a single click or a double-click,
the armed button still armed after 6 s, anything else on the card removed, a copy changed by the delete.

## Needs input

## Work log

### 2026-12-10 — analysed: Task-3 is merged on origin/main; the delete is the operator's decision already

Task-3 (the verified copy) is on `origin/main` (348c8bf). Deleting originals is decided in `docs/nightvault-plan.md`
("Entscheidungen": originals are deleted once checked against the copy), so it is no open architecture question. No
area agent exists (`agents.mjs`: "no agent for: code"), so the session builds every part itself; no external reviewer
is configured (`external-review.mjs --list`: exit 3). The cut:

- `packages/types`: `ImportRunResult.runId`, `ImportDeleteResult` (deleted, kept, failed with reasons), IPC
  `DELETE_IMPORTED` and `ElectronAPI.deleteImported(runId)`, wired in preload and `ipc-handlers.ts`.
- `main/import.ts`: `executeImport` records the run's verified copies (`src`, `targetPath`, the size copied) in
  module state `lastRun`, cleared by the start of every run; `deleteImported(runId)` refuses any id but the last
  run's, takes the set once, re-checks source-not-in-target, and before each `unlink` checks that the copy exists and
  that original and copy still have the verified size; the `._` twin goes with the original. `already-there` entries
  are never deleted: `contentKey` matched them on size plus 64 kB only (CLAUDE.md's copy trap).
- `ImportView`: the report stays after every run — a clean run used to open the culler at once, which would have hidden
  the offer the first criterion asks for; *Im Culler öffnen* is one click from it. *Originale löschen* arms on the first
  click, deletes on the second, disarms after 6 s; the delete report names deleted, kept and not deleted with reasons;
  afterwards *Prüfen*/*Kopieren* stay locked until the card is read again, because the read is stale.

Technical call, recorded here: the check before each `unlink` is size, as the criterion and rename-by-date say, not a
re-hash of the copy — the copy was read back in full moments before, and a re-hash would read a whole event again.

### 2026-12-10 — built and green

`main/__tests__/import-delete.test.ts` on a fresh Lumix mock per test (sessions 1–3, three files each): copy sessions
1 and 2, append to one copy, remove another, give a third original a `._` twin → the two originals stay with their
reasons, every other original and the twin are gone, the card's tree is otherwise unchanged (session 3, `PRIVATE/`,
`.Trashes/`), the copies' MD5s are unchanged, a second call deletes nothing. A second run that finds session 1
already there deletes only session 2 and counts session 1 kept; the first run's id is refused. A refused run ends the
offer of the run before it. Mutation check: dropping the copy's size comparison turns the first test red.
`import-view.test.ts`: the report stays after a copy and opens the culler on request; the delete needs two clicks,
disarms after `DISARM_MS`, calls `deleteImported(7)` once, shows the report, is offered once, and locks *Prüfen*; a run
that copied nothing offers no delete. `pnpm format:check`, `lint`, `typecheck`, `test` (desktop 456, image-utils 503,
mock-card 15) green. Documents: CLAUDE.md (the Import paragraph and a new trap), `docs/nightvault-plan.md` (P2, P3),
README's shortcut line.

### 2026-12-10 — review round 1 of f6f88c6: reviewer and security, fixes

`reviewer` and `security` read f6f88c6 (no external reviewer configured). Neither found a path that deletes an original
without a verified copy. Fixed:

- security, medium — another card at the same mount point with a same-path, same-size file (RAW) passed the size check:
  the original's `mtimeMs` at copy time is recorded and must match exactly before the unlink.
- security, low; reviewer 8 — a crafted `EXECUTE_IMPORT` entry could name any file below its own `source` and have it
  copied, then deleted: only media the last `readCard` of that root found (`lastRead`) enter the verified set; the
  CLAUDE.md claim is corrected.
- reviewer 2 — any edit of the event or ticks after the copy dropped the report and with it the offer, for good: the
  offer is its own state (`DeleteOffer`), cleared only by a new read, a new copy, or the delete.
- reviewer 3 — event name and target root stayed editable during a delete: locked as during a copy.
- reviewer 4 — a double-click deleted: a second click within `MIN_CONFIRM_MS` (500 ms) of arming is ignored.
- reviewer 6 — "behalten" read as everything on the card: now "behalten (schon da oder nicht kopiert)", and the panel
  says that unselected, unsupported and `PRIVATE/` files stay.
- reviewer 7 — a folder source can be read as well as a card: the armed label names the source path.
- reviewer 8 — the stale-card banner showed after a refusal that deleted nothing: only after a delete or a failed call.
- reviewer 1 — rating a copy before deleting keeps its original (size changed): safe and reported; the panel asks to
  delete before rating.

Not needed: security, low (a parent folder swapped for a link between the check and the unlink) — needs a same-user
local process that could delete the file directly; cards are FAT/exFAT without links. Reviewer 5 (a plan step) — the
copy's checked plan is the plan; the delete set is a subset of it, as in rename-by-date.

Tests added: the swapped original (mtime changed, same size) stays; a crafted `PRIVATE/` entry is copied, never
deleted; a double-click does not delete; the offer survives an edit of the event name. format, lint, typecheck, test
(desktop 458) green.

### 2026-12-10 — review round 2 of 69c5a4f: two findings, fixed

`security` (round 2): the fixes hold; the read set still held media the import never copies (`PRIVATE/AVCHD` clips,
audio), so a crafted entry for one could be copied and deleted. `reviewer` (round 2): the read gate dropped the
sidecars the planner carries (a RAW's XMP, read as skipped), so they were copied but never deleted and counted as kept;
and a held Enter still confirmed after the first auto-repeat. Fixed: `lastRead` holds only media for a planned
destination; `fromTheRead` admits a companion by the planner's own rule (its photo is in the read, same folder, the
photo's stem plus a dot); a repeated Enter keydown is swallowed on the button. CLAUDE.md follows. Tests: a sidecar
goes with its photo; a crafted audio-take entry on the mixed mock is copied, never deleted (mutation: without the
destination filter it goes red); a repeated Enter keydown is default-prevented. format, lint, typecheck, test
(desktop 460) green.

### 2026-12-10 — review round 3 of 8550be6: clean; UAT written, flipped to uat

`reviewer` and `security` read `git diff 69c5a4f 8550be6`: both clean. The security agent notes, as no finding, that a
file of another kind the planner itself carries as a companion (a voice memo `P1010001.WAV` beside `P1010001.JPG`) is
deleted once its own copy is verified, as the planner's companion rule has it. The reviewer notes that holding Tab on
the armed button does not move focus, trivial. `## UAT` rewritten for the shipped behaviour.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| fe0af08b-f31d-4540-83b5-5a5cd30e59e9 | main | Task-4 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 73 | 156 | 0 | 239,331 | 14,218,842 | 73,370 | 0 | 0 | 0:10:21.042 | 0:12:51.199 | 2026-12-10 14:37:56 | 2026-12-10 14:55:36 |
| aa558e08c97609078 | reviewer | Review Task-4 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 27 | 58 | 143,421 | 0 | 2,565,961 | 34,682 | 0 | 0 | 0:05:46.406 | 0:05:58.672 | 2026-12-10 14:44:39 | 2026-12-10 14:54:40 |
| ab9b29529122136c2 | security | Security review Task-4 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 19 | 42 | 113,594 | 0 | 1,498,846 | 23,936 | 0 | 0 | 0:04:02.098 | 0:04:06.440 | 2026-12-10 14:44:46 | 2026-12-10 14:55:16 |
| **Total** |  |  |  |  |  |  |  | 119 | 256 | 257,015 | 239,331 | 18,283,649 | 131,988 | 0 | 0 | 0:20:09.546 | 0:22:56.311 | 2026-12-10 14:37:56 | 2026-12-10 14:55:36 |
