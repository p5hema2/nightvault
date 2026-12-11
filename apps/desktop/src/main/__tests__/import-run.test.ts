// @vitest-environment node
// Explicit for the same reason as import.test.ts: the mock-card builder needs a file URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CardFile, ImportPlanEntry, ImportRunRequest } from '@photo-culler/types';

/**
 * The import run on the Task-1 Lumix mock: the preflight, the verified copy, and a second import of
 * the same card. Real files on a real disk, because what matters is what the file system does.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { readCard, planImport, checkImport, executeImport, MAX_FAILS_IN_A_ROW } =
  await import('../import');
const { endExifTool } = await import('../exiftool');

/** The builder, by a path `tsc` does not follow — see import.test.ts. */
const WRITE = path.resolve(__dirname, '../../../../../packages/mock-card/src/write.ts');
const { writeMockCard } = (await import(/* @vite-ignore */ WRITE)) as {
  writeMockCard: (card: string, dir: string, options: { sessions?: number[] }) => Promise<unknown>;
};

const SLOW = 120_000;

let root: string;
let card: string;
let files: CardFile[];

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'import-run-'));
  card = path.join(root, 'card');
  // Sessions 1 and 4: 5 + 34 files, the acceptance's card.
  await writeMockCard('lumix-s5d', card, { sessions: [1, 4] });
  files = (await readCard(card, () => undefined)).files;
}, SLOW);

afterAll(async () => {
  await endExifTool();
  await rm(root, { recursive: true, force: true });
});

const md5 = async (file: string): Promise<string> =>
  createHash('md5')
    .update(await readFile(file))
    .digest('hex');

/** A run into one event folder. */
/** The Lumix mock's device folders in an event folder, with its mock serial. */
const LUMIX_PHOTOS = path.join('Photo', 'Lumix S5D MOCKS5D0001');
const LUMIX_CLIPS = path.join('Video', 'Lumix S5D MOCKS5D0001');

const single = (
  source: string,
  eventFolder: string,
  entries: ImportPlanEntry[],
): ImportRunRequest => ({ sources: [source], events: [{ eventFolder, entries }] });

async function plan(eventFolder: string): Promise<ImportRunRequest> {
  const result = await planImport({ eventFolder, files });
  expect(result.error).toBeUndefined();
  return single(card, eventFolder, result.entries!);
}

/** The request with its one event's entries replaced. */
const withEntries = (request: ImportRunRequest, entries: ImportPlanEntry[]): ImportRunRequest =>
  single(request.sources[0]!, request.events[0]!.eventFolder, entries);

const run = (request: ImportRunRequest) => executeImport(request, () => undefined);

