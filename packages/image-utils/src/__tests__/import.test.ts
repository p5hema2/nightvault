import { describe, it, expect } from 'vitest';
import {
  buildSessions,
  classifyCard,
  clampGapMinutes,
  destinationFolder,
  entersDirectory,
  eventFolderPath,
  eventGroups,
  eventNameProblem,
  isSkippedFile,
  captureSpan,
  parseEventFolderName,
  planImport,
  proposeEvent,
  sameEventName,
  suggestEventNames,
  type CardFile,
  type CardRecord,
  type CardSession,
  type ExistingEvent,
} from '../import';

/* ------------------------------------------------------------------ helpers -- */

function record(path: string, tags: Record<string, string> = {}, size = 1): CardRecord {
  const cut = path.lastIndexOf('/');
  return { path, folder: path.slice(0, cut), name: path.slice(cut + 1), size, tags };
}

const LUMIX = { Make: 'Panasonic', Model: 'DC-S5D' };
const at = (stamp: string): Record<string, string> => ({ DateTimeOriginal: stamp });

/** Classified files at the given capture times, all photos in one folder. */
function photos(...stamps: string[]): CardFile[] {
  return classifyCard(
    stamps.map((s, i) => record(`/card/DCIM/P${String(i).padStart(4, '0')}.JPG`, at(s))),
  ).files;
}

function listingOf(paths: readonly string[]): Map<string, Map<string, string>> {
  const dirs = new Map<string, Map<string, string>>();
  for (const p of paths) {
    const cut = p.lastIndexOf('/');
    const bucket = dirs.get(p.slice(0, cut)) ?? new Map<string, string>();
    bucket.set(p.slice(cut + 1).toLowerCase(), p);
    dirs.set(p.slice(0, cut), bucket);
  }
  return dirs;
}

/* --------------------------------------------------------------------- walk -- */

describe('the walk', () => {
  it('never enters dot-folders, PRIVATE’s database or the Windows system folders', () => {
    for (const name of ['.Trashes', '.photo-culler-thumbs', '.Spotlight-V100', '.fseventsd']) {
      expect(entersDirectory([name]), name).toBe(false);
    }
    expect(entersDirectory(['System Volume Information'])).toBe(false);
    expect(entersDirectory(['$RECYCLE.BIN'])).toBe(false);
    expect(entersDirectory(['PRIVATE', 'PANA_GRP'])).toBe(false);
    expect(entersDirectory(['DCIM'])).toBe(true);
    expect(entersDirectory(['DCIM', '105_PANA'])).toBe(true);
    expect(entersDirectory(['SOUND'])).toBe(true);
  });

  it('enters PRIVATE for its AVCHD clips only, and lists nothing there but media', () => {
    expect(entersDirectory(['PRIVATE'])).toBe(true);
    expect(entersDirectory(['PRIVATE', 'AVCHD'])).toBe(true);
    expect(entersDirectory(['PRIVATE', 'AVCHD', 'BDMV', 'STREAM'])).toBe(true);
    expect(isSkippedFile('FILEINFO.TBL', ['PRIVATE'])).toBe(true);
    expect(isSkippedFile('INDEX.BDM', ['PRIVATE', 'AVCHD', 'BDMV'])).toBe(true);
    expect(isSkippedFile('00000.MTS', ['PRIVATE', 'AVCHD', 'BDMV', 'STREAM'])).toBe(false);
  });

  it('treats a PRIVATE below the root as an ordinary folder', () => {
    expect(entersDirectory(['DCIM', 'Private', 'Sub'])).toBe(true);
    expect(isSkippedFile('notes.txt', ['DCIM', 'Private'])).toBe(false);
  });

  it('skips AppleDouble twins, dotfiles and the culler’s own files', () => {
    expect(isSkippedFile('._P1055859.JPG', ['DCIM'])).toBe(true);
    expect(isSkippedFile('.DS_Store', ['DCIM'])).toBe(true);
    expect(isSkippedFile('.photo-culler-results.json', ['DCIM'])).toBe(true);
    expect(isSkippedFile('photo-culler-results.json', ['DCIM'])).toBe(true);
    expect(isSkippedFile('P1055859.JPG', ['DCIM'])).toBe(false);
    expect(isSkippedFile('dr-1.sys', [])).toBe(false);
  });
});

/* ----------------------------------------------------------- classification -- */

