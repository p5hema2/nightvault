/**
 * Importing a card: which files a walk enters, where each file goes, the sessions, and the plan.
 *
 * **Device-agnostic** (`docs/nightvault-plan.md`, "Entscheidungen"): the import never decides what
 * a card IS. Cards are swapped between devices and one card can hold photos, a camera's videos, a
 * video camera's clips and a recorder's audio at once, so every file is judged by itself — its
 * type, and the `Make`/`Model` or BWF `Originator` it carries.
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
import { joinPath, planCaptureNames, splitTake, type PlanRenamesOptions } from './rename';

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
   * The capture-time ladder plus, where the reader got them, `Make`, `Model`, `MIMEType` and
   * `Originator`. Empty for a file the reader did not open.
   */
  tags: Record<string, string>;
}

type MediaType = 'photo' | 'video' | 'audio';

/**
 * What a file is. The MIME type wins where the reader gave one — ExifTool reads it from the file's
 * content, so an `.MP4` holding only audio is audio — and the extension decides otherwise.
 */
function mediaTypeOf(record: CardRecord): MediaType | null {
  const mime = (record.tags.MIMEType ?? '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'photo';
  if (PHOTO_EXTENSIONS.has(extensionOf(record.name))) return 'photo';
  if (isVideoFile(record.name)) return 'video';
  return isAudioFile(record.name) ? 'audio' : null;
}

/** `make\0model`, lower case, or null when the file names neither. */
function cameraKey(tags: Record<string, string>): string | null {
  const make = (tags.Make ?? '').trim().toLowerCase();
  const model = (tags.Model ?? '').trim().toLowerCase();
  return make || model ? `${make}\u0000${model}` : null;
}

function deviceOf(tags: Record<string, string>): string | null {
  const camera = [tags.Make, tags.Model].map((v) => (v ?? '').trim()).filter(Boolean);
  if (camera.length > 0) return camera.join(' ');
  return (tags.Originator ?? '').trim() || null;
}

/**
 * Sort every file of a card into `DCIM`, `Audio` or `Video`, or say why it is not imported.
 *
 * - a photo goes to `DCIM`;
 * - a video goes to `DCIM` when its `Make`/`Model` equals that of a photo on the same card — the
 *   photo camera's own clips stay with its stills, as Martin's Lumix videos always have — and to
 *   `Video` otherwise, a video without `Make`/`Model` included;
 * - audio goes to `Audio`;
 * - anything else is not imported, with its reason. A file sharing a media file's stem (an XMP, a
 *   `.THM`) is named as that file's companion; whether it travels is the plan's to say.
 */
export function classifyCard(records: readonly CardRecord[]): {
  files: CardFile[];
  skipped: CardSkip[];
} {
  const typed = records.map((record) => ({ record, type: mediaTypeOf(record) }));

  const photoCameras = new Set<string>();
  for (const { record, type } of typed) {
    const key = type === 'photo' ? cameraKey(record.tags) : null;
    if (key) photoCameras.add(key);
  }

  // Stems of the media in each folder, longest first, for the companion reason. An audio file's
  // take stem too: the X8's `261114_0050.bin` belongs to `261114_0050_MIX.wav`.
  const stemsByFolder = new Map<string, { stem: string; name: string }[]>();
  for (const { record, type } of typed) {
    if (!type) continue;
    const dot = record.name.lastIndexOf('.');
    const stem = dot > 0 ? record.name.slice(0, dot) : record.name;
    const list = stemsByFolder.get(record.folder) ?? [];
    list.push({ stem, name: record.name });
    const take = type === 'audio' ? splitTake(stem) : null;
    if (take) list.push({ stem: take.take, name: record.name });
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

    const key = cameraKey(record.tags);
    const destination: ImportDestination =
      type === 'photo'
        ? 'DCIM'
        : type === 'audio'
          ? 'Audio'
          : key && photoCameras.has(key)
            ? 'DCIM'
            : 'Video';
    const found = nameFromTags(record.tags);
    files.push({
      path: record.path,
      folder: record.folder,
      name: record.name,
      size: record.size,
      destination,
      device: deviceOf(record.tags),
      tags: record.tags,
      stamp: found?.stamp.name ?? null,
      tag: found?.tag ?? null,
      epoch: found?.stamp.epoch ?? null,
      ms: found?.stamp.ms ?? 0,
    });
  }
  return { files, skipped };
}

/* ------------------------------------------------------------------ sessions -- */

export const DEFAULT_SESSION_GAP_MINUTES = 90;
export const MIN_SESSION_GAP_MINUTES = 1;
export const MAX_SESSION_GAP_MINUTES = 1440;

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

/** Where a destination's files go inside an event folder. */
export function destinationFolder(eventFolder: string, destination: ImportDestination): string {
  return joinPath(eventFolder, destination);
}

/* ----------------------------------------------------------- existing events -- */

const EVENT_FOLDER = /^(\d{4})-(\d{2})-(\d{2}) - (.+)$/;

/** `YYYY-MM-DD - Event` -> its date and event name; null for any other folder name. */
export function parseEventFolderName(name: string): { date: string; event: string } | null {
  const m = EVENT_FOLDER.exec(name);
  if (!m || !parseStamp(`${m[1]}:${m[2]}:${m[3]} 00:00:00`)) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, event: m[4]! };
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
  /** The name as typed in its earliest session. */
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
 * The event folders of a run: the ticked `sessions` grouped by the name each was given, equal
 * names (`sameEventName`) together, a session without a usable name in none. `sessions` is in time
 * order, and so are the groups, by their earliest session.
 *
 * A name that joins no existing event is ONE new folder, dated by its earliest session; a folder
 * of that date and name that joins nothing by time (no capture-time names, beyond the gap) is still
 * taken under its spelling on disk: NTFS keeps an NFC and an NFD name apart.
 *
 * A name that joins (Task-6: an existing event of that name within a session's gap, under that
 * event's date and spelling, which a set begun after midnight does not share) keeps every session
 * in an existing folder: a session that joins one goes there, one that joins none goes to the
 * nearest folder its name joined. Two nights of a recurring `Überschall` on one card so each find
 * their own folder, a joined session never moves whatever else is ticked, and no new folder is
 * made beside a joined one — a copy stopped part-way plans the rest into the folders it began.
 */
export function eventGroups(
  sessions: readonly CardSession[],
  nameOf: (session: CardSession) => string,
  events: readonly ExistingEvent[],
  gapMinutes: number,
  root: string,
): EventGroup[] {
  const byName: { name: string; sessions: CardSession[] }[] = [];
  for (const session of sessions) {
    const name = nameOf(session);
    if (name === '' || eventNameProblem(name) !== null) continue;
    const group = byName.find((g) => sameEventName(g.name, name));
    if (group) group.sessions.push(session);
    else byName.push({ name, sessions: [session] });
  }

  // Sessions arrive in time order, so every group's sessions stay in it.
  const groups: EventGroup[] = [];
  const add = (name: string, date: string, event: string, session: CardSession): void => {
    const folder = eventFolderPath(root, date, event);
    const group = groups.find((g) => g.folder === folder);
    if (group) group.sessions.push(session);
    else {
      groups.push({
        name,
        date,
        event,
        folder,
        existing: events.some((e) => e.date === date && e.event === event),
        sessions: [session],
      });
    }
  };
  const distance = (s: CardSession, e: ExistingEvent): number =>
    Math.max(0, s.first - e.last!, e.first! - s.last);

  for (const { name, sessions: own } of byName) {
    const named = events.filter((e) => sameEventName(e.event, name));
    const joins = own.map((s) => proposeEvent([s], named, gapMinutes));
    const joined = joins.filter((j): j is ExistingEvent => j !== null);
    if (joined.length === 0) {
      const date = own[0]!.date;
      const event = named.find((e) => e.date === date)?.event ?? name;
      for (const s of own) add(name, date, event, s);
      continue;
    }
    own.forEach((s, i) => {
      const target =
        joins[i] ?? joined.reduce((best, e) => (distance(s, e) < distance(s, best) ? e : best));
      add(name, target.date, target.event, s);
    });
  }
  return groups.sort((a, b) => a.sessions[0]!.index - b.sessions[0]!.index);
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

/**
 * The destinations this import plans. `Video` waits for a recorded video-camera card (Task-7);
 * until then its files are only listed. `Audio` is named by each take's start (`bwfStart`).
 */
export const PLANNED_DESTINATIONS: ReadonlySet<ImportDestination> = new Set(['DCIM', 'Audio']);

/* ---------------------------------------------------------------------- plan -- */

/**
 * What importing `files` into `eventFolder` would do, file by file. Plans the files of the
 * `PLANNED_DESTINATIONS` and ignores the rest.
 *
 * `options.listing` must hold the FULL listing of every target folder — anything already there
 * occupies its name — and of every source folder, whose RAW and XMP files travel with their photo.
 */
export async function planImport(
  files: readonly CardFile[],
  eventFolder: string,
  options: Omit<PlanRenamesOptions, 'consolidateDcim'>,
): Promise<ImportPlanEntry[]> {
  const planned = files.filter((f) => PLANNED_DESTINATIONS.has(f.destination));
  const destinationOf = new Map(planned.map((f) => [f.path, f.destination]));
  // A medium that is not planned here — a video camera's clip the import only lists, a file of a
  // session left unticked — is never a companion of a planned file that shares its stem: it would
  // travel into the wrong folder under another file's time. Out of the SOURCE listings only; a
  // target's listing stays whole, since there every file holds its name.
  const targets = new Set(
    [...PLANNED_DESTINATIONS].map((d) => destinationFolder(eventFolder, d).toLowerCase()),
  );
  const plannedPaths = new Set(planned.map((f) => f.path));
  const listing = new Map(options.listing);
  for (const folder of new Set(planned.map((f) => f.folder))) {
    const names = listing.get(folder);
    if (!names || targets.has(folder.toLowerCase())) continue;
    listing.set(
      folder,
      new Map([...names].filter(([name, path]) => !isCardMedia(name) || plannedPaths.has(path))),
    );
  }
  const plan = await planCaptureNames(
    planned.map((f) => ({ path: f.path, folder: f.folder, name: f.name, tags: f.tags })),
    (source) => destinationFolder(eventFolder, destinationOf.get(source.path)!),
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
