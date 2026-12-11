// @vitest-environment node
// Explicit for the same reason as import.test.ts: the mock-card builder needs a file URL.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  appendFile,
  copyFile,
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
import type {
  CardFile,
  ImportPlanEntry,
  ImportRunEvent,
  ImportRunRequest,
} from '@photo-culler/types';
import { buildSessions } from '@photo-culler/image-utils/import';

/**
 * Deleting the originals after an import, on the Task-1 Lumix mock: only what this run copied and
 * verified leaves the card, and only while its copy is still what was verified. Real files on a
 * real disk, because what matters is what is left on the card.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { readCard, planImport, checkImport, executeImport, deleteImported } =
  await import('../import');
const { endExifTool } = await import('../exiftool');

/** The builder, by a path `tsc` does not follow — see import.test.ts. */
const WRITE = path.resolve(__dirname, '../../../../../packages/mock-card/src/write.ts');
const { writeMockCard } = (await import(/* @vite-ignore */ WRITE)) as {
  writeMockCard: (
    card: string,
    dir: string,
    options: { sessions?: number[]; limit?: number; mixed?: boolean },
  ) => Promise<unknown>;
};

const SLOW = 120_000;

/** Where the Lumix mock's photos go in an event folder: its device folder, with its mock serial. */
const LUMIX = path.join('Photo', 'Lumix S5D MOCKS5D0001');
const roots: string[] = [];

