/**
 * Importing a card: which files a walk enters, where each file goes, the sessions, and the plan.
 *
 * **Device-agnostic** (`docs/nightvault-plan.md`, "Entscheidungen"): the import never decides what
 * a card IS. Cards are swapped between devices and one card can hold photos, a camera's videos, a
 * video camera's clips and a recorder's audio at once, so every file is judged by itself — its
 * type decides `Photo/`, `Video/` or `Audio/`, and the device it names (`Make`/`Model`, `Encoder`,
 * a BWF `Originator`, and a serial number) the folder below.
 *
 * Ported from `enumerate` and `build_sessions` in legacy/rename-by-date/lib/rename-by-date.pl;
 * the names come from the rename planner, so a file is named exactly as an in-place rename would.
 *
 * Pure: no fs, no exiftool. The reader in the main process walks and reads tags; this decides.
 */

import type {
  CardFile,
  CardSkip,
  ExistingEvent,
  ImportDestination,
  ImportPlanEntry,
  ImportStatus,
  RenamePlanEntry,
} from '@photo-culler/types';
import { IMAGE_EXTENSIONS, extensionOf, isAudioFile, isVideoFile } from './media';
import { nameFromTags, parseStamp, validateComponent } from './naming';
import {
  joinPath,
  planCaptureNames,
  proxyStem,
  splitTake,
  type PlanRenamesOptions,
} from './rename';

export type { CardFile, CardSkip, ExistingEvent, ImportDestination, ImportPlanEntry, ImportStatus };

/* ------------------------------------------------------------------ the walk -- */

/**
 * Photos, by extension: the culler's own stills plus RAW, HEIC and GIF, as legacy/rename-by-date's
 * `@EXT` (rename-by-date.pl:39) has them. A RAW-only card is a card of photos, and a camera shooting
 * RAW+JPEG has both files named alike, because `planWith` groups a folder's files by stem.
 */
export const PHOTO_EXTENSIONS: ReadonlySet<string> = new Set([
  ...IMAGE_EXTENSIONS,
  'heic',
  'heif',
  'gif',
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'raf',
  'orf',
  'rw2',
]);

/** A photo, a video or an audio file, by its extension alone. */
export function isCardMedia(name: string): boolean {
  return PHOTO_EXTENSIONS.has(extensionOf(name)) || isVideoFile(name) || isAudioFile(name);
}

/**
 * Folders a card walk never enters, by name, case-insensitively — besides every dot-folder, which
 * covers `.Trashes`, `.Spotlight-V100`, `.fseventsd` and the culler's own `.photo-culler-thumbs`.
 * These two are the drive's, not the card's. `PRIVATE` has a rule of its own below.
 */
const SKIPPED_DIRECTORIES = new Set(['system volume information', '$recycle.bin']);

/**
 * `PRIVATE` at a card's root is a camera's database (the Lumix keeps `PANA_GRP` there: `CONTENTS.*`,
 * `FILEINFO.TBL`), not media — except one folder in it: AVCHD cameras write their clips to
 * `PRIVATE/AVCHD/BDMV/STREAM/*.MTS`. The Perl skipped all of `PRIVATE` and those clips with it; the
 * plan says to stop doing that (`docs/nightvault-plan.md`, P1). So the walk enters `PRIVATE/AVCHD`
 * alone, and inside `PRIVATE` only media give an entry, never the clips' index files.
 *
 * At the root only: a folder somebody named `Private` deeper down, or picked with *Choose folder…*,
 * is an ordinary folder.
 */
const PRIVATE = 'private';
const PRIVATE_MEDIA = 'avchd';

const underPrivate = (segments: readonly string[]): boolean =>
  segments[0]?.toLowerCase() === PRIVATE;

/** Whether a walk enters a folder, given by its path below the card's root, as segments. */
export function entersDirectory(segments: readonly string[]): boolean {
  const name = segments[segments.length - 1] ?? '';
  if (name.startsWith('.') || SKIPPED_DIRECTORIES.has(name.toLowerCase())) return false;
  if (underPrivate(segments) && segments.length >= 2) {
    return segments[1]!.toLowerCase() === PRIVATE_MEDIA;
  }
  return true;
}

/**
 * Whether a file gives no entry at all: dotfiles (AppleDouble `._*`, `.DS_Store`, the culler's
 * `.photo-culler-results.json`), the results file's pre-1.2.0 name, and anything but media inside
 * `PRIVATE`. `dirSegments` is the file's folder below the card's root.
 */
export function isSkippedFile(name: string, dirSegments: readonly string[]): boolean {
  if (name.startsWith('.') || name.toLowerCase() === 'photo-culler-results.json') return true;
  return underPrivate(dirSegments) && !isCardMedia(name);
}

/* ------------------------------------------------------------ classification -- */

/** One file the walk found, with the tags the reader got from it. */
export interface CardRecord {
  path: string;
  folder: string;
  name: string;
  size: number;
  /**
   * The capture-time ladder plus, where the reader got them, `MIMEType` and what names the device:
   * `Make`, `Model`, `Encoder`, `Originator`, `SerialNumber`, `CameraSerialNumber`. Empty for a
   * file the reader did not open.
   */
  tags: Record<string, string>;
}

