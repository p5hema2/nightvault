import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import exifr from 'exifr';
import { ExifTool } from 'exiftool-vendored';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCard, selectFiles, type CardName, type RecordedFile } from '../card.ts';
import { writeMockCard, type MockOptions } from '../write.ts';

/**
 * Builds small mocks on disk and reads every file back with ExifTool (and the JPEGs with exifr too):
 * each tag the recorded row holds must come back equal, which is the whole promise of a mock card.
 */

// Without MWG, as the recording was read: MWG's DateTimeOriginal folds in sub-seconds and zone.
const exiftool = new ExifTool({ maxProcs: 1, useMWG: false });
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mock-card-'));
});

afterAll(async () => {
  await exiftool.end();
  await rm(root, { recursive: true, force: true });
});

const pad = (n: number) => String(n).padStart(2, '0');
function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Reads a file's recorded tags with ExifTool, numerically where the recording holds a number. */
async function readBack(path: string, file: RecordedFile): Promise<Record<string, unknown>> {
  const args = Object.entries(file.tags).map(([tag, value]) =>
    typeof value === 'number' ? `-${tag}#` : `-${tag}`,
  );
  const raw: Record<string, unknown> = await exiftool.readRaw(path, { readArgs: args });
  return Object.fromEntries(Object.keys(file.tags).map((tag) => [tag, raw[tag]]));
}

/** The first JPEG a Lumix mock wrote, below `DCIM/`. */
async function firstJpeg(dir: string): Promise<string> {
  for (const folder of (await readdir(join(root, dir, 'DCIM'))).sort()) {
    const jpg = (await readdir(join(root, dir, 'DCIM', folder)))
      .sort()
      .find((n) => n.endsWith('.JPG'));
    if (jpg) return `DCIM/${folder}/${jpg}`;
  }
  throw new Error(`no JPEG in ${dir}`);
}

async function buildAndCheck(card: CardName, options: MockOptions, dir: string) {
  const { dirs, files } = await loadCard(card);
  const expected = selectFiles(files, options);
  const result = await writeMockCard(card, dir, options);
  expect(result.files).toBe(expected.length);

  for (const d of dirs) expect((await stat(join(dir, d))).isDirectory()).toBe(true);

  let media = 0;
  for (const file of expected) {
    const path = join(dir, file.path);
    const info = await stat(path);
    expect(localStamp(info.mtime), file.path).toBe(file.mtime);
    if (Object.keys(file.tags).length === 0) continue;
    media++;
    expect(await readBack(path, file), file.path).toEqual(file.tags);
  }
  return { expected, media };
}

