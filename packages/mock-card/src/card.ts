import { readFile } from 'node:fs/promises';

/**
 * The recorded cards (`fixtures/cards/README.md`) and how a mock picks its files from them.
 * Read only: this module never writes, so a test can ask it for sessions without a disk.
 */

export const CARDS = [
  'lumix-s5d',
  'tascam-x8',
  'dji-pocket3',
  'dji-osmo360',
  'gopro-hero11',
] as const;
export type CardName = (typeof CARDS)[number];

export type TagValue = string | number;

export interface RecordedFile {
  /** Relative to the card's root, `/`-separated. */
  path: string;
  /** The real size in bytes; a mock's file is far smaller. */
  size: number;
  /** Local wall clock of the file system, `YYYY-MM-DDTHH:MM:SS`. */
  mtime: string;
  /** The tags ExifTool read; an absent tag is not a key. */
  tags: Record<string, TagValue>;
  /**
   * The card's made-up serial number, on each media file: written where its device keeps one (the
   * EXIF `SerialNumber`, a GoPro clip's GPMF, DJI's own record). Never a device's real one.
   */
  serial?: string;
}

export interface RecordedCard {
  /** Every folder, empty ones included; `''` is the root. */
  dirs: string[];
  files: RecordedFile[];
}

interface RecordedJson {
  /** Made up: the recording reads no serial numbers. */
  serial?: string;
  dirs: string[];
  columns: string[];
  files: (TagValue | null)[][];
}

const FIXTURES = new URL('../../../fixtures/cards/', import.meta.url);

export async function loadCard(card: CardName): Promise<RecordedCard> {
  const json = JSON.parse(
    await readFile(new URL(`${card}.json`, FIXTURES), 'utf8'),
  ) as RecordedJson;
  const tagColumns = json.columns.slice(3);
  const files = json.files.map((row) => {
    const tags: Record<string, TagValue> = {};
    // A row ends early where the remaining tags are absent; null is absent too.
    row.slice(3).forEach((value, i) => {
      if (value !== null) tags[tagColumns[i]!] = value;
    });
    const file: RecordedFile = {
      path: String(row[0]),
      size: Number(row[1]),
      mtime: String(row[2]),
      tags,
    };
    if (json.serial !== undefined && tags.MIMEType !== undefined) file.serial = json.serial;
    return file;
  });
  return { dirs: json.dirs, files };
}

/** The cards `--mixed` puts on one card. */
export const MIXED: readonly CardName[] = ['lumix-s5d', 'tascam-x8'];

/**
 * Several cards on one, for the device-agnostic import: the `DCIM/` and `SOUND/` of each — the
 * Lumix's `DCIM/105_PANA`, the X8's `SOUND/`, the Pocket 3's `DCIM/DJI_001`, … Everything else of
 * them (`PRIVATE/`, `.Trashes/`, `dr-1.sys`, the X8's empty folders) stays off it.
 */
export async function loadMixedCard(cards: readonly CardName[] = MIXED): Promise<RecordedCard> {
  const loaded = await Promise.all(cards.map(loadCard));
  const under = (prefix: string) => (p: string) => p === prefix || p.startsWith(`${prefix}/`);
  const media = (p: string) => under('DCIM')(p) || under('SOUND')(p);
  return {
    dirs: ['', ...new Set(loaded.flatMap((c) => c.dirs.filter(media)))],
    files: loaded.flatMap((c) => c.files.filter((f) => media(f.path))),
  };
}

/**
 * The capture-time ladder, best rung first, as `naming.ts` climbs it — down to the tags the
 * recording holds. Its last rung there, `FileModifyDate`, is left out on purpose: every file has an
 * mtime, and it would put `PRIVATE/` and `.Trashes/` into sessions.
 */
const LADDER = [
  'SubSecDateTimeOriginal',
  'DateTimeOriginal',
  'SubSecCreateDate',
  'CreateDate',
  'MediaCreateDate',
];

const STAMP = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?/;

/**
 * A file's capture time as wall-clock milliseconds (the zone is dropped, as the naming does), or
 * undefined for a file that carries no capture time: everything that is not media.
 */
