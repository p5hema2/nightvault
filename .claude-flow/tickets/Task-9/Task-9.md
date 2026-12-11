---
id: Task-9
title: 'Several events on one card: an event name per session, all copied in one run without reading the card again'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: M
estimate: 4000000
depends: [Task-6]
touches: [packages/image-utils/src/import.ts, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/components/ImportView.tsx, packages/types/src/ipc.ts]
created: '2026-12-11T10:19+01:00'
statusdate: '2026-12-11T22:59+01:00'
touched: '2026-12-11T23:00+01:00'
---

# Task-9 · Several events on one card: an event name per session, all copied in one run without reading the card again

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Today one import run takes ONE event name: the date comes from the earliest ticked session and everything ticked goes
into one event folder. A card that holds several events, because a backup was forgotten in between, takes one run per
event: tick a session, name it, check, copy, and again for the next. After *Originale löschen* the card is stale and
has to be read again before the next event.

Martin's Lumix card is write-protected, so nothing is deleted from it and events pile up: it holds four or five events
right now. He wants to name them all and copy them in one go (Martin, 2026-12-11).

## User Story

As Martin, I want to give every session on a card its own event name and copy all of them in one run, so that a card
holding several events is sorted in one pass without reading it again.

## Acceptance Criteria

- Every session in the list has its own event name. The Task-6 rules hold per session: an existing event within the
  gap is proposed, a typed name joins it, and the existing spellings are suggested. Only ticked sessions are imported.
- Sessions with the same event name (case and NFC aside, as in Task-6) go into ONE event folder, dated by the earliest
  of them unless the name joins an existing event; sessions with different names go into different event folders,
  each dated by its own sessions. Each session shows the event folder it goes to.
- *Prüfen* and *Kopieren* run once for all named, ticked sessions. The report says per event folder what was copied.
  *Originale löschen* covers every copy of that run, under Task-4's rules.
- Nothing in between needs the card to be read again.

## Demarcation

Touches: the session list and its name fields, the plan across several event folders, one check and one copy over
all of them, the report. Not touched: splitting a session or sorting by act (Martin: later, in the culler), how files
are classified and named (Task-2, Task-5), the copy's MD5 check (Task-3), the delete's rules (Task-4), the
video-camera import (Task-7), and G:.

## Developer Notice

**Model:** Task-6's `proposeEvent`, `sameEventName` and `suggestEventNames` per session instead of per run. The planner
runs per target event folder. Main still refuses any target outside the planned destinations, so every event folder of
the run is part of what main is told it may write, and `lastRun` holds the copies of all of them.

## UAT

**What to do:**

1. `pnpm mock-card lumix-s5d /tmp/mock-lumix --sessions 8`. Set the *Zielwurzel* to an empty folder.
2. *Import* → *Ordner wählen…* `/tmp/mock-lumix`. Name three sessions of three different dates `Eins`, `Zwei` and
   `Eins`, and tick them.