describe('an import run', () => {
  it(
    'copies every file verified, keeps its mtime, and a second run copies nothing',
    async () => {
      expect(files).toHaveLength(39);
      const event = path.join(root, 'out', '2026-09-27 - Test');

      const first = await plan(event);
      const check = await checkImport(first);
      expect(check.checks.filter((c) => !c.ok)).toEqual([]);
      expect(check.ok).toBe(true);
      expect(check.copyFiles).toBe(39);
      // The check writes nothing: not even the event folder.
      await expect(stat(event)).rejects.toThrow();

      const progress: number[] = [];
      const result = await executeImport(first, (p) => progress.push(p.doneFiles));
      expect(result).toMatchObject({ copied: 39, alreadyThere: 0, failed: 0, stopped: false });
      expect(progress.at(-1)).toBe(39);

      for (const entry of first.events[0]!.entries) {
        expect(await md5(entry.targetPath), entry.targetName).toBe(await md5(entry.src));
        const [src, dest] = await Promise.all([stat(entry.src), stat(entry.targetPath)]);
        expect(Math.trunc(dest.mtimeMs / 1000)).toBe(Math.trunc(src.mtimeMs / 1000));
      }
      // The photos into the Lumix's folder in Photo, its clips into its folder in Video.
      const photos = await readdir(path.join(event, LUMIX_PHOTOS));
      const clips = await readdir(path.join(event, LUMIX_CLIPS));
      expect(photos.length + clips.length).toBe(39);
      expect(photos.every((n) => /^2026-\d\d-\d\d \d\d-\d\d-\d\d-\d{3}\.jpg$/.test(n))).toBe(true);
      expect(clips.every((n) => /^2026-\d\d-\d\d \d\d-\d\d-\d\d-\d{3}\.mp4$/.test(n))).toBe(true);
      expect((await readdir(event)).sort()).toEqual(['Photo', 'Video']);

      const second = await plan(event);
      expect(second.events[0]!.entries.every((e) => e.status === 'already-there')).toBe(true);
      expect(await run(second)).toMatchObject({ copied: 0, alreadyThere: 39, failed: 0 });
      expect(await readdir(path.join(event, LUMIX_PHOTOS))).toHaveLength(photos.length);
    },
    SLOW,
  );

  it(
    'reports a file copied under a hash suffix as already there on the second run',
    async () => {
      const event = path.join(root, 'suffix', '2026-09-27 - Test');
      const planned = await plan(event);
      // Another photo already holds the first file's name.
      const taken = planned.events[0]!.entries[0]!.targetPath;
      await mkdir(path.dirname(taken), { recursive: true });
      await writeFile(taken, 'another photo');

      const first = await plan(event);
      expect(first.events[0]!.entries[0]!.status).toBe('hash-suffix');
      expect(await run(first)).toMatchObject({ copied: 39, failed: 0 });
      expect(await readFile(taken, 'utf8')).toBe('another photo');

      const second = await plan(event);
      expect(second.events[0]!.entries.filter((e) => e.status !== 'already-there')).toEqual([]);
      expect(await run(second)).toMatchObject({ copied: 0, alreadyThere: 39 });
    },
    SLOW,
  );

  it(
    'never overwrites a name taken since the plan, and leaves the taker alone',
    async () => {
      const event = path.join(root, 'race', '2026-09-27 - Test');
      const request = await plan(event);
      const [entry] = request.events[0]!.entries;
      await mkdir(entry!.targetFolder, { recursive: true });
      await writeFile(entry!.targetPath, 'arrived after the plan');

      const result = await run(request);
      expect(result.results[0]).toMatchObject({ status: 'failed' });
      expect(result.results[0]!.reason).toMatch(/existiert bereits/);
      expect(await readFile(entry!.targetPath, 'utf8')).toBe('arrived after the plan');
      expect(result).toMatchObject({ copied: 38, failed: 1, stopped: false });
    },
    SLOW,
  );

  it('stops after five failures in a row and reports what it did not reach', async () => {
    const event = path.join(root, 'gone', '2026-09-27 - Test');
    const dcim = path.join(event, 'Photo', 'Unbekannt');
    const entries: ImportPlanEntry[] = Array.from({ length: MAX_FAILS_IN_A_ROW + 2 }, (_, i) => ({
      src: path.join(card, 'pulled', `P${i}.JPG`),
      srcName: `P${i}.JPG`,
      targetFolder: dcim,
      targetName: `2026-09-27 10-00-0${i}-000.jpg`,
      targetPath: path.join(dcim, `2026-09-27 10-00-0${i}-000.jpg`),
      status: 'new',
    }));
    const result = await run(single(card, event, entries));
    expect(result.results.map((r) => r.status)).toEqual([
      ...Array(MAX_FAILS_IN_A_ROW).fill('failed'),
      'not-reached',
      'not-reached',
    ]);
    expect(result.stopped).toBe(true);
    // A failed file leaves nothing behind.
    expect(await readdir(dcim)).toEqual([]);
  });
});

describe('a failed file', () => {
  it.skipIf(process.platform === 'win32')(
    'is removed when it fails after its target was created',
    async () => {
      // A folder opens for reading on POSIX and fails on the first read: the target exists by
      // then, and must not stay behind half written.
      const event = path.join(root, 'half', '2026-09-27 - Test');
      const dcim = path.join(event, 'Photo', 'Unbekannt');
      const result = await run(
        single(card, event, [
          {
            src: path.join(card, 'DCIM'),
            srcName: 'DCIM',
            targetFolder: dcim,
            targetName: '2026-09-27 10-00-00-000.jpg',
            targetPath: path.join(dcim, '2026-09-27 10-00-00-000.jpg'),
            status: 'new',
          },
        ]),
      );
      expect(result.results.map((r) => r.status)).toEqual(['failed']);
      expect(await readdir(dcim)).toEqual([]);
    },
  );

  it(
    'is no longer reported as there when its holder went since the plan',
    async () => {
      const event = path.join(root, 'culled', '2026-09-27 - Test');
      await run(await plan(event));
      const second = await plan(event);
      await rm(second.events[0]!.entries[0]!.targetPath);
      const result = await run(second);
      expect(result.results[0]).toMatchObject({ status: 'failed' });
      expect(result).toMatchObject({ copied: 0, alreadyThere: 38, failed: 1 });
    },
    SLOW,
  );
});

