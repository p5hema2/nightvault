// @vitest-environment node
// Explicit: vitest 4 no longer reads `environmentMatchGlobs`, so without this the suite runs in
// jsdom, where `import.meta.url` is no file URL and the mock-card builder cannot find its fixtures.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CardReadResult } from '@photo-culler/types';
import { buildSessions } from '@photo-culler/image-utils/import';

/**
 * The card reader and the plan on the Task-1 mock cards: real folders, real files carrying the
 * recorded tags, read by exifr and the real ExifTool. The mocks come from the mock-card builder,
 * the same `writeMockCard` that `pnpm mock-card` runs for an acceptance.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { readCard, planImport } = await import('../import');
const { endExifTool } = await import('../exiftool');

/**
 * The builder, imported by a path `tsc` does not follow: its `.ts`-suffixed imports and its place
 * outside this package break the composite `tsc -b` project (TS6307, TS5097), while vitest runs it
 * as it runs this file. A child process running the CLI would need Node's type stripping, which
 * `engines` (Node >= 20.19) does not promise.
 */
const WRITE = path.resolve(__dirname, '../../../../../packages/mock-card/src/write.ts');
const { writeMockCard } = (await import(/* @vite-ignore */ WRITE)) as {
  writeMockCard: (card: string, dir: string, options: MockOptions) => Promise<unknown>;
};

interface MockOptions {
  mixed?: boolean;
  sessions?: number[];
  limit?: number;
  with?: string[];
}

/** Generous: the full Lumix mock is 7515 files and ~660 MB, and CI runs on Windows too. */
const SLOW = 300_000;

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'import-'));
});

afterAll(async () => {
  await endExifTool();
  await rm(root, { recursive: true, force: true });
});

async function mockCard(card: string, dir: string, options: MockOptions = {}): Promise<void> {
  await writeMockCard(card, dir, options);
}

const posix = (p: string): string => p.split(path.sep).join('/');

function readQuietly(dir: string): Promise<CardReadResult> {
  return readCard(dir, () => undefined);
}

describe('readCard on the Lumix mock', () => {
  let card: CardReadResult;

  beforeAll(async () => {
    const dir = path.join(root, 'lumix');
    await mockCard('lumix-s5d', dir);
    card = await readQuietly(dir);
  }, SLOW);

  it('gives its ten sessions with the recorded counts', () => {
    expect(card.error).toBeUndefined();
    const { sessions, undated } = buildSessions(card.files, 90);
    expect(sessions.map((s) => s.files.length)).toEqual([
      5, 536, 210, 34, 2915, 30, 26, 250, 2590, 786,
    ]);
    expect(undated).toEqual([]);
  });

  it('keeps the night of 2026-10-31 across midnight as one session', () => {
    const { sessions } = buildSessions(card.files, 90);
    const night = sessions.find((s) => s.files.length === 2915)!;
    expect(night.start.slice(0, 16)).toBe('2026-10-31 21-30');
    expect(night.end.slice(0, 16)).toBe('2026-11-01 00-09');
    expect(night.date).toBe('2026-10-31');
  });

  it('puts the photos into Photo and the MP4s into Video, by their EXIF local time', () => {
    expect(card.files).toHaveLength(7382);
    const mp4s = card.files.filter((f) => f.name.endsWith('.MP4'));
    expect(mp4s).toHaveLength(75);
    expect(mp4s.every((f) => f.destination === 'Video')).toBe(true);
    expect(card.files.filter((f) => f.destination === 'Photo')).toHaveLength(7382 - 75);
    // The serial the mock carries in the EXIF block of every file, as the camera does its own.
    expect(new Set(card.files.map((f) => f.device))).toEqual(new Set(['Lumix S5D MOCKS5D0001']));
    const mp4 = card.files.find((f) => f.name === 'P1055859.MP4')!;
    // MediaCreateDate is UTC, 19:54:52; the EXIF rung above it is the local time.
    expect(mp4.stamp).toBe('2026-10-09 21-54-52-566');
  });

  it('gives no entry for PRIVATE/ and .Trashes/', () => {
    const all = [...card.files.map((f) => f.path), ...card.skipped.map((s) => s.path)].map(posix);
    expect(all.filter((p) => p.includes('/PRIVATE/') || p.includes('/.Trashes/'))).toEqual([]);
    expect(card.skipped).toEqual([]);
    expect(card.warning).toBeUndefined();
  });
});