/**
 * What a file is. The MIME type wins where the reader gave one — ExifTool reads it from the file's
 * content, so an `.MP4` holding only audio is audio — and the extension decides otherwise.
 */
function mediaTypeOf(record: CardRecord): ImportDestination | null {
  const mime = (record.tags.MIMEType ?? '').toLowerCase();
  if (mime.startsWith('audio/')) return 'Audio';
  if (mime.startsWith('video/')) return 'Video';
  if (mime.startsWith('image/')) return 'Photo';
  if (PHOTO_EXTENSIONS.has(extensionOf(record.name))) return 'Photo';
  if (isVideoFile(record.name)) return 'Video';
  return isAudioFile(record.name) ? 'Audio' : null;
}

/* ------------------------------------------------------------------- devices -- */

/** The device folder of a file that names no device at all. */
export const UNKNOWN_DEVICE = 'Unbekannt';

/**
 * Martin's devices by what their files say, with the readable name each folder takes (Task-10,
 * checked against the devices on 2026-12-11). A DJI clip names itself in `Encoder` alone, a GoPro
 * clip in `Model` without `Make`, a recorder in its BWF `Originator`.
 */
const KNOWN_DEVICES: readonly { name: string; matches: (t: Record<string, string>) => boolean }[] =
  [
    { name: 'Lumix S5D', matches: (t) => /^DC-S5D$/i.test(t.Model ?? '') },
    { name: 'GoPro Hero 11', matches: (t) => /^HERO11 Black$/i.test(t.Model ?? '') },
    { name: 'DJI Osmo Pocket 3', matches: (t) => /^DJI OsmoPocket3$/i.test(t.Encoder ?? '') },
    { name: 'DJI Osmo 360', matches: (t) => /^Osmo 360$/i.test(t.Encoder ?? '') },
    { name: 'Portacapture X8', matches: (t) => /\bPortacapture X8$/i.test(t.Originator ?? '') },
    { name: 'Zoom H6', matches: (t) => /^ZOOM Handy Recorder H6$/i.test(t.Originator ?? '') },
  ];

/**
 * A tag's text as a folder name may hold it: no character Windows refuses in a name, no control
 * character, runs of space made one, no dot or space at either end. Empty when nothing is left.
 * A leading dot would hide the folder from the culler and could name its own `.photo-culler-thumbs`,
 * whose vacuum removes what it does not know.
 */
function folderText(value: string | undefined): string {
  return (value ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');
}

/**
 * The device folder a file goes to, below its `Photo/`, `Video/` or `Audio/`: the device's
 * readable name and its serial number, `<name> <serial>`, so two bodies of one model stay apart.
 *
 * - The name: Martin's devices by `KNOWN_DEVICES`; any other by what its file says — `Make Model`
 *   (the model alone where it already starts with the make), else `Encoder`, else `Originator`.
 * - The serial: `SerialNumber` (EXIF; the main process puts a DJI clip's there, read from DJI's
 *   own record), else `CameraSerialNumber` (a GoPro clip's GPMF). A recorder writes none, and its
 *   folder is its name alone.
 * - A file naming no device at all goes to `Unbekannt`, whatever serial it carries.
 */
export function deviceFolderName(tags: Readonly<Record<string, string>>): string {
  const known = KNOWN_DEVICES.find((d) => d.matches(trimmedTags(tags)));
  const make = folderText(tags.Make);
  const model = folderText(tags.Model);
  const camera =
    make && model.toLowerCase().startsWith(make.toLowerCase())
      ? model
      : [make, model].filter(Boolean).join(' ');
  const name = known?.name ?? (camera || folderText(tags.Encoder) || folderText(tags.Originator));
  if (!name) return UNKNOWN_DEVICE;
  const serial = folderText(tags.SerialNumber) || folderText(tags.CameraSerialNumber);
  const folder = serial ? `${name} ${serial}` : name;
  // A name Windows still refuses (`CON`, `NUL`, …) is no folder: such a file names no device.
  return validateComponent(folder) === null ? folder : UNKNOWN_DEVICE;
}

/**
 * A device folder's name without its serial number, for the device line of a box: `DJI Osmo
 * Pocket 3 <serial>` gives `DJI Osmo Pocket 3`. A serial is the last word when it is eight or more
 * letters and digits with a digit among them; a model name ends otherwise (`Lumix S5D`, `X8`).
 */
export function deviceLabel(folder: string): string {
  const cut = folder.lastIndexOf(' ');
  const last = folder.slice(cut + 1);
  // Eight characters at least: a serial is longer than a model word like `FC3582` or `HERO11`.
  return cut > 0 && /^[A-Za-z0-9]{8,}$/.test(last) && /\d/.test(last)
    ? folder.slice(0, cut)
    : folder;
}

function trimmedTags(tags: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, v.trim()]));
}

