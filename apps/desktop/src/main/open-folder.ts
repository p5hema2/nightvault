import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { OpenFolderResult } from '@photo-culler/types';

/**
 * Open one folder of the import view in the OS file manager (Task-18).
 *
 * `shell.openPath` on a FILE runs it with its default program, and the path comes from the
 * renderer: so only a path `stat` proves a directory is handed to it. `stat` is also the only way
 * to tell a pulled card or an offline Drive from a success, as for `REVEAL_IN_FOLDER`. The opener
 * is passed in so the guard is tested without Electron; it answers an error as a string, empty on
 * success.
 */
export async function openFolder(
  folderPath: string,
  open: (folder: string) => Promise<string>,
): Promise<OpenFolderResult> {
  if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
    return { ok: false, missing: false, error: 'kein absoluter Pfad' };
  }
  let isDir: boolean;
  try {
    isDir = (await stat(folderPath)).isDirectory();
  } catch {
    return { ok: false, missing: true };
  }
  if (!isDir) return { ok: false, missing: false, error: 'kein Ordner' };
  const error = await open(folderPath);
  return error ? { ok: false, missing: false, error } : { ok: true };
}
