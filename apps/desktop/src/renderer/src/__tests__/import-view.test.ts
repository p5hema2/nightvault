import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, createEvent, act, cleanup, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type {
  CardFile,
  CardReadResult,
  ExistingEvent,
  ImportCheckResult,
  ImportDeleteResult,
  ImportPlanRequest,
  ImportRunResult,
} from '@photo-culler/types';
import { DISARM_MS, ImportView, MIN_CONFIRM_MS } from '../components/ImportView';

/**
 * The import view's path, against a stubbed main process: read a card, tick a session, name the
 * event, see the target and the plan, check, copy, delete the originals and hand over to the
 * culler. Asserts what the UAT asks to see, that a copy only starts after a passing check, and
 * that a delete takes two clicks.
 */

function file(
  name: string,
  stamp: string,
  destination: CardFile['destination'],
  epoch: number,
): CardFile {
  return {
    path: `/card/DCIM/${name}`,
    folder: '/card/DCIM',
    name,
    size: 1,
    destination,
    device: destination === 'Audio' ? 'Portacapture X8' : 'Lumix S5D MOCKS5D0001',
    tags: {},
    stamp,
    tag: 'SubSecDateTimeOriginal',
    epoch,
    ms: 0,
  };
}

const H = 3600;
const baseNameOf = (p: string): string => p.slice(p.lastIndexOf('\\') + 1);
const ROOT = 'D:\\Aufnahmen\\Zu Bearbeiten';
const EVENT = `${ROOT}\\2026-10-31 - Gig`;
const card: CardReadResult = {
  root: '/card',
  files: [
    file('P1.JPG', '2026-10-31 21-30-00-000', 'Photo', 100 * H),
    file('P2.MP4', '2026-11-01 00-09-00-000', 'Video', 100 * H + 2340),
    file('A_MIX.wav', '2026-11-14 20-45-02-952', 'Audio', 400 * H),
    file('P3.JPG', '2026-11-20 22-00-00-000', 'Photo', 550 * H),
  ],
  skipped: [{ path: '/card/SOUND/A.bin', reason: 'kein Foto, Video oder Audio' }],
};

let planImport: ReturnType<typeof vi.fn>;
let events: ExistingEvent[];

/** An event folder under the root whose files span `first` to `last`. */
function existing(name: string, first: number | null, last: number | null): ExistingEvent {
  return {
    path: `D:\\Aufnahmen\\Zu Bearbeiten\\${name}`,
    name,
    date: name.slice(0, 10),
    event: name.slice(13),
    first,
    last,
  };
}
let checkImport: ReturnType<typeof vi.fn>;
let executeImport: ReturnType<typeof vi.fn>;
let deleteImported: ReturnType<typeof vi.fn>;
let onOpenFolder: ReturnType<typeof vi.fn<(folder: string) => void>>;

const passed: ImportCheckResult = {
  checks: [{ name: 'Schreibprobe', ok: true, detail: 'D:\\Aufnahmen' }],
  ok: true,
  copyFiles: 2,
  copyBytes: 2,
};
const refused: ImportCheckResult = {
  checks: [{ name: 'freier Platz', ok: false, detail: '1 MB frei, 9 MB nötig (+2 %)' }],
  ok: false,
  copyFiles: 2,
  copyBytes: 2,
};

/** A run into `folders`, the first holding what was copied, each holding what was there. */
function ran(copied: number, alreadyThere: number, folders = [EVENT]): ImportRunResult {
  const results = folders.flatMap((eventFolder, i) => [
    ...Array.from({ length: i === 0 ? copied : 0 }, (_, n) => ({
      src: `/card/DCIM/C${n}.JPG`,
      targetPath: `${eventFolder}\\Photo\\Lumix S5D MOCKS5D0001\\C${n}.jpg`,
      eventFolder,
      status: 'copied' as const,
    })),
    ...Array.from({ length: alreadyThere }, (_, n) => ({
      src: `/card/DCIM/T${i}-${n}.JPG`,
      targetPath: `${eventFolder}\\Photo\\Lumix S5D MOCKS5D0001\\T${n}.jpg`,
      eventFolder,
      status: 'already-there' as const,
    })),
  ]);
  return {
    results,
    copied,
    alreadyThere: alreadyThere * folders.length,
    failed: 0,
    stopped: false,
    runId: 7,
  };
}

const deletedTwo: ImportDeleteResult = {
  deleted: 1,
  kept: 0,
  failed: [{ src: '/card/DCIM/P2.MP4', reason: 'Kopie nicht mehr vorhanden — nicht gelöscht' }],
};

