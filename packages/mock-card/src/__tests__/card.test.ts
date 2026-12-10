import { describe, expect, it } from 'vitest';
import { captureTime, loadCard, loadMixedCard, selectFiles, sessionsOf } from '../card.ts';

describe('sessionsOf', () => {
  it('cuts the Lumix card into the ten sessions fixtures/cards/README.md names', async () => {
    const { files } = await loadCard('lumix-s5d');
    expect(sessionsOf(files).map((s) => s.length)).toEqual([
      5, 536, 210, 34, 2915, 30, 26, 250, 2590, 786,
    ]);
  });

  it('cuts the X8 card into its two sets', async () => {
    const sessions = sessionsOf((await loadCard('tascam-x8')).files);
    expect(sessions.map((s) => s.length)).toEqual([14, 12]);
    expect(sessions[0]![0]!.path).toMatch(/^SOUND\/261114_0050_/);
    expect(sessions[1]![0]!.path).toMatch(/^SOUND\/261128_0064_/);
  });
});

describe('captureTime', () => {
  it('pads fractional seconds on the right and drops the zone', () => {
    const at = captureTime({
      path: 'a.JPG',
      size: 1,
      mtime: '',
      tags: { SubSecDateTimeOriginal: '2026:09:27 01:53:58.5+02:00' },
    });
    expect(at).toBe(Date.UTC(2026, 8, 27, 1, 53, 58, 500));
  });

  it('has none for a file without tags', () => {
    expect(captureTime({ path: 'dr-1.sys', size: 1, mtime: '', tags: {} })).toBeUndefined();
  });
});

describe('selectFiles', () => {
  it('writes every file by default', async () => {
    const { files } = await loadCard('lumix-s5d');
    expect(selectFiles(files)).toHaveLength(files.length);
  });

  it('keeps the chosen sessions, the limit per session, and every non-media file', async () => {
    const { files } = await loadCard('lumix-s5d');
    const chosen = selectFiles(files, { sessions: [2, 4], limit: 3 });
    const media = chosen.filter((f) => f.path.startsWith('DCIM/'));
    // A Lumix photo is a take of one file.
    const sessions = sessionsOf(files);
    expect(media).toEqual(
      expect.arrayContaining([...sessions[1]!.slice(0, 3), ...sessions[3]!.slice(0, 3)]),
    );
    expect(media).toHaveLength(6);
    const rest = files.filter((f) => !f.path.startsWith('DCIM/'));
    expect(chosen.filter((f) => !f.path.startsWith('DCIM/'))).toEqual(rest);
  });

  it('takes whole X8 takes while their files fit the limit', async () => {
    const { files } = await loadCard('tascam-x8');
    const chosen = selectFiles(files, { sessions: [2], limit: 5 }).map((f) => f.path);
    expect(chosen).toEqual([
      'dr-1.sys',
      'SOUND/261128_0064.bin',
      'SOUND/261128_0064_3-4.wav',
      'SOUND/261128_0064_MIX.wav',
    ]);
  });

  it('never writes half a take', async () => {
    const { files } = await loadCard('tascam-x8');
    expect(selectFiles(files, { limit: 2 }).map((f) => f.path)).toEqual(['dr-1.sys']);
  });

  it('refuses a session the card does not have', async () => {
    const { files } = await loadCard('tascam-x8');
    expect(() => selectFiles(files, { sessions: [1, 3] })).toThrow(/no session 3: this card has 2/);
  });
});

describe('loadMixedCard', () => {
  it("holds only the Lumix's DCIM and the X8's SOUND", async () => {
    const mixed = await loadMixedCard();
    expect(mixed.files.every((f) => /^(DCIM|SOUND)\//.test(f.path))).toBe(true);
    expect(mixed.files.filter((f) => f.path.startsWith('SOUND/'))).toHaveLength(39);
    expect(mixed.dirs).toContain('SOUND');
    expect(mixed.dirs).toContain('DCIM/113_PANA');
    expect(mixed.dirs.some((d) => /PRIVATE|Trashes|UTILITY|SOUNDPAD/.test(d))).toBe(false);
  });
});
