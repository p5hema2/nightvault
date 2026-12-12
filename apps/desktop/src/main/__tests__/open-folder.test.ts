// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openFolder } from '../open-folder';

/**
 * The import boxes' folder button (Task-18): `shell.openPath` runs a FILE, so only a directory is
 * ever handed to it, and a folder that is gone is told apart from a success.
 */

const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.map((r) => rm(r, { recursive: true, force: true })));
});

async function tree(): Promise<{ dir: string; file: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'open-folder-'));
  roots.push(root);
  const dir = path.join(root, '2026-10-31 - Gig');
  await mkdir(dir);
  const file = path.join(dir, 'run-me.bat');
  await writeFile(file, 'echo');
  return { dir, file };
}

describe('openFolder', () => {
  it('opens a directory and passes on what the shell answers', async () => {
    const { dir } = await tree();
    const open = vi.fn(async () => '');
    expect(await openFolder(dir, open)).toEqual({ ok: true });
    expect(open).toHaveBeenCalledWith(dir);

    const refusing = vi.fn(async () => 'Failed to open path');
    expect(await openFolder(dir, refusing)).toEqual({
      ok: false,
      missing: false,
      error: 'Failed to open path',
    });
  });

  it('never hands a file to the shell, which would run it', async () => {
    const { file } = await tree();
    const open = vi.fn(async () => '');
    expect(await openFolder(file, open)).toEqual({
      ok: false,
      missing: false,
      error: 'kein Ordner',
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('says a folder is missing rather than opening nothing', async () => {
    const { dir } = await tree();
    const open = vi.fn(async () => '');
    expect(await openFolder(path.join(dir, 'gone'), open)).toEqual({ ok: false, missing: true });
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a relative path', async () => {
    const open = vi.fn(async () => '');
    const result = await openFolder('Aufnahmen', open);
    expect(result).toMatchObject({ ok: false, missing: false });
    expect(open).not.toHaveBeenCalled();
  });
});
