import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CardReadResult } from '@photo-culler/types';
import { buildSessions } from '@photo-culler/image-utils/import';

/**
 * The card reader and the plan on the Task-1 mock cards: real folders, real files carrying the
 * recorded tags, read by exifr and the real ExifTool. The mocks are written by the mock-card CLI
 * in a child process, as `pnpm mock-card` writes them for an acceptance — importing its `.ts`
 * source would pull it into this package's composite `tsc -b` project.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { readCard, planImport } = await import('../import');
const { endExifTool } = await import('../exiftool');

const CLI = path.resolve(__dirname, '../../../../../packages/mock-card/src/cli.ts');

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

function mockCard(card: string, dir: string, ...flags: string[]): void {
  execFileSync(process.execPath, [CLI, card, dir, ...flags], { stdio: 'pipe' });
}

const posix = (p: string): string => p.split(path.sep).join('/');

function readQuietly(dir: string): Promise<CardReadResult> {
  return readCard(dir, () => undefined);
}

describe('readCard on the Lumix mock', () => {
  let card: CardReadResult;

  beforeAll(async () => {
    const dir = path.join(root, 'lumix');
    mockCard('lumix-s5d', dir);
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

  it('puts the photos and the Lumix MP4s into DCIM, by their EXIF local time', () => {
    expect(card.files).toHaveLength(7382);
    expect(card.files.every((f) => f.destination === 'DCIM')).toBe(true);
    const mp4 = card.files.find((f) => f.name === 'P1055859.MP4')!;
    expect(mp4.device).toBe('Panasonic DC-S5D');
    // MediaCreateDate is UTC, 19:54:52; the EXIF rung above it is the local time.
    expect(mp4.stamp).toBe('2026-10-09 21-54-52-566');
  });

  it('gives no entry for PRIVATE/ and .Trashes/', () => {
    const all = [...card.files.map((f) => f.path), ...card.skipped.map((s) => s.path)].map(posix);
    expect(all.filter((p) => p.includes('/PRIVATE/') || p.includes('/.Trashes/'))).toEqual([]);
    expect(card.skipped).toEqual([]);
  });
});

describe('readCard on the mixed mock', () => {
  it(
    'sorts the JPGs and the Lumix MP4s into DCIM and the WAVs into Audio',
    async () => {
      const dir = path.join(root, 'mixed');
      mockCard('lumix-s5d', dir, '--mixed');
      const card = await readQuietly(dir);

      expect(card.error).toBeUndefined();
      const byExt = (ext: string) => card.files.filter((f) => f.name.toLowerCase().endsWith(ext));
      expect(byExt('.jpg').length).toBeGreaterThan(0);
      expect(byExt('.jpg').every((f) => f.destination === 'DCIM')).toBe(true);
      expect(byExt('.mp4').length).toBe(75);
      expect(byExt('.mp4').every((f) => f.destination === 'DCIM')).toBe(true);
      expect(byExt('.wav')).toHaveLength(26);
      expect(byExt('.wav').every((f) => f.destination === 'Audio')).toBe(true);
      expect(byExt('.wav')[0]!.device).toBe('TASCAM Portacapture X8');
      // The X8's .bin is no media of its own; Task-5 carries it with its take.
      expect(card.skipped.map((s) => path.basename(s.path))).toHaveLength(13);
    },
    SLOW,
  );
});

describe('planImport against an event folder', () => {
  it(
    'reports new, already there and hash suffix, and writes nothing',
    async () => {
      const dir = path.join(root, 'small');
      mockCard('lumix-s5d', dir, '--sessions', '1');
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
