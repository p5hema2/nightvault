import { lstat, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import type { EventRenameResult } from '@photo-culler/types';
import {
  eventFolderNameProblem,
  folderNameKey,
  parseEventFolderName,
} from '@photo-culler/image-utils/import';
import { isSameFile } from './rename';

/**
 * Rename one existing event folder of the import's target or share root, in place and as a whole
 * (Task-19). `root` is the column's root as the settings name it, read by the caller in main; the
 * folder and the name come from the renderer, so they are input: the folder must be a directory
 * directly in `root` named `YYYY-MM-DD - Event`, and the new name pass `eventFolderNameProblem`.
 * `held` says why the import's run holds the folder now (`importHolds`).
 *
 * Never onto another folder. `fs.rename` replaces an EMPTY directory silently on POSIX (Windows
 * refuses), and Node has no no-replace flag for a directory — `mkdir` would reserve the name, but
 * Windows then refuses the rename onto it. So the name is asked of the root's listing, case aside
 * as NTFS takes it, and of the file system at the destination, which for a change of case alone
 * must answer the folder itself (`isSameFile`, `ino` + `dev`), as `renameNoReplace` asks. What
 * remains is the moment between that check and the rename.
 *
 * Nothing inside the folder is read: on Google Drive for desktop a rename is synced as a rename of
 * the Drive folder, its ID and links kept, and reading content would download it.
 */
export async function renameEventFolder(
  root: string,
  folder: unknown,
  name: unknown,
  held: (folder: string) => string | null = () => null,
): Promise<EventRenameResult> {
  const refuse = (error: string): EventRenameResult => ({ ok: false, error });
  if (typeof folder !== 'string' || typeof name !== 'string') return refuse('ungültige Anfrage');
  if (root.trim() === '' || !path.isAbsolute(root.trim())) return refuse('kein Ordner gewählt');
  if (!path.isAbsolute(folder)) return refuse('kein absoluter Pfad');
  const dir = path.resolve(root.trim());
  const src = path.resolve(folder);
  const old = path.basename(src);
  if (path.dirname(src) !== dir || !parseEventFolderName(old)) {
    return refuse('kein Eventordner dieser Spalte');
  }
  const problem = eventFolderNameProblem(name);
  if (problem) return refuse(problem);
  if (name === old) return { ok: true, path: src };
  const why = held(src);
  if (why) return refuse(why);

  try {
    if (!(await lstat(src)).isDirectory()) return refuse('kein Ordner');
  } catch (err) {
    return refuse(reason(err));
  }
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    return refuse(reason(err));
  }
  const key = folderNameKey(name);
  const taken = names.find((n) => n !== old && folderNameKey(n) === key);
  if (taken !== undefined) return refuse(`Gibt es schon: ${taken}`);
  const dest = path.join(dir, name);
  // The listing is a moment old: whatever sits at the destination now must be the folder itself.
  // Not asked for a change of case (or of NFC/NFD) alone — the listing has just shown no other
  // entry of that key, and a streamed drive (Google Drive for desktop) may report `ino` 0, which
  // `isSameFile` must take as "different".
  const sameKey = folderNameKey(old) === key;
  if (!sameKey && (await exists(dest)) && !(await isSameFile(src, dest))) {
    return refuse(`Gibt es schon: ${name}`);
  }

  // Windows refuses while any handle is open inside — Explorer showing it (the box's folder button
  // invites that), the indexer, a virus scanner. A short backoff, never a long one: the user sees
  // the refusal and closes the window.
  const delays = [0, 150];
  for (let attempt = 0; ; attempt++) {
    if (delays[attempt]! > 0) await new Promise((r) => setTimeout(r, delays[attempt]));
    // Asked again right before the rename: a check or a copy may have started during the reads.
    const now = held(src);
    if (now) return refuse(now);
    try {
      await rename(src, dest);
      return { ok: true, path: dest };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const transient = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (!transient || attempt === delays.length - 1) return refuse(reason(err));
    }
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** What the box says after *Umbenennen nicht möglich:*. */
function reason(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return 'Ordner nicht gefunden';
  if (code === 'EROFS') return 'schreibgeschützt';
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return `in einem anderen Programm geöffnet oder schreibgeschützt (${code})`;
  }
  return err instanceof Error ? err.message : String(err);
}
