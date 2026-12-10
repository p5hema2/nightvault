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
  isSkippedFile,
  planImport as planImportEntries,
  type CardRecord,
} from '@photo-culler/image-utils/import';
import { isAudioFile, mediaKindOf } from '@photo-culler/image-utils/media';
import { fileModifyDateTag, readImportTags } from '@photo-culler/image-utils/metadata';
import { readTimestampTags } from './exiftool';
import { withFileLock } from './file-lock';
import { clearContentKeys, contentKey, listDirectories, WINDOWS_MAX_TARGET_PATH } from './rename';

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

/** exifr reads in flight; see LADDER_CONCURRENCY in `./rename` for the reasoning. */
const STILL_CONCURRENCY = 16;

/**
 * What ExifTool reads from a video or an audio file besides the ladder: the camera of a video
 * (its photo camera's clips go to DCIM), a recorder's BWF `Originator`, and the MIME type it
 * takes from the content rather than the name.
 */
const EXIFTOOL_IMPORT_TAGS = ['Make', 'Model', 'MIMEType', 'Originator'];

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

  const walk = async (dir: string): Promise<void> => {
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
    const parent = path.basename(dir);

    const files = entries.filter((e) => e.isFile() && !isSkippedFile(e.name, parent));
    const stats = await Promise.all(
      files.map(async (e) => {
        const filePath = path.join(dir, e.name);
        try {
          const info = await stat(filePath);
          return {
            path: filePath,
            folder: dir,
            name: e.name,
            size: info.size,
            mtimeMs: info.mtimeMs,
          };
        } catch {
          return null; // gone between the listing and the stat
        }
      }),
    );
    for (const s of stats) if (s) found.push(s);
    onFound(found.length);

    for (const e of entries) {
      if (e.isDirectory() && entersDirectory(e.name, parent)) await walk(path.join(dir, e.name));
    }
  };

  await walk(root);
  return found;
}

/**
 * Read a card file by file: walk it, read each media file's tags, classify.
 *
 * Stills go through exifr (0.63 ms each, with `Make`/`Model` from the same parse); videos and
 * audio through ExifTool, which alone reads an MP4's `moov` atom and a WAV's `bext` chunk — about
 * 28 ms each, which is why this reports progress. Anything else is not opened at all.
 */
export async function readCard(
  root: string,
  onProgress: (progress: Omit<CardReadProgress, 'readId'>) => void,
): Promise<CardReadResult> {
  try {
    const walked = await walkCard(root, (done) => onProgress({ phase: 'walking', done, total: 0 }));

    const stills = walked.filter((f) => mediaKindOf(f.name) === 'image');
    const others = walked.filter((f) => mediaKindOf(f.name) === 'video' || isAudioFile(f.name));
    const total = stills.length + others.length;
    let done = 0;
    const tags = new Map<string, Record<string, string>>();

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < stills.length) {
        const file = stills[next++]!;
        // Inside the per-file lock: a rating write in the culler renames over this very file.
        tags.set(file.path, await withFileLock(file.path, () => readImportTags(file.path)));
        onProgress({ phase: 'tags', done: ++done, total });
      }
    };
    await Promise.all(Array.from({ length: Math.min(STILL_CONCURRENCY, stills.length) }, worker));

    const base = done;
    const read = await readTimestampTags(
      others.map((f) => f.path),
      (n) => onProgress({ phase: 'tags', done: base + n, total }),
      EXIFTOOL_IMPORT_TAGS,
    );
    for (const [filePath, values] of read) tags.set(filePath, values);

    const media = new Set([...stills, ...others].map((f) => f.path));
    const records: CardRecord[] = walked.map((f) => ({
      path: f.path,
      folder: f.folder,
      name: f.name,
      size: f.size,
      // The ladder's bottom rung for every media file, from the walk's stat — a file whose read
      // failed still has its mtime. ExifTool's own FileModifyDate, where it read one, wins.
      tags: media.has(f.path)
        ? { FileModifyDate: fileModifyDateTag(f.mtimeMs), ...tags.get(f.path) }
        : {},
    }));
    return { root, ...classifyCard(records) };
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
        if (isSkippedFile(path.basename(filePath), path.basename(folder))) names.delete(key);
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
