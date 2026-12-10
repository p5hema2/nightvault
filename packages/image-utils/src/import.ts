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
  ImportDestination,
  ImportPlanEntry,
  ImportStatus,
  RenamePlanEntry,
} from '@photo-culler/types';
import { isAudioFile, mediaKindOf } from './media';
import { nameFromTags, validateComponent } from './naming';
import { joinPath, planCaptureNames, type PlanRenamesOptions } from './rename';

export type { CardFile, CardSkip, ImportDestination, ImportPlanEntry, ImportStatus };

/* ------------------------------------------------------------------ the walk -- */

/**
 * Folders a card walk never enters, by name, case-insensitively — besides every dot-folder, which
 * covers `.Trashes`, `.Spotlight-V100`, `.fseventsd` and the culler's own `.photo-culler-thumbs`.
 *
 * These two are the drive's, not the card's. `PRIVATE` has a rule of its own below.
 */
const SKIPPED_DIRECTORIES = new Set(['system volume information', '$recycle.bin']);

/**
 * `PRIVATE` is a camera's database (the Lumix keeps `PANA_GRP` there: `CONTENTS.*`, `FILEINFO.TBL`),
 * not media — except one folder inside it: AVCHD cameras write their clips to
 * `PRIVATE/AVCHD/BDMV/STREAM/*.MTS`. The Perl skipped all of `PRIVATE` and those clips with it;
 * the plan says to stop doing that (`docs/nightvault-plan.md`, P1). So `PRIVATE` is entered for
 * that one child and nothing else of it gives an entry.
 */
const PRIVATE = 'private';
const PRIVATE_MEDIA = 'avchd';

/** Whether a walk enters the folder `name`, a child of the folder named `parentName`. */
export function entersDirectory(name: string, parentName: string): boolean {
  const lower = name.toLowerCase();
  if (name.startsWith('.')) return false;
  if (parentName.toLowerCase() === PRIVATE) return lower === PRIVATE_MEDIA;
  return lower === PRIVATE || !SKIPPED_DIRECTORIES.has(lower);
}

/**
 * Whether a file gives no entry at all: dotfiles (AppleDouble `._*`, `.DS_Store`, the culler's
 * `.photo-culler-results.json`), the results file's pre-1.2.0 name, and anything lying directly
 * in `PRIVATE`.
 */
export function isSkippedFile(name: string, parentName: string): boolean {
  return (
    name.startsWith('.') ||
    name.toLowerCase() === 'photo-culler-results.json' ||
    parentName.toLowerCase() === PRIVATE
  );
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
  const kind = mediaKindOf(record.name);
  if (kind === 'image') return 'photo';
  if (kind === 'video') return 'video';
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
 * - anything else is not imported, with its reason. A file sharing a media file's stem (a RAW, an
 *   XMP) says so: the plan carries it along with that file.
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

  // Stems of the media in each folder, longest first, for the companion reason.
  const stemsByFolder = new Map<string, { stem: string; name: string }[]>();
  for (const { record, type } of typed) {
    if (!type) continue;
    const dot = record.name.lastIndexOf('.');
    const stem = dot > 0 ? record.name.slice(0, dot) : record.name;
    const list = stemsByFolder.get(record.folder) ?? [];
    list.push({ stem, name: record.name });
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
        reason: owner ? `gehört zu ${owner.name}, kommt mit ihr` : 'kein Foto, Video oder Audio',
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

/**
 * The destinations this import plans. `Audio` waits for the X8's start-time rule (Task-5) and
 * `Video` for a recorded video-camera card (Task-7); until then their files are only listed.
 */
export const PLANNED_DESTINATIONS: ReadonlySet<ImportDestination> = new Set(['DCIM']);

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
  const plan = await planCaptureNames(
    planned.map((f) => ({ path: f.path, folder: f.folder, name: f.name, tags: f.tags })),
    (source) => destinationFolder(eventFolder, destinationOf.get(source.path)!),
    options,
  );
  return plan.entries.map(importEntry);
}

/** A `~hash` suffix, as `planWith` appends it: a tilde and four hex digits of the content key. */
const HASH_SUFFIX = /~[0-9a-f]{4}(?:\.|$)/;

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
