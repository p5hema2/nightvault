// @vitest-environment node
// Explicit for the same reason as import.test.ts: the mock-card builder needs a file URL.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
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

const { readCard, planImport, checkImport, executeImport, deleteImported, importHolds, renaming } =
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
    'holds an event folder against a rename while a run copies or its copies wait (Task-19)',
    async () => {
      const { root, card, files } = await freshCard({ sessions: [1], limit: 2 });
      const eventFolder = path.join(root, 'out', '2026-09-27 - Halten');
      const other = path.join(root, 'out', '2026-09-28 - Frei');
      const request = await plan(card, eventFolder, files);
      const running = run(request);
      expect(importHolds(other)).toMatch(/läuft/);
      const result = await running;
      expect(result.copied).toBe(request.entries.length);
      expect(importHolds(eventFolder)).toMatch(/Originale löschen/);
      // Case aside: the path is the renderer's, and NTFS takes either spelling.
      expect(importHolds(eventFolder.toUpperCase())).toMatch(/Originale löschen/);
      expect(importHolds(other)).toBeNull();
      expect(importHolds(path.join(root, 'out', '2026-09-27 - Halten 2'))).toBeNull();
      const deleting = deleteImported(result.runId!);
      expect(importHolds(other)).toMatch(/Löschen läuft/);
      await deleting;
      expect(importHolds(eventFolder)).toBeNull();
    },
    SLOW,
  );

  it(
    'refuses a check and a copy while an event folder is renamed (Task-19)',
    async () => {
      const { root, card, files } = await freshCard({ sessions: [1], limit: 2 });
      const request = await plan(card, path.join(root, 'out', '2026-09-27 - Warten'), files);
      let done: () => void = () => undefined;
      const rename = renaming(() => new Promise<void>((resolve) => (done = resolve)));
      const check = await checkImport(request);
      expect(check.ok).toBe(false);
      expect(check.checks[0]!.detail).toMatch(/umbenannt/);
      const refused = await run(request);
      expect(refused.error).toMatch(/umbenannt/);
      expect(refused.runId).toBeUndefined();
      done();
      await rename;
      expect((await checkImport(request)).ok).toBe(true);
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
      expect(deleted).toEqual({ deleted: result.copied, kept: 0, marked: 0, failed: [] });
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
      expect(deleted).toEqual({ deleted: two!.length, kept: one!.length, marked: 0, failed: [] });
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
      expect(deleted).toEqual({ deleted: request.entries.length, kept: 0, marked: 0, failed: [] });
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
      expect(deleted).toEqual({
        deleted: request.entries.length - 1,
        kept: 1,
        marked: 0,
        failed: [],
      });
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
      expect(await deleteImported(result.runId!)).toEqual({
        deleted: 6,
        kept: 0,
        marked: 0,
        failed: [],
      });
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
      expect(await deleteImported(result.runId!)).toEqual({
        deleted: 28,
        kept: 0,
        marked: 0,
        failed: [],
      });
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
      expect(deleted).toEqual({ deleted: request.entries.length, kept: 1, marked: 0, failed: [] });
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
    expect(await deleteImported(result.runId!)).toEqual({
      deleted: 0,
      kept: 1,
      marked: 0,
      failed: [],
    });
    expect(await readFile(forged, 'utf8')).toBe('not a photo of the card');
  });
});

