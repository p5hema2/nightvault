// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Task-19: an existing event folder of the target or the share is renamed in place, as a whole,
 * never onto another folder, and only one the column lists.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

const { renameEventFolder } = await import('../event-rename');

const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

async function root(...events: string[]): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'event-rename-'));
  roots.push(dir);
  for (const e of events) {
    await mkdir(path.join(dir, e, 'Photo', 'Lumix S5'), { recursive: true });
    await writeFile(path.join(dir, e, 'Photo', 'Lumix S5', '2026-10-31 22-00-00-000.jpg'), e);
  }
  return dir;
}

/** Whether this file system takes two names differing in case as one file (NTFS, APFS). */
async function caseInsensitive(dir: string): Promise<boolean> {
  const probe = path.join(dir, 'CaseProbe');
  await writeFile(probe, '');
  try {
    await stat(path.join(dir, 'caseprobe'));
    return true;
  } catch {
    return false;
  } finally {
    await rm(probe);
  }
}

describe('renameEventFolder', () => {
  it('renames the folder in place with everything in it', async () => {
    const dir = await root('2026-10-31 - Gig');
    const result = await renameEventFolder(
      dir,
      path.join(dir, '2026-10-31 - Gig'),
      '2026-10-31 - Blacklist',
    );
    expect(result).toEqual({ ok: true, path: path.join(dir, '2026-10-31 - Blacklist') });
    expect(await readdir(dir)).toEqual(['2026-10-31 - Blacklist']);
    const file = path.join(
      dir,
      '2026-10-31 - Blacklist/Photo/Lumix S5/2026-10-31 22-00-00-000.jpg',
    );
    expect(await readFile(file, 'utf8')).toBe('2026-10-31 - Gig');
  });

  it('refuses a name that is no event folder name, or one Windows refuses', async () => {
    const dir = await root('2026-10-31 - Gig');
    const src = path.join(dir, '2026-10-31 - Gig');
    for (const name of [
      'Blacklist',
      '2026-10-31 - Gig.',
      '2026-10-31 - A:B',
      '../2026-10-31 - X',
    ]) {
      const result = await renameEventFolder(dir, src, name);
      expect(result.ok, name).toBe(false);
    }
    expect(await readdir(dir)).toEqual(['2026-10-31 - Gig']);
  });

  it('never renames onto another folder, an empty one or one differing in case only', async () => {
    const dir = await root('2026-10-31 - Gig', '2026-11-14 - Überschall');
    await mkdir(path.join(dir, '2026-12-01 - Empty'));
    const src = path.join(dir, '2026-10-31 - Gig');
    // An empty directory is what POSIX `rename` would replace without a word.
    expect(await renameEventFolder(dir, src, '2026-12-01 - Empty')).toEqual({
      ok: false,
      error: 'Gibt es schon: 2026-12-01 - Empty',
    });
    expect(await renameEventFolder(dir, src, '2026-11-14 - ÜBERSCHALL')).toEqual({
      ok: false,
      error: 'Gibt es schon: 2026-11-14 - Überschall',
    });
    expect((await readdir(dir)).sort()).toEqual([
      '2026-10-31 - Gig',
      '2026-11-14 - Überschall',
      '2026-12-01 - Empty',
    ]);
    expect(await readdir(path.join(dir, '2026-12-01 - Empty'))).toEqual([]);
  });

  it('takes a change of case alone as a real rename', async () => {
    const dir = await root('2026-10-31 - gig');
    const result = await renameEventFolder(
      dir,
      path.join(dir, '2026-10-31 - gig'),
      '2026-10-31 - Gig',
    );
    expect(result).toEqual({ ok: true, path: path.join(dir, '2026-10-31 - Gig') });
    expect(await readdir(dir)).toEqual(['2026-10-31 - Gig']);
    if (await caseInsensitive(dir)) return;
    // Case-sensitive: a second folder of the other case is another folder, never replaced.
    await mkdir(path.join(dir, '2026-10-31 - GIG'));
    expect(
      await renameEventFolder(dir, path.join(dir, '2026-10-31 - Gig'), '2026-10-31 - GIG'),
    ).toEqual({ ok: false, error: 'Gibt es schon: 2026-10-31 - GIG' });
  });

  it('renames only an event folder directly in the column root', async () => {
    const dir = await root('2026-10-31 - Gig');
    await mkdir(path.join(dir, 'Zu sortieren'));
    await writeFile(path.join(dir, '2026-11-01 - Note'), 'a file');
    const inner = path.join(dir, '2026-10-31 - Gig', 'Photo');
    const cases: [string, string][] = [
      [path.join(dir, 'Zu sortieren'), '2026-10-31 - Sortiert'],
      [inner, '2026-10-31 - Photo'],
      [dir, '2026-10-31 - Root'],
      ['relative/2026-10-31 - Gig', '2026-10-31 - X'],
    ];
    for (const [folder, name] of cases) {
      expect((await renameEventFolder(dir, folder, name)).ok, folder).toBe(false);
    }
    expect(
      await renameEventFolder(dir, path.join(dir, '2026-11-01 - Note'), '2026-11-01 - X'),
    ).toEqual({ ok: false, error: 'kein Ordner' });
    // Another root than the column's: the settings name the root, not the renderer.
    const other = await root('2026-10-31 - Gig');
    expect(
      (await renameEventFolder(dir, path.join(other, '2026-10-31 - Gig'), '2026-10-31 - X')).ok,
    ).toBe(false);
    expect(
      (await renameEventFolder('', path.join(dir, '2026-10-31 - Gig'), '2026-10-31 - X')).ok,
    ).toBe(false);
    expect((await readdir(dir)).sort()).toEqual([
      '2026-10-31 - Gig',
      '2026-11-01 - Note',
      'Zu sortieren',
    ]);
  });

  it('refuses while the import holds the folder, and says why', async () => {
    const dir = await root('2026-10-31 - Gig');
    const src = path.join(dir, '2026-10-31 - Gig');
    const held = (f: string) => (f === src ? 'eine Prüfung oder Kopie läuft' : null);
    expect(await renameEventFolder(dir, src, '2026-10-31 - X', held)).toEqual({
      ok: false,
      error: 'eine Prüfung oder Kopie läuft',
    });
    expect(await readdir(dir)).toEqual(['2026-10-31 - Gig']);
    // Asked again right before the rename: a run that started during the reads holds it too.
    let asked = 0;
    const later = () => (++asked > 1 ? 'eine Prüfung oder Kopie läuft' : null);
    expect((await renameEventFolder(dir, src, '2026-10-31 - X', later)).ok).toBe(false);
    expect(asked).toBe(2);
    expect(await readdir(dir)).toEqual(['2026-10-31 - Gig']);
  });

  it('reports a folder that is gone, and one the file system refuses', async () => {
    const dir = await root('2026-10-31 - Gig');
    expect(
      await renameEventFolder(dir, path.join(dir, '2026-10-30 - Weg'), '2026-10-30 - X'),
    ).toEqual({ ok: false, error: 'Ordner nicht gefunden' });
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    // A root that may not be written: the rename is refused and said, the folder stays.
    await chmod(dir, 0o555);
    try {
      const result = await renameEventFolder(
        dir,
        path.join(dir, '2026-10-31 - Gig'),
        '2026-10-31 - X',
      );
      expect(result.ok).toBe(false);
      expect(result.ok ? '' : result.error).toMatch(/schreibgeschützt/);
    } finally {
      await chmod(dir, 0o755);
    }
    expect(await readdir(dir)).toEqual(['2026-10-31 - Gig']);
  });
});
