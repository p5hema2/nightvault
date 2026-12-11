---
id: Task-10
title: 'Import sorted by type and device: Photo, Video and Audio, each with a folder per device named by model and serial number'
scope: [implementation]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: L
estimate: 10000000
depends: [Task-6, Task-9]
touches: [packages/image-utils/src/import.ts, packages/image-utils/src/media.ts, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/components/ImportView.tsx, packages/mock-card]
created: '2026-12-11T11:54+01:00'
statusdate: '2026-12-11T23:47+01:00'
touched: '2026-12-11T23:47+01:00'
---

# Task-10 · Import sorted by type and device: Photo, Video and Audio, each with a folder per device named by model and serial number

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Martin simplified the import's layout on 2026-12-11. The rule that sends a video to `DCIM` when a photo of the same
camera is on the card goes. The cut is by file type alone, and below it by the device that recorded the file:

```
<root>/YYYY-MM-DD - Event/
  Photo/Lumix S5D <serial>/
  Video/Lumix S5D <serial>/   Video/DJI Osmo Pocket 3 <serial>/   Video/DJI Osmo 360 <serial>/   Video/GoPro Hero 11 <serial>/
  Audio/Portacapture X8/      Audio/Zoom H6/
```

He knows where he placed which camera, so the device folders group the footage of one position for the edit. It
replaces Task-7: the video cameras are imported here, into `Video/<device>`.

What the files carry, checked by Martin against the devices on 2026-12-11:

| device | model in the file | serial in the file |
| --- | --- | --- |
| Lumix S5D (photos and videos) | `Make` Panasonic, `Model` DC-S5D | `SerialNumber` (EXIF) |
| GoPro HERO11 Black (photos and videos) | `Make` GoPro, `Model` HERO11 Black | `SerialNumber` / `CameraSerialNumber` |
| DJI Osmo Pocket 3 (`DJI_*.MP4`) | `Encoder` "DJI OsmoPocket3", no `Make`/`Model` | not read by ExifTool: 15 characters in DJI's own box near the start of the file (byte 554 in the files checked) |
| DJI Osmo 360 (`CAM_*.OSV` + `.LRF`) | `Encoder` "Osmo 360" | not read by ExifTool: 15 characters near the start of the `.LRF` (twice) |
| TASCAM Portacapture X8 | BWF `Originator` | none (`CodingHistory` names maker, model, firmware only) |
| Zoom H6 | BWF `Originator` "ZOOM Handy Recorder H6" | none |

Examples on disk: `D:\Aufnahmen\Zu Bearbeiten\2026-10-31 - Überschall` (Pocket 3), `G:\Meine Ablage\Aufnahmen\2026-10-31 -
Eskei83 Club Tour\CAM_001` (Osmo 360), `D:\Aufnahmen\2024-08-10 SMS` (GoPro), `D:\Aufnahmen\Zu Bearbeiten\2026-10-11 -
Blacklist` (Zoom H6).

## User Story

As Martin, I want every import sorted into Photo, Video and Audio, and below that into one folder per recording device,
so that I know in the edit which camera or recorder, and so which position, every file comes from.

## Acceptance Criteria

- A photo goes to `Photo/`, a video to `Video/`, audio to `Audio/`, by the file's type alone (the MIME type before the
  extension, as now). Nothing asks whether a video's camera also took a photo. `DCIM` is no longer created.
- Below each, a folder per device: its readable name and its serial number, `<name> <serial>`. The readable names for
  Martin's devices: `Lumix S5D`, `GoPro Hero 11`, `DJI Osmo Pocket 3`, `DJI Osmo 360`, `Portacapture X8`, `Zoom H6`. A
  device not in that list is named by what its file says (`Make` `Model`, or `Encoder`, or `Originator`). A device
  whose file carries no serial is named without one (X8, Zoom H6: Task-11). A file naming no device at all goes to
  `Unbekannt`.