/**
 * How far into a DJI clip its record lies: at the start of `mdat`, behind `ftyp` and DJI's `free`
 * boxes — byte 512 in a Pocket 3 clip, byte 4096 in an Osmo 360 `.OSV` (and its `.LRF`). The main
 * process reads this much and no more; the clip itself is gigabytes.
 */
export const DJI_RECORD_BYTES = 64 * 1024;

/**
 * The serial number in a DJI clip's own record, which ExifTool does not decode; null when `head`,
 * the first `DJI_RECORD_BYTES` of the file, holds none.
 *
 * DJI writes a protobuf message at the start of `mdat` (Pocket 3, Osmo 360), named by its schema
 * as field 1 (`dvtm_PP-101.proto`, `dvtm_oq101.proto`): field 2 a version, field 3 another, field
 * 5 the serial number, field 6 the firmware, field 10 the model (`DJI OsmoPocket3`). The message
 * is found by that name and decoded field by field — not read at a fixed offset, which differs
 * between the models. A serial is letters and digits; anything else is no serial.
 */
export function djiSerial(head: Uint8Array): string | null {
  const marker = indexOfAscii(head, 'dvtm_');
  // The schema name is field 1 of the message: its tag (0x0a) and length precede the marker.
  if (marker < 2 || head[marker - 2] !== 0x0a) return null;
  let at = marker - 2;
  for (let fields = 0; fields < 32 && at < head.length; fields++) {
    const key = varint(head, at);
    if (!key) return null;
    at = key.next;
    const field = key.value >> 3;
    const wire = key.value & 7;
    if (wire === 0) {
      const value = varint(head, at);
      if (!value) return null;
      at = value.next;
    } else if (wire === 2) {
      const length = varint(head, at);
      if (!length || length.next + length.value > head.length) return null;
      const bytes = head.subarray(length.next, length.next + length.value);
      at = length.next + length.value;
      if (field === 5) {
        const text = String.fromCharCode(...bytes);
        return /^[A-Za-z0-9]{6,32}$/.test(text) ? text : null;
      }
    } else if (wire === 1 || wire === 5) {
      at += wire === 1 ? 8 : 4;
    } else {
      return null;
    }
  }
  return null;
}