3. *Prüfen* → *Kopieren*, once.
4. Without reading again, tick a fourth session, name it `Vier`, *Prüfen* → *Kopieren*.
5. (Option B, the answer of 2026-12-11.) Untick everything, tick a session later than both `Eins` sessions and not yet named (the card's last, say),
   and name it `eins`.

**What is correct:**

1. —
2. The first and third session show `…/<date of the first> - Eins/DCIM`, the second `…/<its date> - Zwei/DCIM`.
3. One report. The root holds two event folders: `Eins` with the photos of both its sessions, `Zwei` with its own.
4. A third folder `<its date> - Vier`; the first three sessions are *schon da* if ticked again.
5. It lies outside the gap of the `Eins` folder (which spans its two sessions), so it shows a new folder
   `…/<its date> - eins/DCIM`.

**What would be wrong:** a run per event, a re-read required, a third folder for the second `Eins`, a folder dated
by another event's session, or the fifth session filed into the existing `Eins` folder.

## Needs input

**The question:** When the root already holds a folder of a session's event name, and the session lies outside that
folder's session gap, does the session go into that folder, or into a new folder of its own date?

Why it is open: the planner cannot tell the two cases apart, and three review rounds each picked a different side
(work log). Both look like "a folder of the name exists, the session is outside its gap":

- the rest of a copy that stopped part-way (a pulled card): the new folder spans only what was copied;
- a new night of a recurring name: `2026-10-03 - Überschall` was imported last month, the write-protected Lumix card
  still holds that night, and now also the one of 10-17.

**Option A — into the existing folder of the name (the nearest one; what the branch builds now, 0c744fe):** a copy
stopped part-way goes on in the folder it began. But ticking the old 10-03 night (it copies nothing, "schon da") sends
the new 10-17 night into `2026-10-03 - Überschall` without a word, and that folder's span then reaches 10-17, so later
imports of that night join it too. The session's "Zur selben Zeit" hint is hidden there, because it sits in an existing
folder.

**Option B — into a new folder of its own date, each session joining only by its own gap (round 2's rule, 756f276):**
two nights of a recurring name each get their own folder whatever else is ticked. Sessions of one name that join
nothing still share one new folder, dated by the earliest (the UAT's `Eins`/`Zwei`/`Eins`). But a copy of such a
shared folder that stopped before its later session plans that session into a second folder on the next run; the run's
report shows the stop, and renaming the session's event or ticking it in a new run sorts it.

**My recommendation:** B. A stopped copy is rare and announced (the report says so in red), and its fix is a folder the
user can see; A misfiles a whole night silently into another night's folder and widens that folder for every later
card. B is what the acceptance criterion "The Task-6 rules hold per session … a typed name joins it" reads as, too.

**Answered by the operator, 2026-12-11:** "B: eigener neuer Ordner (Empfohlen)" — a session outside the gap of every
existing folder of its event name goes into a new folder of its own date (Option B). Given with it: in the new import
screen (the import-screen design, filed as its own ticket) the operator drags sessions onto events himself, and that
always holds; this question concerns only a name typed in a session's field.

## Work log

### 2026-12-11 — analysed: Task-6, Task-4 and Task-3 are at `uat` on origin/main; no design files, the view follows its own pattern

No question open. One area (`paths.areas` unset), so the session builds every part itself. Technical calls, by the
architecture goal: the run contract becomes `ImportRunRequest.events` (one entry per event folder) rather than N
calls, because `lastRun` must hold the copies of every folder for one delete; `PLAN_IMPORT` stays per folder, as the
Developer Notice says. A ticked session without a usable name is left out of the run and the plan header says so,
rather than silently dropped. A session's name is kept by its first file, so a new gap does not move it to other
photos. Files without a date go with the first event folder of the run, listed and never copied, as before.

### 2026-12-11 — built: per-session names, one run over every event folder, report per folder; all checks green

- `image-utils`: `eventGroups` — ticked sessions grouped by name (`sameEventName`), Task-6's join and on-disk
  spelling per group; 5 tests.
- `types`: `ImportRunEvent`, `ImportRunRequest.events`, `ImportCopyResult.eventFolder`.
- `main`: the preflight runs over every event folder (name, targets inside each folder's own destinations,
  containment, probes per distinct anchor, MAX_PATH, counters, free space against the fullest drive); `executeImport`
  copies all of them in one run, `lastRun.eventFolders`, and the delete refuses if the source lies in any of them.
  New tests: two folders in one run copied and deleted; one bad folder refuses the whole run.
- `renderer`: `SessionRow` with its name field, its proposal, the spellings (focused row only) and its target;
  the right column lists the event folders; the plan is a section per folder; one check, one copy; the report has a
  line per folder with *Im Culler öffnen*. The groups are kept by the value of folder plus files, so a name typed in
  an unticked session neither plans again nor drops the report. 5 new view tests, the 14 existing ones adapted.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`: green (image-utils 557, desktop
  481, mock-card 15).
- Docs: CLAUDE.md's Import paragraph, `docs/nightvault-plan.md` P3.

### 2026-12-11 — reviewed 915d24f: security 1 finding, reviewer 4; all fixed in round 1

- Security (confirmed, new in this slice): an entry with an empty `targetPath` passed "Ziele im Event-Ordner",
  because the check kept the path string and `''` is falsy; main then ran `mkdir` on the entry's `targetFolder`,
  the card included. Fixed: the check keeps the entry. Test: refused, and nothing made on the card.
- Reviewer 1: two sessions that each joined a different existing folder of one name (a recurring `Überschall`)
  were merged into the nearest. Decided by the ticket's own words, "The Task-6 rules hold per session … a typed
  name joins it": a session joins the existing event within its OWN gap; the sessions of a name that join nothing
  share one new folder, dated by the earliest. This keeps both criteria and the UAT (`Eins`, `Zwei`, `Eins` with
  no existing folder: one `Eins`). Three tests in image-utils.
- Reviewer 2 and 3: two view assertions could not fail (session 1 unnamed; a gap that did not re-cut). Rewritten
  to name session 1 alike and to check its own target, and to re-cut with a 30 min gap.
- Reviewer 4: a keystroke in one ticked name planned every folder again. Each folder's plan is now cached by its
  folder and files until a copy or a read; test: only the changed folder is planned again.

### 2026-12-11 — reviewed 756f276: security 1 (pre-existing), reviewer 3; fixed in round 2

- Security: a `targetFolder` with `..` that climbs back into the event's DCIM passed the check (it compares resolved
  paths) while `mkdir` got the raw string and left an empty folder on the card; older than this ticket. Fixed: main
  creates and copies by the resolved paths it checked. Test: copied, nothing made on the way.
- Reviewer 1 and 2: the per-session join of round 1 went further than the finding. It split a name whenever one
  session joined a folder and another joined none, so a copy stopped part-way would plan the rest of a name into a
  third folder (and drop the run's report), against "same name, ONE folder". Narrowed: a name stays one folder,
  joined as Task-6 did (any of its sessions within a folder's gap); only when its sessions join DIFFERENT existing
  folders, the recurring `Überschall` of round 1, does each go to its own, and those joining none share one new
  folder. The Task-6 view test is back to its own meaning: session 1, named alike, goes with session 2 into Test.
- Reviewer 3: `docs/nightvault-plan.md` now names the exception; CLAUDE.md says why a name stays whole.

### 2026-12-11 — reviewed adcf874: security 1 (+2 informational), reviewer 4; fixed in round 3

- Security 1 and reviewer 4: `verified` recorded the raw `targetPath` while the copy went to the resolved one, so
  through a link in DCIM the delete looked at another file of the same size. Fixed: the run records, and the
  already-there re-check stats, the resolved path. Test (POSIX): the copy culled, the decoy at the link's parent
  left, the original stays — fails without the fix.
- Security 2 and 3 (informational, older than this ticket): an already-there entry's `stat` and a `src` through a
  link on the card read, never write or delete (`READ_FILE` already reads any path; `fromTheRead` keeps the delete
  to the read's own paths). Not needed.
- Reviewer 1 and 2: round 2's exception still made a new folder for a name's unjoined sessions, so a stopped copy
  could split again and a tick could move a placed session. Rule now: a name that joins nothing is one new folder
  dated by its earliest session; a name that joins keeps every session in an existing folder — the one it joins,
  else the nearest its name joined. No new folder beside a joined one, and a joined session never moves.
- Reviewer 3: with sessions added in time order the merge's sort is gone; folders are keyed by path.

### 2026-12-11 — reviewed 0c744fe: security clean; reviewer 3, all from one open domain question — parked at needs-input

- Security: the link-in-DCIM delete case closed (PoC re-run: the original stays); nothing new.
- Reviewer 1: under round 3's rule a session that joins nothing goes to the nearest folder of its name, so ticking an
  already imported night of a recurring name moves a new night into the old night's folder. Reviewer 2: CLAUDE.md
  and the plan overstate what round 3 gives. Reviewer 3: such a session's "Zur selben Zeit" hint is hidden. All three
  hang on one question rounds 1 to 3 answered three ways: does a session outside every folder of its name continue
  that folder (a stopped copy) or start its own (a new night)? Three rounds are used up (12-fix.md), so it goes to
  `## Needs input`. The code stays on the branch at 0c744fe (Option A); Option B is round 2's rule at 756f276. Either
  answer is a few lines in `eventGroups` plus its tests and the two documents.
- Everything else of the ticket is reviewed clean: one run over several event folders in main (preflight per folder,
  one `lastRun`, the delete over all of them), the per-session name fields, the report per folder, the plan cache.

### 2026-12-11 — questions answered

- Option B: a session outside the gap of every existing folder of its name goes into a new folder of its own date;
  each session joins only by its own gap, and sessions of one name that join nothing share one new folder, dated by
  the earliest (round 2's rule, 756f276). No change of scope: the branch moves from 0c744fe's rule to B in
  `eventGroups`, its tests and the two documents.
- Context the operator gave: in the new import screen he drags sessions onto events himself, which always holds; the
  question concerns only a typed name.

### 2026-12-11 — built Option B: per-session join in `eventGroups`; the report kept across a re-cut; all checks green

- `eventGroups` back to round 2's rule (756f276): each session joins the existing folder of its name within its OWN
  gap; the sessions of a name that join nothing share one new folder, dated by the earliest. Its two tests back to
  that meaning (a session outside the gap is not pulled into the folder; two `Überschall` nights each their own).
- Found on the way: the run's report went with any change of the groups, so the very case the answer accepts — a copy
  stopped before a name's later session, whose relist then plans that session into a folder of its own date — dropped
  the report that says the copy stopped. The report now goes with an edit of the run's inputs (root, ticked sessions
  and their names), not with a re-cut by the relist. View test: fails without the fix. The Task-6 view test is back
  to "session 1 joins nothing of that name, so it gets its own folder and keeps the Gig proposal".
- Kept from round 3: main creates, copies and records by the resolved paths (link in DCIM, `..` in a target).
- CLAUDE.md and `docs/nightvault-plan.md` name the rule and the operator's choice.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`: green (image-utils 559, desktop
  484, mock-card 15).

### 2026-12-11 — reviewed 1b98c91: security clean; reviewer 3 low, fixed in round 1

- Reviewer 1: a name's unjoined sessions take a folder of the earliest's date and name already on disk (Task-6's
  spelling rule: by its path it IS that folder, a new one cannot be made beside it), and that hid the session's
  "Zur selben Zeit" hint, the one sign of a misnamed session. Fixed: the hint is hidden only when it names the
  session's own folder. View test (fails without the fix). The placement itself stays: not needed.
- Reviewer 2: CLAUDE.md said "within the gap of a ticked session" and promised "one new folder". Now "of THAT
  session", and the folder of that date and name on disk is named.
- Reviewer 3: `add` merged by date plus `sameEventName`, so an NFC and an NFD folder of one name and date (NTFS keeps
  both) became one group. Fixed: merged by folder path. Test (fails without the fix).
- Checks green (image-utils 560, desktop 485, mock-card 15).

### 2026-12-11 — reviewed a47180b: security clean; reviewer 1 low (the plan's wording), fixed; UAT written

- Reviewer: `docs/nightvault-plan.md` still promised a new folder where the root already has that date and name.
  Reworded, docs only. Everything else of the round reviewed clean; no external reviewer is configured.
- `## UAT` gains step 5 for Option B; no screenshot (`paths.ui` unset, TESTING.md). Flipped to `uat`.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 01401f5f-137e-43a6-a31d-33d07c7f5048 | main | Task-9 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 94 | 202 | 0 | 325,843 | 21,973,011 | 93,199 | 0 | 0 | 0:13:20.471 | 0:18:36.386 | 2026-12-11 11:12:00 | 2026-12-11 11:39:58 |
| af01839638e9b0059 | reviewer | Review Task-9 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 21 | 42 | 127,736 | 0 | 1,838,697 | 21,639 | 0 | 0 | 0:03:31.877 | 0:03:37.228 | 2026-12-11 11:21:04 | 2026-12-11 11:24:26 |
| a79e0b226dbd6c91a | security | Security review Task-9 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 16 | 32 | 88,342 | 0 | 1,136,118 | 13,863 | 0 | 0 | 0:02:09.004 | 0:02:15.023 | 2026-12-11 11:21:10 | 2026-12-11 11:23:13 |
| a0108e1fac93890be | reviewer | Re-review Task-9 round 1 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 13 | 26 | 80,293 | 0 | 847,024 | 16,529 | 0 | 0 | 0:02:49.024 | 0:02:52.183 | 2026-12-11 11:27:04 | 2026-12-11 11:29:43 |
| adae2a600590221f2 | security | Security re-review Task-9 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 14 | 28 | 78,260 | 0 | 876,461 | 15,923 | 0 | 0 | 0:02:27.857 | 0:02:35.227 | 2026-12-11 11:27:08 | 2026-12-11 11:29:32 |
| af34bf47c3a784ed4 | reviewer | Re-review Task-9 round 2 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 19 | 38 | 87,493 | 0 | 1,387,257 | 16,870 | 0 | 0 | 0:02:40.882 | 0:02:50.424 | 2026-12-11 11:31:37 | 2026-12-11 11:34:16 |
| a8c0211fb83668a4d | security | Security re-check round 2 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 9 | 18 | 73,353 | 0 | 503,756 | 10,717 | 0 | 0 | 0:01:39.831 | 0:01:43.483 | 2026-12-11 11:31:42 | 2026-12-11 11:33:14 |
| a18d4f50fd64a3262 | reviewer | Final review Task-9 round 3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 20 | 75,644 | 0 | 569,473 | 11,286 | 0 | 0 | 0:01:50.798 | 0:01:53.279 | 2026-12-11 11:36:05 | 2026-12-11 11:37:47 |
| a0d9114de0d75f9bc | security | Security check round 3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 6 | 12 | 55,232 | 0 | 272,510 | 3,065 | 0 | 0 | 0:00:27.524 | 0:00:32.618 | 2026-12-11 11:36:11 | 2026-12-11 11:36:38 |
| 6cf22785-86d0-403e-9294-edd59f24ae0b | main | Task-9 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 45 | 98 | 0 | 180,871 | 6,429,053 | 25,541 | 0 | 0 | 0:05:08.813 | 0:07:13.709 | 2026-12-11 21:49:17 | 2026-12-11 21:59:56 |
| a64bff153591ccde1 | reviewer | Review Task-9 Option B slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 16 | 34 | 103,140 | 0 | 1,177,427 | 19,561 | 0 | 0 | 0:03:43.990 | 0:03:48.005 | 2026-12-11 21:53:22 | 2026-12-11 21:59:25 |
| a4deaeb8a7a48a6ed | security | Security review Task-9 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 10 | 22 | 72,003 | 0 | 559,155 | 8,000 | 0 | 0 | 0:01:35.252 | 0:01:37.708 | 2026-12-11 21:53:27 | 2026-12-11 21:59:12 |
| **Total** |  |  |  |  |  |  |  | 273 | 572 | 841,496 | 506,714 | 37,569,942 | 256,193 | 0 | 0 | 0:41:25.323 | 0:49:35.273 | 2026-12-11 11:12:00 | 2026-12-11 21:59:56 |
