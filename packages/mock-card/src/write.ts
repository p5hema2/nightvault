import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MIXED,
  loadCard,
  loadMixedCard,
  selectFiles,
  type CardName,
  type RecordedFile,
  type SelectOptions,
} from './card.ts';
import { filler, jpeg, mp4, wav } from './formats.ts';

export interface MockOptions extends SelectOptions {
  /** The X8's `SOUND/` and the Lumix's `DCIM/` on one card, whichever card is named. */
  mixed?: boolean;
  /** These cards' `DCIM/` and `SOUND/` on one card, besides the one named (`loadMixedCard`). */
  with?: readonly CardName[];
}

export interface MockResult {
  dirs: number;
  files: number;
}

/** The recorded mtime is the local wall clock, so it is set as local time here. */
function localTime(mtime: string): Date {
  const [date = '', time = ''] = mtime.split('T');
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi, s] = time.split(':').map(Number);
  return new Date(y!, mo! - 1, d!, h!, mi!, s!);
}

function contentOf(file: RecordedFile, note: string): Buffer {
  switch (file.tags.MIMEType) {
    case 'image/jpeg':
      return jpeg(file.tags, note, file.serial);
    case 'video/mp4':
      return mp4(file.tags, note, file.serial);
    case 'audio/x-wav':
      return wav(file.tags, note);
    default:
      return filler(note);
  }
}

/** Files written at once; the full Lumix card is ~7500 files and ~700 MB of JPEG. */
const CONCURRENCY = 16;

/**
 * Writes a mock of `card` into `dir`. The folder must be absent or empty: a mock never writes over
 * anything, so a slip of the path cannot touch a real card or an archive.
 */
export async function writeMockCard(
  card: CardName,
  dir: string,
  options: MockOptions = {},
): Promise<MockResult> {
  const existing = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  if (existing.length > 0)
    throw new Error(`${dir} is not empty; a mock card is written only into an empty folder`);

  const several = options.mixed
    ? MIXED
    : options.with?.length
      ? [card, ...options.with.filter((c) => c !== card)]
      : null;
  const recorded = several ? await loadMixedCard(several) : await loadCard(card);
  const label = options.mixed ? 'mixed' : several ? several.join('+') : card;
  const files = selectFiles(recorded.files, options);

  for (const d of recorded.dirs) await mkdir(join(dir, d), { recursive: true });

  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const file = files[next++]!;
      const target = join(dir, file.path);
      await mkdir(dirname(target), { recursive: true });
      // 'wx': never replace a file, even one that appeared after the emptiness check.
      await writeFile(target, contentOf(file, `nightvault mock card ${label}: ${file.path}`), {
        flag: 'wx',
      });
      const at = localTime(file.mtime);
      await utimes(target, at, at);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { dirs: recorded.dirs.length, files: files.length };
}