export function captureTime(file: RecordedFile): number | undefined {
  for (const tag of LADDER) {
    const m = STAMP.exec(String(file.tags[tag] ?? ''));
    if (!m) continue;
    const [, y, mo, d, h, mi, s, frac = ''] = m;
    // Fractional seconds pad on the RIGHT: `.5` is 500 ms.
    const ms = Number(frac.padEnd(3, '0').slice(0, 3));
    return Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!, ms);
  }
  return undefined;
}

/** A gap longer than this between two consecutive captures starts a new session. */
export const SESSION_GAP_MS = 90 * 60 * 1000;

/** The card's media in sessions, numbered from 1 in time order, each sorted by capture time. */
export function sessionsOf(files: RecordedFile[]): RecordedFile[][] {
  const media = files
    .map((file) => ({ file, at: captureTime(file) }))
    .filter((m): m is { file: RecordedFile; at: number } => m.at !== undefined)
    .sort((a, b) => a.at - b.at || a.file.path.localeCompare(b.file.path));
  const sessions: RecordedFile[][] = [];
  let last = -Infinity;
  for (const { file, at } of media) {
    if (at - last > SESSION_GAP_MS || sessions.length === 0) sessions.push([]);
    sessions[sessions.length - 1]!.push(file);
    last = at;
  }
  return sessions;
}

export interface SelectOptions {
  /** Only these sessions, numbered from 1; all when absent. */
  sessions?: number[];
  /** At most this many files per session, in whole takes, the earliest first; all when absent. */
  limit?: number;
}

const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const stemOf = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

/** Whether a media file belongs to the take a non-media file names: `261114_0050_MIX.wav` to
 * `261114_0050.bin`. Matched on the stem plus a separator, so `P1_1` cannot claim `P1_10.JPG`. */
function belongsTo(media: RecordedFile, file: RecordedFile): boolean {
  const stem = stemOf(baseOf(file.path));
  const name = baseOf(media.path);
  return (
    dirOf(media.path) === dirOf(file.path) &&
    name.length > stem.length &&
    name.startsWith(stem) &&
    /[^A-Za-z0-9]/.test(name[stem.length]!)
  );
}

/**
 * The files a mock writes. A TAKE is the unit: a media file with every file of its take (the X8
 * writes `_MIX.wav`, `_3-4.wav` and `.bin` for one), or a media file alone. Sessions choose takes,
 * and the limit takes whole takes, the earliest first, while their files fit — so `--limit` counts
 * files as the ticket says, and never writes half a take, which no real card holds. A non-media
 * file of no take (`PRIVATE/`, `.Trashes/`, `dr-1.sys`) is always written, because it is part of
 * what the card looks like.
 */
export function selectFiles(files: RecordedFile[], options: SelectOptions = {}): RecordedFile[] {
  const sessions = sessionsOf(files);
  const missing = options.sessions?.filter((n) => n > sessions.length);
  if (missing?.length) {
    throw new Error(`no session ${missing.join(', ')}: this card has ${sessions.length}`);
  }
  const media = sessions.flat();
  const isMedia = new Set(media);

  // Each file's take, named by the take's non-media file or by the lone media file.
  const takeOf = new Map<RecordedFile, string>(media.map((m) => [m, m.path]));
  for (const file of files) {
    if (isMedia.has(file)) continue;
    const members = media.filter((m) => belongsTo(m, file));
    if (members.length === 0) continue;
    takeOf.set(file, file.path);
    for (const m of members) takeOf.set(m, file.path);
  }
  const sizeOf = new Map<string, number>();
  for (const take of takeOf.values()) sizeOf.set(take, (sizeOf.get(take) ?? 0) + 1);

  const chosen = new Set<string>();
  sessions.forEach((session, i) => {
    if (options.sessions && !options.sessions.includes(i + 1)) return;
    let used = 0;
    for (const take of new Set(session.map((m) => takeOf.get(m)!))) {
      const size = sizeOf.get(take)!;
      if (options.limit !== undefined && used + size > options.limit) break;
      chosen.add(take);
      used += size;
    }
  });
  return files.filter((file) => {
    const take = takeOf.get(file);
    return take === undefined || chosen.has(take);
  });
}
