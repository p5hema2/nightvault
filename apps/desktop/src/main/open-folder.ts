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
 * click would. The target holds folders laid out by hand too, and `2026-10-31 - Set.app` matches
 * the event pattern, so there the REAL path is asked whether it is one — by the extensions
 * LaunchServices runs or installs a bundle by, or a `Contents/Info.plist` inside, which every other
 * launchable bundle carries — and that real path is what is opened, so a link cannot be turned
 * meanwhile. Only there: Windows and Linux open any directory as a folder, and Node's `realpath`
 * has a record of failing on virtual drive letters, where an event's box would then read as gone.
 */
export async function openFolder(
  folderPath: string,
  open: (folder: string) => Promise<string>,
  platform: NodeJS.Platform = process.platform,
): Promise<OpenFolderResult> {
  if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
    return { ok: false, missing: false, error: 'kein absoluter Pfad' };
  }
  const mac = platform === 'darwin';
  let target: string;
  let isDir: boolean;
  try {
    target = mac ? await realpath(folderPath) : folderPath;
    isDir = (await stat(target)).isDirectory();
  } catch {
    return { ok: false, missing: true };
  }
  if (!isDir) return { ok: false, missing: false, error: 'kein Ordner' };
  if (mac && (await isBundle(target))) {
    return { ok: false, missing: false, error: 'ein Programmpaket, kein Ordner' };
  }
  const error = await open(target);
  return error ? { ok: false, missing: false, error } : { ok: true };
}

/** What LaunchServices runs, or offers to install, by the bundle's extension alone. */
const BUNDLE_EXTENSION = /\.(app|workflow|pkg|mpkg|prefpane|saver|qlgenerator|action)$/i;

async function isBundle(dir: string): Promise<boolean> {
  if (BUNDLE_EXTENSION.test(dir)) return true;
  try {
    await stat(path.join(dir, 'Contents', 'Info.plist'));
    return true;
  } catch {
    return false;
  }
}