function indexOfAscii(bytes: Uint8Array, text: string): number {
  outer: for (let i = 0; i + text.length <= bytes.length; i++) {
    for (let j = 0; j < text.length; j++) {
      if (bytes[i + j] !== text.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

/** A protobuf varint at `at`, or null where the bytes end first (or it runs past 2^35). */
function varint(bytes: Uint8Array, at: number): { value: number; next: number } | null {
  let value = 0;
  for (let shift = 0; shift < 35 && at < bytes.length; shift += 7) {
    const byte = bytes[at++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return { value, next: at };
  }
  return null;
}

/* ------------------------------------------------------------ classification -- */

/**
 * Sort every file of a card into `Photo`, `Video` or `Audio` by its type alone, and below that into
 * the folder of the device that recorded it (`deviceFolderName`); or say why it is not imported.
 * Nothing asks what else is on the card: a Lumix clip goes to `Video/` like any other.
 *
 * Anything that is no medium is not imported, with its reason. A file sharing a medium's stem (an
 * XMP, a `.THM`, a DJI `.LRF`, a GoPro clip's `GL…LRV`) is named as that file's companion; whether
 * it travels is the plan's to say.
 */
export function classifyCard(records: readonly CardRecord[]): {
  files: CardFile[];
  skipped: CardSkip[];
} {
  const typed = records.map((record) => ({ record, type: mediaTypeOf(record) }));

  // Stems of the media in each folder, longest first, for the companion reason. An audio file's
  // take stem too: the X8's `261114_0050.bin` belongs to `261114_0050_MIX.wav`.
  const stemsByFolder = new Map<string, { stem: string; name: string }[]>();
  for (const { record, type } of typed) {
    if (!type) continue;
    const dot = record.name.lastIndexOf('.');
    const stem = dot > 0 ? record.name.slice(0, dot) : record.name;
    const list = stemsByFolder.get(record.folder) ?? [];
    list.push({ stem, name: record.name });
    const take = type === 'Audio' ? splitTake(stem) : null;
    if (take) list.push({ stem: take.take, name: record.name });
    const proxy = type === 'Video' ? proxyStem(stem) : null;
    if (proxy) list.push({ stem: proxy, name: record.name });
    stemsByFolder.set(record.folder, list);
  }
  for (const list of stemsByFolder.values()) list.sort((a, b) => b.stem.length - a.stem.length);

  const files: CardFile[] = [];
  const skipped: CardSkip[] = [];
  for (const { record, type } of typed) {
    if (!type) {
      const owner = stemsByFolder
        .get(record.folder)
        ?.find((m) => record.name.startsWith(m.stem + '.'));
      skipped.push({
        path: record.path,
        reason: owner ? `Begleitdatei von ${owner.name}` : 'kein Foto, Video oder Audio',
      });
      continue;
    }

    const found = nameFromTags(record.tags);
    files.push({
      path: record.path,
      folder: record.folder,
      name: record.name,
      size: record.size,
      destination: type,
      device: deviceFolderName(record.tags),
      tags: record.tags,
      stamp: found?.stamp.name ?? null,
      tag: found?.tag ?? null,
      epoch: found?.stamp.epoch ?? null,
      ms: found?.stamp.ms ?? 0,
    });
  }
  return { files: pairedDevices(files), skipped };
}

/**
 * A file naming no device takes the device of a medium of its own folder, stem and type that names
 * one: a JPEG exifr could not read beside its RAW, which ExifTool did, would otherwise go to
 * `Unbekannt` and split the pair, and its sidecar with it, into two folders.
 */
function pairedDevices(files: CardFile[]): CardFile[] {
  const key = (f: CardFile): string => {
    const dot = f.name.lastIndexOf('.');
    return [f.folder, f.destination, (dot > 0 ? f.name.slice(0, dot) : f.name).toLowerCase()].join(
      '\0',
    );
  };
  const devices = new Map<string, string>();
  for (const f of files) if (f.device !== UNKNOWN_DEVICE) devices.set(key(f), f.device);
  return files.map((f) =>
    f.device === UNKNOWN_DEVICE && devices.has(key(f)) ? { ...f, device: devices.get(key(f))! } : f,
  );
}

/* ------------------------------------------------------------------ sessions -- */

export const DEFAULT_SESSION_GAP_MINUTES = 90;
export const MIN_SESSION_GAP_MINUTES = 1;
export const MAX_SESSION_GAP_MINUTES = 1440;

/**
 * The steps of the gap slider, 1 min to 24 h: fine where a night splits, coarse beyond, 90 min in
 * the middle (`docs/design/import/BRIEF-3.md`).
 */
export const GAP_STEPS: readonly number[] = [
  1, 2, 5, 10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300, 360, 480, 720, 1440,
];

/** The slider step nearest a gap: one saved before the slider may lie between two steps. */
export function gapStepIndex(minutes: number): number {
  let best = 0;
  GAP_STEPS.forEach((step, i) => {
    if (Math.abs(step - minutes) < Math.abs(GAP_STEPS[best]! - minutes)) best = i;
  });
  return best;
}

/** A gap the user typed, made whole and kept within 1–1440 minutes; nonsense gives the default. */
export function clampGapMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_SESSION_GAP_MINUTES;
  return Math.min(MAX_SESSION_GAP_MINUTES, Math.max(MIN_SESSION_GAP_MINUTES, Math.round(minutes)));
}

/** A run of captures with no gap longer than the session gap between two of them. */
export interface CardSession {
  /** 1-based, in time order. */
  index: number;
  /** In capture order. */
  files: CardFile[];
  /** Wall-clock seconds of the first and the last capture. */
  first: number;
  last: number;
  /** Capture-time stems of the first and the last file. */
  start: string;
  end: string;
  /** `YYYY-MM-DD` of the first capture: the date an event folder takes from it. */
  date: string;
  /** Under 10 files. */
  small: boolean;
  /** Under 5 files and more than 6 h from both neighbours. */
  isolated: boolean;
}

const SMALL_SESSION = 10;
const ISOLATED_SESSION = 5;
const ISOLATION_SECONDS = 6 * 3600;

/**
 * Split the dated files into sessions at every gap longer than `gapMinutes`.
 *
 * A gap, not a calendar day: a club night from 21:05 to 04:03 is one session, which a cut at
 * midnight would have torn in two. And nothing is ever dropped by its size — the gap rule itself
 * makes small sessions out of a real shooting day (day 2 of a festival came out 9/1/9/5 files), so
 * a small or isolated session is only marked. Files without a date are their own group.
 */
export function buildSessions(
  files: readonly CardFile[],
  gapMinutes: number,
): { sessions: CardSession[]; undated: CardFile[] } {
  const gap = clampGapMinutes(gapMinutes) * 60;
  const undated = files.filter((f) => f.epoch === null || f.stamp === null);
  const dated = files
    .filter((f) => f.epoch !== null && f.stamp !== null)
    .sort(
      (a, b) =>
        a.epoch! - b.epoch! || a.ms - b.ms || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );

  const runs: CardFile[][] = [];
  let last = 0;
  for (const file of dated) {
    if (runs.length === 0 || file.epoch! - last > gap) runs.push([]);
    runs[runs.length - 1]!.push(file);
    last = file.epoch!;
  }

  const sessions = runs.map((run, i): CardSession => {
    const head = run[0]!;
    const tail = run[run.length - 1]!;
    return {
      index: i + 1,
      files: run,
      first: head.epoch!,
      last: tail.epoch!,
      start: head.stamp!,
      end: tail.stamp!,
      date: head.stamp!.slice(0, 10),
      small: run.length < SMALL_SESSION,
      isolated: false,
    };
  });
  sessions.forEach((s, i) => {
    const before = i === 0 ? Infinity : s.first - sessions[i - 1]!.last;
    const after = i === sessions.length - 1 ? Infinity : sessions[i + 1]!.first - s.last;
    s.isolated = s.files.length < ISOLATED_SESSION && Math.min(before, after) > ISOLATION_SECONDS;
  });
  return { sessions, undated };
}

/** A file name without its extension. */
function stemOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * The take an audio file belongs to: `<take>_<track>` in one folder with the very same start, as
 * `findTakes` forms them. A file of no take is a take of its own.
 */
function takeKey(file: CardFile): string {
  const take = splitTake(stemOf(file.name))?.take ?? file.name;
  return `${file.folder}\0${take}\0${file.stamp ?? file.path}`;
}

/**
 * The files that are marked for deletion together (Task-16) share this key: the photos or the
 * videos of one folder and stem — a RAW beside its JPEG — and the tracks of one audio take. A JPEG
 * deleted while its RAW is copied, or one track of a take, would tear apart what the planner names
 * as one. A photo's voice memo is not part of it: the planner sends it to `Audio` on its own.
 */
export function markKey(file: CardFile): string {
  return file.destination === 'Audio'
    ? `A\0${takeKey(file)}`
    : `${file.destination}\0${file.folder}\0${stemOf(file.name)}`;
}

/** An audio take as the preview plays it: one row however many tracks it has. */
export interface PreviewTake {
  /** The take's start (`YYYY-MM-DD HH-MM-SS-fff`), the capture-time stem of its files. */
  start: string | null;
  /** Its length in seconds, from the tags the read gave; null when they gave none. */
  duration: number | null;
  /** The track that is played: `MIX`, else the first. */
  play: CardFile;
  /** Every track of the take, by name. */
  tracks: CardFile[];
}

/** What the preview of a session shows, each in capture order. */
export interface SessionPreview {
  photos: CardFile[];
  videos: CardFile[];
  takes: PreviewTake[];
}

/**
 * A session's files as its preview shows them: photos, videos and audio takes. The tracks of a
 * take — `<take>_<track>` in one folder with the very same start, as `findTakes` forms them — are
 * one take, played by its `MIX` track, else by its first. A file of no take is a take of its own.
 */
export function previewOf(files: readonly CardFile[]): SessionPreview {
  const photos: CardFile[] = [];
  const videos: CardFile[] = [];
  const takes = new Map<string, CardFile[]>();
  for (const file of files) {
    if (file.destination === 'Photo') photos.push(file);
    else if (file.destination === 'Video') videos.push(file);
    else {
      const key = takeKey(file);
      const tracks = takes.get(key);
      if (tracks) tracks.push(file);
      else takes.set(key, [file]);
    }
  }
  return {
    photos,
    videos,
    takes: [...takes.values()].map((group): PreviewTake => {
      const tracks = [...group].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const play =
        tracks.find((t) => splitTake(stemOf(t.name))?.track.toUpperCase() === 'MIX') ?? tracks[0]!;
      const duration = Number(play.tags.Duration);
      return {
        start: play.stamp,
        duration: Number.isFinite(duration) && duration > 0 ? duration : null,
        play,
        tracks,
      };
    }),
  };
}

/* --------------------------------------------------------------------- event -- */

/**
 * Why an event name cannot be a Windows folder name, or null when it can: no `< > : " | ? *`, no
 * trailing dot or space, no `CON`, `NUL`, … — the same check every generated name passes.
 */
export function eventNameProblem(name: string): string | null {
  return validateComponent(name);
}

/** `YYYY-MM-DD - Event`, the folder scheme Martin decided (`docs/nightvault-plan.md`). */
export function eventFolderName(date: string, event: string): string {
  return `${date} - ${event}`;
}

/** The event folder below the import root, with the separator the root already uses. */
export function eventFolderPath(root: string, date: string, event: string): string {
  return joinPath(root, eventFolderName(date, event));
}

/** The three subfolders of an event folder, in the order the view lists them. */
export const DESTINATIONS: readonly ImportDestination[] = ['Photo', 'Video', 'Audio'];

/** A destination inside an event folder: `<event>/Photo`. */
export function destinationFolder(eventFolder: string, destination: ImportDestination): string {
  return joinPath(eventFolder, destination);
}

/** Where a file goes inside an event folder: `<event>/<destination>/<device>`. */
export function targetFolder(
  eventFolder: string,
  file: Pick<CardFile, 'destination' | 'device'>,
): string {
  return joinPath(destinationFolder(eventFolder, file.destination), file.device);
}

/* ----------------------------------------------------------- existing events -- */

const EVENT_FOLDER = /^(\d{4})-(\d{2})-(\d{2}) - (.+)$/;

/** `YYYY-MM-DD - Event` -> its date and event name; null for any other folder name. */
export function parseEventFolderName(name: string): { date: string; event: string } | null {
  const m = EVENT_FOLDER.exec(name);
  if (!m || !parseStamp(`${m[1]}:${m[2]}:${m[3]} 00:00:00`)) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, event: m[4]! };
}

/**
 * Why `name` cannot be the new name of an existing event folder (Task-19), or null when it can: it
 * must still read as `YYYY-MM-DD - Event`, date included, or the folder drops out of its column,
 * and pass the same Windows checks as every generated name. Asked by the box's field and again in
 * main, which renames.
 */
export function eventFolderNameProblem(name: string): string | null {
  const problem = validateComponent(name);
  if (problem) return problem;
  return parseEventFolderName(name) ? null : 'muss „JJJJ-MM-TT - Event“ lauten';
}

/**
 * Two folder names that are one folder on NTFS, exFAT and APFS: case aside, and NFC, because
 * macOS hands out NFD names. Only for "is that name taken" — a change of case alone is still a
 * real rename.
 */
export function folderNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

/** The capture-time stem a generated name starts with, whatever follows it (`~hash`, a track). */
const NAME_STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})-(\d{2})-(\d{3})/;

/**
 * Wall-clock seconds of the earliest and the latest file named by capture time, or null when no
 * name is one. A name is read back through `parseStamp`, so its seconds are those of the
 * `CardFile.epoch` a session is cut by, and a file the rename left as it was counts for nothing.
 */
export function captureSpan(names: Iterable<string>): { first: number; last: number } | null {
  let span: { first: number; last: number } | null = null;
  for (const name of names) {
    const m = NAME_STAMP.exec(name);
    const epoch = m ? parseStamp(`${m[1]}:${m[2]}:${m[3]} ${m[4]}:${m[5]}:${m[6]}`)?.epoch : null;
    if (epoch == null) continue;
    if (!span) span = { first: epoch, last: epoch };
    else span = { first: Math.min(span.first, epoch), last: Math.max(span.last, epoch) };
  }
  return span;
}

/**
 * The existing event a second card's ticked sessions belong to: one whose files lie within the
 * session gap of a ticked session's, overlapping included — the gap rule that cuts the sessions,
 * applied across the two cards. Sessions of several devices at one event overlap in time
 * (`docs/nightvault-plan.md`, "Entscheidungen"), so the X8's night goes to the Lumix's folder.
 * The nearest wins; a folder without capture-time names has no span and is never proposed.
 */
export function proposeEvent(
  sessions: readonly CardSession[],
  events: readonly ExistingEvent[],
  gapMinutes: number,
): ExistingEvent | null {
  const gap = clampGapMinutes(gapMinutes) * 60;
  let best: ExistingEvent | null = null;
  let bestDistance = Infinity;
  for (const event of events) {
    if (event.first === null || event.last === null) continue;
    for (const session of sessions) {
      const distance = Math.max(0, session.first - event.last, event.first - session.last);
      if (distance <= gap && distance < bestDistance) {
        best = event;
        bestDistance = distance;
      }
    }
  }
  return best;
}

const SPELLED_OUT: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/**
 * The form a name is matched in: lower case, the German umlauts spelled out, accents stripped,
 * then `ae`, `oe`, `ue` folded to their vowel. `Überschall`, `Ueberschall` and `Uberschall` all
 * give `uberschall` — the spellings one event already has on disk. A word that merely holds such
 * a pair (`Queen`) folds too; it only widens a list of hints.
 */
function nameKey(name: string): string {
  return name
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => SPELLED_OUT[c]!)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/([aou])e/g, '$1');
}