- The serial of a DJI Pocket 3 and Osmo 360 is read from DJI's own box, which ExifTool does not decode, reading only
  the start of the file.
- A `.OSV` is a video (the Osmo 360's own footage), not a companion. The companions travel with their video into its
  device folder under the same base name: DJI `.LRF`, GoPro `.LRV` and `.THM`, the X8's `.bin`.
- DJI and GoPro capture times are checked against their files (local time or UTC) and the names are in local time
  (Task-7's criterion).
- Task-6's proposal reads an event's capture-time names in `Photo/`, `Video/`, `Audio/` and their device folders. A
  file already in its device folder is *schon da*, as now.
- The session list and the plan show the device of each file, so the target folders can be seen before the copy.

## Demarcation

Touches: the classification, the target folders, the DJI serial reader, `.OSV`, the event listing, the mock cards for
the video cameras. Not touched: how a file is named (Task-2, Task-5), the copy's check (Task-3), the delete's rules
(Task-4), several events per card (Task-9), old event folders with `DCIM/`, `DJI/` or `SOUND/` (not migrated), G:.

## Developer Notice

**Model:** `classifyCard` in `packages/image-utils/src/import.ts` (drop `photoCameras`), `ImportDestination`. The serial
numbers above are Martin's own; they do not go into `fixtures/` or a test: mocks carry made-up serials. The mock
builder gets cards for the Pocket 3, the Osmo 360 and the GoPro, built from the headers of the files on D: and G:;
their folder structure on a card is not recorded yet, so a mock uses `DCIM/<camera folder>/` as the Lumix does, and
the README says so. `CLAUDE.md`'s Import paragraph and the device-agnostic trap change with this.

## UAT

**What to do:**

1. Build a mock card of every device, from the repository root:
   `pnpm mock-card lumix-s5d <empty dir> --sessions 1,2,8,11 --with dji-pocket3,dji-osmo360,gopro-hero11,tascam-x8`
   (~3200 files: GoPro photos and clips with `.THM`/`.LRV`, the night of 2026-10-31 with the Lumix's photos and
   clips, the Pocket 3's clips and the Osmo 360's `.OSV` with their `.LRF`, the X8's set of 2026-11-14 with its
   `.bin`; every serial made up). Set the *Zielwurzel* to an empty folder.
2. `pnpm dev` → *Import* → *Ordner wählen…* that card. Look at the session list.
3. Tick every session, name each `Test` → look at the target and the plan → *Prüfen* → *Kopieren*.

**What is correct:**

1. —
2. Each session names its devices with their counts, e.g. `DJI Osmo 360 MOCKOSMO360001 16 · DJI Osmo Pocket 3
   MOCKPOCKET3001 5 · Lumix S5D MOCKS5D0001 …`. The `.LRF`, `.THM`, `.LRV` and `.bin` files are listed as
   *Begleitdatei von …*, no `.OSV` among them.
3. The target lists the device folders below the event folder, the plan each file's device folder. After the copy
   `…/2024-08-10 - Test/` (all of one name, dated by the earliest session) holds only `Photo/`, `Video/`, `Audio/`:
   - `Photo/Lumix S5D MOCKS5D0001/` and `Photo/GoPro Hero 11 MOCKGOPRO0001/` the photos;
   - `Video/Lumix S5D MOCKS5D0001/` the Lumix's clips, `Video/DJI Osmo Pocket 3 MOCKPOCKET3001/` the Pocket 3's,
     `Video/DJI Osmo 360 MOCKOSMO360001/` each `.osv` with its `.lrf` under one name, `Video/GoPro Hero 11
     MOCKGOPRO0001/` each `.mp4` with its `.thm` and `.lrv` under one name;
   - `Audio/Portacapture X8/` the takes with their `.bin`.
   The DJI and GoPro clips are named in local time: the Osmo 360's first clip `2026-10-31 20-05-13-000.osv`, the
   Pocket 3's `2026-10-31 21-25-25-000.mp4` (its own file name says 22:25, an hour ahead), a GoPro clip
   `2024-08-10 14-29-55-000.mp4` (on a machine in German time).

**What would be wrong:** a `DCIM/` folder, a Lumix video in `Photo/`, an `.OSV` listed as a companion, a companion in
another folder than its video, a DJI or GoPro clip named in UTC or in `Video/Unbekannt`, or a real serial number in the
repository.

## Needs input

## Work log

### 2026-12-11 — analysed: Task-6 and Task-9 are at `uat` on origin/main; Task-7 dropped into this ticket

No question open. The project has no code agent (`agents.mjs`: "no agent for: code"), so the session builds every
part itself. The headers of the files on D: and G: were read with ExifTool and by hand:

- DJI's record is a protobuf message (`dvtm_*.proto`, field 5 the serial, field 10 the model) near the start of
  `mdat`; the Osmo 360 writes it into the `.OSV` too, at the same offset as in the `.LRF`, so the serial is read from
  the video itself and the import never opens a proxy.
- DJI and GoPro clips write `CreateDate`/`MediaCreateDate` in UTC (checked against GoPro's own `CreationDate` with its
  zone, and against the Osmo 360's file names and mtimes). The Pocket 3's file names are an hour AHEAD of the local
  time, its clock stuck at summer time; the name follows the UTC tag in the machine's zone, not the camera's file name.
- A GoPro clip's proxy has another stem: `GL010187.LRV` beside `GX010187.MP4`.

Technical calls, by the architecture goal: the UTC to local conversion runs in the rename's shared `readCaptureTags`,
so an imported clip and one renamed in place are named alike; the GoPro proxy joins a clip only in a capture-time plan
(rename, import), a move keeps each name and finds it by stem as before; the mock builder gets `--with card,…` to put
every device on one card for the UAT.

### 2026-12-11 — built: Photo, Video, Audio, each with a folder per device; all checks green

- `types`: `ImportDestination` is `Photo | Video | Audio`; `CardFile.device` the device folder's name.
- `image-utils`: `classifyCard` by type alone (`photoCameras` gone); `deviceFolderName` with `KNOWN_DEVICES`, the
  serial and `Unbekannt`; `djiSerial`; `targetFolder`; `.osv` a video; `proxyStem` in the planner;
  `videoDatesToLocal`. Tests for each.
- `main`: `readCard` reads the DJI record of a DJI clip (first 64 kB); `listEvents` reads the device folders;
  `planImport` plans into them; the preflight accepts a target only in a device folder of a destination and checks
  containment at every destination and device folder; `fromTheRead` takes the GoPro proxy; `readCaptureTags` turns
  UTC video clocks local.
- `renderer`: the target lists each event's device folders with their counts, a session row its devices, the plan
  each file's device folder; the "nur gelistet" rows are gone, since every medium is copied.
- `mock-card`: cards `dji-pocket3`, `dji-osmo360`, `gopro-hero11` (made-up serials, `DCIM/<camera folder>/`), a
  made-up serial on the Lumix card, each device's own `udta` and DJI's record, `--with`.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`: green (image-utils 573, desktop
  489, mock-card 18). No real serial anywhere in the repository (checked by grep against the ones read).
- Docs: CLAUDE.md's Import paragraph and the import trap, `fixtures/cards/README.md`, `docs/nightvault-plan.md`.

### 2026-12-11 — reviewed 29d4ac7: security 1 finding, reviewer 7; fixed in round 1

No external reviewer is configured (`external-review.mjs --list`: exit 3), so two internal reviews.

- security, medium: a device folder could begin with a dot, so a crafted tag could name `.photo-culler-thumbs`,
  whose vacuum empties it after a delete of the originals. `folderText` strips a leading dot, `strayIn` refuses one.
- reviewer, high: the ladder read's `-fast2` (the Perl's) stops at the first `mdat`, and a real DJI or GoPro clip
  writes `mdat` before `moov`: no date, no device, no UTC fix on a real card, while the mocks (moov first) passed.
  The read passes `-fast` now (measured: 0.75 s against 0.09 s on a 17 GB clip, a Lumix folder byte-identical), and
  the mocks lay out `mdat` first for these cameras, which failed the tests before the fix.
- reviewer: a JPEG naming no device beside its RAW that does takes its device (`pairedDevices`); the UTC rule is
  narrowed to the models checked (Pocket 3, Osmo 360, HERO11 Black); the plan table shows no folder for a file that
  stays on the card; the DJI records are read one at a time; CLAUDE.md and the reader's comment corrected.
- reviewer, answered "not needed": AVCHD clips are now copied and so offered for delete — the delete rule is
  unchanged (only what the run copied and verified), and copying every video is this ticket's criterion. A clip
  copied once to `Unbekannt` (ExifTool failed) and later with tags is copied again: the read warns about such files.
- Gate green: image-utils 574, desktop 489, mock-card 18.

### 2026-12-11 — reviewed 5ad3d29: security clean, reviewer 2; fixed in round 2

- reviewer, medium: the narrowed UTC rule missed the HERO11 Black Mini, whose clips in the archive show the same
  hour against GoPro's `CreationDate`; `videoClockIsUtc` takes `HERO11 Black( Mini)?`.
- reviewer, low: with `-fast` a clip with `mdat` first that the Perl named by its mtime (a Resolve render, a phone
  clip) is named by its QuickTime clock, not converted unless its model was checked. Kept, as ExifTool's default
  is: cameras exist that write local time there, and a guess either way is wrong for some. CLAUDE.md says so, and
  that a rename over such an archive folder is no longer a no-op (the preview shows it).
- Gate green: image-utils 574, desktop 489, mock-card 18.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| f04bec38-2b82-48f3-b148-78948fa88789 | main | Task-10 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 155 | 320 | 0 | 549,500 | 34,046,455 | 145,178 | 0 | 0 | 0:28:38.715 | 0:34:56.480 | 2026-12-11 22:04:16 | 2026-12-11 22:47:43 |
| aa8c8bb3564a2d83a | reviewer | Review Task-10 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 46 | 92 | 146,169 | 0 | 4,801,337 | 34,267 | 0 | 0 | 0:06:51.223 | 0:07:07.794 | 2026-12-11 22:29:35 | 2026-12-11 22:36:23 |
| a4da06bdcd2941af7 | security | Security review Task-10 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 21 | 42 | 116,039 | 0 | 1,789,173 | 15,511 | 0 | 0 | 0:03:08.981 | 0:03:14.794 | 2026-12-11 22:29:42 | 2026-12-11 22:32:40 |
| a2907d53331f3e045 | reviewer | Re-review Task-10 round 2 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 28 | 56 | 95,092 | 0 | 2,149,185 | 20,100 | 0 | 0 | 0:03:47.338 | 0:04:53.688 | 2026-12-11 22:40:33 | 2026-12-11 22:45:14 |
| ace0818774d6b4dbb | security | Security re-review Task-10 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 5 | 10 | 65,873 | 0 | 231,795 | 3,431 | 0 | 0 | 0:00:40.963 | 0:00:42.167 | 2026-12-11 22:40:40 | 2026-12-11 22:41:14 |
| ae5a4ef89b0a10f3c | reviewer | Re-review Task-10 round 3 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 4 | 8 | 57,331 | 0 | 157,723 | 1,978 | 0 | 0 | 0:00:26.681 | 0:00:27.495 | 2026-12-11 22:46:48 | 2026-12-11 22:47:10 |
| **Total** |  |  |  |  |  |  |  | 259 | 528 | 480,504 | 549,500 | 43,175,668 | 220,465 | 0 | 0 | 0:43:33.901 | 0:51:22.418 | 2026-12-11 22:04:16 | 2026-12-11 22:47:43 |