describe('classifyCard', () => {
  it('sorts each file by itself: photo to DCIM, audio to Audio', () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', { ...LUMIX, ...at('2026:11:14 21:00:00') }),
      record('/c/SOUND/261114_0050_MIX.wav', {
        MIMEType: 'audio/x-wav',
        Originator: 'TASCAM Portacapture X8',
      }),
    ]);
    expect(files.map((f) => [f.name, f.destination, f.device])).toEqual([
      ['P1.JPG', 'DCIM', 'Panasonic DC-S5D'],
      ['261114_0050_MIX.wav', 'Audio', 'TASCAM Portacapture X8'],
    ]);
  });

  it('puts a video of a photo camera on the card into DCIM and every other video into Video', () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', LUMIX),
      record('/c/DCIM/P2.MP4', { ...LUMIX, MIMEType: 'video/mp4' }),
      record('/c/DCIM/DJI_0001.MP4', {
        Make: 'DJI',
        Model: 'Osmo Action 4',
        MIMEType: 'video/mp4',
      }),
      record('/c/DCIM/CLIP.MOV', {}),
    ]);
    expect(files.map((f) => f.destination)).toEqual(['DCIM', 'DCIM', 'Video', 'Video']);
  });

  it('matches the camera case- and space-insensitively, and needs a photo of it on the card', () => {
    const alone = classifyCard([record('/c/P2.MP4', LUMIX)]).files;
    expect(alone[0]!.destination).toBe('Video');
    const both = classifyCard([
      record('/c/P1.JPG', { Make: 'Panasonic ', Model: 'DC-S5D' }),
      record('/c/P2.MP4', { Make: 'PANASONIC', Model: 'dc-s5d' }),
    ]).files;
    expect(both[1]!.destination).toBe('DCIM');
  });

  it('lets the MIME type ExifTool read override the extension', () => {
    const { files } = classifyCard([record('/c/x.mp4', { MIMEType: 'audio/mp4' })]);
    expect(files[0]!.destination).toBe('Audio');
  });

  it('takes RAW and HEIC for photos, and a RAW camera’s videos into DCIM', () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.RW2', LUMIX),
      record('/c/DCIM/P2.MP4', { ...LUMIX, MIMEType: 'video/mp4' }),
      record('/c/DCIM/IMG_1.HEIC'),
    ]);
    expect(files.map((f) => [f.name, f.destination])).toEqual([
      ['P1.RW2', 'DCIM'],
      ['P2.MP4', 'DCIM'],
      ['IMG_1.HEIC', 'DCIM'],
    ]);
  });

  it('lists everything else as not imported, with its reason', () => {
    const { files, skipped } = classifyCard([
      record('/c/DCIM/P1.JPG', LUMIX),
      record('/c/DCIM/P1.JPG.xmp'),
      record('/c/SOUND/261114_0050.bin'),
      record('/c/dr-1.sys'),
    ]);
    expect(files).toHaveLength(1);
    expect(skipped).toEqual([
      { path: '/c/DCIM/P1.JPG.xmp', reason: 'Begleitdatei von P1.JPG' },
      { path: '/c/SOUND/261114_0050.bin', reason: 'kein Foto, Video oder Audio' },
      { path: '/c/dr-1.sys', reason: 'kein Foto, Video oder Audio' },
    ]);
  });

  it('names each file through the ladder, sub-seconds included', () => {
    const { files } = classifyCard([
      record('/c/P1.JPG', { SubSecDateTimeOriginal: '2026:10:31 21:30:01.25+01:00' }),
    ]);
    expect(files[0]).toMatchObject({
      stamp: '2026-10-31 21-30-01-250',
      tag: 'SubSecDateTimeOriginal',
      ms: 250,
    });
  });
});

/* ----------------------------------------------------------------- sessions -- */

