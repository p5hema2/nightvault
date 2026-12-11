# Recorded cards

The structure and metadata of Martin's real memory cards and recordings, recorded on 2026-12-10 and 2026-12-11 with
ExifTool 13.59, so that mock cards can be built that look exactly like them. Every import ticket is tested and accepted against mock cards built
from these files (`.claude-flow/rules/project/PLANNING.md`).

| File | Card | Files |
| --- | --- | --- |
| `lumix-s5d.json` | Panasonic LUMIX DC-S5D, SD card (`F:`) | 7515: 7382 in `DCIM`, 39 in `PRIVATE`, 94 in `.Trashes` |
| `tascam-x8.json` | TASCAM Portacapture X8, SD card (`H:`) | 40: 13 takes × (`_MIX.wav`, `_3-4.wav`, `.bin`) + `dr-1.sys` |
| `dji-pocket3.json` | DJI Osmo Pocket 3, from an event folder (Task-10) | 5 MP4 in `DCIM/DJI_001` |
| `dji-osmo360.json` | DJI Osmo 360, from an event folder (Task-10) | 32: 16 × (`.OSV`, `.LRF`) in `DCIM/CAM_001` |
| `gopro-hero11.json` | GoPro HERO11 Black, from an archive folder (Task-10) | 28: 4 JPG, 8 × (`.MP4`, `.THM`, `.LRV`) in `DCIM/100GOPRO` |

The three video cameras were recorded from copies on the disk, not from a card: their folder on a card is not
recorded, and they are laid out as `DCIM/<camera folder>/`, as the Lumix has it. The GoPro's copies have no `.THM`
and `.LRV`; those rows are added after GoPro's naming (`GX010187.THM`, `GL010187.LRV` beside `GX010187.MP4`), with
made-up sizes.

## Format

One JSON object per card: `card`, `description`, `recorded`, `root` (where it was mounted), `dirs` (every folder,
empty ones included), `columns` and `files`. `files` holds one row per file in the order of `columns`: `path`
(relative, `/`), `size` (bytes, real), `mtime` (local time of the file system) and the tags ExifTool read. A row ends
early where the remaining tags are absent; `null` means absent. Tags read: the capture-time ladder
(`SubSecDateTimeOriginal` … `MediaCreateDate`), `OffsetTimeOriginal`, `MIMEType`, `Make`, `Model`, `ImageSize`,
`Duration` (s), `VideoFrameRate`, and for BWF audio `Originator`, `TimeReference`, `SampleRate`, `NumChannels`,
`BitsPerSample`, and for the video cameras `Encoder`. GPS was not read. **Serial numbers are made up**, never a
device's own: a card's top-level `serial` (`MOCKS5D0001`, …) is what every mock medium of that card carries where its
device keeps one. The X8 has none, as the recorder writes none.

A mock card keeps every path, folder, timestamp, mtime and tag, and shrinks the content: a tiny JPEG or MP4 carrying
the same tags, a short WAV with the same `bext` chunk. A test that needs the real sizes (free space, progress) reads
`size` from here.

## Building a mock card

```sh
pnpm mock-card <lumix-s5d|tascam-x8|dji-pocket3|dji-osmo360|gopro-hero11> <dir> [--sessions n,…] [--limit n] [--mixed] [--with card,…]
```

Writes every folder of `dirs` and every chosen file of `files` into `<dir>`, which must be absent or empty (a
mock never writes over anything), each file with its recorded `mtime` as local time. The builder is
`packages/mock-card`; its test builds a small mock of each card and reads every tag back equal to the
recorded row, with ExifTool and, for the JPEGs, exifr.

- `--sessions 1,4`: only these sessions — a gap of more than 90 minutes between two captures starts the next,
  numbered from 1 in time order (the Lumix has ten, the X8 two).
- `--limit n`: at most `n` files per session, the earliest first, in whole takes: an X8 take is its `_MIX.wav`,
  `_3-4.wav` and `.bin` and is never split (`--limit 2` writes none of it), a Lumix photo or video is a take of one.
- `--mixed`: the X8's `SOUND/` and the Lumix's `DCIM/` on one card, whichever card is named; sessions are then
  cut over both, so the Lumix's 2026-11-14 and 2026-11-29 sessions take in the X8's sets.
- `--with dji-pocket3,gopro-hero11`: these cards' `DCIM/` and `SOUND/` on one card with the named card's, as
  `--mixed` does for the X8 and the Lumix — a card of every device for the acceptance of the folders per device.