describe('writeMockCard', () => {
  it('writes a Lumix mock whose photos and videos read back as recorded', async () => {
    // Session 1 is five photos; session 6 holds one MP4 among its 30 files.
    const dir = join(root, 'lumix');
    const { expected, media } = await buildAndCheck('lumix-s5d', { sessions: [1, 6] }, dir);
    expect(media).toBe(35);
    expect(expected.some((f) => f.tags.MIMEType === 'video/mp4')).toBe(true);
    // The camera's database and the macOS trash are on the card too.
    expect(expected.filter((f) => /^(PRIVATE|\.Trashes)\//.test(f.path))).toHaveLength(133);

    for (const file of expected.filter((f) => f.tags.MIMEType === 'image/jpeg')) {
      const tags = await exifr.parse(join(dir, file.path), { reviveValues: false });
      expect(tags.DateTimeOriginal).toBe(file.tags.DateTimeOriginal);
      expect(tags.CreateDate).toBe(file.tags.CreateDate);
      expect(String(file.tags.SubSecDateTimeOriginal)).toContain(`.${tags.SubSecTimeOriginal}`);
      expect(tags.OffsetTimeOriginal).toBe(file.tags.OffsetTimeOriginal);
      expect(tags.Make).toBe(file.tags.Make);
      expect(tags.Model).toBe(file.tags.Model);
    }
  }, 60_000);

  it('writes the whole X8 card, its WAVs reading back as recorded', async () => {
    const dir = join(root, 'x8');
    const { expected, media } = await buildAndCheck('tascam-x8', {}, dir);
    expect(expected).toHaveLength(40);
    expect(media).toBe(26);
  }, 60_000);

  it('writes the mixed card with only DCIM and SOUND', async () => {
    const dir = join(root, 'mixed');
    await writeMockCard('lumix-s5d', dir, { mixed: true, sessions: [8] });
    expect((await readdir(dir)).sort()).toEqual(['DCIM', 'SOUND']);
    // Session 8 of the mixed card is the Lumix's 2026-11-14 evening plus the X8's first set.
    const sound = await readdir(join(dir, 'SOUND'));
    expect(
      sound.filter((name) => name.startsWith('261114_') || name.startsWith('261115_')),
    ).toHaveLength(21);
    expect(sound).toHaveLength(21);
    expect((await readdir(join(dir, 'DCIM'))).length).toBeGreaterThan(0);
  }, 60_000);

  it('writes the video cameras’ cards, reading back as recorded', async () => {
    const pocket = await buildAndCheck('dji-pocket3', {}, join(root, 'pocket3'));
    expect(pocket.media).toBe(5);
    const osmo = await buildAndCheck('dji-osmo360', { limit: 4 }, join(root, 'osmo360'));
    // Each .OSV with its .LRF, whole takes.
    expect(osmo.expected.map((f) => f.path.slice(-3))).toEqual(['LRF', 'OSV', 'LRF', 'OSV']);
    const gopro = await buildAndCheck('gopro-hero11', {}, join(root, 'gopro'));
    expect(gopro.media).toBe(12);
    // A clip's thumbnail and proxy are written beside it, after GoPro's naming.
    const names = await readdir(join(root, 'gopro/DCIM/100GOPRO'));
    expect(names).toEqual(expect.arrayContaining(['GX010187.MP4', 'GX010187.THM', 'GL010187.LRV']));
  }, 60_000);

  it('writes each card’s made-up serial where its device keeps it', async () => {
    const serialOf = async (file: string, tag: string) =>
      (
        (await exiftool.readRaw(join(root, file), { readArgs: [`-${tag}`] })) as Record<
          string,
          unknown
        >
      )[tag];
    const lumix = (await loadCard('lumix-s5d')).files.find((f) => f.tags.MIMEType === 'video/mp4')!;
    await writeMockCard('lumix-s5d', join(root, 'lumix-serial'), { sessions: [1] });
    expect(
      await serialOf('lumix-serial/' + (await firstJpeg('lumix-serial')), 'SerialNumber'),
    ).toBe(lumix.serial);
    expect(lumix.serial).toMatch(/^MOCK/);
    expect(await serialOf('gopro/DCIM/100GOPRO/GOPR0188.JPG', 'SerialNumber')).toBe(
      'MOCKGOPRO0001',
    );
    expect(await serialOf('gopro/DCIM/100GOPRO/GX010187.MP4', 'CameraSerialNumber')).toBe(
      'MOCKGOPRO0001',
    );
    // DJI's own record, which ExifTool does not decode, in the first bytes of the clip.
    const head = (await readFile(join(root, 'pocket3/DCIM/DJI_001/DJI_20261031222524_0002_D.MP4')))
      .subarray(0, 64 * 1024)
      .toString('latin1');
    expect(head).toContain('dvtm_PP-101.proto');
    expect(head).toContain('MOCKPOCKET3001');
  }, 60_000);

  it('puts several cards on one, their DCIM and SOUND side by side', async () => {
    const dir = join(root, 'all');
    await writeMockCard('lumix-s5d', dir, {
      with: ['dji-pocket3', 'dji-osmo360', 'gopro-hero11', 'tascam-x8'],
      limit: 2,
    });
    expect((await readdir(dir)).sort()).toEqual(['DCIM', 'SOUND']);
    expect((await readdir(join(dir, 'DCIM'))).sort()).toEqual(
      expect.arrayContaining(['100GOPRO', '105_PANA', 'CAM_001', 'DJI_001']),
    );
  }, 60_000);

  it('gives no two files the same bytes, so a hash cannot mistake one for another', async () => {
    // The two tracks of one take carry identical tags; only the note tells them apart.
    const dir = join(root, 'x8');
    const [mix, rear] = await Promise.all([
      readFile(join(dir, 'SOUND/261114_0050_MIX.wav')),
      readFile(join(dir, 'SOUND/261114_0050_3-4.wav')),
    ]);
    expect(mix.equals(rear)).toBe(false);
  });

  it('refuses a folder that is not empty', async () => {
    const dir = join(root, 'occupied');
    await mkdir(dir);
    await writeFile(join(dir, 'keep.txt'), 'mine');
    await expect(writeMockCard('tascam-x8', dir)).rejects.toThrow(/not empty/);
  });
});