/**
 * Whether two event names mean one event: equal once composed (NFC) and lower-cased. Not how any
 * one file system compares — NTFS ignores case but keeps NFC and NFD apart, exFAT on macOS hands
 * out decomposed names — so the caller takes the matched folder's own spelling for the path.
 */
export function sameEventName(a: string, b: string): boolean {
  return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
}

/** One event folder of a run: the ticked sessions that share its name. */
export interface EventGroup {
  /** The name as typed in its first session. */
  name: string;
  /** The folder's date: the joined event's own, or the earliest session's of a new folder. */
  date: string;
  /** The folder's event name: the spelling on disk where it joins or matches a folder, else `name`. */
  event: string;
  /** `<root>/YYYY-MM-DD - Event`. */
  folder: string;
  /** The folder is already under the root: the import only adds to it. */
  existing: boolean;
  /** In time order. */
  sessions: CardSession[];
}

/**
 * The event folders of a run: the ticked `sessions`, each by the name it was given; a session
 * without a usable name goes nowhere. `sessions` is in time order, and so are the groups, by their
 * earliest session.
 *
 * Task-6's rules, per SESSION: its name JOINS an existing event of that name that lies within the
 * session's own gap, and the session goes into that folder, under its date and spelling — which a
 * set begun after midnight does not share. Asked of each session alone, so ticking another one
 * cannot move it, and two nights of a recurring name (`Überschall`) each find their own folder.
 * The sessions of a name that join nothing share ONE new folder, dated by the earliest of them; a
 * folder of that date and name that joins nothing by time (no capture-time names, beyond the gap)
 * is still taken under its spelling on disk: NTFS keeps an NFC and an NFD name apart.
 */
