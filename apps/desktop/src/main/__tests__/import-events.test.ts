// @vitest-environment node
// Explicit for the same reason as import.test.ts: the mock-card builder needs a file URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CardFile, ImportRunRequest } from '@photo-culler/types';
import { buildSessions, eventFolderPath, proposeEvent } from '@photo-culler/image-utils/import';

/**
 * One event from two cards, on the Task-1 mocks: the Lumix's 2026-11-14 session is imported as
 * `Test`, then the X8's set of the same night is offered that folder and lands in its
 * `Audio/Portacapture X8/` beside the photos, which stay as they were.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { readCard, listEvents, planImport, checkImport, executeImport } = await import('../import');
const { endExifTool } = await import('../exiftool');

/** The builder, by a path `tsc` does not follow — see import.test.ts. */
const WRITE = path.resolve(__dirname, '../../../../../packages/mock-card/src/write.ts');
const { writeMockCard } = (await import(/* @vite-ignore */ WRITE)) as {
  writeMockCard: (card: string, dir: string, options: { sessions?: number[] }) => Promise<unknown>;
};

const SLOW = 120_000;

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'import-events-'));
});

afterAll(async () => {
  await endExifTool();
  await rm(dir, { recursive: true, force: true });
});

async function importInto(source: string, eventFolder: string, files: CardFile[]) {
  const plan = await planImport({ eventFolder, files });
  expect(plan.error).toBeUndefined();
  const request: ImportRunRequest = {
    sources: [source],
    events: [{ eventFolder, entries: plan.entries! }],
  };
  expect((await checkImport(request)).ok).toBe(true);
  return executeImport(request, () => undefined);
}

async function snapshot(folder: string): Promise<Map<string, number>> {
  const names = await readdir(folder);
  const sizes = await Promise.all(names.map(async (n) => (await stat(path.join(folder, n))).size));
  return new Map(names.map((n, i) => [n, sizes[i]!]));
}

describe('listEvents', () => {
  it('lists the event folders under the root with the span of their capture-time names', async () => {
    const root = path.join(dir, 'list');
    const night = path.join(root, '2026-10-31 - Überschall');
    const lumix = path.join(night, 'Photo', 'Lumix S5D MOCKS5D0001');
    const x8 = path.join(night, 'Audio', 'Portacapture X8');
    await mkdir(lumix, { recursive: true });
    await mkdir(x8, { recursive: true });
    await mkdir(path.join(night, 'Video'), { recursive: true });
    await writeFile(path.join(lumix, '2026-10-31 21-30-00-000.jpg'), '');
    await writeFile(path.join(lumix, 'P1000123.JPG'), '');
    await writeFile(path.join(x8, '2026-11-01 00-09-00-000 MIX.wav'), '');
    // A file lying in a destination itself counts too; the span is 21:15 to 00:09.
    await writeFile(path.join(night, 'Video', '2026-10-31 21-15-00-000.mp4'), '');
    await mkdir(path.join(root, '2026-11-02 - Leer'));
    await mkdir(path.join(root, 'kein Event'));
    await writeFile(path.join(root, '2026-11-03 - eine Datei'), '');

    const events = await listEvents(root);
    expect(events.map((e) => [e.name, e.date, e.event])).toEqual([
      ['2026-10-31 - Überschall', '2026-10-31', 'Überschall'],
      ['2026-11-02 - Leer', '2026-11-02', 'Leer'],
    ]);
    expect(events[0]!.last! - events[0]!.first!).toBe(174 * 60);
    expect(events[1]).toMatchObject({ first: null, last: null });
    expect(await listEvents(path.join(dir, 'absent'))).toEqual([]);
  });
});

describe('a second card of the same night', () => {
  it(
    'proposes the event the first card made, and adds its audio without touching the photos',
    async () => {
      const root = path.join(dir, 'Zu Bearbeiten');

      // The Lumix's session 8, the night of 2026-11-14: 250 photos, imported as `Test`.
      const lumix = path.join(dir, 'lumix');
      await writeMockCard('lumix-s5d', lumix, { sessions: [8] });
      const lumixCard = await readCard(lumix, () => undefined);
      const [night] = buildSessions(lumixCard.files, 90).sessions;
      expect(night!.date).toBe('2026-11-14');
      const event = eventFolderPath(root, night!.date, 'Test');
      expect(await importInto(lumix, event, night!.files)).toMatchObject({
        copied: 250,
        failed: 0,
      });
      // Its photos into the Lumix's folder in Photo, its clips, if any, into its folder in Video.
      const photos = await snapshot(path.join(event, 'Photo', 'Lumix S5D MOCKS5D0001'));
      const before = (await readdir(event)).sort();
      expect(before[0]).toBe('Photo');

      // The X8: its set of that night proposes `2026-11-14 - Test`, the set of 2026-11-28 nothing.
      const x8 = path.join(dir, 'x8');
      await writeMockCard('tascam-x8', x8, {});
      const x8Card = await readCard(x8, () => undefined);
      const [set14, set28] = buildSessions(x8Card.files, 90).sessions;
      expect([set14!.start.slice(0, 16), set14!.end.slice(0, 16)]).toEqual([
        '2026-11-14 20-45',
        '2026-11-15 02-45',
      ]);
      const events = await listEvents(root);
      expect(proposeEvent([set14!], events, 90)?.name).toBe('2026-11-14 - Test');
      expect(proposeEvent([set28!], events, 90)).toBeNull();

      const proposed = proposeEvent([set14!], events, 90)!;
      const audio = await importInto(
        x8,
        eventFolderPath(root, proposed.date, proposed.event),
        set14!.files,
      );
      expect(audio).toMatchObject({ copied: 21, failed: 0 });

      expect(await readdir(root)).toEqual(['2026-11-14 - Test']);
      expect((await readdir(event)).sort()).toEqual(['Audio', ...before]);
      expect(await snapshot(path.join(event, 'Photo', 'Lumix S5D MOCKS5D0001'))).toEqual(photos);
      expect(await readdir(path.join(event, 'Audio'))).toEqual(['Portacapture X8']);
      expect(await readdir(path.join(event, 'Audio', 'Portacapture X8'))).toHaveLength(21);
    },
    SLOW,
  );
});
