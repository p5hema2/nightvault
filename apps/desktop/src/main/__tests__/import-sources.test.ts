// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * What the import view lists beside the cards: the removable drives as PowerShell reports them on
 * Windows, and what an existing event folder holds, by type, for its box.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { eventTotals, parseWindowsVolumes } = await import('../import');

const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

describe('parseWindowsVolumes', () => {
  it('reads the removable volumes with their label and write protection', () => {
    const json = JSON.stringify([
      { Letter: 'H', Label: '128GB', ReadOnly: false },
      { Letter: 'f', Label: 'LUMIX', ReadOnly: true },
    ]);
    expect(parseWindowsVolumes(json)).toEqual([
      { path: 'F:\\', label: 'LUMIX', readOnly: true },
      { path: 'H:\\', label: '128GB', readOnly: false },
    ]);
  });

  it('takes an empty list, and refuses what is not its answer', () => {
    expect(parseWindowsVolumes('[]')).toEqual([]);
    expect(parseWindowsVolumes('')).toBeNull();
    expect(parseWindowsVolumes('{"Letter":"F"}')).toBeNull();
    expect(parseWindowsVolumes('[{"Letter":"FF"},{"Label":"x"}]')).toEqual([]);
  });
});

describe('eventTotals', () => {
  it('counts and sizes every medium by type, the old layout too, and names the device folders', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'import-totals-'));
    roots.push(root);
    const event = path.join(root, '2026-12-05 - Tiefgang');
    const put = async (rel: string, bytes: number): Promise<void> => {
      await mkdir(path.dirname(path.join(event, rel)), { recursive: true });
      await writeFile(path.join(event, rel), Buffer.alloc(bytes));
    };
    await put('Photo/Lumix S5D MOCKS5D0001/2026-12-05 21-00-00-000.jpg', 10);
    await put('Photo/Lumix S5D MOCKS5D0001/2026-12-05 21-00-00-000.rw2', 30);
    await put('Photo/Lumix S5D MOCKS5D0001/2026-12-05 21-00-00-000.rw2.xmp', 5);
    await put('Video/DJI Osmo Pocket 3 MOCKP30001/2026-12-05 22-00-00-000.mp4', 100);
    await put('Audio/Portacapture X8/2026-12-05 21-30-00-000 MIX.wav', 50);
    // The old layout counts by type as well; the culler's cache does not.
    await put('DCIM/100_PANA/P1000001.JPG', 7);
    await put('SOUND/ZOOM0001.WAV', 9);
    await put('Photo/Lumix S5D MOCKS5D0001/.photo-culler-thumbs/x.thumb.webp', 3);

    const [totals] = await eventTotals([event]);
    expect(totals).toEqual({
      path: event,
      totals: {
        Photo: { files: 3, bytes: 47 },
        Video: { files: 1, bytes: 100 },
        Audio: { files: 2, bytes: 59 },
      },
      devices: ['DJI Osmo Pocket 3 MOCKP30001', 'Lumix S5D MOCKS5D0001', 'Portacapture X8'],
    });
  });

  it('gives a missing folder nothing', async () => {
    const [totals] = await eventTotals([path.join(tmpdir(), 'no-such-event-folder-xyz')]);
    expect(totals!.totals.Photo).toEqual({ files: 0, bytes: 0 });
    expect(totals!.devices).toEqual([]);
  });
});