export function eventGroups(
  sessions: readonly CardSession[],
  nameOf: (session: CardSession) => string,
  events: readonly ExistingEvent[],
  gapMinutes: number,
  root: string,
): EventGroup[] {
  const groups: EventGroup[] = [];
  const add = (name: string, date: string, event: string, session: CardSession): void => {
    // By path: NTFS keeps an NFC and an NFD folder of one name apart, and so does this.
    const group = groups.find((g) => g.folder === eventFolderPath(root, date, event));
    if (group) {
      group.sessions.push(session);
      return;
    }
    groups.push({
      name,
      date,
      event,
      folder: eventFolderPath(root, date, event),
      existing: events.some((e) => e.date === date && e.event === event),
      sessions: [session],
    });
  };

  const unjoined: { name: string; sessions: CardSession[] }[] = [];
  for (const session of sessions) {
    const name = nameOf(session);
    if (name === '' || eventNameProblem(name) !== null) continue;
    const joined = proposeEvent(
      [session],
      events.filter((e) => sameEventName(e.event, name)),
      gapMinutes,
    );
    if (joined) {
      add(name, joined.date, joined.event, session);
      continue;
    }
    const group = unjoined.find((g) => sameEventName(g.name, name));
    if (group) group.sessions.push(session);
    else unjoined.push({ name, sessions: [session] });
  }
  for (const { name, sessions: own } of unjoined) {
    const date = own[0]!.date;
    const event =
      events.find((e) => e.date === date && sameEventName(e.event, name))?.event ?? name;
    for (const session of own) add(name, date, event, session);
  }

  for (const g of groups) g.sessions.sort((a, b) => a.index - b.index);
  return groups.sort((a, b) => a.sessions[0]!.index - b.sessions[0]!.index);
}

