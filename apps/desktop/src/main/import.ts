/**
 * The import's side effects: the drives, reading a card file by file, and the plan against an
 * event folder. Reads only — nothing here writes, copies or deletes (that is Task-3 and Task-4).
 *
 * What a file IS and where it goes is decided in `@photo-culler/image-utils/import`; this module
 * walks, stats and reads tags, and hands the records over.
 */

import os from 'node:os';
import path from 'node:path';
import { readdir, stat, statfs } from 'node:fs/promises';
import type {
  CardReadProgress,
  CardReadResult,
  ImportDrive,
  ImportPlanRequest,
  ImportPlanResult,
} from '@photo-culler/types';
import {
  PLANNED_DESTINATIONS,
  classifyCard,
  destinationFolder,
  entersDirectory,
  isCardMedia,
  isSkippedFile,
  planImport as planImportEntries,
  type CardRecord,
} from '@photo-culler/image-utils/import';
import { mediaKindOf } from '@photo-culler/image-utils/media';
import {
  WINDOWS_MAX_TARGET_PATH,
  clearContentKeys,
  contentKey,
  listDirectories,
  readCaptureTags,
} from './rename';

/* ------------------------------------------------------------------- drives -- */

/**
 * Where drives are mounted. Every drive is listed — a card is never recognised by its label or
 * its folders, only hinted at.
 *
 * Windows: C: to Z:. A: and B: are left out because probing a floppy controller with no disk can
 * stall for seconds, and no card mounts there.
 */
async function driveRoots(): Promise<string[]> {
  if (process.platform === 'win32') {
    return [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `${letter}:\\`);
  }
  const user = os.userInfo().username;
  const parents =
    process.platform === 'darwin' ? ['/Volumes'] : [`/media/${user}`, `/run/media/${user}`, '/mnt'];
  const roots: string[] = [];
  for (const parent of parents) {
    try {
      for (const entry of await readdir(parent, { withFileTypes: true })) {
        if (entry.isDirectory() || entry.isSymbolicLink())
          roots.push(path.join(parent, entry.name));
      }
    } catch {
      // Not on this system.
    }
  }
  return roots;
}

export async function listDrives(): Promise<ImportDrive[]> {
  const drives = await Promise.all(
    (await driveRoots()).map(async (root): Promise<ImportDrive | null> => {
      let info;
      try {
        info = await statfs(root);
      } catch {
        return null; // no such drive, or no medium in it
      }
      let names: string[] = [];
      try {
        names = (await readdir(root)).map((name) => name.toLowerCase());
      } catch {
        // Mounted but unreadable: listed, without hints.
      }
      return {
        path: root,
        freeBytes: info.bavail * info.bsize,
        totalBytes: info.blocks * info.bsize,
        hasDcim: names.includes('dcim'),
        hasSound: names.includes('sound'),
      };
    }),
  );
  return drives.filter((d): d is ImportDrive => d !== null);
}

/* --------------------------------------------------------------- read a card -- */

/** Safety net against walking a whole disk by mistake. A card has a few dozen folders. */
const MAX_DIRECTORIES = 2000;

/**
 * What the reader takes besides the ladder: the camera of a photo or a video (its photo camera's
 * clips go to DCIM), a recorder's BWF `Originator`, and the MIME type ExifTool takes from the
 * content rather than the name. exifr finds the first two in a still; ExifTool all four.
 */
const IMPORT_TAGS = ['Make', 'Model', 'MIMEType', 'Originator'];

interface Walked {
  path: string;
  folder: string;
  name: string;
  size: number;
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
          const { size } = await stat(filePath);
          return { path: filePath, folder: dir, name: e.name, size };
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
  try {
    const walked = await walkCard(root, (done) => onProgress({ phase: 'walking', done, total: 0 }));

    const media = walked.filter((f) => isCardMedia(f.name)).map((f) => f.path);
    const { tags, unread } = await readCaptureTags(media, {
      viaExifr: (p) => mediaKindOf(p) === 'image',
      extraTags: IMPORT_TAGS,
      onProgress: (done, total) => onProgress({ phase: 'tags', done, total }),
    });

    const records: CardRecord[] = walked.map((f) => ({
      path: f.path,
      folder: f.folder,
      name: f.name,
      size: f.size,
      tags: tags.get(f.path) ?? {},
    }));
    const warning =
      unread.length > 0
        ? `ExifTool hat ${unread.length} Dateien nicht gelesen: sie sind nur nach ihrer ` +
          'Endung einsortiert und nach ihrer Änderungszeit benannt'
        : undefined;
    return { root, ...classifyCard(records), warning };
  } catch (err) {
    return {
      root,
      files: [],
      skipped: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* --------------------------------------------------------------------- plan -- */

/**
 * The plan of an import into one event folder. Reads the target's listing (anything there
 * occupies its name) and, on a name collision, the first 64 kB of both files; writes nothing.
 */
export async function planImport(request: ImportPlanRequest): Promise<ImportPlanResult> {
  try {
    clearContentKeys();
    const targets = [...PLANNED_DESTINATIONS].map((d) => destinationFolder(request.eventFolder, d));
    const sources = new Set(
      request.files.filter((f) => PLANNED_DESTINATIONS.has(f.destination)).map((f) => f.folder),
    );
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