describe('buildSessions', () => {
  it('cuts at a gap longer than the setting and keeps a night across midnight whole', () => {
    const files = photos(
      '2026:10:31 21:30:00',
      '2026:10:31 23:00:00', // 90 min exactly: still the same session
      '2026:11:01 00:09:00',
      '2026:11:01 01:40:00', // 91 min: a new one
    );
    const { sessions } = buildSessions(files, 90);
    expect(sessions.map((s) => s.files.length)).toEqual([3, 1]);
    expect(sessions[0]).toMatchObject({
      index: 1,
      start: '2026-10-31 21-30-00-000',
      end: '2026-11-01 00-09-00-000',
      date: '2026-10-31',
    });
  });

  it('takes the gap from the setting', () => {
    const files = photos('2026:10:31 21:00:00', '2026:10:31 21:20:00');
    expect(buildSessions(files, 10).sessions).toHaveLength(2);
    expect(buildSessions(files, 30).sessions).toHaveLength(1);
  });

  it('marks small and isolated sessions and never drops one', () => {
    const many = Array.from(
      { length: 10 },
      (_, i) => `2026:10:01 20:${String(i).padStart(2, '0')}:00`,
    );
    const files = photos(
      ...many,
      '2026:10:01 23:00:00', // 2.5 h after: small, not isolated
      '2026:10:02 12:00:00', // 13 h from both sides: isolated
      '2026:10:02 20:00:00',
    );
    const { sessions } = buildSessions(files, 90);
    expect(sessions.map((s) => [s.files.length, s.small, s.isolated])).toEqual([
      [10, false, false],
      [1, true, false],
      [1, true, true],
      [1, true, true],
    ]);
  });

  it('keeps files without a date in a group of their own', () => {
    const { files } = classifyCard([
      record('/c/P1.JPG', at('2026:10:01 20:00:00')),
      record('/c/P2.JPG', {}),
    ]);
    const { sessions, undated } = buildSessions(files, 90);
    expect(sessions).toHaveLength(1);
    expect(undated.map((f) => f.name)).toEqual(['P2.JPG']);
  });

  it('keeps the gap within 1 to 1440 minutes', () => {
    expect(clampGapMinutes(0)).toBe(1);
    expect(clampGapMinutes(5000)).toBe(1440);
    expect(clampGapMinutes(45.4)).toBe(45);
    expect(clampGapMinutes(Number.NaN)).toBe(90);
  });
});

/* -------------------------------------------------------------------- event -- */

describe('the event folder', () => {
  it('refuses names Windows refuses', () => {
    for (const bad of [
      'a<b',
      'a:b',
      'a"b',
      'a|b',
      'a?b',
      'a*b',
      'Gig.',
      'Gig ',
      'CON',
      'nul',
      '',
    ]) {
      expect(eventNameProblem(bad), bad).not.toBeNull();
    }
    expect(eventNameProblem('Überschall')).toBeNull();
  });

  it('builds YYYY-MM-DD - Event below the root with the root’s separator', () => {
    const event = eventFolderPath('D:\\Aufnahmen\\Zu Bearbeiten', '2026-10-31', 'Überschall');
    expect(event).toBe('D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall');
    expect(destinationFolder(event, 'DCIM')).toBe(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall\\DCIM',
    );
    expect(eventFolderPath('/media/d/', '2026-10-31', 'X')).toBe('/media/d/2026-10-31 - X');
  });
});

/* ----------------------------------------------------------- existing events -- */

/** An event folder whose files span the two stems given, as `listEvents` reads it. */
function existing(name: string, ...names: string[]): ExistingEvent {
  const parsed = parseEventFolderName(name)!;
  const span = captureSpan(names);
  return {
    path: `D:\\Aufnahmen\\${name}`,
    name,
    ...parsed,
    first: span?.first ?? null,
    last: span?.last ?? null,
  };
}

describe('existing event folders', () => {
  it('reads YYYY-MM-DD - Event and nothing else', () => {
    expect(parseEventFolderName('2026-11-14 - Überschall')).toEqual({
      date: '2026-11-14',
      event: 'Überschall',
    });
    expect(parseEventFolderName('2026-11-14 - A - B')).toEqual({
      date: '2026-11-14',
      event: 'A - B',
    });
    for (const other of [
      '2026-11-14',
      '2026-11-14 -',
      'Überschall',
      '2026-13-01 - X',
      'x 2026-11-14 - X',
    ]) {
      expect(parseEventFolderName(other), other).toBeNull();
    }
  });

  it('spans the capture-time names, a hash suffix and a track label included', () => {
    const span = captureSpan([
      '2026-11-14 22-10-00-000.jpg',
      '2026-11-14 20-45-02-952 MIX.wav',
      '2026-11-15 01-02-03-004~ab12.jpg',
      'P1000123.JPG',
      'notes.txt',
    ]);
    const photo = photos('2026:11:14 20:45:02.952', '2026:11:15 01:02:03.004');
    expect(span).toEqual({ first: photo[0]!.epoch, last: photo[1]!.epoch });
    expect(captureSpan(['P1000123.JPG', '1999-99-99 00-00-00-000.jpg'])).toBeNull();
  });
});

