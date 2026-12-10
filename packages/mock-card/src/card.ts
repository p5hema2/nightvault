import { readFile } from 'node:fs/promises';

/**
 * The recorded cards (`fixtures/cards/README.md`) and how a mock picks its files from them.
 * Read only: this module never writes, so a test can ask it for sessions without a disk.
 */

export const CARDS = ['lumix-s5d', 'tascam-x8'] as const;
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
}

export interface RecordedCard {
  /** Every folder, empty ones included; `''` is the root. */
  dirs: string[];
  files: RecordedFile[];
}

interface RecordedJson {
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
    return { path: String(row[0]), size: Number(row[1]), mtime: String(row[2]), tags };
  });
  return { dirs: json.dirs, files };
}

/**
 * The `--mixed` card: the X8's `SOUND/` and the Lumix's `DCIM/` on one card, for the device-agnostic
 * import. Everything else of both cards (`PRIVATE/`, `.Trashes/`, `dr-1.sys`, the X8's empty
 * folders) stays off it.
 */
export async function loadMixedCard(): Promise<RecordedCard> {
  const [lumix, x8] = await Promise.all([loadCard('lumix-s5d'), loadCard('tascam-x8')]);
  const under = (prefix: string) => (p: string) => p === prefix || p.startsWith(`${prefix}/`);
  const dcim = under('DCIM');
  const sound = under('SOUND');
  return {
    dirs: ['', ...lumix.dirs.filter(dcim), ...x8.dirs.filter(sound)],
    files: [...lumix.files.filter((f) => dcim(f.path)), ...x8.files.filter((f) => sound(f.path))],
  };
}

/** The capture-time ladder, best rung first, as `naming.ts` climbs it. */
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
  /** At most this many media files per session, the earliest first; all when absent. */
  limit?: number;
}

const dirOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const stemOf = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

/**
 * The media file a non-media file travels with, if any: the X8's `261114_0050.bin` belongs to the
 * take `261114_0050_MIX.wav` beside it. Matched on the stem plus a separator, so `P1_1` cannot
 * claim `P1_10.JPG`.
 */
function takeOf(file: RecordedFile, media: RecordedFile[]): RecordedFile | undefined {
  const dir = dirOf(file.path);
  const stem = stemOf(baseOf(file.path));
  return media.find((m) => {
    const name = baseOf(m.path);
    return (
      dirOf(m.path) === dir &&
      name.length > stem.length &&
      name.startsWith(stem) &&
      /[^A-Za-z0-9]/.test(name[stem.length]!)
    );
  });
}

/**
 * The files a mock writes. Sessions and the limit choose among the MEDIA; a non-media file that
 * belongs to a take follows it, and every other non-media file (`PRIVATE/`, `.Trashes/`,
 * `dr-1.sys`) is always written, because it is part of what the card looks like.
 */
export function selectFiles(files: RecordedFile[], options: SelectOptions = {}): RecordedFile[] {
  const sessions = sessionsOf(files);
  const missing = options.sessions?.filter((n) => n > sessions.length);
  if (missing?.length) {
    throw new Error(`no session ${missing.join(', ')}: this card has ${sessions.length}`);
  }
  const media = sessions.flat();
  const chosen = new Set<RecordedFile>();
  sessions.forEach((session, i) => {
    if (options.sessions && !options.sessions.includes(i + 1)) return;
    session.slice(0, options.limit ?? session.length).forEach((f) => chosen.add(f));
  });
  const isMedia = new Set(media);
  return files.filter((file) => {
    if (isMedia.has(file)) return chosen.has(file);
    const take = takeOf(file, media);
    return take === undefined || chosen.has(take);
  });
}
