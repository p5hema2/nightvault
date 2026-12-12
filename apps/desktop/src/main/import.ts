/**
 * The import's side effects: the drives, reading a card file by file, the plan against an event
 * folder, its preflight, the verified copy and, as a step of its own, deleting the originals of
 * what that copy verified. Nothing else here deletes from the card.
 *
 * What a file IS and where it goes is decided in `@photo-culler/image-utils/import`; this module
 * walks, stats and reads tags, and hands the records over.
 */

import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants as fsConstants, createReadStream } from 'node:fs';
import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  stat,
  statfs,
  unlink,
  utimes,
  type FileHandle,
} from 'node:fs/promises';
import type {
  CardReadProgress,
  CardReadResult,
  EventTotals,
  ExistingEvent,
  ImportDestination,
  ImportCheck,
  ImportCheckResult,
  ImportCopyResult,
  ImportCopyStatus,
  ImportDeleteFailure,
  ImportDeleteResult,
  ImportDrive,
  ImportPlanEntry,
  ImportPlanRequest,
  ImportPlanResult,
  ImportProgress,
  ImportRunEvent,
  ImportRunRequest,
  ImportRunResult,
  ShareListing,
} from '@photo-culler/types';
import {
  DESTINATIONS,
  DJI_RECORD_BYTES,
  PHOTO_EXTENSIONS,
  captureSpan,
  classifyCard,
  destinationFolder,
  djiSerial,
  entersDirectory,
  eventNameProblem,
  folderNameKey,
  isCardMedia,
  isSkippedFile,
  parseEventFolderName,
  planImport as planImportEntries,
  targetFolder,
  type CardRecord,
} from '@photo-culler/image-utils/import';
import {
  extensionOf,
  isAudioFile,
  isImageFile,
  isVideoFile,
} from '@photo-culler/image-utils/media';
import { proxyStem, splitTake } from '@photo-culler/image-utils/rename';
import {
  WINDOWS_MAX_TARGET_PATH,
  clearContentKeys,
  contentKey,
  listDirectories,
  readCaptureTags,
} from './rename';

/* ------------------------------------------------------------------- drives -- */

/**
 * Windows' removable volumes, with their label and whether the partition or the disk is read-only
 * (a card's write-protect switch), as JSON. One PowerShell run of the Storage cmdlets: ~1.5 s, so
 * `listDrives` runs it only when the media mounted have changed. Reads only.
 */
const WINDOWS_VOLUMES = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$v = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Removable' } | ForEach-Object {",
  '  $p = Get-Partition -DriveLetter $_.DriveLetter',
  '  $d = if ($p) { $p | Get-Disk }',
  '  [pscustomobject]@{ Letter = [string]$_.DriveLetter; Label = [string]$_.FileSystemLabel;',
  '    ReadOnly = [bool]($p.IsReadOnly -or $d.IsReadOnly) } })',
  'ConvertTo-Json -InputObject $v -Compress',
].join('\n');

/** A volume as PowerShell reports it, before the medium in it is identified. */
type Volume = Omit<ImportDrive, 'id'>;