describe('proposeEvent', () => {
  const lumixNight = existing(
    '2026-11-14 - Test',
    '2026-11-14 19-02-11-000.jpg',
    '2026-11-15 01-30-00-000.jpg',
  );
  const otherNight = existing(
    '2026-11-28 - Club',
    '2026-11-28 22-00-00-000.jpg',
    '2026-11-29 05-00-00-000.jpg',
  );
  const empty = existing('2026-11-14 - Leer');

  it('proposes the event a ticked session overlaps', () => {
    const [x8] = buildSessions(photos('2026:11:14 20:45:02', '2026:11:15 03:22:09'), 90).sessions;
    expect(proposeEvent([x8!], [otherNight, empty, lumixNight], 90)).toBe(lumixNight);
  });

  it('proposes one that lies within the gap, and none beyond it', () => {
    // The event ends 01:30; a session from 03:00 is 90 min after it, one from 03:01 is 91.
    const [near] = buildSessions(photos('2026:11:15 03:00:00'), 90).sessions;
    const [far] = buildSessions(photos('2026:11:15 03:01:00'), 90).sessions;
    expect(proposeEvent([near!], [lumixNight], 90)).toBe(lumixNight);
    expect(proposeEvent([far!], [lumixNight], 90)).toBeNull();
    expect(proposeEvent([far!], [lumixNight], 120)).toBe(lumixNight);
  });

  it('proposes nothing for an event of another night, an empty folder or no ticked session', () => {
    const [noon] = buildSessions(photos('2026:11:14 12:00:00'), 90).sessions;
    expect(proposeEvent([noon!], [lumixNight, otherNight, empty], 90)).toBeNull();
    expect(proposeEvent([], [lumixNight], 90)).toBeNull();
  });

  it('takes the nearest when several are in reach', () => {
    const early = existing('2026-11-14 - Früh', '2026-11-14 17-00-00-000.jpg');
    const [s] = buildSessions(photos('2026:11:14 18:30:00'), 90).sessions;
    expect(proposeEvent([s!], [early, lumixNight], 90)).toBe(lumixNight);
  });
});

describe('suggestEventNames', () => {
  const events = [
    existing('2026-10-31 - Überschall'),
    existing('2026-11-28 - Überschall'),
    existing('2026-09-27 - Hochzeit Anna'),
    existing('2026-10-09 - Straßenfest'),
  ];

  it('offers an existing name whatever the umlauts, accents and case', () => {
    expect(suggestEventNames('Ueberschall', events)).toEqual(['Überschall']);
    expect(suggestEventNames('uberschall', events)).toEqual(['Überschall']);
    expect(suggestEventNames('ÜBER', events)).toEqual(['Überschall']);
    expect(suggestEventNames('strassen', events)).toEqual(['Straßenfest']);
    expect(suggestEventNames('anna', events)).toEqual(['Hochzeit Anna']);
  });

  it('finds a spelled-out umlaut from a stripped one, and the other way round', () => {
    const spelled = [existing('2026-10-31 - Ueberschall')];
    expect(suggestEventNames('Uberschall', spelled)).toEqual(['Ueberschall']);
    expect(suggestEventNames('Überschall', spelled)).toEqual(['Ueberschall']);
  });

  it('offers nothing for an empty field or the very name typed', () => {
    expect(suggestEventNames('', events)).toEqual([]);
    expect(suggestEventNames('  ', events)).toEqual([]);
    expect(suggestEventNames('Überschall', events)).toEqual([]);
    expect(suggestEventNames('Gig', events)).toEqual([]);
  });
});

describe('sameEventName', () => {
  it('compares as the file systems do: case and composition aside, umlauts kept', () => {
    expect(sameEventName('test', 'Test')).toBe(true);
    expect(sameEventName('Überschall', 'U\u0308berschall')).toBe(true);
    expect(sameEventName('Überschall', 'Ueberschall')).toBe(false);
  });
});

