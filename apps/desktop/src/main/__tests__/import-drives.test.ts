// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

/**
 * The drives the import view offers on Windows (Task-20): only letters a medium answers, each with
 * the identity of the medium in it, and PowerShell asked again when a medium changes, not on every
 * poll. Every serial and size here is made up.
 */

vi.mock('electron', () => ({ app: { isPackaged: false } }));

/**
 * What each letter holds: a volume serial (`dev`), a size, free space and the birth time of each
 * root entry; absent, no medium.
 */
let media: Record<
  string,
  { dev: number; blocks: number; bfree: number; entries?: Record<string, number> }
> = {};
let volumes: { Letter: string; Label: string; ReadOnly: boolean }[] = [];
const powershell = vi.fn();

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  const medium = (p: unknown): (typeof media)[string] => {
    const m = media[String(p).slice(0, 1)];
    if (!m) throw Object.assign(new Error('not ready'), { code: 'UNKNOWN' });
    return m;
  };
  /** The entry a path names below its root, '' for the root itself. */
  const entry = (p: unknown): string =>
    String(p)
      .slice(3)
      .replace(/^[\\/]+/, '');
  return {
    ...actual,
    stat: vi.fn(async (p: unknown) => {
      if (entry(p)) throw new Error('an entry is never followed: lstat');
      return { dev: medium(p).dev };
    }),
    lstat: vi.fn(async (p: unknown) => ({ birthtimeMs: medium(p).entries![entry(p)]! })),
    statfs: vi.fn(async (p: unknown) => ({ bsize: 4096, ...medium(p) })),
    readdir: vi.fn(async (p: unknown) => Object.keys(medium(p).entries ?? {})),
  };
});
vi.mock('node:child_process', () => ({
  execFile: vi.fn(
    (
      _file: string,
      _args: string[],
      _opts: unknown,
      done: (err: Error | null, out: string) => void,
    ) => {
      powershell();
      done(null, JSON.stringify(volumes));
    },
  ),
}));

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
Object.defineProperty(process, 'platform', { value: 'win32' });
afterAll(() => Object.defineProperty(process, 'platform', platform));

const { listDrives, mediumId } = await import('../import');

beforeEach(() => {
  vi.stubEnv('SystemDrive', 'C:');
});

describe('listDrives on Windows (Task-20)', () => {
  it('lists only letters with a medium, each with its identity, and asks PowerShell only on a change', async () => {
    media = {
      C: { dev: 0x11111111, blocks: 1000, bfree: 10 },
      F: { dev: 0xabcd0001, blocks: 100, bfree: 50 },
    };
    // Get-Volume lists an empty reader (H:) as it lists an empty CD drive.
    volumes = [
      { Letter: 'F', Label: 'LUMIX', ReadOnly: false },
      { Letter: 'H', Label: '', ReadOnly: false },
    ];
    expect(await listDrives()).toEqual([
      { path: 'F:\\', label: 'LUMIX', readOnly: false, id: 'ABCD0001' },
    ]);
    expect(powershell).toHaveBeenCalledTimes(1);

    // The same media: the answer is kept.
    await listDrives();
    expect(powershell).toHaveBeenCalledTimes(1);

    // Another card under F:, the same letters: asked again, the new label taken.
    media.F = { dev: 0xabcd0002, blocks: 100, bfree: 50 };
    volumes = [{ Letter: 'F', Label: 'NIKON', ReadOnly: true }];
    expect(await listDrives()).toEqual([
      { path: 'F:\\', label: 'NIKON', readOnly: true, id: 'ABCD0002' },
    ]);
    expect(powershell).toHaveBeenCalledTimes(2);

    // A card with serial 0 is told by its size and its root's earliest entry.
    media.F = { dev: 0, blocks: 100, bfree: 40, entries: { DCIM: 2000, MISC: 1000 } };
    const [first] = await listDrives();
    expect(first!.id).toBe(`0:${100 * 4096}:1000`);
    expect(powershell).toHaveBeenCalledTimes(3);
    // Neither a write inside a folder (free space) nor Windows' own new folder moves it.
    media.F = {
      dev: 0,
      blocks: 100,
      bfree: 39,
      entries: { DCIM: 2000, MISC: 1000, 'System Volume Information': 3000 },
    };
    expect((await listDrives())[0]!.id).toBe(`0:${100 * 4096}:1000`);
    expect(powershell).toHaveBeenCalledTimes(3);
    // Another serial-0 card of the same size, formatted at another time, is another medium.
    media.F = { dev: 0, blocks: 100, bfree: 39, entries: { DCIM: 5000 } };
    expect((await listDrives())[0]!.id).toBe(`0:${100 * 4096}:5000`);
    expect(powershell).toHaveBeenCalledTimes(4);

    // The card taken out: its letter goes, though Get-Volume still names it.
    delete media.F;
    expect(await listDrives()).toEqual([]);
  });

  it('tells a mount by its device and size on macOS and Linux', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      expect(mediumId(42, { bsize: 512, blocks: 8 })).toBe('42:4096');
      expect(mediumId(43, { bsize: 512, blocks: 8 })).toBe('43:4096');
    } finally {
      Object.defineProperty(process, 'platform', { value: 'win32' });
    }
  });
});