afterAll(async () => {
  await endExifTool();
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

/** A fresh card, by default of three short sessions, and its files cut into sessions. */
async function freshCard(
  options: { sessions?: number[]; limit?: number; mixed?: boolean } = {
    sessions: [1, 2, 3],
    limit: 3,
  },
): Promise<{
  root: string;
  card: string;
  files: CardFile[];
  sessions: CardFile[][];
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
  roots.push(root);
  const card = path.join(root, 'card');
  await writeMockCard('lumix-s5d', card, options);
  const { files } = await readCard(card, () => undefined);
  const { sessions } = buildSessions(files, 90);
  return { root, card, files, sessions: sessions.map((s) => s.files) };
}

/** The plan of one event folder, as a run's event. */
async function planEvent(eventFolder: string, files: CardFile[]): Promise<ImportRunEvent> {
  const result = await planImport({ eventFolder, files });
  expect(result.error).toBeUndefined();
  return { eventFolder, entries: result.entries! };
}

async function plan(card: string, eventFolder: string, files: CardFile[]) {
  const event = await planEvent(eventFolder, files);
  return { sources: [card], events: [event], entries: event.entries } satisfies ImportRunRequest & {
    entries: ImportPlanEntry[];
  };
}

/** Every file below `dir`, relative, `/`-separated. */
async function tree(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

const md5 = async (file: string): Promise<string> =>
  createHash('md5')
    .update(await readFile(file))
    .digest('hex');

const run = (request: ImportRunRequest) => executeImport(request, () => undefined);

describe('deleting the originals', () => {
  it(
    'deletes from every source the run read, each by its own last read',
    async () => {
      const a = await freshCard({ sessions: [1], limit: 2 });
      const b = await freshCard({ sessions: [2], limit: 2 });
      const eventFolder = path.join(a.root, 'out', '2026-09-27 - Zwei');
      const event = await planEvent(eventFolder, [...a.files, ...b.files]);
      const result = await run({ sources: [a.card, b.card], events: [event] });
      expect(result.copied).toBe(event.entries.length);
      const deleted = await deleteImported(result.runId!);
      expect(deleted.failed).toEqual([]);
      expect(deleted.deleted).toBe(event.entries.length);
      for (const f of [...a.files, ...b.files]) {
        await expect(stat(f.path)).rejects.toThrow();
      }
    },
    SLOW,
  );

  it(
    'refuses a copy from a source the run does not name',
    async () => {
      const a = await freshCard({ sessions: [1], limit: 2 });
      const b = await freshCard({ sessions: [2], limit: 2 });
      const event = await planEvent(path.join(a.root, 'out', '2026-09-27 - Eins'), [
        ...a.files,
        ...b.files,
      ]);
      const result = await run({ sources: [a.card], events: [event] });
      expect(result.error).toContain('Quellen auf der Karte');
    },
    SLOW,
  );

  it(
    'removes only the verified ones whose copy is intact, with their AppleDouble twin',
    async () => {
      const { root, card, sessions } = await freshCard();
      const [one, two] = sessions;
      const request = await plan(card, path.join(root, 'out', '2026-09-27 - Test'), [
        ...one!,
        ...two!,
      ]);
      const result = await run(request);
      expect(result.copied).toBe(request.entries.length);
      expect(result.runId).toBeDefined();

      const [corrupted, removed, swapped, twinned, ...rest] = request.entries;
      expect(rest.length).toBeGreaterThan(0);
      // A copy that changed since, a copy that went, an original of the same size that is not the
      // one copied (another card in the reader), and an original with a `._` twin.
      await appendFile(corrupted!.targetPath, 'a sector gone bad');
      await rm(removed!.targetPath);
      await utimes(swapped!.src, new Date(2026, 0, 1), new Date(2026, 0, 1));
      const twin = path.join(path.dirname(twinned!.src), `._${path.basename(twinned!.src)}`);
      await writeFile(twin, 'AppleDouble');

      const before = await tree(card);
      const sums = new Map(
        await Promise.all(rest.map(async (e) => [e.targetPath, await md5(e.src)] as const)),
      );

      const deleted = await deleteImported(result.runId!);
      expect(deleted.error).toBeUndefined();
      expect(deleted.deleted).toBe(request.entries.length - 3);
      expect(deleted.kept).toBe(0);
      expect(deleted.failed).toEqual([
        { src: corrupted!.src, reason: expect.stringMatching(/Größe weicht/) },
        { src: removed!.src, reason: expect.stringMatching(/Kopie nicht mehr vorhanden/) },
        { src: swapped!.src, reason: expect.stringMatching(/andere Karte/) },
      ]);

      // The card lost exactly the deleted originals and the twin: the third session,
      // PRIVATE/ and .Trashes/ are as they were.
      const gone = new Set(
        [twinned!, ...rest].map((e) => path.relative(card, e.src).split(path.sep).join('/')),
      );
      gone.add(path.relative(card, twin).split(path.sep).join('/'));
      expect(await tree(card)).toEqual(before.filter((f) => !gone.has(f)));
      expect(before.some((f) => f.startsWith('PRIVATE/'))).toBe(true);
      await expect(stat(corrupted!.src)).resolves.toBeDefined();
      await expect(stat(removed!.src)).resolves.toBeDefined();
      await expect(stat(swapped!.src)).resolves.toBeDefined();

      // The copies are untouched.
      for (const [target, sum] of sums) expect(await md5(target)).toBe(sum);

      // Taken once: a second click on a stale button deletes nothing.
      expect((await deleteImported(result.runId!)).error).toMatch(/nichts gelöscht/);
    },
    SLOW,
  );

  it(
    'copies several event folders in one run and deletes the originals of all of them',
    async () => {
      const { root, card, sessions } = await freshCard();
      const [one, two, three] = sessions;
      const eins = path.join(root, 'out', '2026-09-27 - Eins');
      const zwei = path.join(root, 'out', '2026-09-28 - Zwei');
      const request: ImportRunRequest = {
        sources: [card],
        events: [await planEvent(eins, [...one!, ...three!]), await planEvent(zwei, two!)],
      };
      expect((await checkImport(request)).ok).toBe(true);
      const result = await run(request);
      expect(result).toMatchObject({
        copied: one!.length + two!.length + three!.length,
        failed: 0,
      });
      const into = (folder: string): number =>
        result.results.filter((r) => r.eventFolder === folder && r.status === 'copied').length;
      expect([into(eins), into(zwei)]).toEqual([one!.length + three!.length, two!.length]);
      expect(await readdir(path.join(eins, LUMIX))).toHaveLength(one!.length + three!.length);
      expect(await readdir(path.join(zwei, LUMIX))).toHaveLength(two!.length);

      const deleted = await deleteImported(result.runId!);
      expect(deleted).toEqual({ deleted: result.copied, kept: 0, failed: [] });
      for (const f of [...one!, ...two!, ...three!]) await expect(stat(f.path)).rejects.toThrow();
    },
    SLOW,
  );

  it.skipIf(process.platform === 'win32')(
    'looks for the copy where it was written, not where a link in its path points',
    async () => {
      const { root, card, sessions } = await freshCard();
      const event = path.join(root, 'out', '2026-09-27 - Test');
      const request = await plan(card, event, sessions[0]!.slice(0, 1));
      const [entry] = request.entries;
      // `<device folder>/lnk/..` is that folder by its string; on disk it is the link target's parent, where a
      // decoy of the same size waits.
      const elsewhere = path.join(root, 'elsewhere');
      await mkdir(path.join(elsewhere, 'inner'), { recursive: true });
      await mkdir(entry!.targetFolder, { recursive: true });
      await symlink(path.join(elsewhere, 'inner'), path.join(entry!.targetFolder, 'lnk'));
      await copyFile(entry!.src, path.join(elsewhere, entry!.targetName));
      const crooked = {
        ...entry!,
        targetPath:
          path.join(entry!.targetFolder, 'lnk') + `${path.sep}..${path.sep}${entry!.targetName}`,
      };
      const result = await run({
        sources: [card],
        events: [{ eventFolder: event, entries: [crooked] }],
      });
      expect(result.copied).toBe(1);
      await rm(entry!.targetPath);

      const deleted = await deleteImported(result.runId!);
      expect(deleted.deleted).toBe(0);
      expect(deleted.failed[0]?.reason).toMatch(/Kopie nicht mehr vorhanden/);
      await expect(stat(entry!.src)).resolves.toBeDefined();
    },
    SLOW,
  );

  it(
    'refuses the whole run when one of its event folders fails the check',
    async () => {
      const { root, card, sessions } = await freshCard();
      const [one] = sessions;
      const good = path.join(root, 'out', '2026-09-27 - Eins');
      const request: ImportRunRequest = {
        sources: [card],
        events: [
          await planEvent(good, one!),
          { eventFolder: path.join(root, 'out', '2026-09-28 - Gig.'), entries: [] },
        ],
      };
      const result = await run(request);
      expect(result.error).toMatch(/Eventname/);
      await expect(stat(good)).rejects.toThrow();
    },
    SLOW,
  );

  it(
    'keeps what was already there, and refuses a run that is not the last',
    async () => {
      const { root, card, sessions } = await freshCard();
      const [one, two] = sessions;
      const event = path.join(root, 'out', '2026-09-27 - Test');
      const first = await run(await plan(card, event, one!));
      expect(first.copied).toBe(one!.length);

      // The second run finds the first session in the target and copies the second.
      const request = await plan(card, event, [...one!, ...two!]);
      const second = await run(request);
      expect(second).toMatchObject({ copied: two!.length, alreadyThere: one!.length });

      expect((await deleteImported(first.runId!)).error).toMatch(/nichts gelöscht/);
      const before = await tree(card);

      const deleted = await deleteImported(second.runId!);
      expect(deleted).toEqual({ deleted: two!.length, kept: one!.length, failed: [] });
      for (const f of one!) await expect(stat(f.path)).resolves.toBeDefined();
      for (const f of two!) await expect(stat(f.path)).rejects.toThrow();
      expect(await tree(card)).toHaveLength(before.length - two!.length);
    },
    SLOW,
  );

  it('is refused when the run was refused, and forgotten by the next run', async () => {
    const { root, card, sessions } = await freshCard();
    const event = path.join(root, 'out', '2026-09-27 - Test');
    const copied = await run(await plan(card, event, sessions[0]!));
    // A run that is refused before its first file still ends the last run's offer.
    const refused = await run({
      sources: [card],
      events: [{ eventFolder: 'relative', entries: [] }],
    });
    expect(refused.error).toBeDefined();
    expect(refused.runId).toBeUndefined();
    expect((await deleteImported(copied.runId!)).error).toMatch(/nichts gelöscht/);
    for (const f of sessions[0]!) await expect(stat(f.path)).resolves.toBeDefined();
  });

  it(
    'takes a sidecar the planner carried along with its photo',
    async () => {
      const { root, card, sessions } = await freshCard();
      const photo = sessions[0]![0]!.path;
      const sidecar = `${photo}.xmp`;
      await writeFile(sidecar, '<x:xmpmeta/>');
      // Read again: the walk has to have seen the sidecar.
      await readCard(card, () => undefined);
      const request = await plan(card, path.join(root, 'out', '2026-09-27 - Test'), sessions[0]!);
      expect(request.entries.find((e) => e.src === sidecar)?.companionOf).toBe(photo);

      const result = await run(request);
      expect(result.copied).toBe(request.entries.length);
      const deleted = await deleteImported(result.runId!);
      expect(deleted).toEqual({ deleted: request.entries.length, kept: 0, failed: [] });
      await expect(stat(sidecar)).rejects.toThrow();
    },
    SLOW,
  );

  it(
    'copies a sidecar put on the card after the read, and keeps it',
    async () => {
      // Another card in the slot may hold it: nothing ties it to the card that was read.
      const { root, card, sessions } = await freshCard();
      const photo = sessions[0]![0]!.path;
      const sidecar = `${photo}.xmp`;
      await writeFile(sidecar, '<x:xmpmeta/>');
      const request = await plan(card, path.join(root, 'out', '2026-09-27 - Test'), sessions[0]!);

      const result = await run(request);
      expect(result.copied).toBe(request.entries.length);
      const deleted = await deleteImported(result.runId!);
      expect(deleted).toEqual({ deleted: request.entries.length - 1, kept: 1, failed: [] });
      expect((await stat(sidecar)).isFile()).toBe(true);
    },
    SLOW,
  );

  it(
    'deletes an X8 take whole, its .bin with its tracks',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const card = path.join(root, 'card');
      await writeMockCard('tascam-x8', card, { sessions: [2], limit: 6 });
      const { files } = await readCard(card, () => undefined);
      // Two whole takes: four tracks, and two .bin files the read lists as their companions.
      expect(files).toHaveLength(4);
      const request = await plan(card, path.join(root, 'out', '2026-11-28 - Test'), files);
      expect(request.entries).toHaveLength(6);

      const result = await run(request);
      expect(result.copied).toBe(6);
      expect(await deleteImported(result.runId!)).toEqual({ deleted: 6, kept: 0, failed: [] });
      // What is left is the recorder's own: its system file and its empty folders.
      expect(await tree(card)).toEqual(['dr-1.sys']);
      // Take 0064 began before midnight, take 0065 after it: one event, named by each start.
      expect(await tree(path.join(root, 'out', '2026-11-28 - Test'))).toEqual([
        'Audio/Portacapture X8/2026-11-28 23-03-31-952 3-4.wav',
        'Audio/Portacapture X8/2026-11-28 23-03-31-952 MIX.wav',
        'Audio/Portacapture X8/2026-11-28 23-03-31-952.bin',
        'Audio/Portacapture X8/2026-11-29 00-03-31-856 3-4.wav',
        'Audio/Portacapture X8/2026-11-29 00-03-31-856 MIX.wav',
        'Audio/Portacapture X8/2026-11-29 00-03-31-856.bin',
      ]);
    },
    SLOW,
  );

  it(
    'deletes a GoPro clip with its thumbnail and its proxy, each copied beside it',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const card = path.join(root, 'card');
      await writeMockCard('gopro-hero11', card, {});
      const { files } = await readCard(card, () => undefined);
      const event = path.join(root, 'out', '2024-08-10 - Test');
      const request = await plan(card, event, files);
      // Twelve photos and clips; each of the eight clips with its .THM and its GL….LRV.
      expect(request.entries).toHaveLength(12 + 8 + 8);

      const result = await run(request);
      expect(result.copied).toBe(28);
      expect(await deleteImported(result.runId!)).toEqual({ deleted: 28, kept: 0, failed: [] });
      expect(await tree(card)).toEqual([]);
      expect((await tree(event)).filter((f) => f.endsWith('.lrv'))).toHaveLength(8);
    },
    SLOW,
  );

  it(
    'never deletes a clip named as the companion of a take it is not, whatever the request says',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const card = path.join(root, 'card');
      await writeMockCard('tascam-x8', card, { sessions: [2], limit: 3 });
      const { files } = await readCard(card, () => undefined);
      const event = path.join(root, 'out', '2026-11-28 - Test');
      const request = await plan(card, event, files);
      // A clip named like the take's own stem, put on the card after the read: no medium the read
      // found, and no companion either, being media itself.
      const clip = path.join(card, 'SOUND', '261128_0064.MP4');
      await writeFile(clip, 'a video camera clip');

      const owner = files.find((f) => f.name.endsWith('_MIX.wav'))!.path;
      const audio = path.join(event, 'Audio', 'Portacapture X8');
      const forged = {
        src: clip,
        srcName: path.basename(clip),
        targetFolder: audio,
        targetName: '2026-11-28 23-03-31-952.mp4',
        targetPath: path.join(audio, '2026-11-28 23-03-31-952.mp4'),
        status: 'new' as const,
        companionOf: owner,
      };
      const result = await run({
        sources: [card],
        events: [{ eventFolder: event, entries: [...request.entries, forged] }],
      });
      expect(result.copied).toBe(request.entries.length + 1);
      const deleted = await deleteImported(result.runId!);
      expect(deleted).toEqual({ deleted: request.entries.length, kept: 1, failed: [] });
      expect(await readFile(clip, 'utf8')).toBe('a video camera clip');
    },
    SLOW,
  );

  it('never deletes a file the card read did not find, whatever the request names', async () => {
    const { root, card } = await freshCard();
    // A crafted entry: a file in the camera's database, which the walk never lists.
    const forged = path.join(card, 'PRIVATE', 'forged.JPG');
    await mkdir(path.dirname(forged), { recursive: true });
    await writeFile(forged, 'not a photo of the card');
    const event = path.join(root, 'out', '2026-09-27 - Test');
    const dcim = path.join(event, 'Photo', 'Unbekannt');
    const result = await run({
      sources: [card],
      events: [
        {
          eventFolder: event,
          entries: [
            {
              src: forged,
              srcName: 'forged.JPG',
              targetFolder: dcim,
              targetName: '2026-09-27 10-00-00-000.jpg',
              targetPath: path.join(dcim, '2026-09-27 10-00-00-000.jpg'),
              status: 'new',
            },
          ],
        },
      ],
    });
    expect(result.copied).toBe(1);
    expect(await deleteImported(result.runId!)).toEqual({ deleted: 0, kept: 1, failed: [] });
    expect(await readFile(forged, 'utf8')).toBe('not a photo of the card');
  });
});