describe('eventGroups', () => {
  // Four sessions on four nights, a week apart.
  const { sessions } = buildSessions(
    photos(
      '2026:10:03 21:00:00',
      '2026:10:10 21:00:00',
      '2026:10:17 21:00:00',
      '2026:10:24 21:00:00',
    ),
    90,
  );
  const [s1, s2, s3, s4] = sessions as [CardSession, CardSession, CardSession, CardSession];
  const named =
    (names: Record<number, string>) =>
    (s: CardSession): string =>
      names[s.index] ?? '';

  it('puts sessions of one name into one folder, dated by the earliest, others into their own', () => {
    const groups = eventGroups(
      [s1, s2, s3],
      named({ 1: 'Eins', 2: 'Zwei', 3: 'eins' }),
      [],
      90,
      '/d',
    );
    expect(groups.map((g) => [g.folder, g.sessions.map((s) => s.index), g.existing])).toEqual([
      ['/d/2026-10-03 - Eins', [1, 3], false],
      ['/d/2026-10-10 - Zwei', [2], false],
    ]);
  });

  it('leaves out a session without a name or with one Windows refuses', () => {
    const groups = eventGroups([s1, s2, s3], named({ 2: 'Gig.', 3: 'Drei' }), [], 90, '/d');
    expect(groups.map((g) => g.folder)).toEqual(['/d/2026-10-17 - Drei']);
  });

  it('joins, per session, the existing event of its name within its own gap', () => {
    const night = existing('2026-10-17 - Eins', '2026-10-17 20-00-00-000.jpg');
    const groups = eventGroups([s1, s3], named({ 1: 'eins', 3: 'EINS' }), [night], 90, '/d');
    // The later session joins the folder of its night; the earlier one joins nothing.
    expect(groups.map((g) => [g.folder, g.sessions.map((s) => s.index), g.existing])).toEqual([
      ['/d/2026-10-03 - eins', [1], false],
      ['/d/2026-10-17 - Eins', [3], true],
    ]);
  });

  it('sends two nights of a recurring name each to its own existing folder', () => {
    const first = existing('2026-10-03 - Überschall', '2026-10-03 20-00-00-000.jpg');
    const second = existing('2026-10-17 - Überschall', '2026-10-17 20-00-00-000.jpg');
    const groups = eventGroups(
      [s1, s2, s3],
      named({ 1: 'Überschall', 2: 'Überschall', 3: 'Überschall' }),
      [second, first],
      90,
      '/d',
    );
    expect(groups.map((g) => [g.folder, g.sessions.map((s) => s.index)])).toEqual([
      ['/d/2026-10-03 - Überschall', [1]],
      ['/d/2026-10-10 - Überschall', [2]],
      ['/d/2026-10-17 - Überschall', [3]],
    ]);
  });

  it('puts an unjoined session into the folder a session of its date and name joined', () => {
    // Session 1 lies on the folder's own night; a second session that night beyond the gap
    // joins nothing by time, and is dated into that very folder.
    const { sessions: night } = buildSessions(
      photos('2026:10:03 21:00:00', '2026:10:03 23:45:00'),
      90,
    );
    const folder = existing('2026-10-03 - Gig', '2026-10-03 20-00-00-000.jpg');
    const groups = eventGroups(night, () => 'gig', [folder], 90, '/d');
    expect(groups.map((g) => [g.folder, g.sessions.map((s) => s.index)])).toEqual([
      ['/d/2026-10-03 - Gig', [1, 2]],
    ]);
  });

  it('does not join an event of another name, nor one beyond the gap', () => {
    const other = existing('2026-10-24 - Club', '2026-10-24 20-00-00-000.jpg');
    const far = existing('2026-10-20 - Vier', '2026-10-20 20-00-00-000.jpg');
    const groups = eventGroups([s4], named({ 4: 'Vier' }), [other, far], 90, '/d');
    expect(groups.map((g) => [g.folder, g.existing])).toEqual([['/d/2026-10-24 - Vier', false]]);
  });

  it('takes a folder of that date and name under its spelling on disk', () => {
    const nfd = existing('2026-10-03 - U\u0308berschall');
    const [group] = eventGroups([s1], named({ 1: 'überschall' }), [nfd], 90, '/d');
    expect(group).toMatchObject({ event: 'U\u0308berschall', existing: true });
  });

  it('keeps an NFC and an NFD folder of one name and date apart, as NTFS does', () => {
    // One date, two spellings on disk, each holding another night: each session joins its own.
    const nfd = existing('2026-10-03 - U\u0308berschall', '2026-10-03 20-00-00-000.jpg');
    const nfc = existing('2026-10-03 - Überschall', '2026-10-10 20-00-00-000.jpg');
    const name = named({ 1: 'Überschall', 2: 'Überschall' });
    const groups = eventGroups([s1, s2], name, [nfd, nfc], 90, '/d');
    expect(groups.map((g) => [g.event, g.sessions.map((s) => s.index)])).toEqual([
      ['U\u0308berschall', [1]],
      ['Überschall', [2]],
    ]);
  });
});

/* --------------------------------------------------------------------- plan -- */

