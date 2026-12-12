import { realpath, stat } from 'node:fs/promises';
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
 *
 * On macOS a directory is not enough: a bundle (`X.app`, a `.prefPane`, a `.workflow`) IS a
 * directory, and `openPath` hands it to LaunchServices, which starts or installs it as a double
 * click would. The share is laid out by hand and `2026-10-31 - Set.app` matches the event pattern,
 * so the real path is asked whether it is one: a `.app` name, or a `Contents/Info.plist` inside,
 * which every bundle LaunchServices launches carries. A link to one resolves to it first.
 */
export async function openFolder(
  folderPath: string,
  open: (folder: string) => Promise<string>,
  platform: NodeJS.Platform = process.platform,
): Promise<OpenFolderResult> {
  if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
    return { ok: false, missing: false, error: 'kein absoluter Pfad' };
  }
  let real: string;
  let isDir: boolean;
  try {
    real = await realpath(folderPath);
    isDir = (await stat(real)).isDirectory();
  } catch {
    return { ok: false, missing: true };
  }
  if (!isDir) return { ok: false, missing: false, error: 'kein Ordner' };
  if (platform === 'darwin' && (await isBundle(real))) {
    return { ok: false, missing: false, error: 'ein Programmpaket, kein Ordner' };
  }
  const error = await open(folderPath);
  return error ? { ok: false, missing: false, error } : { ok: true };
}

async function isBundle(dir: string): Promise<boolean> {
  if (/\.app$/i.test(dir)) return true;
  try {
    await stat(path.join(dir, 'Contents', 'Info.plist'));
    return true;
  } catch {
    return false;
  }
}