beforeEach(() => {
  events = [];
  checkImport = vi.fn(async () => passed);
  executeImport = vi.fn(async () => ran(2, 0));
  deleteImported = vi.fn(async () => deletedTwo);
  onOpenFolder = vi.fn<(folder: string) => void>();
  planImport = vi.fn(async (request: ImportPlanRequest) => ({
    entries: request.files.map((f) => {
      const ext = { Photo: '.jpg', Video: '.mp4', Audio: ' MIX.wav' }[f.destination];
      const name = `${f.stamp}${ext}`;
      const folder = `${request.eventFolder}\\${f.destination}\\${f.device}`;
      return {
        src: f.path,
        srcName: f.name,
        targetFolder: folder,
        targetName: name,
        targetPath: `${folder}\\${name}`,
        status: 'new' as const,
      };
    }),
  }));
  Object.assign(window, {
    api: {
      listDrives: vi.fn(async () => [
        { path: 'F:\\', freeBytes: 2 ** 34, totalBytes: 2 ** 36, hasDcim: true, hasSound: false },
      ]),
      getSession: vi.fn(async () => ({
        importRoot: 'D:\\Aufnahmen\\Zu Bearbeiten',
        importGapMinutes: 90,
      })),
      setSession: vi.fn(async () => undefined),
      onReadCardProgress: vi.fn(),
      removeReadCardProgressListener: vi.fn(),
      readCard: vi.fn(async () => card),
      listEvents: vi.fn(async () => events),
      selectFolder: vi.fn(async () => '/card'),
      planImport,
      checkImport,
      executeImport,
      deleteImported,
      onImportProgress: vi.fn(),
      removeImportProgressListener: vi.fn(),
    },
  });
});

afterEach(() => cleanup());

async function openAndRead() {
  const view = render(
    createElement(ImportView, { open: true, onClose: () => undefined, onOpenFolder }),
  );
  await waitFor(() => expect(view.getByTestId('import-drives').textContent).toContain('F:\\'));
  await act(async () => {
    fireEvent.click(view.getByTestId('import-choose-folder'));
  });
  await waitFor(() => view.getByTestId('import-card'));
  return view;
}

/** Read, tick the first session, name the event, and wait for its plan. */
async function planned() {
  const view = await openAndRead();
  fireEvent.click(view.getByTestId('import-session-1'));
  fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'Gig' } });
  await waitFor(() => expect(view.getByTestId('import-check')).toHaveProperty('disabled', false));
  return view;
}