- Sessions are cut over the media; a file of a take (the X8's `.bin`) goes with it, and every other non-media
  file (`PRIVATE/`, `.Trashes/`, `dr-1.sys`) is always written, as part of the card.

What a mock file holds, and why:

| Kind | Content | Size |
| --- | --- | --- |
| JPEG | a mid-grey baseline JPEG at the recorded pixel size (ExifTool's `ImageSize` is the frame's), EXIF with `Make`, `Model`, `SerialNumber`, the dates, `SubSecTime*`, `OffsetTime*` | ~94 kB at 6000×4000 |
| MP4 (`.OSV`, `.LRF` too) | `mvhd`/`tkhd`/`mdhd` with `Duration`, `ImageSize`, `MediaCreateDate` (UTC), the frame rate, and the device's own `udta`: the Lumix's EXIF block in `PANA`, the GoPro's `GPMF` with model and `CASN` serial, DJI's `meta/ilst` with the `Encoder`, and for DJI its serial record at the start of `mdat`; **no frames** — there is no encoder here, so it does not play | 2 kB |
| WAV | `fmt `, the `bext` chunk, a tenth of a second of silence; the `data` chunk **declares** the recorded length, because ExifTool's `Duration` is that length ÷ bytes per second and the X8's start date needs it | 30 kB |
| anything else | one line of filler | bytes |

Every file also carries a note with its card and path (a JPEG comment, an MP4 `free` box, a WAV `JUNK` chunk,
the filler line), so no two mock files have the same bytes — the two tracks of one X8 take have identical tags.
The full Lumix mock is ~660 MB and takes seconds.

## What the cards show

### Lumix DC-S5D

- `DCIM/105_PANA` … `DCIM/113_PANA`, at most 1000 files per folder, names `P1FFNNNN.JPG` / `.MP4` (`FF` the folder
  number's last two digits). No RAW on this card. Folder numbers are not continuous by date: a counter reset or a
  new folder can start mid-event.
- Photos carry `SubSecDateTimeOriginal` with milliseconds and `OffsetTimeOriginal` (`+01:00` / `+02:00`).
- **MP4s carry EXIF too**: `SubSecDateTimeOriginal` in local time, while QuickTime `MediaCreateDate` is **UTC** (two
  hours earlier in summer time). The ladder's order (EXIF first) gives the right local time.
- `PRIVATE/PANA_GRP/PAVC/LUMIX/` holds the camera's database (`CONTENTS.*`, `GROUPINF.*`, `FILEINFO.TBL`, `TEMP/*.CPC`
  `*.CPG`): not media, never imported, never deleted.
- `.Trashes/501/` is the macOS trash, with AppleDouble `._*` files and even a `.photo-culler-thumbs/` cache from an
  earlier cull on the card: never imported.
- The card holds **ten sessions** (90-minute gap) from 2026-09-27 to 2026-12-06, from 5 to 2915 files, several of
  them across midnight. Two of them overlap the X8's recordings (2026-11-14 evening, 2026-11-29 night).

### TASCAM Portacapture X8

- `SOUND/YYMMDD_NNNN_MIX.wav`, `SOUND/YYMMDD_NNNN_3-4.wav` and `SOUND/YYMMDD_NNNN.bin`: one take = three files, `NNNN` a
  running number, **not a time**. Empty folders `SOUNDPAD/`, `UTILITY/`; `dr-1.sys` at the root.
- 48 kHz, 24 bit, 2 channels per file; a take is split every ~1 GB = 1 hour (`Duration` 3599.9 s), so one set is
  several consecutive takes.
- **The start time is not `DateTimeOriginal`.** ExifTool's `DateTimeOriginal` (BWF origination date and time) is
  the **end** of the take, and so is the file's mtime. The ladder as it stands would name a WAV by its end.
- `TimeReference` (samples ÷ `SampleRate`) is the start to the sample, but counted from midnight of the day **the set
  began** and running on past 24 h across the set: take 0054 (file name `261115_…`) has 24:45:02.568, take 0069 has
  28:03:31.472 — a take is 3599.904 s, so each following one starts 0.096 s earlier on the clock. So the clock time
  is `TimeReference` modulo 24 h, and the date is that of `DateTimeOriginal − Duration`; neither the file name's date
  nor `TimeReference` alone gives the right start.
- Takes of one set: 0050–0056, 2026-11-14 20:45:02 to 2026-11-15 03:22:09; 0064–0069, 2026-11-28 23:03:31 to
  2026-11-29 04:45:05. Takes 0057–0063 are no longer on the card.

### DJI Osmo Pocket 3 and Osmo 360

- No `Make`, no `Model`: the device is named by `Encoder` (`DJI OsmoPocket3`, `Osmo 360`). ExifTool reads no serial;
  it sits in DJI's own protobuf record at the start of the file (`dvtm_*.proto`, field 5), in the `.LRF` as well.
- `CreateDate` and `MediaCreateDate` are **UTC**, and nothing in the file gives the zone: the import names a clip in
  the machine's local time. The Pocket 3's own file names were an hour ahead (its clock stuck at summer time).
- The Osmo 360 writes `.OSV` (an MP4 container) with a `.LRF` proxy of the same stem.

### GoPro HERO11 Black

- Photos `GOPRxxxx.JPG` with `Make` `GoPro`, `Model`, EXIF `SerialNumber` and a local `DateTimeOriginal`.
- Clips `GX01xxxx.MP4` with no `Make`: `Model` and `CameraSerialNumber` live in the `GPMF` atom; `CreateDate` is
  **UTC**. Beside each clip a thumbnail `GX01xxxx.THM` and a proxy `GL01xxxx.LRV` — the proxy's stem differs.
