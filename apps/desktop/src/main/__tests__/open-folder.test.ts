// @vitest-environment node
import { describe, it, expect, afterAll, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
    // A platform named, or on a Mac the temp folder resolves to /private/var and the path differs.
    expect(await openFolder(dir, open, 'linux')).toEqual({ ok: true });
    expect(open).toHaveBeenCalledWith(dir);

    const refusing = vi.fn(async () => 'Failed to open path');
    expect(await openFolder(dir, refusing, 'linux')).toEqual({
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

  it('on macOS never opens a bundle, which LaunchServices would start', async () => {
    const { dir } = await tree();
    const app = path.join(dir, 'Set.app');
    await mkdir(app);
    const workflow = path.join(dir, 'Quick.workflow');
    await mkdir(workflow);
    const plugin = path.join(dir, 'Looks Like A Folder');
    await mkdir(path.join(plugin, 'Contents'), { recursive: true });
    await writeFile(path.join(plugin, 'Contents', 'Info.plist'), '<plist/>');
    const open = vi.fn(async () => '');
    for (const bundle of [app, workflow, plugin]) {
      expect(await openFolder(bundle, open, 'darwin')).toMatchObject({ ok: false, missing: false });
    }
    // A link to a bundle is judged, and would be opened, by where it leads.
    const link = path.join(dir, 'link');
    // A junction: Windows makes one without admin rights; elsewhere the type is ignored.
    await symlink(app, link, 'junction');
    expect(await openFolder(link, open, 'darwin')).toMatchObject({ ok: false, missing: false });
    expect(open).not.toHaveBeenCalled();
    // A plain folder still opens there, and elsewhere a bundle is only a folder.
    expect(await openFolder(dir, open, 'darwin')).toEqual({ ok: true });
    // There the path checked is the path opened.
    expect(open).toHaveBeenLastCalledWith(await realpath(dir));
    expect(await openFolder(app, open, 'win32')).toEqual({ ok: true });
  });

  it('refuses a relative path', async () => {
    const open = vi.fn(async () => '');
    const result = await openFolder('Aufnahmen', open);
    expect(result).toMatchObject({ ok: false, missing: false });
    expect(open).not.toHaveBeenCalled();
  });
});