/** PowerShell's answer as volumes; null when it is not the JSON `WINDOWS_VOLUMES` prints. */
export function parseWindowsVolumes(json: string): Volume[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const drives: Volume[] = [];
  for (const v of parsed as { Letter?: unknown; Label?: unknown; ReadOnly?: unknown }[]) {
    if (typeof v?.Letter !== 'string' || !/^[A-Za-z]$/.test(v.Letter)) continue;
    drives.push({
      path: `${v.Letter.toUpperCase()}:\\`,
      label: typeof v.Label === 'string' ? v.Label : '',
      readOnly: v.ReadOnly === true,
    });
  }
  return drives.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function powershell(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // By its full path: a bare name is looked up in the working directory first on Windows, which
    // for a portable copy is wherever the zip was unpacked.
    const env = process.env.SystemRoot ?? '';
    const root = path.isAbsolute(env) ? env : 'C:\\Windows';
    execFile(
      path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 15_000, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

/**
 * Which medium is in a drive. Windows: the volume serial, which a format gives each card anew and
 * Node reports as `dev`. A volume whose serial is 0 — a card formatted so, `vol` printing
 * `0000-0000` alike — is told by its size and `born`, the earliest birth time among its root's
 * entries (`earliestEntry`): set when the card was formatted or first mounted, and moved neither by
 * a write inside a folder (the delete) nor by a new entry (Windows' own `System Volume
 * Information` on a first mount). macOS, Linux: the mount's `dev` with the size. Free space would
 * tell more cards apart, but Windows, Spotlight and the delete all move it. Reads only.
 */
export function mediumId(dev: number, space: { bsize: number; blocks: number }, born = 0): string {
  const size = space.bsize * space.blocks;
  if (process.platform !== 'win32') return `${dev}:${size}`;
  if (dev !== 0) return (dev >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `0:${size}:${born}`;
}

/**
 * The earliest birth time among a root's entries; 0 for an empty root. Reads only, and follows no
 * link: a plugged-in volume's link to a network share would otherwise be opened unasked.
 */
async function earliestEntry(root: string): Promise<number> {
  const names = await readdir(root).catch(() => [] as string[]);
  const born = await Promise.all(
    names.map((n) =>
      lstat(path.join(root, n)).then(
        (s) => s.birthtimeMs,
        () => Infinity,
      ),
    ),
  );
  const first = Math.min(Infinity, ...born);
  return Number.isFinite(first) ? first : 0;
}

/** A drive root's identity, null without a medium in it (an empty reader answers neither call). */
async function rootId(root: string): Promise<string | null> {
  const [info, space] = await Promise.all([
    stat(root).catch(() => null),
    statfs(root).catch(() => null),
  ]);
  if (!info || !space) return null;
  const serialless = process.platform === 'win32' && info.dev === 0;
  return mediumId(info.dev, space, serialless ? await earliestEntry(root) : 0);
}

const systemLetter = (): string => (process.env.SystemDrive ?? 'C:').slice(0, 1).toUpperCase();

/**
 * The letters with a medium in them, C: to Z:, each with the medium's identity; A: and B: would
 * stall on a floppy controller. A card reader keeps its letter while empty, but no medium answers
 * there, so an empty slot is no source.
 */
async function mountedMedia(): Promise<Map<string, string>> {
  const system = systemLetter();
  const found = await Promise.all(
    [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(async (l) => {
      const id = await rootId(`${l}:\\`);
      // The system drive is never a source: its identity is not asked.
      return id === null ? null : ([l, l === system ? '' : id] as const);
    }),
  );
  return new Map(found.filter((e): e is readonly [string, string] => e !== null));
}

/** The last PowerShell answer, by the media it was asked for; `retryAt` for one it did not give. */
let windowsDrives: { media: string; volumes: Volume[]; retryAt: number } | null = null;

/** A PowerShell that failed or hung is asked again after this long, not on every poll. */
const RETRY_FAILED_MS = 60_000;

async function windowsRemovable(): Promise<ImportDrive[]> {
  const media = await mountedMedia();
  // Another card in a slot is another key, so its label and write protection are asked anew.
  const key = [...media].map(([l, id]) => `${l}${id}`).join(' ');
  if (windowsDrives?.media !== key || Date.now() >= windowsDrives.retryAt) {
    const parsed = await powershell(WINDOWS_VOLUMES).then(parseWindowsVolumes, () => null);
    // Without an answer every letter but the system's is offered, its kind unknown: a source the
    // user ticks is only read, and nothing is ever written to probe it.
    const system = systemLetter();
    const volumes =
      parsed ??
      [...media.keys()]
        .filter((l) => l !== system)
        .map((l) => ({ path: `${l}:\\`, label: '', readOnly: false }));
    // An answer is kept until the media change; a failure a minute, so a PowerShell that fails or
    // hangs is not started again by every poll of the view, nor its fallback kept for the session.
    windowsDrives = {
      media: key,
      volumes,
      retryAt: parsed ? Infinity : Date.now() + RETRY_FAILED_MS,
    };
  }
  // Get-Volume lists a reader's letter with no card in it, as it lists an empty CD drive.
  return windowsDrives.volumes.flatMap((v) => {
    const id = media.get(v.path.slice(0, 1));
    return id === undefined ? [] : [{ ...v, id }];
  });
}

/**
 * Where macOS and Linux mount removable media: `/Volumes` without the boot volume, which is a link
 * to `/`; `/media/<user>` and `/run/media/<user>`, where udisks mounts a card.
 */
async function posixRemovable(): Promise<ImportDrive[]> {
  const user = os.userInfo().username;
  const parents =
    process.platform === 'darwin' ? ['/Volumes'] : [`/media/${user}`, `/run/media/${user}`];
  const rootDev = await stat('/').then(
    (s) => s.dev,
    () => null,
  );
  const drives: ImportDrive[] = [];
  for (const parent of parents) {
    let entries;
    try {
      entries = await readdir(parent, { withFileTypes: true });
    } catch {
      continue; // not on this system
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const root = path.join(parent, entry.name);
      const info = await stat(root).catch(() => null);
      // The boot volume, and an empty mount point, lie on the root's own device.
      if (!info?.isDirectory() || info.dev === rootDev) continue;
      // A read-only mount answers EROFS; the check writes nothing.
      const readOnly = await access(root, fsConstants.W_OK).then(
        () => false,
        (err: NodeJS.ErrnoException) => err.code === 'EROFS',
      );
      const space = await statfs(root).catch(() => null);
      const id = space ? mediumId(info.dev, space) : String(info.dev);
      drives.push({ path: root, label: entry.name, readOnly, id });
    }
  }
  return drives;
}

/**
 * The removable drives plugged in, which the view offers as sources. Every one is listed — a card
 * is never recognised by its label or its folders — and none is opened beyond its root.
 */
/** A listing still running: a poll that comes before it ends waits for it instead. */
let listing: Promise<ImportDrive[]> | null = null;

export function listDrives(): Promise<ImportDrive[]> {
  listing ??= (process.platform === 'win32' ? windowsRemovable() : posixRemovable()).finally(() => {
    listing = null;
  });
  return listing;
}

/* --------------------------------------------------------------- read a card -- */

/** Safety net against walking a whole disk by mistake. A card has a few dozen folders. */
const MAX_DIRECTORIES = 2000;

/**
 * What the reader takes besides the ladder: the MIME type ExifTool takes from the content rather
 * than the name, and what names the device folder (`deviceFolderName`) — a camera's `Make`,
 * `Model` and EXIF `SerialNumber`, a DJI clip's `Encoder`, a GoPro clip's `CameraSerialNumber`, a
 * recorder's BWF `Originator`. exifr finds a still's `Make`, `Model` and `SerialNumber`.
 */
const IMPORT_TAGS = [
  'Make',
  'Model',
  'MIMEType',
  'Originator',
  'Encoder',
  'SerialNumber',
  'CameraSerialNumber',
];

/**
 * A DJI clip's serial number, from DJI's own record at the start of the file (`djiSerial`), which
 * ExifTool does not decode: the first `DJI_RECORD_BYTES` are read, never more. Null when the file
 * cannot be read or holds no record.
 */
async function readDjiSerial(file: string): Promise<string | null> {
  let handle: FileHandle | null = null;
  try {
    handle = await open(file, 'r');
    const head = Buffer.alloc(DJI_RECORD_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return djiSerial(head.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

interface Walked {
  path: string;
  folder: string;
  name: string;
  size: number;
  mtimeMs: number;
}

async function walkCard(root: string, onFound: (count: number) => void): Promise<Walked[]> {
  const found: Walked[] = [];
  let visited = 0;

  /** `segments` is the folder's path below the root; the walk rules are about the card's layout. */
  const walk = async (dir: string, segments: readonly string[]): Promise<void> => {
    visited += 1;
    if (visited > MAX_DIRECTORIES) {
      throw new Error(`mehr als ${MAX_DIRECTORIES} Ordner unter ${root} — ist das eine Karte?`);
    }
    // The root's own failure is the caller's error; a subfolder that cannot be read is skipped.
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (dir === root) throw err;
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const files = entries.filter((e) => e.isFile() && !isSkippedFile(e.name, segments));
    const stats = await Promise.all(
      files.map(async (e) => {
        const filePath = path.join(dir, e.name);
        try {
          const { size, mtimeMs } = await stat(filePath);
          return { path: filePath, folder: dir, name: e.name, size, mtimeMs };
        } catch {
          return null; // gone between the listing and the stat
        }
      }),
    );
    for (const s of stats) if (s) found.push(s);
    onFound(found.length);

    for (const e of entries) {
      const below = [...segments, e.name];
      if (e.isDirectory() && entersDirectory(below)) await walk(path.join(dir, e.name), below);
    }
  };

  await walk(root, []);
  return found;
}

/**
 * What the last read of each source found, by root: its media, and the size and mtime of every
 * file it walked. A run's copy counts towards the delete only for the media of its own sources and
 * their companions (`fromTheRead`), and only for a file the walk saw: the entries come from the
 * renderer, and nothing else ties a `src` to a card — a `PRIVATE/` file or a file off the card
 * must never be offered for deletion by a crafted request. Size and mtime tell another card at the
 * same mount point from this one (`executeImport`). Per root, because the view reads several
 * sources and runs them together; a failed read of a root forgets that root, and only the newest
 * read of a root counts.
 */
const lastRead = new Map<
  string,
  {
    media: ReadonlySet<string>;
    facts: ReadonlyMap<string, FileFacts>;
    /** Each medium's capture-time stem, null without one: the take rule of a marked file. */
    starts: ReadonlyMap<string, string | null>;
  }
>();
/**
 * Whether a path is one of the media the last read of some source found: the only files the import
 * view's preview may read or stream. A path from the renderer is input, so the preview is held to
 * the read as the copy is, and a file off the card or in its `PRIVATE/` is refused.
 */
export function isReadMedia(filePath: string): boolean {
  for (const read of lastRead.values()) if (read.media.has(filePath)) return true;
  return false;
}

/** The newest read of each root, by number: an older one ending later changes nothing. */
const readSerial = new Map<string, number>();

/** A file's size and mtime as a read found them. */
interface FileFacts {
  size: number;
  mtimeMs: number;
}

/**
 * Whether a copied entry came from the read: one of its media, or a file the planner carries with
 * one — a RAW's XMP, a THM, a DJI `.LRF`, an X8 take's `.bin` — which the read lists as skipped.
 * Such a companion is held to the planner's own rule: in its file's folder, named that file's stem
 * plus a literal dot, for a track of an audio take (`261114_0050_MIX.wav`) the take's stem
 * (`261114_0050.`), for a GoPro clip (`GX010187.MP4`) its proxy's (`GL010187.`).
 */
function fromTheRead(entry: ImportPlanEntry, media: ReadonlySet<string>): boolean {
  if (media.has(entry.src)) return true;
  const owner = entry.companionOf;
  return owner !== undefined && media.has(owner) && companionStem(entry.src, owner) > 0;
}

/**
 * The length of the stem by which `file` travels with the medium `owner` under the planner's rule,
 * 0 when it does not: the planner offers a companion to the medium with the longest such stem.
 * `isTake` says whether an audio owner's tracks really form a take; without it any `<take>_<track>`
 * name counts, which is wider than the planner and enough where a verified copy stands behind it.
 */
function companionStem(file: string, owner: string, isTake?: (owner: string) => boolean): number {
  if (path.dirname(file) !== path.dirname(owner)) return 0;
  const name = path.basename(file);
  // A companion is never media of its own: a clip the read put under Video, named like a take or a
  // photo, is not deleted on the strength of a file beside it — by a crafted request or otherwise.
  if (isCardMedia(name)) return 0;
  const stem = path.parse(owner).name;
  const take = isAudioFile(owner) && (!isTake || isTake(owner)) ? splitTake(stem)?.take : undefined;
  const proxy = isVideoFile(owner) ? proxyStem(stem) : null;
  return Math.max(
    0,
    ...[stem, take, proxy].map((s) => (s && name.startsWith(`${s}.`) ? s.length : 0)),
  );
}

/**
 * Read a card file by file: walk it, read each media file's tags, classify.
 *
 * The tags come through the rename's own reader: exifr for the stills it knows (0.63 ms each),
 * ExifTool for RAW, HEIC, video and audio — it alone reads an MP4's `moov` atom and a WAV's `bext`
 * chunk, at about 28 ms each, which is why this reports progress. Anything else is not opened.
 */
export async function readCard(
  root: string,
  onProgress: (progress: Omit<CardReadProgress, 'readId'>) => void,
): Promise<CardReadResult> {
  const serial = (readSerial.get(root) ?? 0) + 1;
  readSerial.set(root, serial);
  const newest = (): boolean => readSerial.get(root) === serial;
  try {
    const walked = await walkCard(root, (done) => onProgress({ phase: 'walking', done, total: 0 }));

    const media = walked.filter((f) => isCardMedia(f.name)).map((f) => f.path);
    const { tags, unread } = await readCaptureTags(media, {
      viaExifr: isImageFile,
      extraTags: IMPORT_TAGS,
      onProgress: (done, total) => onProgress({ phase: 'tags', done, total }),
    });

    const records: CardRecord[] = [];
    for (const f of walked) {
      const own = tags.get(f.path) ?? {};
      // A DJI clip carries its serial in DJI's record alone; the Osmo 360's `.OSV` too, not only
      // its `.LRF`. One clip at a time: 64 kB each, and no card's worth of open files at once.
      const dji =
        isVideoFile(f.name) && !own.SerialNumber && /^(DJI|Osmo)\b/i.test(own.Encoder ?? '')
          ? await readDjiSerial(f.path)
          : null;
      records.push({
        path: f.path,
        folder: f.folder,
        name: f.name,
        size: f.size,
        tags: dji ? { ...own, SerialNumber: dji } : own,
      });
    }
    const warning =
      unread.length > 0
        ? `ExifTool hat ${unread.length} Dateien nicht gelesen: sie sind nur nach ihrer ` +
          'Endung einsortiert und nach ihrer Änderungszeit benannt'
        : undefined;
    const result: CardReadResult = { root, ...classifyCard(records), warning };
    if (newest()) {
      lastRead.set(root, {
        media: new Set(result.files.map((f) => f.path)),
        facts: new Map(walked.map((f) => [f.path, { size: f.size, mtimeMs: f.mtimeMs }])),
        starts: new Map(result.files.map((f) => [f.path, f.stamp])),
      });
    }
    return result;
  } catch (err) {
    if (newest()) lastRead.delete(root);
    return {
      root,
      files: [],
      skipped: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ----------------------------------------------------------- existing events -- */

/**
 * A destination's file names: those in its device folders, and those lying in it directly. None
 * when it is missing or unreadable.
 */
async function namesIn(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const below = await Promise.all(
    entries
      .filter((d) => d.isDirectory())
      .map((d) =>
        readdir(path.join(dir, d.name), { withFileTypes: true }).then(
          (files) => files.filter((f) => f.isFile()).map((f) => f.name),
          () => [] as string[],
        ),
      ),
  );
  return [...entries.filter((d) => d.isFile()).map((d) => d.name), ...below.flat()];
}

/**
 * The event folders directly under the import root, each with the span of the capture-time names
 * in its `Photo/`, `Video/` and `Audio/` and their device folders. Names only: `readdir`, never a
 * stat or a tag read per file, so a root of a few hundred events is listed in moments. An
 * unreadable root gives none — the root may be typed half-way.
 */
export async function listEvents(root: string): Promise<ExistingEvent[]> {
  let folders;
  try {
    folders = await eventFoldersIn(root);
  } catch {
    return [];
  }
  return Promise.all(
    folders.map(async (folder): Promise<ExistingEvent> => {
      const names = await Promise.all(DESTINATIONS.map((d) => namesIn(path.join(folder.path, d))));
      const span = captureSpan(names.flat());
      return { ...folder, first: span?.first ?? null, last: span?.last ?? null };
    }),
  );
}

/**
 * The `YYYY-MM-DD - Event` folders directly under `root`, by name. Throws when `root` cannot be
 * listed.
 */
async function eventFoldersIn(root: string): Promise<ShareListing['events']> {
  const entries = await readdir(root, { withFileTypes: true });
  return entries
    .flatMap((entry) => {
      const parsed = entry.isDirectory() ? parseEventFolderName(entry.name) : null;
      return parsed ? [{ path: path.join(root, entry.name), name: entry.name, ...parsed }] : [];
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The share folder's events (Task-17), by name alone: the share is laid out by hand — files
 * straight in the event folder, a folder per DJ — so there is no `Photo/` to take a span from, and
 * it is usually Google Drive for desktop, where reading a file's content downloads it. Unlike the
 * target, an unreadable share says why: Drive offline is the common case, and an empty column
 * would read as "nothing shared".
 */
export async function listShare(root: string): Promise<ShareListing> {
  try {
    return { root, events: await eventFoldersIn(root) };
  } catch (err) {
    return { root, events: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** The type an existing event's file counts as, by its extension; null for anything else. */
function typeOf(name: string): ImportDestination | null {
  if (PHOTO_EXTENSIONS.has(extensionOf(name))) return 'Photo';
  if (isVideoFile(name)) return 'Video';
  return isAudioFile(name) ? 'Audio' : null;
}

/**
 * What one event folder holds: every medium below it counted and sized by type, by its extension
 * — an old layout's `DCIM/` and `SOUND/` count as much as `Photo/` — and the device folders of
 * its `Photo/`, `Video/` and `Audio/`. Hidden folders are skipped (`.photo-culler-thumbs` holds
 * `.webp` files), and so is a companion: a RAW counts as a photo, as on the card, an XMP not.
 * One stat per medium, which is why the view asks only for the events it shows.
 */
async function totalsOf(folder: string): Promise<EventTotals> {
  const totals: EventTotals['totals'] = {
    Photo: { files: 0, bytes: 0 },
    Video: { files: 0, bytes: 0 },
    Audio: { files: 0, bytes: 0 },
  };
  let visited = 0;
  const walk = async (dir: string): Promise<void> => {
    if (++visited > MAX_DIRECTORIES) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries.map(async (e) => {
        if (e.name.startsWith('.')) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return walk(full);
        const type = e.isFile() ? typeOf(e.name) : null;
        if (!type) return;
        const size = await stat(full).then(
          (s) => s.size,
          () => null,
        );
        if (size === null) return;
        totals[type].files += 1;
        totals[type].bytes += size;
      }),
    );
  };
  await walk(folder);

  const devices = new Set<string>();
  for (const d of DESTINATIONS) {
    const entries = await readdir(path.join(folder, d), { withFileTypes: true }).catch(() => []);
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) devices.add(e.name);
  }
  return {
    path: folder,
    totals,
    devices: [...devices].sort((a, b) => a.localeCompare(b, 'de')),
  };
}

/** What each event folder holds, by type, for its box. Reads only; one folder after the other. */
export async function eventTotals(folders: readonly string[]): Promise<EventTotals[]> {
  const out: EventTotals[] = [];
  for (const folder of folders) out.push(await totalsOf(folder));
  return out;
}

/* --------------------------------------------------------------------- plan -- */

/**
 * The plan of an import into one event folder. Reads the target's listing (anything there
 * occupies its name) and, on a name collision, the first 64 kB of both files; writes nothing.
 */
export async function planImport(request: ImportPlanRequest): Promise<ImportPlanResult> {
  try {
    clearContentKeys();
    const targets = [...new Set(request.files.map((f) => targetFolder(request.eventFolder, f)))];
    const sources = new Set(request.files.map((f) => f.folder));
    const listing = await listDirectories([...targets, ...sources]);

    // A source folder's listing feeds the companion pass: what the walk skips (AppleDouble twins,
    // dotfiles) does not travel with a photo. A target's listing stays whole.
    for (const folder of sources) {
      if (targets.includes(folder)) continue;
      const names = listing.get(folder);
      if (!names) continue;
      for (const [key, filePath] of names) {
        if (isSkippedFile(path.basename(filePath), [])) names.delete(key);
      }
    }

    const entries = await planImportEntries(request.files, request.eventFolder, {
      listing,
      contentKey,
      maxTargetPathLength: process.platform === 'win32' ? WINDOWS_MAX_TARGET_PATH : undefined,
    });
    return { entries };
  } catch (err) {
    return { entries: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ------------------------------------------------------------------ the run -- */

/** Read and write in 1 MiB blocks, as rename-by-date's `copy_tick` does. */
const COPY_CHUNK = 1024 * 1024;

/** A pulled card or a full disk would otherwise give one identical failure per remaining file. */
export const MAX_FAILS_IN_A_ROW = 5;

/** Free space must exceed what the copy needs by this factor. */
const SPACE_MARGIN = 1.02;

/**
 * The longest name the planner gives a photo, with its separator: `YYYY-MM-DD HH-MM-SS-fff~hhhh.ext`,
 * 33 characters as rename-by-date's MAX_PATH budget counts it. A take's track names are longer and
 * count by their own length.
 */
const LONGEST_NAME = 33;

/**
 * A counter-style name, `… 21-15-18-925-2.jpg`: handed out in directory-listing order by the old
 * shell script, so it can shift on the next run and give one photo another's cull verdict. Such a
 * folder is not imported into until it is renamed (WINDOWS-SELFTEST.md, "Kein `%-c`-Zähler").
 */
const COUNTER_NAME = /^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d-\d{3}-\d+\./;

/** `YYYY-MM-DD - Event`, the only folder an import writes into. */
const EVENT_FOLDER = /^\d{4}-\d\d-\d\d - ./;

/**
 * A folder named by a date, as an event folder of any layout is (`2025-03-01 Gig` before the
 * import's own form). A camera names none so: a mark inside one is the archive's (Task-16).
 */
const DATED_FOLDER = /^\d{4}-\d\d-\d\d(?!\d)/;

/** The entries a copy writes; `already-there`, `blocked` and `no-date` it never touches. */
const writes = (e: ImportPlanEntry): boolean => e.status === 'new' || e.status === 'hash-suffix';

/**
 * A directory's identity as `dev:ino`, or null where the file system gives no inode (FAT reports
 * 0 on some systems) or the path is not there.
 */
async function identity(p: string): Promise<string | null> {
  try {
    // BigInt: an NTFS file ID can pass 2^53, and as a Number two folders would compare equal.
    const s = await stat(p, { bigint: true });
    return s.ino === 0n ? null : `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
}

/** Whether `child` is `parent` or lies below it, by the path strings alone. */
function below(child: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

/**
 * Whether `child` is `parent` or lies below it. By `(dev, ino)`, walking up from the child's real
 * path, because strings lie here: macOS hands out NFD names on exFAT and NFC on APFS, a drive
 * letter and a mount point name one folder, and case differs. The strings are asked as well, for a
 * file system without inodes.
 */
async function isInside(child: string, parent: string): Promise<boolean> {
  const real = async (p: string): Promise<string> => realpath(p).catch(() => path.resolve(p));
  let dir = await real(child);
  // The strings on the REAL paths too: a card without inodes has only them, and a link or
  // junction into it must not pass for a folder of its own.
  if (below(child, parent) || below(dir, await real(parent))) return true;

  const id = await identity(parent);
  if (id === null) return false;
  for (;;) {
    if ((await identity(dir)) === id) return true;
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

/** The nearest folder at or above `p` that exists: where a not-yet-created target is probed. */
async function existingAncestor(p: string): Promise<string | null> {
  let dir = path.resolve(p);
  for (;;) {
    try {
      if ((await stat(dir)).isDirectory()) return dir;
    } catch {
      // Not there yet; one up.
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Write a file and remove it again. The mode bits cannot answer "can I write here": exFAT mounted
 * without owners reports 0700 on a read-only volume, and Windows' Controlled Folder Access refuses
 * a write into Pictures with nothing in the ACL to show it. A probe finds out before a thousand
 * files fail one by one.
 */
async function writeProbe(dir: string): Promise<string | null> {
  // Random as well as per process: a probe a crash left behind must not read as "not writable".
  const probe = path.join(
    dir,
    `.photo-culler-probe-${process.pid}-${randomBytes(4).toString('hex')}`,
  );
  try {
    const handle = await open(probe, 'wx');
    try {
      await handle.write('x');
    } finally {
      // Only once it was created: `wx` never takes a name somebody else holds.
      await handle.close().finally(() => unlink(probe).catch(() => undefined));
    }
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    const hint =
      code === 'EROFS'
        ? ' — das Laufwerk ist schreibgeschützt eingebunden'
        : process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')
          ? ' — womöglich sperrt der überwachte Ordnerzugriff von Windows diesen Ordner'
          : '';
    return `nicht beschreibbar: ${err instanceof Error ? err.message : String(err)}${hint}`;
  }
}

function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

interface Preflight extends ImportCheckResult {
  /** Each written entry's source size, read once here and reused for the progress. */
  sizes: Map<string, number>;
}

/**
 * The preconditions of a copy, all of them, each with its reason. Writes nothing but the probe
 * file, which it removes. Ported from rename-by-date's `preflight` (rename-by-date.pl:1932-2083).
 *
 * `platform` is a parameter so the MAX_PATH budget can be tested off Windows.
 */
async function preflight(request: ImportRunRequest, platform: NodeJS.Platform): Promise<Preflight> {
  const { sources, events } = request;
  const marked = request.marked ?? [];
  const checks: ImportCheck[] = [];
  const add = (name: string, problem: string | null, detail?: string): void => {
    checks.push(
      problem === null ? { name, ok: true, detail } : { name, ok: false, detail: problem },
    );
  };
  /** The first problem any event folder has, or null. */
  const first = (problems: readonly (string | null)[]): string | null =>
    problems.find((p) => p !== null) ?? null;

  // An absolute path without `..`: a relative root typed into the field would otherwise land in
  // whatever folder the app was started from.
  const nameProblem = (eventFolder: string): string | null => {
    const problem = !path.isAbsolute(eventFolder)
      ? 'die Zielwurzel ist kein absoluter Pfad'
      : eventFolder.split(/[\\/]/).includes('..')
        ? 'der Pfad enthält ..'
        : EVENT_FOLDER.test(path.basename(eventFolder))
          ? eventNameProblem(path.basename(eventFolder))
          : 'kein Ordner der Form JJJJ-MM-TT - Event';
    return problem === null ? null : `${eventFolder}: ${problem}`;
  };
  // A run of marked files alone copies nothing, and has no event folder to name (Task-16).
  add(
    'Eventname',
    events.length === 0 && marked.length === 0
      ? 'kein Event-Ordner'
      : first(events.map((e) => nameProblem(e.eventFolder))),
    events.map((e) => path.basename(e.eventFolder)).join(', ') || 'keiner: nur Löschen',
  );

  // Main decides what it writes, whatever the renderer sent: only from the card that was read,
  // only into a device folder of each event's own destinations, and only the folders it names.
  const strayIn = (event: ImportRunEvent): ImportPlanEntry | undefined => {
    const folders = new Set(
      DESTINATIONS.map((d) => path.resolve(destinationFolder(event.eventFolder, d))),
    );
    return event.entries.filter(writes).find((e) => {
      const device = path.resolve(path.dirname(e.targetPath));
      return (
        !folders.has(path.dirname(device)) ||
        eventNameProblem(path.basename(device)) !== null ||
        // Hidden is the culler's own (`.photo-culler-thumbs`) and never shown: no device folder.
        path.basename(device).startsWith('.') ||
        path.resolve(e.targetFolder) !== device ||
        path.basename(e.targetPath) !== e.targetName ||
        eventNameProblem(e.targetName) !== null
      );
    });
  };
  const copies = events.flatMap((e) => e.entries.filter(writes));
  // The entry, not its path: an empty `targetPath` is falsy and would pass for none.
  const stray = events.map(strayIn).find((e) => e !== undefined);
  const foreign = copies.find((e) => !sources.some((source) => below(e.src, source)));
  add('Ziele im Event-Ordner', stray ? `${stray.targetPath} liegt nicht darin` : null);
  // A file is in a run as a copy or as marked, never both: a marked file that is also copied would
  // have its original deleted on the strength of a mark, not of a verified copy.
  if (marked.length > 0) {
    const planned = new Set(events.flatMap((e) => e.entries.map((entry) => entry.src)));
    const both = marked.find((m) => planned.has(m));
    const astray = marked.find((m) => !sources.some((source) => below(m, source)));
    // Deleting without a copy is for a card's files: a file in a dated folder is the archive's,
    // read as a source by mistake, and a run of marks alone has no event folder to test it against.
    // By the path's text, as the read wrote it: a mark is deleted only when it is that very string.
    const archived = marked.find((m) =>
      path
        .dirname(m)
        .split(/[\\/]/)
        .some((segment) => DATED_FOLDER.test(segment)),
    );
    add(
      'Zum Löschen markiert',
      both
        ? `${both} ist markiert und geplant`
        : astray
          ? `${astray} liegt in keiner Quelle (${sources.join(', ')})`
          : archived
            ? `${archived} liegt in einem Ordner mit Datum (Archiv?) — gelöscht wird nur auf der Karte`
            : null,
      `${marked.length} Dateien, nicht kopiert`,
    );
  }
  add(
    'Quellen auf der Karte',
    sources.length === 0
      ? 'keine Quelle'
      : foreign
        ? `${foreign.src} liegt in keiner Quelle (${sources.join(', ')})`
        : null,
  );

  // Probed, measured and tested for containment at the deepest folder that exists on the way to
  // each destination and each device folder written into — that is the device folder itself on a
  // second import, and one that is a link into the card is caught there by its real path, which
  // the event folder above it would not show. Every destination of every event folder, not one:
  // an `Audio` linked into the card would otherwise pass while `Photo` beside it is a real folder.
  const destinations = events.flatMap((e) =>
    DESTINATIONS.map((d) => destinationFolder(e.eventFolder, d)),
  );
  const targetFolders = [...new Set(copies.map((e) => e.targetFolder))];
  // Only device folders of a destination: a folder a stray entry names is refused above, and gets
  // no probe written into it.
  const resolved = new Set(destinations.map((d) => path.resolve(d)));
  const devices = targetFolders.filter((f) => resolved.has(path.dirname(path.resolve(f))));
  const ways = [...new Set([...destinations, ...devices])];
  const found = await Promise.all(ways.map(existingAncestor));
  const anchors = [...new Set(found.filter((a): a is string => a !== null))];
  add(
    'Zielpfad erreichbar',
    found.includes(null) ? `kein vorhandener Ordner über ${ways[found.indexOf(null)]}` : null,
    anchors.join(', ') || undefined,
  );

  let targetInSource: string | null = null;
  for (const source of sources) {
    for (const a of anchors)
      if (targetInSource === null && (await isInside(a, source))) targetInSource = source;
  }
  let sourceInTarget: string | null = null;
  for (const source of sources) {
    for (const e of events) {
      if (sourceInTarget === null && (await isInside(source, e.eventFolder))) {
        sourceInTarget = `${source} liegt in ${e.eventFolder}`;
      }
    }
  }
  add(
    'Ziel liegt nicht in der Quelle',
    targetInSource !== null ? `ein Ziel läge in ${targetInSource}` : null,
  );
  add('Quelle liegt nicht im Ziel', sourceInTarget);
  // Probed only outside the card: nothing is written onto a card, not even a probe that is
  // removed again, and a target inside it is refused anyway.
  if (anchors.length > 0 && targetInSource === null && sourceInTarget === null) {
    for (const a of anchors) add('Schreibprobe', await writeProbe(a), a);
  }

  if (platform === 'win32' && destinations.length > 0) {
    const deepest = Math.max(
      ...destinations.map((f) => f.length),
      ...targetFolders.map((f) => f.length),
    );
    // A take's track label makes a name longer than the photo form (`… MIX.wav`): the longest
    // name this plan writes counts, at least the photo form's.
    // A reduce, not a spread: a card can hold more files than a call takes arguments.
    const longest = copies.reduce((n, e) => Math.max(n, e.targetName.length), LONGEST_NAME);
    const budget = WINDOWS_MAX_TARGET_PATH - (deepest + 1 + longest);
    add(
      'MAX_PATH-Budget',
      budget >= 0 ? null : `Zielpfad ist ${-budget} Zeichen zu tief`,
      `${budget} Zeichen Luft`,
    );
  }

  const counters: string[] = [];
  for (const folder of new Set([...destinations, ...targetFolders])) {
    const names = await readdir(folder).catch(() => [] as string[]);
    counters.push(...names.filter((n) => COUNTER_NAME.test(n)));
  }
  add(
    'keine Zähler-Namen im Ziel',
    counters.length > 0 ? `${counters.length} Datei(en) mit -N-Suffix, z. B. ${counters[0]}` : null,
  );

  const sizes = new Map<string, number>();
  for (const e of copies) {
    // A source gone since the read counts nothing here and fails on its own in the copy.
    sizes.set(
      e.src,
      await stat(e.src).then(
        (s) => s.size,
        () => 0,
      ),
    );
  }
  const need = [...sizes.values()].reduce((a, b) => a + b, 0);
  // Every event folder lies under one root in practice, so on one drive: the whole run has to fit
  // on the fullest drive any of them is on.
  const frees = await Promise.all(
    anchors.map((a) =>
      statfs(a).then(
        (s) => s.bavail * s.bsize,
        () => null,
      ),
    ),
  );
  const known = frees.filter((f): f is number => f !== null);
  const free = known.length > 0 ? Math.min(...known) : null;
  add(
    'freier Platz',
    free !== null && free <= need * SPACE_MARGIN
      ? `${formatBytes(free)} frei, ${formatBytes(need)} nötig (+2 %)`
      : null,
    free === null ? 'nicht ermittelbar' : `${formatBytes(free)} frei, ${formatBytes(need)} nötig`,
  );

  return {
    checks,
    ok: checks.every((c) => c.ok),
    copyFiles: copies.length,
    copyBytes: need,
    sizes,
  };
}

/** The preflight of a copy, as the Check button shows it. */
export async function checkImport(
  request: ImportRunRequest,
  platform: NodeJS.Platform = process.platform,
): Promise<ImportCheckResult> {
  if (renamesUnderway > 0) {
    return { checks: [RENAMING], ok: false, copyFiles: 0, copyBytes: 0 };
  }
  return underway(async () => {
    const { checks, ok, copyFiles, copyBytes } = await preflight(request, platform);
    return { checks, ok, copyFiles, copyBytes };
  });
}

/**
 * Checks, copies and deletes under way. An event folder renamed meanwhile (Task-19) would leave a
 * check's write probe behind or split a copy across two names, so `importHolds` refuses while one
 * runs; and the other way round, a check or a copy is refused while a rename runs (`renaming`).
 */
let runsUnderway = 0;
let renamesUnderway = 0;

const RENAMING: ImportCheck = {
  name: 'Umbenennen',
  ok: false,
  detail: 'ein Eventordner wird gerade umbenannt',
};

/** Run a rename of an event folder: no check or copy starts meanwhile. */
export async function renaming<T>(work: () => Promise<T>): Promise<T> {
  renamesUnderway += 1;
  try {
    return await work();
  } finally {
    renamesUnderway -= 1;
  }
}

async function underway<T>(work: () => Promise<T>): Promise<T> {
  runsUnderway += 1;
  try {
    return await work();
  } finally {
    runsUnderway -= 1;
  }
}

/**
 * Why `folder` may not be renamed now, or null (Task-19): not while a check or a copy runs, and not
 * while the last run's verified copies in it wait for *Originale löschen* — the delete checks each
 * copy at its path, so a renamed folder would keep every original on the card. Compared case
 * aside: the path comes from the renderer, and NTFS takes either spelling.
 */
export function importHolds(folder: string): string | null {
  if (runsUnderway > 0) return 'Prüfen, Kopieren oder Löschen läuft';
  const dir = folderNameKey(path.resolve(folder));
  const held = lastRun?.verified.some((v) => {
    const rel = path.relative(dir, folderNameKey(path.resolve(v.targetPath)));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
  return held ? 'seine Kopien warten auf „Originale löschen“' : null;
}

/** Write all of `chunk`: a file handle may write less than it was given. */
async function writeAll(handle: FileHandle, chunk: Buffer): Promise<void> {
  let offset = 0;
  while (offset < chunk.length) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
    offset += bytesWritten;
  }
}

async function md5Of(file: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(file, { highWaterMark: COPY_CHUNK })) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/**
 * Copy one file and prove it: stream the source in 1 MiB blocks, hashing it as it is read; create
 * the target with `wx`, so a name somebody took since the plan fails loudly instead of being
 * overwritten; read the target back in full and compare MD5; restore the source's mtime.
 *
 * A full read-back, not a sample: a sector error lands in the middle of a file as readily as at
 * its ends, and a JPEG damaged there still opens. Size plus mtime would prove nothing, because the
 * mtime is set here. Hashing while copying costs ~8 % (WINDOWS-SELFTEST.md).
 *
 * Any failure removes the target — only ever the one this call created — and throws.
 */
async function copyVerified(
  src: string,
  dest: string,
  onBytes: (bytes: number) => void,
  /** Throws to refuse the source as it is now, before the target is created. */
  accept: (source: FileFacts) => void = () => undefined,
): Promise<{ size: number; mtimeMs: number }> {
  const source = await open(src, 'r');
  let target: FileHandle | null = null;
  let created = false;
  try {
    const { atime, mtime, mtimeMs, size: sourceSize } = await source.stat();
    accept({ size: sourceSize, mtimeMs });
    try {
      target = await open(dest, 'wx');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error('Ziel existiert bereits — nichts überschrieben');
      }
      throw err;
    }
    created = true;

    const hash = createHash('md5');
    const buffer = Buffer.allocUnsafe(COPY_CHUNK);
    let size = 0;
    for (;;) {
      const { bytesRead } = await source.read(buffer, 0, COPY_CHUNK, null);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      await writeAll(target, chunk);
      size += bytesRead;
      onBytes(bytesRead);
    }
    // Flushed before the read-back, so a write the disk refuses after the fact (a full or pulled
    // drive, a failed network flush) fails this file instead of passing a check of the cache.
    await target.datasync();
    const handle = target;
    target = null;
    await handle.close();

    if ((await md5Of(dest)) !== hash.digest('hex')) {
      throw new Error('MD5 der Kopie weicht ab — Kopie verworfen');
    }
    // FileModifyDate is the last rung of the naming ladder: a copy stamped "now" would be named
    // differently by every later rename. Part of the copy, so a failure here fails the file.
    await utimes(dest, atime, mtime);
    return { size, mtimeMs };
  } catch (err) {
    await target?.close().catch(() => undefined);
    if (created) await unlink(dest).catch(() => undefined);
    throw err;
  } finally {
    await source.close();
  }
}

/** A file the run copied and proved by MD5, with its original's size and mtime then. */
interface VerifiedCopy {
  src: string;
  targetPath: string;
  size: number;
  /** As the original's own file system reports it, so it compares exactly at the delete. */
  mtimeMs: number;
}

/**
 * A file the user marked for deletion (Task-16), with its size and mtime as the read found them —
 * null when no read of the run's sources found it: then it is reported, never deleted.
 */
interface MarkedFile {
  src: string;
  facts: FileFacts | null;
}

/**
 * What a run deletes without a copy: each marked medium, and every file the walk saw that travels
 * with one under the planner's rule — its XMP, a THM, a clip's proxy, a take's `.bin` — where no
 * medium left unmarked has as good a claim on it (`companionStem`: the longest stem owns it). A
 * take's stem counts only as `findTakes` forms a take, by tracks of one start: a dictaphone's
 * `Rec_1.wav` and `Rec_2.wav` do not carry a `Rec.idx`. A file the run plans is never one of them;
 * it is copied, and only a verified copy deletes it.
 */
function markedFiles(
  marked: readonly string[],
  readMedia: ReadonlySet<string>,
  readFacts: ReadonlyMap<string, FileFacts>,
  starts: ReadonlyMap<string, string | null>,
  planned: ReadonlySet<string>,
): MarkedFile[] {
  const out: MarkedFile[] = [];
  const mine = new Set<string>();
  for (const src of new Set(marked)) {
    if (planned.has(src)) continue;
    const facts = readMedia.has(src) ? (readFacts.get(src) ?? null) : null;
    out.push({ src, facts });
    if (facts) mine.add(src);
  }
  const dirs = new Set([...mine].map((m) => path.dirname(m)));
  const mediaIn = new Map<string, string[]>();
  for (const m of readMedia) {
    const dir = path.dirname(m);
    if (dirs.has(dir)) mediaIn.set(dir, [...(mediaIn.get(dir) ?? []), m]);
  }
  const takeOf = (m: string): string | undefined =>
    isAudioFile(m) ? splitTake(path.parse(m).name)?.take : undefined;
  const isTake = (owner: string): boolean => {
    const take = takeOf(owner);
    const tracks = (mediaIn.get(path.dirname(owner)) ?? []).filter((m) => takeOf(m) === take);
    const start = starts.get(owner) ?? null;
    return start !== null && tracks.every((t) => starts.get(t) === start);
  };
  for (const [file, facts] of readFacts) {
    const dir = path.dirname(file);
    if (!dirs.has(dir) || readMedia.has(file) || planned.has(file)) continue;
    let best = 0;
    let owners: string[] = [];
    for (const m of mediaIn.get(dir) ?? []) {
      const n = companionStem(file, m, isTake);
      if (n > best) [best, owners] = [n, [m]];
      else if (n > 0 && n === best) owners.push(m);
    }
    if (best > 0 && owners.every((o) => mine.has(o))) out.push({ src: file, facts });
  }
  return out;
}

/**
 * The last run's verified copies and marked files: the only files `deleteImported` may ever remove.
 * Kept here and not taken from the renderer, which decides what to offer, never what is deleted. A
 * restart forgets it, and so does the next run — deleting is offered only in the run that copied.
 */
let lastRun: {
  id: number;
  sources: string[];
  eventFolders: string[];
  verified: VerifiedCopy[];
  /** The run's entries that are not in `verified`. */
  kept: number;
  marked: MarkedFile[];
} | null = null;
let runCount = 0;

/**
 * Carry out the plan the user checked, unchanged, after the same checks once more — the plan is
 * moments old and the disk may have filled. One file at a time: the card is the bottleneck.
 *
 * Every entry gets a result. Five failures in a row stop the run, and what it did not reach is
 * reported as such; a failed file leaves nothing in the target.
 */
export async function executeImport(
  request: ImportRunRequest,
  onProgress: (progress: ImportProgress) => void,
  platform: NodeJS.Platform = process.platform,
): Promise<ImportRunResult> {
  if (renamesUnderway > 0) {
    // A refused run forgets the last one's set as any run does.
    lastRun = null;
    return {
      results: [],
      copied: 0,
      alreadyThere: 0,
      failed: 0,
      stopped: false,
      error: `Prüfung fehlgeschlagen — ${RENAMING.name}: ${RENAMING.detail}`,
      checks: [RENAMING],
    };
  }
  return underway(() => runImport(request, onProgress, platform));
}

async function runImport(
  request: ImportRunRequest,
  onProgress: (progress: ImportProgress) => void,
  platform: NodeJS.Platform,
): Promise<ImportRunResult> {
  const refused = (error: string, checks?: ImportCheck[]): ImportRunResult => ({
    results: [],
    copied: 0,
    alreadyThere: 0,
    failed: 0,
    stopped: false,
    error,
    checks,
  });

  // Whatever this run does, the last one's verified set no longer stands.
  lastRun = null;
  const check = await preflight(request, platform);
  if (!check.ok) {
    const failed = check.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
    return refused(`Prüfung fehlgeschlagen — ${failed.join('; ')}`, check.checks);
  }

  const copies = request.events.flatMap((e) => e.entries.filter(writes));
  try {
    // The paths as the check resolved them: the OS walks a `..` on disk, so `<card>/x/../…` would
    // otherwise pass as an event's device folder and still leave `<card>/x` behind.
    for (const folder of new Set(copies.map((e) => path.resolve(e.targetFolder)))) {
      await mkdir(folder, { recursive: true });
    }
  } catch (err) {
    return refused(err instanceof Error ? err.message : String(err));
  }

  const progress: ImportProgress = {
    doneFiles: 0,
    totalFiles: copies.length,
    doneBytes: 0,
    totalBytes: check.copyBytes,
    current: null,
  };
  const results: ImportCopyResult[] = [];
  const verified: VerifiedCopy[] = [];
  const reads = request.sources.flatMap((source) => lastRead.get(source) ?? []);
  const readMedia = new Set(reads.flatMap((r) => [...r.media]));
  const readFacts = new Map(reads.flatMap((r) => [...r.facts]));
  const readStarts = new Map(reads.flatMap((r) => [...r.starts]));
  // The plan names a file by what the read found in it. Another card at the same mount point
  // repeats the paths of a reset counter: its file would be copied under this one's name, into
  // this one's event, and then pass for read. Size and mtime as read tell the two apart.
  const differs = (src: string, now: FileFacts): boolean => {
    const read = readFacts.get(src);
    return !!read && (now.size !== read.size || now.mtimeMs !== read.mtimeMs);
  };
  const NOT_AS_READ = 'anders als beim Einlesen — Quelle neu einlesen';
  let inARow = 0;
  let stopped = false;

  const entries = request.events.flatMap(({ eventFolder, entries }) =>
    entries.map((entry) => ({ entry, eventFolder })),
  );
  for (const { entry, eventFolder } of entries) {
    const result = (status: ImportCopyStatus, reason?: string): void => {
      results.push({ src: entry.src, targetPath: entry.targetPath, eventFolder, status, reason });
    };
    if (entry.status === 'already-there') {
      // Another card's file at this path was never compared: it is not "already there".
      const now = await stat(entry.src).catch(() => null);
      if (now && differs(entry.src, now)) {
        result('failed', NOT_AS_READ);
        continue;
      }
      // The plan may be older than the target: a holder deleted since is no longer there.
      const holder = await stat(path.resolve(entry.targetPath)).catch(() => null);
      if (holder) result('already-there');
      else result('failed', 'nicht mehr im Ziel — neu prüfen und kopieren');
      continue;
    }
    if (!writes(entry)) {
      result('not-copied', entry.reason ?? entry.status);
      continue;
    }
    if (stopped) {
      result('not-reached');
      continue;
    }

    progress.current = entry.srcName;
    onProgress({ ...progress });
    const before = progress.doneBytes;
    // The path the check resolved, for the write and for the delete's look at the copy alike.
    const dest = path.resolve(entry.targetPath);
    try {
      // Compared on the handle the copy reads, so nothing can be swapped in between.
      const proof = await copyVerified(
        entry.src,
        dest,
        (bytes) => {
          progress.doneBytes += bytes;
          onProgress({ ...progress });
        },
        (now) => {
          if (differs(entry.src, now)) throw new Error(NOT_AS_READ);
        },
      );
      // A file the walk never saw — a companion put on the card since — is copied, not deleted.
      if (fromTheRead(entry, readMedia) && readFacts.has(entry.src))
        verified.push({ ...proof, src: entry.src, targetPath: dest });
      result('copied');
      inARow = 0;
    } catch (err) {
      result('failed', err instanceof Error ? err.message : String(err));
      // Its bytes count as passed, whatever part was written, so the bar keeps measuring what is
      // left to do.
      progress.doneBytes = before + (check.sizes.get(entry.src) ?? 0);
      inARow += 1;
      if (inARow >= MAX_FAILS_IN_A_ROW) stopped = true;
    }
    progress.doneFiles += 1;
  }
  progress.current = null;
  onProgress({ ...progress });

  const count = (status: ImportCopyStatus): number =>
    results.filter((r) => r.status === status).length;
  const runId = ++runCount;
  const marked = markedFiles(
    request.marked ?? [],
    readMedia,
    readFacts,
    readStarts,
    new Set(entries.map(({ entry }) => entry.src)),
  );
  lastRun = {
    id: runId,
    sources: request.sources,
    eventFolders: request.events.map((e) => e.eventFolder),
    verified,
    kept: entries.length - verified.length,
    marked,
  };
  return {
    results,
    copied: count('copied'),
    alreadyThere: count('already-there'),
    failed: count('failed'),
    stopped,
    runId,
    marked: marked.filter((m) => m.facts !== null).length,
  };
}

/* ---------------------------------------------------- delete the originals -- */

/** macOS writes `._<name>` beside a file on FAT and exFAT; it belongs to that file alone. */
const appleDouble = (file: string): string =>
  path.join(path.dirname(file), `._${path.basename(file)}`);

/** Why an unlink was refused, in the report's words: a locked card is the common case. */
function refusal(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'EROFS' || code === 'EPERM' || code === 'EACCES') {
    return 'schreibgeschützt oder kein Zugriff — nicht gelöscht';
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Delete from the card the originals of the run `runId`'s verified copies, and the files the user
 * marked for deletion in it — those and nothing else: an `already-there` file was matched by size
 * and its first 64 kB only, a failed or unreached one has no copy, and a file the run neither
 * planned nor was told is marked is not known here at all. Ported from rename-by-date's delete step
 * (rename-by-date.pl:2284-2343).
 *
 * Right before each unlink the copy must still be there, the original and the copy must both still
 * have the size the copy was verified at, and the original its mtime then: a card swapped at the
 * same mount point, where one camera's RAW frames all share a size, or a target culled since,
 * leaves its original where it is. A marked file has no copy, so its size and mtime as the read
 * found them are the whole guard, compared exactly. Each file's AppleDouble twin goes with it.
 * Taken once — a second call with the same id finds nothing to delete.
 */
export async function deleteImported(runId: number): Promise<ImportDeleteResult> {
  // Counted as a run: `lastRun` is taken at once, and a folder renamed while its copies are checked
  // would keep every original (safe, but not what the press asked for).
  return underway(() => deleteRun(runId));
}

async function deleteRun(runId: number): Promise<ImportDeleteResult> {
  const run = lastRun;
  if (!run || run.id !== runId) {
    return {
      deleted: 0,
      kept: 0,
      marked: 0,
      failed: [],
      error: 'Löschen geht nur gleich nach dem Kopieren, im selben Lauf — nichts gelöscht',
    };
  }
  lastRun = null;
  // Checked before copying, and again: deleting from inside a target would delete the copies.
  for (const source of run.sources) {
    for (const eventFolder of run.eventFolders) {
      if (await isInside(source, eventFolder)) {
        return {
          deleted: 0,
          kept: run.kept + run.verified.length,
          marked: 0,
          failed: [],
          error: `${source} liegt in ${eventFolder} — nichts gelöscht`,
        };
      }
    }
  }

  let deleted = 0;
  const failed: ImportDeleteFailure[] = [];
  for (const file of run.verified) {
    const [original, copy] = await Promise.all([
      stat(file.src).catch(() => null),
      stat(file.targetPath).catch(() => null),
    ]);
    const problem = !copy?.isFile()
      ? 'Kopie nicht mehr vorhanden — nicht gelöscht'
      : !original
        ? 'Original nicht mehr vorhanden'
        : original.size !== file.size || copy.size !== file.size
          ? 'Größe weicht von der geprüften Kopie ab — nicht gelöscht'
          : original.mtimeMs !== file.mtimeMs
            ? 'Original hat sich seit dem Kopieren geändert (andere Karte?) — nicht gelöscht'
            : null;
    if (problem) {
      failed.push({ src: file.src, reason: problem });
      continue;
    }
    if (await removed(file.src, failed)) deleted += 1;
  }

  let marked = 0;
  for (const { src, facts } of run.marked) {
    const now = facts ? await stat(src).catch(() => null) : null;
    const problem = !facts
      ? 'nicht beim Einlesen gefunden — nicht gelöscht'
      : !now?.isFile()
        ? 'nicht mehr vorhanden'
        : now.size !== facts.size || now.mtimeMs !== facts.mtimeMs
          ? 'anders als beim Einlesen (andere Karte?) — nicht gelöscht'
          : null;
    if (problem) {
      failed.push({ src, reason: problem });
      continue;
    }
    if (await removed(src, failed)) marked += 1;
  }
  return { deleted, kept: run.kept, marked, failed };
}

/** Unlink a file of the card and its AppleDouble twin; a refusal goes into `failed`. */
async function removed(file: string, failed: ImportDeleteFailure[]): Promise<boolean> {
  try {
    await unlink(file);
  } catch (err) {
    failed.push({ src: file, reason: refusal(err) });
    return false;
  }
  // Absent on most cards; a twin that will not go is harmless metadata, never reported.
  await unlink(appleDouble(file)).catch(() => undefined);
  return true;
}