/* ------------------------------------------------------------- assignments -- */

/** The files of one session that were given one target: what a drop moves, and an arrow shows. */
export interface SessionPart {
  /** The session it is cut from. */
  session: CardSession;
  /** The target every file of it was given, as the caller keys targets. */
  target: string;
  /** Its files as a session of their own: their first, last and date, the session's index. */
  part: CardSession;
}

/**
 * Cut each session into its parts by the target each file was given; a file without one is in no
 * part. Targets belong to files, not to sessions, so a new gap that cuts the sessions again keeps
 * every file where it was sent, and a session joined from two keeps both targets.
 */
export function splitByTarget(
  sessions: readonly CardSession[],
  targetOf: (file: CardFile) => string | null,
): SessionPart[] {
  const parts: SessionPart[] = [];
  for (const session of sessions) {
    const byTarget = new Map<string, CardFile[]>();
    for (const file of session.files) {
      const target = targetOf(file);
      if (target === null) continue;
      const files = byTarget.get(target) ?? [];
      files.push(file);
      byTarget.set(target, files);
    }
    for (const [target, files] of byTarget) {
      const whole = files.length === session.files.length;
      parts.push({ session, target, part: whole ? session : subSession(session, files) });
    }
  }
  return parts;
}

function subSession(session: CardSession, files: CardFile[]): CardSession {
  const head = files[0]!;
  const tail = files[files.length - 1]!;
  return {
    ...session,
    files,
    first: head.epoch!,
    last: tail.epoch!,
    start: head.stamp!,
    end: tail.stamp!,
    date: head.stamp!.slice(0, 10),
  };
}

/** Where a target sends its files: an existing event folder by its path, or a new event by name. */
export type TargetSpec = { folder: string } | { name: string };

/** One event folder of a run, with the parts and files it gets. */
export interface RunGroup extends EventGroup {
  parts: SessionPart[];
  /** In time order. */
  files: CardFile[];
}

/**
 * The event folders of a run, from the parts the user sent somewhere, in the order of their
 * earliest part.
 *
 * A part dropped on an existing event goes into that folder; an event of another root, or gone
 * since, is no target. The parts of new events go through `eventGroups` under their names —
 * Task-9's rules: a part within the gap of an existing event of its name joins that folder, the
 * rest of a name shares one new folder dated by its earliest part, and a part without a usable
 * name goes nowhere. A folder already on disk is keyed by its own path either way, so a drop onto
 * it and a name that joins it make one folder.
 */