describe('readCard on the mixed mock', () => {
  it(
    'sorts the JPGs into Photo, the Lumix MP4s into Video and the WAVs into Audio',
    async () => {
      const dir = path.join(root, 'mixed');
      await mockCard('lumix-s5d', dir, { mixed: true });
      const card = await readQuietly(dir);

      expect(card.error).toBeUndefined();
      const byExt = (ext: string) => card.files.filter((f) => f.name.toLowerCase().endsWith(ext));
      expect(byExt('.jpg').length).toBeGreaterThan(0);
      expect(byExt('.jpg').every((f) => f.destination === 'Photo')).toBe(true);
      expect(byExt('.mp4').length).toBe(75);
      expect(byExt('.mp4').every((f) => f.destination === 'Video')).toBe(true);
      expect(byExt('.wav')).toHaveLength(26);
      expect(byExt('.wav').every((f) => f.destination === 'Audio')).toBe(true);
      // A recorder writes no serial: its folder is its name alone.
      expect(byExt('.wav')[0]!.device).toBe('Portacapture X8');
      // The X8's .bin is no media of its own; it travels with its take.
      expect(card.skipped).toHaveLength(13);
      expect(card.skipped.every((s) => s.reason.startsWith('Begleitdatei von '))).toBe(true);
    },
    SLOW,
  );
});

describe('readCard and planImport on the X8 mock', () => {
  let dir: string;
  let card: CardReadResult;

  beforeAll(async () => {
    dir = path.join(root, 'x8');
    await mockCard('tascam-x8', dir);
    card = await readQuietly(dir);
  }, SLOW);

  const stampOf = (name: string): string | null | undefined =>
    card.files.find((f) => f.name === name)?.stamp;

  it('dates each take by its start, read from bext by the real ExifTool', () => {
    expect(card.error).toBeUndefined();
    expect(card.warning).toBeUndefined();
    expect(card.files).toHaveLength(26);
    expect(card.files.every((f) => f.destination === 'Audio' && f.tag === 'TimeReference')).toBe(
      true,
    );
    expect(stampOf('261114_0050_MIX.wav')).toBe('2026-11-14 20-45-02-952');
    expect(stampOf('261114_0050_3-4.wav')).toBe('2026-11-14 20-45-02-952');
    // 3599.904 s per take: each following one starts 0.096 s earlier on the clock.
    expect(stampOf('261115_0054_MIX.wav')).toBe('2026-11-15 00-45-02-568');
    expect(stampOf('261128_0064_MIX.wav')).toBe('2026-11-28 23-03-31-952');
  });

  it('gives the two sets as two sessions', () => {
    const { sessions, undated } = buildSessions(card.files, 90);
    expect(undated).toEqual([]);
    expect(sessions.map((s) => [s.date, s.files.length])).toEqual([
      ['2026-11-14', 14],
      ['2026-11-28', 12],
    ]);
  });

  it('plans the first set into Audio/Portacapture X8: 21 files, each take under its start', async () => {
    const [first] = buildSessions(card.files, 90).sessions;
    const event = path.join(root, 'x8-target', '2026-11-14 - Test');
    const plan = await planImport({ eventFolder: event, files: first!.files });
    expect(plan.error).toBeUndefined();
    const entries = plan.entries!;
    expect(entries).toHaveLength(21);
    expect(entries.every((e) => e.status === 'new')).toBe(true);
    expect(new Set(entries.map((e) => e.targetFolder))).toEqual(
      new Set([path.join(event, 'Audio', 'Portacapture X8')]),
    );
    const names = entries.map((e) => e.targetName).sort();
    expect(names.slice(0, 3)).toEqual([
      '2026-11-14 20-45-02-952 3-4.wav',
      '2026-11-14 20-45-02-952 MIX.wav',
      '2026-11-14 20-45-02-952.bin',
    ]);
    expect(names.filter((n) => n.startsWith('2026-11-15 00-45'))).toEqual([
      '2026-11-15 00-45-02-568 3-4.wav',
      '2026-11-15 00-45-02-568 MIX.wav',
      '2026-11-15 00-45-02-568.bin',
    ]);
    const bin = entries.find((e) => e.srcName === '261114_0050.bin')!;
    expect(path.basename(bin.companionOf!)).toMatch(/^261114_0050_(MIX|3-4)\.wav$/);
  });
});