describe('deleting the files marked for deletion (Task-16)', () => {
  it(
    'never copies a marked session, and deletes it with the originals, its sidecars with it',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const card = path.join(root, 'card');
      await writeMockCard('lumix-s5d', card, { sessions: [1, 2, 3], limit: 3 });
      // A Lightroom sidecar beside a photo of the marked session and one of the copied session,
      // and a file of no medium's stem: only the first follows its photo.
      const first = (await readCard(card, () => undefined)).files;
      const cut = buildSessions(first, 90).sessions.map((s) => s.files);
      const sidecar = (f: CardFile): string => path.join(f.folder, `${f.name}.xmp`);
      await writeFile(sidecar(cut[1]![0]!), 'marked sidecar');
      await writeFile(sidecar(cut[0]![0]!), 'copied sidecar');
      await writeFile(path.join(cut[1]![0]!.folder, 'notes.txt'), 'nobody’s');
      const { files } = await readCard(card, () => undefined);
      const [one, two, three] = buildSessions(files, 90).sessions.map((s) => s.files);

      const event = path.join(root, 'out', '2026-09-27 - Eins');
      const request = {
        ...(await plan(card, event, one!)),
        marked: two!.map((f) => f.path),
      };
      expect((await checkImport(request)).ok).toBe(true);
      const result = await run(request);
      expect(result.copied).toBe(one!.length + 1);
      expect(result.marked).toBe(two!.length + 1);
      // Not one byte of the marked session reached the event folder.
      expect(await tree(event)).toHaveLength(one!.length + 1);

      const before = await tree(card);
      const deleted = await deleteImported(result.runId!);
      expect(deleted).toEqual({
        deleted: one!.length + 1,
        kept: 0,
        marked: two!.length + 1,
        failed: [],
      });
      for (const f of [...one!, ...two!]) await expect(stat(f.path)).rejects.toThrow();
      await expect(stat(sidecar(two![0]!))).rejects.toThrow();
      for (const f of three!) await expect(stat(f.path)).resolves.toBeDefined();
      expect(await readFile(path.join(two![0]!.folder, 'notes.txt'), 'utf8')).toBe('nobody’s');
      expect(await tree(card)).toHaveLength(before.length - (one!.length + two!.length + 2));
    },
    SLOW,
  );

  it(
    'keeps a sidecar an unmarked photo of its stem could own, and a file of no real take',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const card = path.join(root, 'card');
      await writeMockCard('lumix-s5d', card, { sessions: [1], limit: 2 });
      const jpeg = (await readCard(card, () => undefined)).files[0]!;
      const stem = jpeg.name.slice(0, -4);
      // Its RAW, left without a target, and the stem's sidecar: the RAW has as good a claim.
      await copyFile(jpeg.path, path.join(jpeg.folder, `${stem}.RW2`));
      await writeFile(path.join(jpeg.folder, `${stem}.xmp`), 'both');
      // A dictaphone's two recordings at two times, and an index of their common prefix.
      const voice = path.join(card, 'VOICE');
      await mkdir(voice);
      for (const [name, day] of [
        ['Rec_1.wav', 1],
        ['Rec_2.wav', 2],
      ] as const) {
        await writeFile(path.join(voice, name), 'RIFF');
        await utimes(path.join(voice, name), new Date(2026, 8, day), new Date(2026, 8, day));
      }
      await writeFile(path.join(voice, 'Rec.idx'), 'index');
      const { files } = await readCard(card, () => undefined);
      const recordings = files.filter((f) => f.folder === voice).map((f) => f.path);
      expect(recordings).toHaveLength(2);

      const result = await run({ sources: [card], events: [], marked: [jpeg.path, ...recordings] });
      expect(result.marked).toBe(3);
      expect((await deleteImported(result.runId!)).marked).toBe(3);
      expect(await readFile(path.join(jpeg.folder, `${stem}.xmp`), 'utf8')).toBe('both');
      expect(await readFile(path.join(voice, 'Rec.idx'), 'utf8')).toBe('index');
      await expect(stat(path.join(jpeg.folder, `${stem}.RW2`))).resolves.toBeDefined();
    },
    SLOW,
  );

  it(
    'refuses a mark in a dated folder: the archive read as a source by mistake',
    async () => {
      const { root, card } = await freshCard({ sessions: [1], limit: 2 });
      const old = path.join(root, '2026-09-27 - Alt', 'card');
      await mkdir(path.dirname(old));
      await rename(card, old);
      const { files } = await readCard(old, () => undefined);
      const check = await checkImport({ sources: [old], events: [], marked: [files[0]!.path] });
      expect(check.checks.find((c) => c.name === 'Zum Löschen markiert')).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/liegt in einem Ordner mit Datum/),
      });
      // An older layout of the archive, `YYYY-MM-DD Name`, is refused alike.
      const older = path.join(root, '2025-03-01 Gig', 'card');
      await mkdir(path.dirname(older));
      await rename(old, older);
      const again = (await readCard(older, () => undefined)).files;
      expect(
        (await checkImport({ sources: [older], events: [], marked: [again[0]!.path] })).ok,
      ).toBe(false);
    },
    SLOW,
  );

  it(
    'runs a run of marked files alone, which copies nothing and still deletes them',
    async () => {
      const { card, sessions } = await freshCard();
      const request: ImportRunRequest = {
        sources: [card],
        events: [],
        marked: sessions[2]!.map((f) => f.path),
      };
      const check = await checkImport(request);
      expect(check).toMatchObject({ ok: true, copyFiles: 0 });
      const result = await run(request);
      expect(result).toMatchObject({ copied: 0, marked: sessions[2]!.length });
      expect(await deleteImported(result.runId!)).toEqual({
        deleted: 0,
        kept: 0,
        marked: sessions[2]!.length,
        failed: [],
      });
      for (const f of sessions[2]!) await expect(stat(f.path)).rejects.toThrow();
      for (const f of sessions[0]!) await expect(stat(f.path)).resolves.toBeDefined();
      // Without marks a run of nothing is still refused.
      expect((await checkImport({ sources: [card], events: [] })).ok).toBe(false);
    },
    SLOW,
  );

  it(
    'keeps a marked file that changed since the read, or that the read never found',
    async () => {
      const { card, sessions } = await freshCard();
      const [changed, touched, gone, ...rest] = sessions[1]!.concat(sessions[2]!);
      const forged = path.join(card, 'PRIVATE', 'forged.JPG');
      await mkdir(path.dirname(forged), { recursive: true });
      await writeFile(forged, 'not a photo of the card');
      const result = await run({
        sources: [card],
        events: [],
        marked: [changed!, touched!, gone!, ...rest].map((f) => f.path).concat(forged),
      });
      expect(result.marked).toBe(3 + rest.length);
      // Another card in the reader: the same path, another size, or the same size at another time.
      await appendFile(changed!.path, 'another card');
      await utimes(touched!.path, new Date(2026, 0, 1), new Date(2026, 0, 1));
      await rm(gone!.path);
      const twin = path.join(path.dirname(rest[0]!.path), `._${rest[0]!.name}`);
      await writeFile(twin, 'AppleDouble');

      const deleted = await deleteImported(result.runId!);
      expect(deleted.marked).toBe(rest.length);
      expect(deleted.failed).toEqual([
        { src: changed!.path, reason: expect.stringMatching(/anders als beim Einlesen/) },
        { src: touched!.path, reason: expect.stringMatching(/anders als beim Einlesen/) },
        { src: gone!.path, reason: 'nicht mehr vorhanden' },
        { src: forged, reason: expect.stringMatching(/nicht beim Einlesen gefunden/) },
      ]);
      await expect(stat(changed!.path)).resolves.toBeDefined();
      await expect(stat(touched!.path)).resolves.toBeDefined();
      expect(await readFile(forged, 'utf8')).toBe('not a photo of the card');
      await expect(stat(twin)).rejects.toThrow();
    },
    SLOW,
  );

  it(
    'refuses a run that marks a file it also copies, or one off its sources',
    async () => {
      const { root, card, sessions } = await freshCard();
      const request = await plan(card, path.join(root, 'out', '2026-09-27 - Eins'), sessions[0]!);
      const both = await checkImport({ ...request, marked: [sessions[0]![0]!.path] });
      expect(both.checks.find((c) => c.name === 'Zum Löschen markiert')).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/markiert und geplant/),
      });
      const off = await checkImport({ ...request, marked: [path.join(root, 'elsewhere.JPG')] });
      expect(off.ok).toBe(false);
      const result = await run({ ...request, marked: [sessions[0]![0]!.path] });
      expect(result.error).toMatch(/Zum Löschen markiert/);
      for (const f of sessions[0]!) await expect(stat(f.path)).resolves.toBeDefined();
    },
    SLOW,
  );

  it(
    'deletes a marked GoPro clip with its thumbnail and its proxy, and an X8 take with its .bin',
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), 'import-delete-'));
      roots.push(root);
      const gopro = path.join(root, 'gopro');
      const x8 = path.join(root, 'x8');
      await writeMockCard('gopro-hero11', gopro, {});
      await writeMockCard('tascam-x8', x8, { sessions: [2], limit: 3 });
      const clips = (await readCard(gopro, () => undefined)).files.filter(
        (f) => f.destination === 'Video',
      );
      const takes = (await readCard(x8, () => undefined)).files;
      const clip = clips[0]!;
      const take = takes.filter((f) => f.name.startsWith(takes[0]!.name.slice(0, 11)));
      expect(take.length).toBe(2);
      const result = await run({
        sources: [gopro, x8],
        events: [],
        marked: [clip.path, ...take.map((f) => f.path)],
      });
      // The clip, its .THM and its GL….LRV; the take's two tracks and its .bin.
      expect(result.marked).toBe(6);
      const before = [...(await tree(gopro)), ...(await tree(x8))];
      expect((await deleteImported(result.runId!)).marked).toBe(6);
      expect([...(await tree(gopro)), ...(await tree(x8))]).toHaveLength(before.length - 6);
      const stem = clip.name.slice(4, 8);
      expect((await tree(gopro)).filter((f) => f.includes(stem))).toEqual([]);
    },
    SLOW,
  );

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'reports the marked files of a write-protected card as not deleted, and nothing else fails',
    async () => {
      const { card, sessions } = await freshCard();
      const marked = sessions[1]!;
      const result = await run({ sources: [card], events: [], marked: marked.map((f) => f.path) });
      const folder = marked[0]!.folder;
      await chmod(folder, 0o555);
      try {
        const deleted = await deleteImported(result.runId!);
        expect(deleted.error).toBeUndefined();
        expect(deleted.marked).toBe(0);
        expect(deleted.failed.map((f) => f.reason)).toEqual(
          marked.map(() => 'schreibgeschützt oder kein Zugriff — nicht gelöscht'),
        );
      } finally {
        await chmod(folder, 0o755);
      }
      for (const f of marked) await expect(stat(f.path)).resolves.toBeDefined();
    },
    SLOW,
  );
});