describe('the check', () => {
  const failing = async (request: ImportRunRequest, platform?: NodeJS.Platform) =>
    (await checkImport(request, platform)).checks.filter((c) => !c.ok).map((c) => c.name);

  it('refuses a target inside the source and a source inside the target', async () => {
    const inside = await plan(path.join(card, 'DCIM', '2026-09-27 - Test'));
    expect(await failing(inside)).toEqual(['Ziel liegt nicht in der Quelle']);

    const event = path.join(root, 'around', '2026-09-27 - Test');
    await mkdir(path.join(event, 'card'), { recursive: true });
    const around = { ...(await plan(event)), sources: [path.join(event, 'card')] };
    // Its files are not under the source given here either; that is a refusal of its own.
    expect(await failing(around)).toContain('Quelle liegt nicht im Ziel');
  });

  it.skipIf(process.platform === 'win32')(
    'refuses an event Photo that is a link into the card',
    async () => {
      const event = path.join(root, 'linked', '2026-09-27 - Test');
      await mkdir(event, { recursive: true });
      await symlink(path.join(card, 'DCIM'), path.join(event, 'Photo'));
      expect(await failing(await plan(event))).toContain('Ziel liegt nicht in der Quelle');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'refuses an event Audio that is a link into the card, its Photo real',
    async () => {
      const event = path.join(root, 'linked-audio', '2026-09-27 - Test');
      await mkdir(path.join(event, 'Photo'), { recursive: true });
      await symlink(path.join(card, 'DCIM'), path.join(event, 'Audio'));
      expect(await failing(await plan(event))).toContain('Ziel liegt nicht in der Quelle');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'refuses a device folder that is a link into the card, its destination real',
    async () => {
      const event = path.join(root, 'linked-device', '2026-09-27 - Test');
      await mkdir(path.join(event, 'Photo'), { recursive: true });
      await symlink(path.join(card, 'DCIM'), path.join(event, LUMIX_PHOTOS));
      expect(await failing(await plan(event))).toContain('Ziel liegt nicht in der Quelle');
    },
  );

  it('refuses a relative event folder, a source off the card and a folder off its target', async () => {
    const relative = single(card, path.join('x', '2026-09-27 - Test'), []);
    expect(await failing(relative)).toEqual(['Eventname']);

    const request = await plan(path.join(root, 'foreign', '2026-09-27 - Test'));
    const [entry, ...rest] = request.events[0]!.entries;
    const offCard = { ...entry!, src: path.join(root, 'elsewhere.jpg') };
    expect(await failing(withEntries(request, [offCard, ...rest]))).toEqual([
      'Quellen auf der Karte',
    ]);
    // An empty target path names no file, and its folder is anybody's: refused, nothing made.
    const noPath = { ...entry!, targetFolder: path.join(card, 'made'), targetPath: '' };
    expect(await failing(withEntries(request, [noPath, ...rest]))).toEqual([
      'Ziele im Event-Ordner',
    ]);
    expect((await run(withEntries(request, [noPath, ...rest]))).error).toBeDefined();
    await expect(stat(path.join(card, 'made'))).rejects.toThrow();
    // A `..` that climbs back into the device folder is that folder, and nothing is made on the way.
    const detour = path.join(card, 'detour');
    const climbing = {
      ...entry!,
      targetFolder: `${detour}${path.sep}..${path.sep}${path.relative(card, entry!.targetFolder)}`,
    };
    const climbed = await run(withEntries(request, [climbing]));
    expect(climbed.results.map((r) => r.status)).toEqual(['copied']);
    await expect(stat(detour)).rejects.toThrow();
    const offTarget = { ...entry!, targetFolder: path.join(root, 'made', 'up') };
    expect(await failing(withEntries(request, [offTarget, ...rest]))).toEqual([
      'Ziele im Event-Ordner',
    ]);
    // A file goes into a device folder, never into a destination itself or below a device folder.
    const photo = path.join(request.events[0]!.eventFolder, 'Photo');
    const hidden = path.join(photo, '.photo-culler-thumbs');
    for (const folder of [photo, hidden, path.join(entry!.targetFolder, 'deeper')]) {
      const misplaced = {
        ...entry!,
        targetFolder: folder,
        targetPath: path.join(folder, entry!.targetName),
      };
      expect(await failing(withEntries(request, [misplaced, ...rest])), folder).toEqual([
        'Ziele im Event-Ordner',
      ]);
    }
  });

  it('refuses a target holding counter-style names', async () => {
    const event = path.join(root, 'counters', '2026-09-27 - Test');
    await mkdir(path.join(event, LUMIX_PHOTOS), { recursive: true });
    await writeFile(path.join(event, LUMIX_PHOTOS, '2026-09-27 10-00-00-000-2.jpg'), 'x');
    expect(await failing(await plan(event))).toEqual(['keine Zähler-Namen im Ziel']);
  });

  it('refuses a path past the MAX_PATH budget on Windows only', async () => {
    const event = path.join(root, 'x'.repeat(200), '2026-09-27 - Test');
    const request = single(card, event, []);
    expect(await failing(request, 'win32')).toEqual(['MAX_PATH-Budget']);
    expect(await failing(request, 'linux')).toEqual([]);
  });

  it('refuses an event folder Windows cannot name, and a target outside the event', async () => {
    const bad = single(card, path.join(root, '2026-09-27 - Gig.'), []);
    expect(await failing(bad)).toEqual(['Eventname']);

    const event = path.join(root, 'stray', '2026-09-27 - Test');
    const request = await plan(event);
    const [entry, ...rest] = request.events[0]!.entries;
    const elsewhere = { ...entry!, targetPath: path.join(root, 'stray', entry!.targetName) };
    expect(await failing(withEntries(request, [elsewhere, ...rest]))).toEqual([
      'Ziele im Event-Ordner',
    ]);
    // A copy is refused by the same checks, before it writes anything.
    const result = await run(withEntries(request, [elsewhere, ...rest]));
    expect(result.error).toMatch(/Ziele im Event-Ordner/);
    expect(result.results).toEqual([]);
    await expect(stat(event)).rejects.toThrow();
  });
});

describe('another card in the slot', () => {
  it('refuses a file that is not what the read found, and copies the rest', async () => {
    // A reset counter on another card repeats the path: here, the same path with another mtime.
    const event = path.join(root, 'swapped', '2026-09-27 - Test');
    const request = await plan(event);
    const swapped = request.events[0]!.entries.find((e) => e.status === 'new')!;
    const { atime, mtime } = await stat(swapped.src);
    await utimes(swapped.src, atime, new Date(mtime.getTime() + 60_000));
    try {
      const result = await run(request);
      const own = result.results.find((r) => r.src === swapped.src)!;
      expect(own.status).toBe('failed');
      expect(own.reason).toContain('anders als beim Einlesen');
      await expect(stat(swapped.targetPath)).rejects.toThrow();
      expect(result.copied).toBe(request.events[0]!.entries.length - 1);
    } finally {
      await utimes(swapped.src, atime, mtime);
    }
  });

  it('does not call a file "already there" that is not what the read found', async () => {
    const event = path.join(root, 'swapped-there', '2026-09-27 - Test');
    const request = await plan(event);
    const first = request.events[0]!.entries[0]!;
    const there = { ...first, status: 'already-there' as const };
    const { atime, mtime } = await stat(first.src);
    await utimes(first.src, atime, new Date(mtime.getTime() + 60_000));
    try {
      const result = await run(withEntries(request, [there]));
      expect(result.results[0]).toMatchObject({ status: 'failed' });
      expect(result.results[0]!.reason).toContain('anders als beim Einlesen');
    } finally {
      await utimes(first.src, atime, mtime);
    }
  });
});