describe('readCard and planImport on the video cameras’ mock', () => {
  let dir: string;
  let card: CardReadResult;

  beforeAll(async () => {
    dir = path.join(root, 'video-cameras');
    await mockCard('dji-pocket3', dir, { with: ['dji-osmo360', 'gopro-hero11'] });
    card = await readQuietly(dir);
  }, SLOW);

  /** `YYYY:MM:DD HH:MM:SS` read as UTC, as the stem the local clock of this machine gives it. */
  const localStem = (utc: string): string => {
    const [y, mo, d, h, mi, s] = utc.split(/[: ]/).map(Number);
    const t = new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!));
    const p2 = (n: number): string => String(n).padStart(2, '0');
    return (
      `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())} ` +
      `${p2(t.getHours())}-${p2(t.getMinutes())}-${p2(t.getSeconds())}-000`
    );
  };
  const file = (name: string) => card.files.find((f) => f.name === name)!;

  it('names each device folder with its serial, a DJI one read from DJI’s own record', () => {
    expect(card.error).toBeUndefined();
    expect(card.warning).toBeUndefined();
    expect(file('DJI_20261031222524_0002_D.MP4')).toMatchObject({
      destination: 'Video',
      device: 'DJI Osmo Pocket 3 MOCKPOCKET3001',
    });
    expect(file('CAM_20261031200512_0001_D.OSV')).toMatchObject({
      destination: 'Video',
      device: 'DJI Osmo 360 MOCKOSMO360001',
    });
    expect(file('GX010187.MP4')).toMatchObject({
      destination: 'Video',
      device: 'GoPro Hero 11 MOCKGOPRO0001',
    });
    expect(file('GOPR0188.JPG')).toMatchObject({
      destination: 'Photo',
      device: 'GoPro Hero 11 MOCKGOPRO0001',
    });
  });

  it('names a DJI or GoPro clip by its UTC clock in local time, a GoPro photo by its EXIF', () => {
    expect(file('CAM_20261031200512_0001_D.OSV').stamp).toBe(localStem('2026:10:31 19:05:13'));
    expect(file('DJI_20261031222524_0002_D.MP4').stamp).toBe(localStem('2026:10:31 20:25:25'));
    expect(file('GX010187.MP4').stamp).toBe(localStem('2024:08:10 12:29:55'));
    expect(file('GOPR0191.JPG').stamp).toBe('2024-08-10 14-40-50-000');
  });

  it('carries each proxy and thumbnail into its clip’s device folder', async () => {
    expect(card.skipped.map((s) => posix(s.path).replace(`${posix(dir)}/`, '')).sort()).toEqual(
      expect.arrayContaining([
        'DCIM/100GOPRO/GL010187.LRV',
        'DCIM/100GOPRO/GX010187.THM',
        'DCIM/CAM_001/CAM_20261031200512_0001_D.LRF',
      ]),
    );
    expect(card.skipped.every((s) => s.reason.startsWith('Begleitdatei von '))).toBe(true);

    const event = path.join(root, 'video-target', '2026-10-31 - Test');
    const plan = await planImport({ eventFolder: event, files: card.files });
    expect(plan.error).toBeUndefined();
    const entries = plan.entries!;
    expect(new Set(entries.map((e) => path.relative(event, e.targetFolder)))).toEqual(
      new Set(
        [
          'Photo/GoPro Hero 11 MOCKGOPRO0001',
          'Video/GoPro Hero 11 MOCKGOPRO0001',
          'Video/DJI Osmo 360 MOCKOSMO360001',
          'Video/DJI Osmo Pocket 3 MOCKPOCKET3001',
        ].map((p) => p.split('/').join(path.sep)),
      ),
    );
    for (const e of entries.filter((x) => x.companionOf)) {
      const owner = entries.find((x) => x.src === e.companionOf)!;
      expect(e.targetFolder, e.srcName).toBe(owner.targetFolder);
      expect(path.parse(e.targetName).name, e.srcName).toBe(path.parse(owner.targetName).name);
    }
    expect(entries.filter((e) => e.companionOf).map((e) => e.srcName.slice(-3))).toEqual(
      expect.arrayContaining(['LRF', 'LRV', 'THM']),
    );
    // Nothing in the event folder but Photo and Video: no DCIM.
    expect(
      new Set(entries.map((e) => path.relative(event, e.targetFolder).split(path.sep)[0])),
    ).toEqual(new Set(['Photo', 'Video']));
  });
});

describe('planImport against an event folder', () => {
  it(
    'reports new, already there and hash suffix, and writes nothing',
    async () => {
      const dir = path.join(root, 'small');
      await mockCard('lumix-s5d', dir, { sessions: [1] });
      const card = await readQuietly(dir);
      expect(card.files).toHaveLength(5);

      const event = path.join(root, 'target', '2026-09-27 - Test');
      const first = await planImport({ eventFolder: event, files: card.files });
      expect(first.error).toBeUndefined();
      expect(first.entries!.map((e) => e.status)).toEqual(Array(5).fill('new'));
      // A plan writes nothing: not even the event folder exists.
      await expect(readdir(path.join(root, 'target'))).rejects.toThrow();

      // One file's copy already there, another name held by a different file.
      const [a, b] = first.entries!;
      await mkdir(path.dirname(a!.targetPath), { recursive: true });
      await copyFile(a!.src, a!.targetPath);
      await writeFile(b!.targetPath, 'another photo');

      const second = await planImport({ eventFolder: event, files: card.files });
      expect(
        second.entries!.slice(0, 2).map((e) => [e.status, path.basename(e.targetPath)]),
      ).toEqual([
        ['already-there', path.basename(a!.targetPath)],
        ['hash-suffix', expect.stringMatching(/~[0-9a-f]{4}\.jpg$/)],
      ]);
      expect((await readdir(path.dirname(a!.targetPath))).sort()).toEqual(
        [path.basename(a!.targetPath), path.basename(b!.targetPath)].sort(),
      );
    },
    SLOW,
  );
});
