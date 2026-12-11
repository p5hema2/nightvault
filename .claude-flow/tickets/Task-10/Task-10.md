---
id: Task-10
title: 'Import sorted by type and device: Photo, Video and Audio, each with a folder per device named by model and serial number'
scope: [implementation]
type: feature
status: todo
prio: P1
target_version:
milestone:
released_in:
effort: L
estimate: 10000000
depends: [Task-6, Task-9]
touches: [packages/image-utils/src/import.ts, packages/image-utils/src/media.ts, apps/desktop/src/main/import.ts, apps/desktop/src/renderer/src/components/ImportView.tsx, packages/mock-card]
created: '2026-12-11T11:54+01:00'
statusdate: '2026-12-11T11:54+01:00'
touched: '2026-12-11T12:10+01:00'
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

1. Build a mixed mock card: Lumix photos and videos, Pocket 3 clips, an Osmo 360 `.OSV` with its `.LRF`, GoPro clips
   with `.LRV`/`.THM`, X8 takes with `.bin`. Set the *Zielwurzel* to an empty folder.
2. *Import* → *Ordner wählen…* that card → tick its session → event `Test` → *Prüfen* → *Kopieren*.

**What is correct:**

1. —
2. `…/<date> - Test/` holds only `Photo/`, `Video/`, `Audio/`. `Photo/Lumix S5D <serial>/` holds the photos;
   `Video/` holds `Lumix S5D <serial>/`, `DJI Osmo Pocket 3 <serial>/`, `DJI Osmo 360 <serial>/` (the `.osv` and its
   `.lrf`), `GoPro Hero 11 <serial>/` (with `.lrv`, `.thm`); `Audio/Portacapture X8/` holds the takes with their `.bin`.

**What would be wrong:** a `DCIM/` folder, a Lumix video in `Photo/`, an `.OSV` listed as a companion, a companion in
another folder than its video, or a real serial number in the repository.

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._