describe('planImport', () => {
  const event = '/d/2026-10-31 - Gig';
  const dcim = `${event}/DCIM`;

  it('names each file into DCIM: new, already there, or with a hash suffix', async () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', at('2026:10:31 21:00:00')),
      record('/c/DCIM/P2.JPG', at('2026:10:31 21:00:01')),
      record('/c/DCIM/P3.JPG', at('2026:10:31 21:00:02')),
    ]);
    const existing = [`${dcim}/2026-10-31 21-00-01-000.jpg`, `${dcim}/2026-10-31 21-00-02-000.jpg`];
    const keys: Record<string, string> = {
      '/c/DCIM/P2.JPG': 'aaaa1111',
      [existing[0]!]: 'aaaa1111',
      '/c/DCIM/P3.JPG': 'bbbb2222',
      [existing[1]!]: 'cccc3333',
    };
    const entries = await planImport(files, event, {
      listing: listingOf([...files.map((f) => f.path), ...existing]),
      contentKey: async (p) => keys[p] ?? 'ffff0000',
    });
    expect(entries.map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
      ['P1.JPG', 'new', `${dcim}/2026-10-31 21-00-00-000.jpg`],
      ['P2.JPG', 'already-there', existing[0]],
      ['P3.JPG', 'hash-suffix', `${dcim}/2026-10-31 21-00-02-000~bbbb.jpg`],
    ]);
  });

  it('names a RAW and its JPEG alike, and carries the XMP along', async () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', at('2026:10:31 21:00:00')),
      record('/c/DCIM/P1.RW2', at('2026:10:31 21:00:00')),
      record('/c/DCIM/P1.RW2.xmp'),
    ]);
    const entries = await planImport(files, event, {
      listing: listingOf(['/c/DCIM/P1.JPG', '/c/DCIM/P1.RW2', '/c/DCIM/P1.RW2.xmp']),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => [e.targetName, e.companionOf])).toEqual([
      ['2026-10-31 21-00-00-000.jpg', undefined],
      ['2026-10-31 21-00-00-000.rw2.xmp', '/c/DCIM/P1.JPG'],
      ['2026-10-31 21-00-00-000.rw2', undefined],
    ]);
  });

  it('reports a RAW as new when only its JPEG is already there, and the other way round', async () => {
    const pair = classifyCard([
      record('/c/DCIM/P1.JPG', at('2026:10:31 21:00:00')),
      record('/c/DCIM/P1.RW2', at('2026:10:31 21:00:00')),
    ]).files;
    const jpg = `${dcim}/2026-10-31 21-00-00-000.jpg`;
    const rw2 = `${dcim}/2026-10-31 21-00-00-000.rw2`;
    const keys: Record<string, string> = {
      '/c/DCIM/P1.JPG': 'aaaa1111',
      [jpg]: 'aaaa1111',
      '/c/DCIM/P1.RW2': 'bbbb2222',
      [rw2]: 'bbbb2222',
    };
    const plan = (existing: string) =>
      planImport(pair, event, {
        listing: listingOf([...pair.map((f) => f.path), existing]),
        contentKey: async (p) => keys[p] ?? 'ffff0000',
      });

    expect((await plan(jpg)).map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
      ['P1.JPG', 'already-there', jpg],
      ['P1.RW2', 'new', rw2],
    ]);
    expect((await plan(rw2)).map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
      ['P1.JPG', 'new', jpg],
      ['P1.RW2', 'already-there', rw2],
    ]);
  });

  it('reports a file as already there when its copy took a hash suffix the first time', async () => {
    // legacy/rename-by-date's first gap (rename-by-date.pl:462-466): the card's P3 collided with
    // another photo on the first import and was copied as `~bbbb`; a second import found that name
    // taken too and reported an error instead of "already there".
    const { files } = classifyCard([
      record('/c/DCIM/P3.JPG', at('2026:10:31 21:00:02')),
      record('/c/DCIM/P3.RW2', at('2026:10:31 21:00:02')),
    ]);
    const other = `${dcim}/2026-10-31 21-00-02-000.jpg`;
    const jpg = `${dcim}/2026-10-31 21-00-02-000~bbbb.jpg`;
    const rw2 = `${dcim}/2026-10-31 21-00-02-000~bbbb.rw2`;
    const keys: Record<string, string> = {
      [other]: 'cccc3333',
      '/c/DCIM/P3.JPG': 'bbbb2222',
      [jpg]: 'bbbb2222',
      '/c/DCIM/P3.RW2': 'dddd4444',
    };
    const plan = (existing: string[]) =>
      planImport(files, event, {
        listing: listingOf([...files.map((f) => f.path), ...existing]),
        contentKey: async (p) => keys[p] ?? 'ffff0000',
      });

    // The JPEG's copy is there under its suffix; the RAW's is not yet, and still goes.
    expect((await plan([other, jpg])).map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
      ['P3.JPG', 'already-there', jpg],
      ['P3.RW2', 'hash-suffix', rw2],
    ]);
    keys[rw2] = 'dddd4444';
    expect((await plan([other, jpg, rw2])).map((e) => [e.srcName, e.status])).toEqual([
      ['P3.JPG', 'already-there'],
      ['P3.RW2', 'already-there'],
    ]);
  });

  it('copies no second JPEG under a suffix its RAW needs', async () => {
    // The JPEG's copy holds its plain name; the RAW's plain name holds another file, so the group
    // takes a suffix. The RAW goes under it, the JPEG is there and is not copied again.
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', at('2026:10:31 21:00:00')),
      record('/c/DCIM/P1.RW2', at('2026:10:31 21:00:00')),
    ]);
    const jpg = `${dcim}/2026-10-31 21-00-00-000.jpg`;
    const other = `${dcim}/2026-10-31 21-00-00-000.rw2`;
    const keys: Record<string, string> = {
      '/c/DCIM/P1.JPG': 'aaaa1111',
      [jpg]: 'aaaa1111',
      '/c/DCIM/P1.RW2': 'bbbb2222',
      [other]: 'cccc3333',
    };
    const entries = await planImport(files, event, {
      listing: listingOf([...files.map((f) => f.path), jpg, other]),
      contentKey: async (p) => keys[p] ?? 'ffff0000',
    });
    expect(entries.map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
      ['P1.JPG', 'already-there', jpg],
      ['P1.RW2', 'hash-suffix', `${dcim}/2026-10-31 21-00-00-000~bbbb.rw2`],
    ]);
  });

  it('plans DCIM and Audio: video-camera files are listed, not planned', async () => {
    const { files } = classifyCard([
      record('/c/DCIM/P1.JPG', at('2026:10:31 21:00:00')),
      record('/c/SOUND/A_MIX.wav', at('2026:10:31 21:00:00')),
      record('/c/DCIM/DJI_1.MP4', { Make: 'DJI', ...at('2026:10:31 21:00:00') }),
    ]);
    const entries = await planImport(files, event, {
      listing: new Map(),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => [e.srcName, e.targetFolder])).toEqual([
      ['P1.JPG', dcim],
      ['A_MIX.wav', `${event}/Audio`],
    ]);
  });

  it('carries no clip the import only lists, whatever stem it shares', async () => {
    // A recorder's MOV beside its WAV, a photo's MOV from another camera: both go to Video, which
    // is listed only. Neither may travel as a companion into Audio or DCIM.
    const { files } = classifyCard([
      record('/c/ZOOM/ZOOM0001_LR.WAV', { MIMEType: 'audio/x-wav', ...at('2026:11:14 21:45:03') }),
      record('/c/ZOOM/ZOOM0001.MOV', { MIMEType: 'video/quicktime' }),
      record('/c/DCIM/IMG_1.JPG', at('2026:10:31 21:00:00')),
      record('/c/DCIM/IMG_1.MOV', { Make: 'DJI', MIMEType: 'video/quicktime' }),
    ]);
    expect(files.map((f) => [f.name, f.destination])).toEqual([
      ['ZOOM0001_LR.WAV', 'Audio'],
      ['ZOOM0001.MOV', 'Video'],
      ['IMG_1.JPG', 'DCIM'],
      ['IMG_1.MOV', 'Video'],
    ]);
    const entries = await planImport(files, event, {
      listing: listingOf(files.map((f) => f.path)),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => [e.srcName, e.targetName])).toEqual([
      ['ZOOM0001_LR.WAV', '2026-11-14 21-45-03-000.wav'],
      ['IMG_1.JPG', '2026-10-31 21-00-00-000.jpg'],
    ]);
  });

  it('sends a photo and a voice memo of one stem each to its own folder', async () => {
    const { files } = classifyCard([
      record('/c/DCIM/IMG_0001.WAV', { MIMEType: 'audio/x-wav', ...at('2026:11:14 09:00:05') }),
      record('/c/DCIM/IMG_0001.JPG', at('2026:11:14 09:00:00')),
    ]);
    const entries = await planImport(files, event, {
      listing: listingOf(files.map((f) => f.path)),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => [e.srcName, e.targetPath])).toEqual([
      ['IMG_0001.WAV', `${event}/Audio/2026-11-14 09-00-05-000.wav`],
      ['IMG_0001.JPG', `${dcim}/2026-11-14 09-00-00-000.jpg`],
    ]);
  });

  it('keeps a photo’s sidecar and THM with the photo, not with a voice memo of its stem', async () => {
    const { files } = classifyCard([
      record('/c/DCIM/IMG_0001.WAV', { MIMEType: 'audio/x-wav', ...at('2026:11:14 09:00:05') }),
      record('/c/DCIM/IMG_0001.JPG', at('2026:11:14 09:00:00')),
      record('/c/DCIM/IMG_0001.JPG.xmp'),
      record('/c/DCIM/IMG_0001.THM'),
    ]);
    const entries = await planImport(files, event, {
      listing: listingOf([
        '/c/DCIM/IMG_0001.WAV',
        '/c/DCIM/IMG_0001.JPG',
        '/c/DCIM/IMG_0001.JPG.xmp',
        '/c/DCIM/IMG_0001.THM',
      ]),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => e.targetPath).sort()).toEqual([
      `${event}/Audio/2026-11-14 09-00-05-000.wav`,
      `${dcim}/2026-11-14 09-00-00-000.jpg`,
      `${dcim}/2026-11-14 09-00-00-000.jpg.xmp`,
      `${dcim}/2026-11-14 09-00-00-000.thm`,
    ]);
  });

  it('carries no medium it was not asked to plan, of an unticked session or none', async () => {
    // Two tracks of a take are planned; a clip of their stem lies beside them but was not sent.
    const tracks = classifyCard(
      ['/c/Z/ZOOM0001_LR.WAV', '/c/Z/ZOOM0001_MS.WAV'].map((p) =>
        record(p, { MIMEType: 'audio/x-wav', ...at('2026:11:14 21:45:03') }),
      ),
    ).files;
    const entries = await planImport(tracks, event, {
      listing: listingOf([...tracks.map((f) => f.path), '/c/Z/ZOOM0001.MOV']),
      contentKey: async () => 'ffff0000',
    });
    expect(entries.map((e) => e.targetName)).toEqual([
      '2026-11-14 21-45-03-000 LR.wav',
      '2026-11-14 21-45-03-000 MS.wav',
    ]);
  });

  describe('an X8 take', () => {
    /** Take 0050's BWF tags: the two tracks carry the same start, 20:45:02.952. */
    const BWF = {
      MIMEType: 'audio/x-wav',
      Originator: 'TASCAM Portacapture X8',
      DateTimeOriginal: '2026:11:14 21:45:03',
      Duration: '3599.904',
      TimeReference: '3585741696',
      SampleRate: '48000',
    };
    const card = [
      '/c/SOUND/261114_0050.bin',
      '/c/SOUND/261114_0050_3-4.wav',
      '/c/SOUND/261114_0050_MIX.wav',
    ];
    const read = () => classifyCard(card.map((p) => record(p, p.endsWith('.wav') ? BWF : {})));
    const audio = `${event}/Audio`;
    const named = [
      `${audio}/2026-11-14 20-45-02-952 3-4.wav`,
      `${audio}/2026-11-14 20-45-02-952.bin`,
      `${audio}/2026-11-14 20-45-02-952 MIX.wav`,
    ];

    it('dates it by its start and names the .bin as its companion', () => {
      const { files, skipped } = read();
      expect(files.map((f) => [f.name, f.destination, f.stamp, f.tag])).toEqual([
        ['261114_0050_3-4.wav', 'Audio', '2026-11-14 20-45-02-952', 'TimeReference'],
        ['261114_0050_MIX.wav', 'Audio', '2026-11-14 20-45-02-952', 'TimeReference'],
      ]);
      expect(skipped).toHaveLength(1);
      expect(skipped[0]!.reason).toMatch(/^Begleitdatei von 261114_0050_(MIX|3-4)\.wav$/);
    });

    it('copies its three files into Audio under one base name', async () => {
      const entries = await planImport(read().files, event, {
        listing: listingOf(card),
        contentKey: async () => 'ffff0000',
      });
      expect(entries.map((e) => [e.srcName, e.status, e.targetPath])).toEqual([
        ['261114_0050_3-4.wav', 'new', named[0]],
        ['261114_0050.bin', 'new', named[1]],
        ['261114_0050_MIX.wav', 'new', named[2]],
      ]);
    });

    it('reports a track that takes a suffix as hash suffix', async () => {
      const entries = await planImport(read().files, event, {
        listing: listingOf([...card, named[2]!]),
        contentKey: async (p) => (p === card[2] ? 'abcd0000' : 'ffff0000'),
      });
      expect(entries.map((e) => [e.srcName, e.status, e.targetName])).toEqual([
        ['261114_0050_3-4.wav', 'hash-suffix', '2026-11-14 20-45-02-952~abcd 3-4.wav'],
        ['261114_0050.bin', 'hash-suffix', '2026-11-14 20-45-02-952~abcd.bin'],
        ['261114_0050_MIX.wav', 'hash-suffix', '2026-11-14 20-45-02-952~abcd MIX.wav'],
      ]);
    });

    it('finds each file of it already there on a second import', async () => {
      const entries = await planImport(read().files, event, {
        listing: listingOf([...card, ...named]),
        // Each copy holds the content of its own original.
        contentKey: async (p) =>
          ({
            [card[1]!]: 'aaaa3434',
            [named[0]!]: 'aaaa3434',
            [card[2]!]: 'bbbbmix0',
            [named[2]!]: 'bbbbmix0',
          })[p] ?? 'ffff0000',
      });
      expect(entries.map((e) => e.status)).toEqual(['already-there', 'already-there']);
    });
  });
});