export function runGroups(
  parts: readonly SessionPart[],
  specOf: (target: string) => TargetSpec | null,
  events: readonly ExistingEvent[],
  gapMinutes: number,
  root: string,
): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  const add = (group: EventGroup, part: SessionPart): void => {
    const known = groups.get(group.folder);
    if (known) known.parts.push(part);
    else groups.set(group.folder, { ...group, sessions: [], parts: [part], files: [] });
  };

  const named: SessionPart[] = [];
  const names = new Map<CardSession, string>();
  for (const part of parts) {
    const spec = specOf(part.target);
    if (spec === null) continue;
    if ('name' in spec) {
      named.push(part);
      names.set(part.part, spec.name);
      continue;
    }
    const event = events.find((e) => e.path === spec.folder);
    if (!event) continue;
    add(
      {
        name: event.event,
        date: event.date,
        event: event.event,
        folder: event.path,
        existing: true,
        sessions: [],
      },
      part,
    );
  }

  const partOf = new Map(named.map((p) => [p.part, p]));
  for (const group of eventGroups(
    named.map((p) => p.part),
    (s) => names.get(s) ?? '',
    events,
    gapMinutes,
    root,
  )) {
    const onDisk = events.find((e) => e.date === group.date && e.event === group.event);
    const folder = onDisk?.path ?? group.folder;
    for (const s of group.sessions) add({ ...group, folder }, partOf.get(s)!);
  }

  const byTime = (a: CardFile, b: CardFile): number =>
    a.epoch! - b.epoch! || a.ms - b.ms || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const out = [...groups.values()];
  for (const g of out) {
    g.parts.sort((a, b) => a.session.index - b.session.index || a.part.first - b.part.first);
    g.sessions = g.parts.map((p) => p.part);
    g.files = g.parts.flatMap((p) => p.part.files).sort(byTime);
  }
  const earliest = (g: RunGroup): number => g.files[0]?.epoch ?? 0;
  return out.sort((a, b) => earliest(a) - earliest(b) || (a.folder < b.folder ? -1 : 1));
}

/** At most this many names are offered: the field is a hint, not a browser. */
const MAX_SUGGESTIONS = 8;

/**
 * The existing event names that contain what is typed, matched without regard to case, accents
 * or spelled-out umlauts; the very name typed is not offered again.
 */
export function suggestEventNames(typed: string, events: readonly ExistingEvent[]): string[] {
  const key = nameKey(typed);
  if (key === '') return [];
  const names = new Set(events.map((e) => e.event));
  names.delete(typed);
  return [...names]
    .filter((name) => nameKey(name).includes(key))
    .sort((a, b) => a.localeCompare(b, 'de'))
    .slice(0, MAX_SUGGESTIONS);
}

/* ---------------------------------------------------------------------- plan -- */

/**
 * What importing `files` into `eventFolder` would do, file by file: each into its device folder,
 * `<event>/<destination>/<device>`.
 *
 * `options.listing` must hold the FULL listing of every target folder — anything already there
 * occupies its name — and of every source folder, whose RAW, XMP and proxy files travel with their
 * medium.
 */
export async function planImport(
  files: readonly CardFile[],
  eventFolder: string,
  options: Omit<PlanRenamesOptions, 'consolidateDcim'>,
): Promise<ImportPlanEntry[]> {
  const targetOf = new Map(files.map((f) => [f.path, targetFolder(eventFolder, f)]));
  // A medium that is not planned here — a file of a session left unticked, or of another event —
  // is never a companion of a planned file that shares its stem: it would travel into the wrong
  // folder under another file's time. Out of the SOURCE listings only; a target's listing stays
  // whole, since there every file holds its name.
  const targets = new Set([...targetOf.values()].map((t) => t.toLowerCase()));
  const plannedPaths = new Set(files.map((f) => f.path));
  const listing = new Map(options.listing);
  for (const folder of new Set(files.map((f) => f.folder))) {
    const names = listing.get(folder);
    if (!names || targets.has(folder.toLowerCase())) continue;
    listing.set(
      folder,
      new Map([...names].filter(([name, path]) => !isCardMedia(name) || plannedPaths.has(path))),
    );
  }
  const plan = await planCaptureNames(
    files.map((f) => ({ path: f.path, folder: f.folder, name: f.name, tags: f.tags })),
    (source) => targetOf.get(source.path)!,
    { ...options, listing },
    true,
  );
  return plan.entries.map(importEntry);
}

/**
 * A `~hash` suffix, as `planWith` appends it: a tilde and four hex digits of the content key, then
 * the extension, the end, or a take's track label (`…~abcd MIX.wav`).
 */
const HASH_SUFFIX = /~[0-9a-f]{4}(?:[. ]|$)/;

function importEntry(entry: RenamePlanEntry): ImportPlanEntry {
  const base = {
    src: entry.src,
    srcName: entry.srcName,
    targetFolder: entry.targetFolder,
    targetName: entry.targetName,
    targetPath: entry.targetPath,
    companionOf: entry.companionOf,
  };
  switch (entry.action) {
    case 'rename':
      return { ...base, status: HASH_SUFFIX.test(entry.targetName) ? 'hash-suffix' : 'new' };
    case 'duplicate': {
      // The holder is what the user looks for in the target, not the card's own file.
      const holder = entry.duplicateOf ?? entry.targetPath;
      const cut = Math.max(holder.lastIndexOf('/'), holder.lastIndexOf('\\'));
      return {
        ...base,
        targetFolder: holder.slice(0, cut),
        targetName: holder.slice(cut + 1),
        targetPath: holder,
        status: 'already-there',
      };
    }
    // Only when the card is the event folder itself: the file already is its own copy.
    case 'unchanged':
      return { ...base, status: 'already-there' };
    default:
      return { ...base, status: entry.action, reason: entry.reason };
  }
}