describe('ImportView', () => {
  it('shows the sessions, one across midnight, and what is not imported', async () => {
    const view = await openAndRead();
    const counts = view.getAllByTestId('import-session-count').map((el) => el.textContent);
    expect(counts).toEqual(['2 Dateien', '1 Dateien', '1 Dateien']);
    expect(view.getByTestId('import-sessions').textContent).toContain(
      '2026-10-31 21:30 → 2026-11-01 00:09',
    );
    expect(view.getByTestId('import-skipped').textContent).toContain('A.bin');
  });

  it('builds the target from the earliest ticked session and the event name, then plans', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'Überschall' } });

    expect(view.getByTestId('import-target').textContent).toContain(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall',
    );
    // Below the event folder, each device folder its files go to, Photo before Video.
    expect(
      [...view.getByTestId('import-target-devices').children].map((li) => li.textContent),
    ).toEqual(['Photo/Lumix S5D MOCKS5D0001/1 Dateien', 'Video/Lumix S5D MOCKS5D0001/1 Dateien']);
    expect(view.getByTestId('import-session-devices-1').textContent).toBe(
      'Lumix S5D MOCKS5D0001 2',
    );
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall',
    );
    await waitFor(() =>
      expect(view.getByTestId('import-plan').textContent).toContain('2026-10-31 21-30-00-000.jpg'),
    );
    // Each planned file with the device folder it goes to.
    expect(view.getByTestId('import-plan').textContent).toContain(
      'Video/Lumix S5D MOCKS5D0001/2026-11-01 00-09-00-000.mp4',
    );
  });

  it('plans the audio of a ticked session into Audio, named by the take’s start', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-2'));
    fireEvent.change(view.getByTestId('import-event-name-2'), { target: { value: 'Gig' } });
    await waitFor(() =>
      expect(view.getByTestId('import-plan').textContent).toContain(
        '2026-11-14 20-45-02-952 MIX.wav',
      ),
    );
    expect(view.getByTestId('import-plan').textContent).not.toContain('folgt');
    expect(view.getByTestId('import-target').textContent).toContain(
      '2026-11-14 - GigAudio/Portacapture X8/',
    );
  });

  it('proposes the event the same night already has, and takes its folder’s date', async () => {
    // Another card's photos of that night, in a folder dated the day before the set began.
    events = [
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
      existing('2026-11-13 - Test', 398 * H, 399 * H + 1800),
    ];
    const view = await openAndRead();
    expect(view.queryByTestId('import-event-proposal-2')).toBeNull();
    fireEvent.click(view.getByTestId('import-session-2'));
    await waitFor(() =>
      expect(view.getByTestId('import-event-proposal-2').textContent).toContain(
        '2026-11-13 - Test',
      ),
    );

    fireEvent.click(view.getByTestId('import-event-accept-2'));
    expect(view.getByTestId('import-event-name-2')).toHaveProperty('value', 'Test');
    expect(view.queryByTestId('import-event-proposal-2')).toBeNull();
    expect(view.getByTestId('import-target').textContent).toContain(
      '2026-11-13 - TestAudio/Portacapture X8/',
    );
    expect(view.getByTestId('import-target-existing')).toBeTruthy();
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-11-13 - Test',
    );

    // Another name is a folder of its own, dated by the session.
    fireEvent.change(view.getByTestId('import-event-name-2'), { target: { value: 'Neu' } });
    expect(view.getByTestId('import-target').textContent).toContain(
      '2026-11-14 - NeuAudio/Portacapture X8/',
    );
    expect(view.queryByTestId('import-target-existing')).toBeNull();
    expect(view.getByTestId('import-event-proposal-2')).toBeTruthy();
  });

  it('keeps a joined event when a nearer folder is proposed, and joins it whatever the case', async () => {
    events = [
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
      existing('2026-11-13 - Test', 398 * H, 399 * H + 1800),
    ];
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-2'));
    await waitFor(() => view.getByTestId('import-event-proposal-2'));
    // Typed in another case: still that folder, under its own spelling and date.
    fireEvent.change(view.getByTestId('import-event-name-2'), { target: { value: 'test' } });
    expect(view.getByTestId('import-target').textContent).toContain(
      '2026-11-13 - TestAudio/Portacapture X8/',
    );

    // Session 1 lies on the Gig folder's night. Named alike, it does not move session 2: each
    // session joins by its own time, and session 1 joins nothing of that name.
    fireEvent.click(view.getByTestId('import-session-1'));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'test' } });
    expect(view.getByTestId('import-session-target-2').textContent).toBe(
      '…/2026-11-13 - Test/Audio',
    );
    expect(view.getByTestId('import-session-target-1').textContent).toBe(
      '…/2026-10-31 - test/Photo · …/2026-10-31 - test/Video',
    );
    expect(view.getByTestId('import-event-proposal-1').textContent).toContain('2026-10-31 - Gig');
    expect(view.queryByTestId('import-event-proposal-2')).toBeNull();
  });

  it('still proposes the night’s event to a session whose name only shares a date with a folder', async () => {
    // A morning shoot of that date and name, and the night's own folder.
    events = [
      existing('2026-10-31 - Test', 90 * H, 91 * H),
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
    ];
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    await waitFor(() => view.getByTestId('import-event-proposal-1'));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'test' } });
    // The folder of that date and name is that folder by its path; the hint names the night's.
    expect(view.getByTestId('import-session-target-1').textContent).toBe(
      '…/2026-10-31 - Test/Photo · …/2026-10-31 - Test/Video',
    );
    expect(view.getByTestId('import-event-proposal-1').textContent).toContain('2026-10-31 - Gig');
  });

  it('takes a folder of that date and name under its spelling on disk', async () => {
    // Decomposed, as a Mac writes it, and without capture-time names: it joins nothing by time.
    events = [existing('2026-10-31 - U\u0308berschall', null, null)];
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    await waitFor(() => expect(window.api.listEvents).toHaveBeenCalled());
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'überschall' } });
    await waitFor(() => view.getByTestId('import-target-existing'));
    await waitFor(() => expect(planImport).toHaveBeenCalled());
    expect(planImport.mock.calls.at(-1)![0].eventFolder).toBe(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - U\u0308berschall',
    );
  });

  it('forgets the events of a root once another is typed', async () => {
    events = [existing('2026-11-13 - Test', 398 * H, 399 * H + 1800)];
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-2'));
    fireEvent.change(view.getByTestId('import-event-name-2'), { target: { value: 'Test' } });
    await waitFor(() => view.getByTestId('import-target-existing'));

    events = [];
    fireEvent.change(view.getByTestId('import-root'), { target: { value: 'E:\\Neu' } });
    expect(view.getByTestId('import-target').textContent).toContain('E:\\Neu\\2026-11-14 - Test');
    expect(view.queryByTestId('import-target-existing')).toBeNull();
  });

  it('offers the existing spelling of an event name', async () => {
    events = [existing('2026-10-31 - Überschall', null, null)];
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    await waitFor(() => expect(window.api.listEvents).toHaveBeenCalled());
    fireEvent.focus(view.getByTestId('import-event-name-1'));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'Ueberschall' } });
    await waitFor(() =>
      expect(view.getByTestId('import-event-suggestions').textContent).toContain('Überschall'),
    );
    fireEvent.click(view.getByRole('button', { name: 'Überschall' }));
    expect(view.getByTestId('import-event-name-1')).toHaveProperty('value', 'Überschall');
    expect(view.queryByTestId('import-event-suggestions')).toBeNull();
    expect(view.getByTestId('import-target-existing')).toBeTruthy();
  });

  it('copies only after a passing check, then reports and opens the culler on request', async () => {
    const view = await planned();
    const copy = view.getByTestId('import-copy');
    expect(copy).toHaveProperty('disabled', true);

    checkImport.mockResolvedValueOnce(refused);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(view.getByTestId('import-checks').textContent).toContain('9 MB nötig');
    expect(copy).toHaveProperty('disabled', true);

    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(copy).toHaveProperty('disabled', false);
    await act(async () => fireEvent.click(copy));

    const request = executeImport.mock.calls[0]![0];
    expect(request.source).toBe('/card');
    expect(request.events).toHaveLength(1);
    expect(request.events[0].eventFolder).toBe(EVENT);
    expect(request.events[0].entries).toHaveLength(2);
    // The report stays, because it is where the originals are deleted.
    expect(onOpenFolder).not.toHaveBeenCalled();
    expect(view.getByTestId('import-report').textContent).toContain('2 kopiert und geprüft');
    // Planned again, so the import opened next time shows what is in the target now.
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    expect(copy).toHaveProperty('disabled', true);
    fireEvent.click(view.getByTestId('import-open'));
    expect(onOpenFolder).toHaveBeenCalledWith(EVENT);
  });

  it('deletes the originals on the second click only, and disarms after six seconds', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));

    const button = view.getByTestId('import-delete');
    expect(button.textContent).toContain('2 geprüft kopiert');
    vi.useFakeTimers();
    try {
      fireEvent.click(button);
      expect(button.textContent).toContain('aus /card löschen? Nochmal klicken');
      act(() => vi.advanceTimersByTime(DISARM_MS));
      expect(button.textContent).not.toContain('Nochmal klicken');

      // The two halves of a double-click are one decision.
      fireEvent.click(button);
      fireEvent.click(button);
      expect(deleteImported).not.toHaveBeenCalled();
      expect(button.textContent).toContain('Nochmal klicken');
      act(() => vi.advanceTimersByTime(MIN_CONFIRM_MS));
      // A held Enter clicks on every repeat; the repeats are swallowed.
      const repeat = createEvent.keyDown(button, { key: 'Enter', repeat: true });
      fireEvent(button, repeat);
      expect(repeat.defaultPrevented).toBe(true);
      await act(async () => fireEvent.click(button));
    } finally {
      vi.useRealTimers();
    }
    expect(deleteImported).toHaveBeenCalledTimes(1);
    expect(deleteImported).toHaveBeenCalledWith(7);

    const report = view.getByTestId('import-delete-report').textContent;
    expect(report).toContain('1 Originale gelöscht');
    expect(report).toContain('0 behalten');
    expect(report).toContain('1 nicht gelöscht');
    expect(report).toContain('P2.MP4: Kopie nicht mehr vorhanden');
    // Offered once; the card is read again before anything else is checked or copied.
    expect(view.queryByTestId('import-delete')).toBeNull();
    expect(view.getByTestId('import-card-changed')).toBeTruthy();
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
  });

  it('keeps the delete offer when the event or the ticks change after the copy', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'Gig 2' } });
    expect(view.queryByTestId('import-report')).toBeNull();
    expect(view.getByTestId('import-delete').textContent).toContain('2 geprüft kopiert');
  });

  it('reports a second run that copied nothing, and opens the folder on request', async () => {
    executeImport.mockResolvedValueOnce(ran(0, 2));
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));

    expect(onOpenFolder).not.toHaveBeenCalled();
    expect(view.getByTestId('import-report').textContent).toContain('0 kopiert und geprüft');
    expect(view.getByTestId('import-report').textContent).toContain('2 schon da');
    // Nothing was copied and verified in this run, so nothing may leave the card.
    expect(view.queryByTestId('import-delete')).toBeNull();
    // The plan is read again against what is now in the target.
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    fireEvent.click(view.getByTestId('import-open'));
    expect(onOpenFolder).toHaveBeenCalledWith(EVENT);
  });

  it('gives every session its own name: one folder per name, dated by its earliest session', async () => {
    const view = await openAndRead();
    for (const [index, name] of [
      [1, 'Eins'],
      [2, 'Zwei'],
      [3, 'eins'],
    ] as const) {
      fireEvent.click(view.getByTestId(`import-session-${index}`));
      fireEvent.change(view.getByTestId(`import-event-name-${index}`), { target: { value: name } });
    }
    const eins = `${ROOT}\\2026-10-31 - Eins`;
    const zwei = `${ROOT}\\2026-11-14 - Zwei`;
    expect(view.getByTestId('import-session-target-1').textContent).toBe(
      '…/2026-10-31 - Eins/Photo · …/2026-10-31 - Eins/Video',
    );
    expect(view.getByTestId('import-session-target-3').textContent).toBe(
      '…/2026-10-31 - Eins/Photo',
    );
    expect(view.getByTestId('import-session-target-2').textContent).toBe(
      '…/2026-11-14 - Zwei/Audio',
    );

    await waitFor(() => expect(view.getAllByTestId('import-plan-event')).toHaveLength(2));
    const plans = planImport.mock.calls.map(([r]) => [
      r.eventFolder,
      r.files.map((f: CardFile) => f.name),
    ]);
    expect(plans).toEqual([
      [eins, ['P1.JPG', 'P2.MP4', 'P3.JPG']],
      [zwei, ['A_MIX.wav']],
    ]);

    executeImport.mockResolvedValueOnce(ran(3, 0, [eins, zwei]));
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(checkImport).toHaveBeenCalledTimes(1);
    expect(
      checkImport.mock.calls[0]![0].events.map((e: { eventFolder: string }) => e.eventFolder),
    ).toEqual([eins, zwei]);
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    expect(executeImport).toHaveBeenCalledTimes(1);
    expect(executeImport.mock.calls[0]![0].events).toHaveLength(2);

    // One report, a line per event folder.
    const lines = view.getByTestId('import-report-events').textContent;
    expect(lines).toContain('2026-10-31 - Eins3 kopiert · 0 schon da');
    expect(view.getByTestId('import-report').textContent).toContain('3 kopiert und geprüft');
    expect(view.getAllByTestId('import-open')).toHaveLength(1);
    fireEvent.click(view.getByTestId('import-open'));
    expect(onOpenFolder).toHaveBeenCalledWith(eins);
    expect(view.getByTestId('import-delete').textContent).toContain('3 geprüft kopiert');
  });

  it('keeps the report of a stopped copy when the rest of a name is planned into a new folder', async () => {
    const view = await openAndRead();
    for (const index of [1, 3]) {
      fireEvent.click(view.getByTestId(`import-session-${index}`));
      fireEvent.change(view.getByTestId(`import-event-name-${index}`), {
        target: { value: 'Eins' },
      });
    }
    const eins = `${ROOT}\\2026-10-31 - Eins`;
    expect(view.getByTestId('import-session-target-3').textContent).toBe(
      '…/2026-10-31 - Eins/Photo',
    );
    await waitFor(() => expect(view.getByTestId('import-check')).toHaveProperty('disabled', false));
    // The card is pulled after the first session: the folder spans only its night.
    executeImport.mockImplementationOnce(async () => {
      events = [existing('2026-10-31 - Eins', 100 * H, 100 * H + 2340)];
      return { ...ran(2, 0, [eins]), failed: 5, stopped: true };
    });
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));

    // Session 3 lies outside that folder's gap now, so it goes to a folder of its own date.
    await waitFor(() =>
      expect(view.getByTestId('import-session-target-3').textContent).toBe(
        '…/2026-11-20 - Eins/Photo',
      ),
    );
    expect(view.getByTestId('import-session-target-1').textContent).toBe(
      '…/2026-10-31 - Eins/Photo · …/2026-10-31 - Eins/Video',
    );
    await waitFor(() => expect(view.getAllByTestId('import-plan-event')).toHaveLength(2));
    expect(view.getByTestId('import-report').textContent).toContain('abgebrochen');
    expect(view.getByTestId('import-delete').textContent).toContain('2 geprüft kopiert');
  });

  it('copies another session after a copy without reading the card again', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    fireEvent.click(view.getByTestId('import-session-3'));
    fireEvent.change(view.getByTestId('import-event-name-3'), { target: { value: 'Vier' } });
    await waitFor(() => expect(view.getAllByTestId('import-plan-event')).toHaveLength(2));
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    expect(window.api.readCard).toHaveBeenCalledTimes(1);
    expect(
      executeImport.mock.calls[1]![0].events.map((e: { eventFolder: string }) => e.eventFolder),
    ).toEqual([EVENT, `${ROOT}\\2026-11-20 - Vier`]);
  });

  it('plans again only the folder whose name changed', async () => {
    const view = await planned();
    fireEvent.click(view.getByTestId('import-session-3'));
    fireEvent.change(view.getByTestId('import-event-name-3'), { target: { value: 'Drei' } });
    await waitFor(() => expect(view.getAllByTestId('import-plan-event')).toHaveLength(2));
    fireEvent.change(view.getByTestId('import-event-name-3'), { target: { value: 'Vier' } });
    await waitFor(() =>
      expect(view.getByTestId('import-target').textContent).toContain('2026-11-20 - Vier'),
    );
    await waitFor(() => expect(planImport.mock.calls.at(-1)![0].eventFolder).toContain('Vier'));
    await waitFor(() => expect(view.getAllByTestId('import-plan-event')).toHaveLength(2));
    expect(planImport.mock.calls.map(([r]) => baseNameOf(r.eventFolder))).toEqual([
      '2026-10-31 - Gig',
      '2026-11-20 - Drei',
      '2026-11-20 - Vier',
    ]);
  });

  it('leaves out a ticked session without a name, and says so', async () => {
    const view = await planned();
    fireEvent.click(view.getByTestId('import-session-2'));
    expect(view.getByTestId('import-session-target-2').textContent).toBe('Eventnamen eingeben');
    expect(view.getByTestId('import-unnamed').textContent).toContain('1 angekreuzt');
    await waitFor(() => expect(view.getByTestId('import-check')).toHaveProperty('disabled', false));
    expect(planImport.mock.calls.every(([r]) => r.eventFolder === EVENT)).toBe(true);
  });

  it('neither plans again nor drops the report when a session outside the run is named', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    fireEvent.change(view.getByTestId('import-event-name-3'), { target: { value: 'Später' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(planImport).toHaveBeenCalledTimes(2);
    expect(view.getByTestId('import-report')).toBeTruthy();
  });

  it('keeps a session’s name when a new gap cuts the sessions again', async () => {
    const view = await openAndRead();
    fireEvent.change(view.getByTestId('import-event-name-2'), { target: { value: 'Zwei' } });
    const gap = view.getByTestId('import-gap');
    // 30 minutes cut 21:30 from 00:09: the audio session is the third now.
    fireEvent.change(gap, { target: { value: '30' } });
    fireEvent.blur(gap);
    expect(view.getAllByTestId('import-session-count')).toHaveLength(4);
    expect(view.getByTestId('import-event-name-3')).toHaveProperty('value', 'Zwei');
    expect(view.getByTestId('import-event-name-2')).toHaveProperty('value', '');
  });

  it('refuses an event name Windows would refuse', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    fireEvent.change(view.getByTestId('import-event-name-1'), { target: { value: 'CON' } });
    expect(view.getByTestId('import-event-problem-1').textContent).toContain('reserviert');
    expect(view.getByTestId('import-target').textContent).not.toContain('CON');
  });

  it('keeps the gap when its field is emptied, and saves a typed one on close', async () => {
    const onClose = vi.fn();
    const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
    await waitFor(() => expect(view.getByTestId('import-gap')).toHaveProperty('value', '90'));
    const gap = view.getByTestId('import-gap');
    fireEvent.change(gap, { target: { value: '' } });
    fireEvent.blur(gap);
    expect(gap).toHaveProperty('value', '90');
    expect(window.api.setSession).not.toHaveBeenCalled();

    fireEvent.change(gap, { target: { value: '120' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(window.api.setSession).toHaveBeenCalledWith({ importGapMinutes: 120 });
    expect(onClose).toHaveBeenCalled();
  });
});
