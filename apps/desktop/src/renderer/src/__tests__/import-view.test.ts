import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, createEvent, act, cleanup, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type {
  CardFile,
  CardReadResult,
  EventTotals,
  ExistingEvent,
  ImportCheckResult,
  ImportDeleteResult,
  ImportPlanRequest,
  ImportRunRequest,
  ImportRunResult,
  ShareListing,
} from '@photo-culler/types';
import { DISARM_MS, ImportView, MIN_CONFIRM_MS } from '../components/ImportView';
import { extractVideoPoster } from '../lib/video-poster';
import { openFolderLabel } from '../lib/file-manager';

// A poster frame needs a decoder jsdom does not have: the request is what is asserted.
vi.mock('../lib/video-poster', () => ({ extractVideoPoster: vi.fn(() => new Promise(() => {})) }));

/**
 * The import view against a stubbed main process: sources read one after the other, the sessions
 * across them, a session sent to an event by the picker or by a drag, the plan, the check, the copy,
 * the report and the delete. Asserts what the UAT asks to see, that a copy only starts after a
 * passing check, and that a delete takes two clicks.
 */

const H = 3600;
const ROOT = 'D:\\Aufnahmen\\Zu Bearbeiten';
const EVENT = `${ROOT}\\2026-10-31 - Gig`;

function file(
  root: string,
  name: string,
  stamp: string,
  destination: CardFile['destination'],
  epoch: number,
): CardFile {
  return {
    path: `${root}/DCIM/${name}`,
    folder: `${root}/DCIM`,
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

/** Three sessions: one across midnight (a photo and a clip), a take, a photo days later. */
const card: CardReadResult = {
  root: '/card',
  files: [
    file('/card', 'P1.JPG', '2026-10-31 21-30-00-000', 'Photo', 100 * H),
    file('/card', 'P2.MP4', '2026-11-01 00-09-00-000', 'Video', 100 * H + 2340),
    file('/card', 'A_MIX.wav', '2026-11-14 20-45-02-952', 'Audio', 400 * H),
    file('/card', 'P3.JPG', '2026-11-20 22-00-00-000', 'Photo', 550 * H),
  ],
  skipped: [{ path: '/card/SOUND/A.bin', reason: 'kein Foto, Video oder Audio' }],
};

/** A second card of the first night: the recorder, twenty minutes into the set. */
const card2: CardReadResult = {
  root: '/card2',
  files: [file('/card2', 'B_MIX.wav', '2026-10-31 21-50-00-000', 'Audio', 100 * H + 1200)],
  skipped: [],
};

/** An event folder under the root whose files span `first` to `last`. */
function existing(name: string, first: number | null, last: number | null): ExistingEvent {
  return {
    path: `${ROOT}\\${name}`,
    name,
    date: name.slice(0, 10),
    event: name.slice(13),
    first,
    last,
  };
}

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

/** A run that copied every planned entry of the request. */
function ranAll(request: ImportRunRequest): ImportRunResult {
  const results = request.events.flatMap((e) =>
    e.entries.map((entry) => ({
      src: entry.src,
      targetPath: entry.targetPath,
      eventFolder: e.eventFolder,
      status: 'copied' as const,
    })),
  );
  return { results, copied: results.length, alreadyThere: 0, failed: 0, stopped: false, runId: 7 };
}

const deletedOne: ImportDeleteResult = {
  deleted: 1,
  kept: 0,
  marked: 0,
  failed: [{ src: '/card/DCIM/P2.MP4', reason: 'Kopie nicht mehr vorhanden — nicht gelöscht' }],
};

let events: ExistingEvent[];
let planImport: ReturnType<typeof vi.fn>;
let readCard: ReturnType<typeof vi.fn>;
let checkImport: ReturnType<typeof vi.fn>;
let executeImport: ReturnType<typeof vi.fn>;
let deleteImported: ReturnType<typeof vi.fn>;
let selectFolder: ReturnType<typeof vi.fn>;
let setSession: ReturnType<typeof vi.fn>;
let eventTotals: ReturnType<typeof vi.fn>;
let onOpenFolder: ReturnType<typeof vi.fn<(folder: string) => void>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

const zero = { files: 0, bytes: 0 };

beforeEach(() => {
  events = [];
  checkImport = vi.fn(async () => passed);
  // A copy makes its new folders: the next list of events holds them.
  executeImport = vi.fn(async (request: ImportRunRequest) => {
    for (const e of request.events) {
      const name = e.eventFolder.slice(ROOT.length + 1);
      if (!events.some((x) => x.path === e.eventFolder))
        events.push(existing(name, 100 * H, 101 * H));
    }
    return ranAll(request);
  });
  deleteImported = vi.fn(async () => deletedOne);
  readCard = vi.fn(async (root: string) => (root === '/card2' ? card2 : card));
  selectFolder = vi.fn(async () => '/card');
  setSession = vi.fn(async () => undefined);
  eventTotals = vi.fn(
    async (folders: string[]): Promise<EventTotals[]> =>
      folders.map((path) => ({
        path,
        totals: { Photo: { files: 12, bytes: 2 ** 30 }, Video: zero, Audio: zero },
        devices: ['Lumix S5D MOCKS5D0001'],
      })),
  );
  onOpenFolder = vi.fn<(folder: string) => void>();
  onClose = vi.fn<() => void>();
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
      listDrives: vi.fn(async () => []),
      getSession: vi.fn(async () => ({ importRoot: ROOT, importGapMinutes: 90 })),
      setSession,
      onReadCardProgress: vi.fn(),
      removeReadCardProgressListener: vi.fn(),
      readCard,
      listEvents: vi.fn(async (root: string) => (root === ROOT ? [...events] : [])),
      eventTotals,
      selectFolder,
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

type View = ReturnType<typeof render>;

/** Open the view and add `/card` as a source, which ticks and reads it. */
async function openAndRead(): Promise<View> {
  const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
  await addFolder(view);
  await waitFor(() => expect(view.getAllByTestId('import-session').length).toBeGreaterThan(0));
  return view;
}

async function addFolder(view: View): Promise<void> {
  fireEvent.click(view.getByTestId('import-menu-src'));
  await act(async () => fireEvent.click(view.getByTestId('import-add-folder')));
}

const sessions = (view: View): HTMLElement[] => view.getAllByTestId('import-session');
const titles = (view: View): string[] =>
  view.getAllByTestId('import-session-title').map((el) => el.textContent ?? '');

/** Pick a target for the `index`th session by its port: `none`, `new`, or an event's title. */
function pick(view: View, index: number, target: 'none' | 'new' | string): void {
  fireEvent.click(view.getAllByTestId('import-port')[index]!);
  if (target === 'none') fireEvent.click(view.getByTestId('import-pick-none'));
  else if (target === 'new') fireEvent.click(view.getByTestId('import-pick-new'));
  else {
    const tile = view
      .getAllByTestId('import-pick-event')
      .find((el) => el.textContent?.includes(target));
    if (!tile) throw new Error(`no event ${target} in the picker`);
    fireEvent.click(tile);
  }
}

/** Send a session to a new event and name it: the new name field has the focus. */
async function toNewEvent(view: View, index: number, name: string): Promise<void> {
  pick(view, index, 'new');
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('data-testid')).toBe('import-draft-name'),
  );
  fireEvent.change(document.activeElement!, { target: { value: name } });
}

/** Wait until a plan is there to check. */
async function checkable(view: View): Promise<void> {
  await waitFor(() => expect(view.getByTestId('import-check')).toHaveProperty('disabled', false));
}

/** Read, send the first session to a new event named Gig, and wait for its plan. */
async function planned(): Promise<View> {
  const view = await openAndRead();
  await toNewEvent(view, 0, 'Gig');
  await checkable(view);
  return view;
}

/**
 * Drag the session at `index` and let go over the element `over` (null: over nothing). jsdom has
 * no layout and no PointerEvent, so what lies under the pointer is stubbed and the events are
 * mouse events of the pointer types; they carry no pointer id, and the hook compares the two.
 */
async function drag(view: View, index: number, over: Element | null): Promise<void> {
  document.elementFromPoint = vi.fn(() => over);
  const at = (type: string, x: number): MouseEvent =>
    Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 10, button: 0 }), {
      pointerType: 'mouse',
    });
  fireEvent(sessions(view)[index]!, at('pointerdown', 10));
  act(() => {
    window.dispatchEvent(at('pointermove', 20));
    window.dispatchEvent(at('pointermove', 60));
  });
  await act(async () => window.dispatchEvent(at('pointerup', 60)));
}

describe('ImportView', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the sessions of a source, one across midnight, and what is not imported', async () => {
    const view = await openAndRead();
    expect(titles(view)).toEqual([
      'Sa 31.10. 21:30 – So 00:09',
      'Sa 14.11. 20:45 – 20:45',
      'Fr 20.11. 22:00 – 22:00',
    ]);
    const rows = sessions(view)[0]!;
    expect(rows.querySelector('[data-row="Photo"]')?.textContent).toContain('1Foto');
    expect(rows.querySelector('[data-row="Video"]')?.textContent).toContain('1Video');
    expect(rows.querySelector('[data-row="Audio"]')?.textContent).toContain('–');
    expect(view.getByTestId('import-skipped').textContent).toContain('1 nicht importiert');
    expect(view.getByTestId('import-unassigned').textContent).toBe('3 Sessions ohne Ziel');
    // Nothing is copied until a session has a target.
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
  });

  it('forms the sessions across every ticked source, and reads one source at a time', async () => {
    const view = await openAndRead();
    selectFolder.mockResolvedValueOnce('/card2');
    await addFolder(view);
    await waitFor(() => expect(readCard).toHaveBeenCalledWith('/card2', expect.any(Number)));
    // The take twenty minutes into the set joins the first night's session.
    await waitFor(() => expect(titles(view)[0]).toBe('Sa 31.10. 21:30 – So 00:09'));
    expect(sessions(view)[0]!.querySelector('[data-row="Audio"]')?.textContent).toContain('1Audio');
    expect(view.getByTestId('import-head-src').textContent).toContain('2 von 2');

    // Unticked, a source's files leave the sessions; ticked again, it is not read again.
    fireEvent.click(view.getByLabelText('card2'));
    expect(sessions(view)[0]!.querySelector('[data-row="Audio"]')?.textContent).toContain('–');
    fireEvent.click(view.getByLabelText('card2'));
    expect(readCard).toHaveBeenCalledTimes(2);
  });

  it('copies one run from every ticked source', async () => {
    const view = await openAndRead();
    selectFolder.mockResolvedValueOnce('/card2');
    await addFolder(view);
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(sessions(view)[0]!.querySelector('[data-row="Audio"]')?.textContent).toContain(
        '1Audio',
      ),
    );
    await toNewEvent(view, 0, 'Gig');
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(checkImport.mock.calls[0]![0].sources).toEqual(['/card', '/card2']);
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    const request = executeImport.mock.calls[0]![0] as ImportRunRequest;
    expect(request.sources).toEqual(['/card', '/card2']);
    expect(request.events[0]!.entries.map((e) => e.src)).toEqual([
      '/card/DCIM/P1.JPG',
      '/card2/DCIM/B_MIX.wav',
      '/card/DCIM/P2.MP4',
    ]);
  });

  it('plans a new event into a folder dated by its session, and the arriving files show', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Überschall');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(`${ROOT}\\2026-10-31 - Überschall`);
    const draft = view.getByTestId('import-draft');
    expect(draft.getAttribute('aria-label')).toBe('Neues Event 2026-10-31');
    expect(draft.querySelector('[data-row="Photo"]')?.textContent).toContain('+1');
    expect(view.getByTestId('import-summary').textContent).toContain('→ 1 Event:');
    expect(view.getByTestId('import-unassigned').textContent).toBe('2 Sessions ohne Ziel');
    // The session's port takes the event's colour and names it.
    expect(view.getAllByTestId('import-port')[0]!.getAttribute('data-assigned')).toBe('true');
  });

  it('plans the audio of a session into Audio, named by the take’s start', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 1, 'Gig');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    const request = planImport.mock.calls[0]![0] as ImportPlanRequest;
    expect(request.eventFolder).toBe(`${ROOT}\\2026-11-14 - Gig`);
    expect(request.files.map((f) => f.destination)).toEqual(['Audio']);
  });

  it('asks for a valid name before a check, and refuses one Windows would refuse', async () => {
    const view = await openAndRead();
    pick(view, 0, 'new');
    await waitFor(() => view.getByTestId('import-unnamed'));
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
    fireEvent.change(view.getByTestId('import-draft-name'), { target: { value: 'Gig?' } });
    expect(view.getByTestId('import-draft-hint').textContent).toContain('?');
    expect(view.getByTestId('import-draft-name').getAttribute('aria-invalid')).toBe('true');
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
    fireEvent.change(view.getByTestId('import-draft-name'), { target: { value: 'Gig' } });
    await checkable(view);
  });

  it('shows the event a session fits in time, and copies into that folder when it is chosen', async () => {
    // Another card's photos of that night, in a folder dated the day before the set began.
    events = [
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
      existing('2026-11-13 - Test', 398 * H, 399 * H + 1800),
      existing('2025-01-01 - Alt', 0, 1),
    ];
    const view = await openAndRead();
    // The two that fit are listed, with what they hold; the other is folded away.
    await waitFor(() => expect(view.getAllByTestId('import-event')).toHaveLength(2));
    expect(view.getByTestId('import-more').textContent).toContain('Weitere im Ziel (1)');
    expect(view.getAllByTestId('import-event')[1]!.textContent).toContain('passt zeitlich');
    await waitFor(() =>
      expect(eventTotals).toHaveBeenCalledWith([
        `${ROOT}\\2026-10-31 - Gig`,
        `${ROOT}\\2026-11-13 - Test`,
      ]),
    );
    await waitFor(() =>
      expect(view.getAllByTestId('import-event')[1]!.textContent).toContain('12Fotos'),
    );

    pick(view, 1, '2026-11-13 - Test');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(`${ROOT}\\2026-11-13 - Test`);
    const test = view.getAllByTestId('import-event')[1]!;
    expect(test.querySelector('[data-row="Audio"]')?.textContent).toContain('+1');
  });

  it('joins an event of the same name within the gap, and keeps its own date and spelling', async () => {
    events = [existing('2026-10-30 - GIG', 99 * H, 99 * H + 600)];
    const view = await openAndRead();
    await toNewEvent(view, 0, 'gig');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(`${ROOT}\\2026-10-30 - GIG`);
    expect(view.getByTestId('import-draft-hint').textContent).toContain('geht zu 2026-10-30 - GIG');
    // The arrow and the number go to the folder, not to the draft.
    expect(view.getByTestId('import-event').textContent).toMatch(/^1/);
  });

  it('gives a name outside its gap a folder of its own, and says why', async () => {
    events = [existing('2026-10-01 - Gig', 10 * H, 11 * H)];
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Gig');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(EVENT);
    expect(view.getByTestId('import-draft-hint').textContent).toContain('passt zeitlich nicht');
  });

  it('offers the existing spelling of an event name', async () => {
    events = [existing('2026-01-01 - Überschall', 0, 1)];
    const view = await openAndRead();
    await toNewEvent(view, 0, 'ueberschall');
    const suggestion = await waitFor(() => view.getByTestId('import-draft-suggestion'));
    expect(suggestion.textContent).toBe('Überschall');
    fireEvent.click(suggestion);
    expect(view.getByTestId('import-draft-name')).toHaveProperty('value', 'Überschall');
  });

  it('assigns by dropping a session on Neues Event, and says so when it lands on nothing', async () => {
    const view = await openAndRead();
    await drag(view, 0, null);
    expect(view.getByTestId('import-status').textContent).toContain('Nicht zugeordnet');
    expect(view.queryByTestId('import-draft')).toBeNull();

    await drag(view, 0, view.getByTestId('import-new-event').querySelector('div'));
    expect(view.getByTestId('import-draft')).toBeTruthy();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('import-draft-name');
    expect(view.queryByTestId('import-status')).toBeNull();

    // A second session dropped on that draft goes with it into one folder.
    fireEvent.change(view.getByTestId('import-draft-name'), { target: { value: 'Gig' } });
    await drag(view, 2, view.getByTestId('import-draft'));
    expect(view.getAllByTestId('import-draft')).toHaveLength(1);
    await waitFor(() => expect(planImport).toHaveBeenCalled());
    const last = planImport.mock.calls.at(-1)![0] as ImportPlanRequest;
    expect(last.eventFolder).toBe(EVENT);
    expect(last.files.map((f) => f.name)).toEqual(['P1.JPG', 'P2.MP4', 'P3.JPG']);
  });

  it('opens the picker for a drop on the folded events', async () => {
    events = [existing('2025-01-01 - Alt', 0, 1)];
    const view = await openAndRead();
    await waitFor(() => view.getByTestId('import-more'));
    await drag(view, 0, view.getByTestId('import-more'));
    expect(view.getByTestId('import-picker').textContent).toContain('2025-01-01 - Alt');
  });

  it('takes a session back to no target, and drops the draft nothing goes to any more', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Gig');
    pick(view, 0, 'none');
    expect(view.queryByTestId('import-draft')).toBeNull();
    expect(view.getByTestId('import-unassigned').textContent).toBe('3 Sessions ohne Ziel');
  });

  it('keeps each file’s target when a new gap cuts the sessions again, and saves the gap', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 1, 'Gig');
    fireEvent.click(view.getByTestId('import-menu-ses'));
    // 24 h: the take and the photo six days later stay apart, the first night stays alone.
    fireEvent.change(view.getByTestId('import-gap'), { target: { value: '20' } });
    expect(setSession).toHaveBeenCalledWith({ importGapMinutes: 1440 });
    expect(view.getByTestId('import-head-ses').textContent).toContain('Lücke 24 h');
    expect(
      view.getByTestId('import-draft').querySelector('[data-row="Audio"]')?.textContent,
    ).toContain('+1');
    // 1 min: still only the take goes there.
    fireEvent.change(view.getByTestId('import-gap'), { target: { value: '0' } });
    expect(
      view.getByTestId('import-draft').querySelector('[data-row="Audio"]')?.textContent,
    ).toContain('+1');
  });

  it('gives every name one folder, dated by its earliest session (Task-9)', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Eins');
    await toNewEvent(view, 1, 'Zwei');
    await toNewEvent(view, 2, 'zwei');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    const plans = planImport.mock.calls.map((c) => c[0] as ImportPlanRequest);
    expect(plans.map((p) => p.eventFolder)).toEqual([
      `${ROOT}\\2026-10-31 - Eins`,
      `${ROOT}\\2026-11-14 - Zwei`,
    ]);
    expect(plans[1]!.files.map((f) => f.name)).toEqual(['A_MIX.wav', 'P3.JPG']);
  });

  it('plans again only the folder whose name changed', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Eins');
    await toNewEvent(view, 1, 'Zwei');
    await checkable(view);
    planImport.mockClear();
    const names = view.getAllByTestId('import-draft-name');
    fireEvent.change(names[1]!, { target: { value: 'Drei' } });
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(`${ROOT}\\2026-11-14 - Drei`);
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
    await act(async () => fireEvent.click(view.getByTestId('import-sheet-copy')));

    const request = executeImport.mock.calls[0]![0] as ImportRunRequest;
    expect(request.sources).toEqual(['/card']);
    expect(request.events).toHaveLength(1);
    expect(request.events[0]!.eventFolder).toBe(EVENT);
    expect(request.events[0]!.entries).toHaveLength(2);
    expect(onOpenFolder).not.toHaveBeenCalled();
    expect(view.getByTestId('import-report').textContent).toContain('2 kopiert und geprüft');
    // Planned again against the target, now into the folder the copy made.
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    expect(copy).toHaveProperty('disabled', true);
    fireEvent.click(view.getByTestId('import-open'));
    expect(onOpenFolder).toHaveBeenCalledWith(EVENT);
  });

  it('turns a copied new event into its folder: the next run adds to that very folder', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    await waitFor(() => expect(view.queryByTestId('import-draft')).toBeNull());
    expect(view.getByTestId('import-event').getAttribute('aria-label')).toBe('2026-10-31 - Gig');
    // The report outlives that: it is no change the user made.
    expect(view.getByTestId('import-report')).toBeTruthy();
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
      expect(button.textContent).toContain('aus card löschen? Nochmal klicken');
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
    expect(report).toContain('1 nicht gelöscht');
    expect(report).toContain('P2.MP4: Kopie nicht mehr vorhanden');
    // Offered once; the source is read again, as what was read is out of date.
    expect(view.queryByTestId('import-delete')).toBeNull();
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
  });

  it('keeps the delete offer when the assignments change after the copy', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    pick(view, 0, 'none');
    expect(view.queryByTestId('import-report')).toBeNull();
    expect(view.getByTestId('import-delete').textContent).toContain('2 geprüft kopiert');
  });

  it('offers no delete after a run that copied nothing', async () => {
    executeImport.mockImplementationOnce(async (request: ImportRunRequest) => ({
      ...ranAll(request),
      results: ranAll(request).results.map((r) => ({ ...r, status: 'already-there' as const })),
      copied: 0,
      alreadyThere: 2,
    }));
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    expect(view.getByTestId('import-report').textContent).toContain('0 kopiert und geprüft');
    expect(view.getByTestId('import-report').textContent).toContain('2 schon da');
    expect(view.queryByTestId('import-delete')).toBeNull();
  });

  it('closes the picker, then the menu, then the sheet, then the view on Escape', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    fireEvent.click(view.getByTestId('import-menu-tgt'));
    fireEvent.click(view.getAllByTestId('import-port')[1]!);
    const escape = (): void => {
      fireEvent.keyDown(document, { key: 'Escape' });
    };
    escape();
    expect(view.queryByTestId('import-picker')).toBeNull();
    expect(view.getByTestId('import-choose-root')).toBeTruthy();
    escape();
    expect(view.queryByTestId('import-choose-root')).toBeNull();
    expect(view.getByTestId('import-sheet')).toBeTruthy();
    escape();
    expect(view.queryByTestId('import-sheet')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reads every source again when the view opens again, and keeps the targets of the same files', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Gig');
    const reopen = (): void => {
      view.rerender(createElement(ImportView, { open: false, onClose, onOpenFolder }));
      view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
    };
    reopen();
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(sessions(view)).toHaveLength(3));
    expect(view.getByTestId('import-draft-name')).toHaveProperty('value', 'Gig');
    expect(view.getByTestId('import-unassigned').textContent).toBe('2 Sessions ohne Ziel');

    // Another card in the slot, its reset counter repeating the paths: no target of the last one.
    readCard.mockResolvedValue({
      ...card,
      files: card.files.map((f) => ({ ...f, stamp: f.stamp!.replace('2026', '2025') })),
    });
    reopen();
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(view.queryByTestId('import-draft')).toBeNull());
    expect(view.getByTestId('import-unassigned').textContent).toBe('3 Sessions ohne Ziel');
  });

  it('keeps the targets through a failed read: the next read that succeeds decides', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Gig');
    readCard.mockResolvedValueOnce({ root: '/card', files: [], skipped: [], error: 'weg' });
    view.rerender(createElement(ImportView, { open: false, onClose, onOpenFolder }));
    view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    view.rerender(createElement(ImportView, { open: false, onClose, onOpenFolder }));
    view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(sessions(view)).toHaveLength(3));
    expect(view.getByTestId('import-draft-name')).toHaveProperty('value', 'Gig');
  });

  it('drops the read of a drive that is pulled out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      Object.assign(window.api, { listDrives: drives });
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      fireEvent.click(await view.findByLabelText('F: LUMIX'));
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      expect(view.getByTestId('import-source').textContent).toContain('schreibgeschützt');
      drives.mockResolvedValue([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(view.queryAllByTestId('import-session')).toHaveLength(0));
      // Plugged in again, it is read anew.
      drives.mockResolvedValue([{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('locks the copy while a new event has no name, even after a passing check', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', false);
    pick(view, 1, 'new');
    expect(view.getByTestId('import-unnamed')).toBeTruthy();
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', true);
  });

  it('shows one box for two new events of one name, as they share one folder', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 1, 'Zwei');
    await toNewEvent(view, 2, 'Zwei');
    const drafts = view.getAllByTestId('import-draft');
    expect(drafts).toHaveLength(2);
    // A number before the date on the first, none on the second.
    expect(drafts[0]!.textContent).toMatch(/^12026-11-14 -/);
    expect(drafts[1]!.textContent).toMatch(/^2026-11-14 -/);
    expect(drafts[1]!.querySelector('[data-testid="import-draft-hint"]')?.textContent).toBe(
      'gleicher Name: ein Ordner mit Event 1',
    );
    expect(drafts[0]!.querySelector('[data-row="Photo"]')?.textContent).toContain('+1');
  });

  it('forgets the events of a root once another is chosen', async () => {
    events = [existing('2026-10-31 - Gig', 100 * H, 101 * H)];
    const view = await openAndRead();
    await waitFor(() => view.getByTestId('import-event'));
    fireEvent.click(view.getByTestId('import-menu-tgt'));
    selectFolder.mockResolvedValueOnce('E:\\Anderswo');
    await act(async () => fireEvent.click(view.getByTestId('import-choose-root')));
    expect(view.queryByTestId('import-event')).toBeNull();
    expect(setSession).toHaveBeenCalledWith({ importRoot: 'E:\\Anderswo' });
  });
});

describe('ImportView: marked for deletion (Task-16)', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    // A run reports what main would delete of the marks: here every marked path.
    executeImport.mockImplementation(async (request: ImportRunRequest) => ({
      ...ranAll(request),
      marked: request.marked?.length ?? 0,
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const markSession = (view: View, index: number): void => {
    fireEvent.click(view.getAllByTestId('import-port')[index]!);
    fireEvent.click(view.getByTestId('import-pick-delete'));
  };

  it('sends a picked session to Löschen: never planned, counted apart, deleted with both counts', async () => {
    const view = await openAndRead();
    markSession(view, 1);
    expect(view.getByTestId('import-delete-target-info').textContent).toBe('1 Audio wird gelöscht');
    expect(view.getByTestId('import-marked').textContent).toBe('1 Datei zum Löschen');
    expect(view.getByTestId('import-unassigned').textContent).toBe('2 Sessions ohne Ziel');
    expect(view.getAllByTestId('import-port')[1]!.getAttribute('data-assigned')).toBe('true');

    await toNewEvent(view, 0, 'Gig');
    await checkable(view);
    for (const [request] of planImport.mock.calls as [ImportPlanRequest][]) {
      expect(request.files.map((f) => f.name)).not.toContain('A_MIX.wav');
    }
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect((checkImport.mock.calls[0]![0] as ImportRunRequest).marked).toEqual([
      '/card/DCIM/A_MIX.wav',
    ]);
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    const request = executeImport.mock.calls[0]![0] as ImportRunRequest;
    expect(request.marked).toEqual(['/card/DCIM/A_MIX.wav']);
    expect(request.events.flatMap((e) => e.entries.map((x) => x.src))).not.toContain(
      '/card/DCIM/A_MIX.wav',
    );

    const button = view.getByTestId('import-delete');
    expect(button.textContent).toBe('Originale löschen (2 geprüft kopiert, 1 markiert)');
    fireEvent.click(button);
    expect(button.textContent).toContain(
      'Wirklich 2 kopierte Originale und 1 markierte Dateien ohne Kopie endgültig aus card löschen?',
    );
  });

  it('takes a session dropped on Löschen, and a mark more asks for a new check', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 2, 'Gig');
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', false);

    await drag(view, 0, view.getByTestId('import-delete-target'));
    expect(view.getByTestId('import-delete-target-info').textContent).toBe(
      '1 Foto, 1 Video werden gelöscht',
    );
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', true);
    // Back to no target, nothing is marked any more — by the port, once the drop has settled.
    await new Promise((resolve) => setTimeout(resolve, 450));
    pick(view, 0, 'none');
    expect(view.queryByTestId('import-marked')).toBeNull();
  });

  it('runs marked files alone: nothing to copy, and the delete is still offered', async () => {
    const view = await openAndRead();
    markSession(view, 2);
    expect(view.getByTestId('import-summary').textContent).toBe('Nichts zu kopieren');
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    expect(executeImport.mock.calls[0]![0]).toEqual({
      sources: ['/card'],
      events: [],
      marked: ['/card/DCIM/P3.JPG'],
    });
    expect(view.getByTestId('import-delete').textContent).toBe(
      'Originale löschen (0 geprüft kopiert, 1 markiert)',
    );
  });

  it('keeps the marks through a new gap, and drops them with the drive pulled out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      Object.assign(window.api, { listDrives: drives });
      // The card's files on the drive: a mark goes with the drive its file lies on.
      const onDrive = (f: CardFile): CardFile => ({
        ...f,
        path: f.path.replace('/card/', 'F:\\'),
        folder: f.folder.replace('/card/', 'F:\\'),
      });
      readCard.mockImplementation(async () => ({ ...card, files: card.files.map(onDrive) }));
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      fireEvent.click(await view.findByLabelText('F: LUMIX'));
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      markSession(view, 0);
      fireEvent.click(view.getByTestId('import-menu-ses'));
      fireEvent.change(view.getByTestId('import-gap'), { target: { value: '0' } });
      await waitFor(() => expect(sessions(view)).toHaveLength(4));
      expect(view.getByTestId('import-marked').textContent).toBe('2 Dateien zum Löschen');

      drives.mockResolvedValue([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(view.queryAllByTestId('import-session')).toHaveLength(0));
      drives.mockResolvedValue([{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(sessions(view)).toHaveLength(4));
      expect(view.queryByTestId('import-marked')).toBeNull();

      // Pulled while the view is closed: its read is forgotten as the view opens, the marks still go.
      markSession(view, 0);
      // The gap is a minute now: the first session is its photo alone.
      expect(view.getByTestId('import-marked').textContent).toBe('1 Datei zum Löschen');
      view.rerender(createElement(ImportView, { open: false, onClose, onOpenFolder }));
      drives.mockResolvedValue([]);
      // The read the opening starts is still on its way when the drive is found gone.
      readCard.mockImplementationOnce(() => new Promise(() => {}));
      view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      drives.mockResolvedValue([{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      // Opened again, the view takes the stored gap: the stub's 90 minutes.
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      expect(view.queryByTestId('import-marked')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('checks no run of marks while a session waits for a target folder', async () => {
    Object.assign(window.api, {
      getSession: vi.fn(async () => ({ importRoot: '', importGapMinutes: 90 })),
    });
    const view = await openAndRead();
    markSession(view, 2);
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', false);
    await toNewEvent(view, 0, 'Gig');
    // Neither a new check nor the copy of the last one: the session would be left out unsaid.
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
    expect(view.getByTestId('import-copy')).toHaveProperty('disabled', true);
  });

  it('drops the marks of a folder source on a drive that is pulled out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [{ path: '/', label: 'root', readOnly: false }]);
      Object.assign(window.api, { listDrives: drives });
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      await addFolder(view);
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      markSession(view, 2);
      expect(view.getByTestId('import-marked').textContent).toBe('1 Datei zum Löschen');
      drives.mockResolvedValue([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(drives).toHaveBeenCalledTimes(2));
      // The folder lies on the card that went: another card in the slot is marked anew.
      await waitFor(() => expect(view.queryByTestId('import-marked')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the companions main found among the marked files it will delete', async () => {
    executeImport.mockImplementation(async (request: ImportRunRequest) => ({
      ...ranAll(request),
      marked: (request.marked?.length ?? 0) + 2,
    }));
    const view = await openAndRead();
    markSession(view, 0);
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    const button = view.getByTestId('import-delete');
    fireEvent.click(button);
    expect(button.textContent).toContain(
      '0 kopierte Originale und 4 markierte Dateien ohne Kopie (davon 2 Begleitdateien)',
    );
  });
});

describe('ImportView: the share column (Task-17)', () => {
  const SHARE = 'G:\\Meine Ablage\\Aufnahmen';
  const shared = (name: string): ShareListing['events'][number] => ({
    path: `${SHARE}\\${name}`,
    name,
    date: name.slice(0, 10),
    event: name.slice(13),
  });
  let listShare: ReturnType<typeof vi.fn<(root: string) => Promise<ShareListing>>>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    listShare = vi.fn(async (root: string) => ({
      root,
      events: [
        shared('2026-10-31 - Gig'),
        // Spelled a little differently from the target's: not the same event.
        shared('2026-11-13 - test'),
        shared('2025-06-01 - Sommer'),
      ],
    }));
    Object.assign(window.api, {
      listShare,
      getSession: vi.fn(async () => ({
        importRoot: ROOT,
        importShareRoot: SHARE,
        importGapMinutes: 90,
      })),
    });
    events = [
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
      existing('2026-11-13 - Test', 398 * H, 399 * H + 1800),
      existing('2025-01-01 - Alt', 0, 1),
    ];
  });
  afterEach(() => vi.unstubAllGlobals());

  const hintOf = (el: HTMLElement): string => el.querySelector('.flex-wrap')?.textContent ?? '';

  it('marks each target event shared or not, by the identical folder name alone', async () => {
    const view = await openAndRead();
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));
    const [gig, test] = view.getAllByTestId('import-event');
    expect(hintOf(gig!)).toContain('im Share');
    expect(hintOf(gig!)).not.toContain('noch nicht');
    expect(hintOf(test!)).toContain('noch nicht im Share');
    // The folded target events carry the hint too.
    fireEvent.click(view.getByTestId('import-more'));
    expect(hintOf(view.getByLabelText('2025-01-01 - Alt'))).toBe('noch nicht im Share');
    expect(view.getByTestId('import-head-shr').textContent).toBe('· Aufnahmen');
  });

  it('lists the share events of the upper list first and folds the rest, each nur im Share', async () => {
    const view = await openAndRead();
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));
    const upper = view.getAllByTestId('import-share-event')[0]!;
    expect(upper.textContent).toContain('2026-10-31 - Gig');
    expect(hintOf(upper)).toBe('');
    // Read only: no drop zone, no number.
    expect(upper.hasAttribute('data-drop')).toBe(false);
    await waitFor(() => expect(eventTotals).toHaveBeenCalledWith([`${SHARE}\\2026-10-31 - Gig`]));
    await waitFor(() => expect(upper.textContent).toContain('12Fotos'));

    expect(view.getByTestId('import-share-more').textContent).toContain('Weitere im Share (2)');
    fireEvent.click(view.getByTestId('import-share-more'));
    const folded = view.getAllByTestId('import-share-event').slice(1);
    // Newest first, as the target folds its own.
    expect(folded.map((el) => el.getAttribute('aria-label'))).toEqual([
      '2026-11-13 - test',
      '2025-06-01 - Sommer',
    ]);
    for (const el of folded) expect(hintOf(el)).toBe('nur im Share');
  });

  it('asks for the share totals once, whatever renders while the walk runs', async () => {
    // A walk of a share event that does not come back: Drive, slow.
    const local = eventTotals.getMockImplementation() as (f: string[]) => Promise<EventTotals[]>;
    eventTotals.mockImplementation((folders: string[]) =>
      folders[0]!.startsWith(SHARE) ? new Promise(() => undefined) : local(folders),
    );
    const view = await openAndRead();
    await waitFor(() => expect(eventTotals).toHaveBeenCalledWith([`${SHARE}\\2026-10-31 - Gig`]));
    for (let i = 0; i < 3; i++) {
      view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      await act(async () => undefined);
    }
    // Nor whatever the user edits that leaves the shown share events as they are.
    await toNewEvent(view, 2, 'N');
    for (const name of ['Ne', 'Neu']) {
      await act(async () =>
        fireEvent.change(view.getByTestId('import-draft-name'), { target: { value: name } }),
      );
    }
    const asked = eventTotals.mock.calls.filter(([f]) => (f as string[])[0]!.startsWith(SHARE));
    expect(asked).toHaveLength(1);
  });

  it('shows no hint of the last opening while the share is read again', async () => {
    const view = await openAndRead();
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));
    view.rerender(createElement(ImportView, { open: false, onClose, onOpenFolder }));
    listShare.mockImplementation(() => new Promise(() => undefined));
    view.rerender(createElement(ImportView, { open: true, onClose, onOpenFolder }));
    await waitFor(() => view.getByTestId('import-share-reading'));
    expect(view.queryAllByTestId('import-share-event')).toHaveLength(0);
    expect(view.getAllByTestId('import-event').map(hintOf).join('')).not.toContain('Share');
  });

  it('says when the share cannot be read, and the other columns work on', async () => {
    listShare.mockResolvedValue({ root: SHARE, events: [], error: 'ENOENT: no such directory' });
    const view = await openAndRead();
    await waitFor(() => view.getByTestId('import-share-error'));
    expect(view.getByTestId('import-share-error').textContent).toContain('nicht lesbar');
    // No hint rather than a wrong one.
    expect(view.getAllByTestId('import-event').map(hintOf).join('')).not.toContain('Share');
    await toNewEvent(view, 2, 'Neu');
    await checkable(view);
  });

  it('offers the choice without a share folder, and remembers the one chosen', async () => {
    Object.assign(window.api, {
      getSession: vi.fn(async () => ({
        importRoot: ROOT,
        importShareRoot: '',
        importGapMinutes: 90,
      })),
    });
    const view = await openAndRead();
    expect(listShare).not.toHaveBeenCalled();
    expect(view.getByTestId('import-head-shr').textContent).toBe('· kein Share-Ordner');
    selectFolder.mockResolvedValueOnce(SHARE);
    await act(async () => fireEvent.click(view.getByTestId('import-share-choose')));
    expect(setSession).toHaveBeenCalledWith({ importShareRoot: SHARE });
    expect(listShare).toHaveBeenCalledWith(SHARE);
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));
  });
});

describe('the session preview', () => {
  let readPreviewThumbSource: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    // The preview's thumbnail pool: workers that never answer, so the tiles stay loading.
    vi.stubGlobal(
      'Worker',
      class {
        onmessage = null;
        postMessage = vi.fn();
        terminate = vi.fn();
      },
    );
    readPreviewThumbSource = vi.fn(async () => ({
      kind: 'full-file',
      buffer: new ArrayBuffer(4),
      bytesRead: 4,
      fallback: 'no-mpf-preview',
    }));
    Object.assign(window.api, {
      readPreviewThumbSource,
      readFile: vi.fn(),
      loadThumbCache: vi.fn(),
      saveThumbCache: vi.fn(),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const openPreview = (view: View, index: number): void => {
    fireEvent.click(view.getAllByTestId('import-session-preview')[index]!);
  };

  it('opens over the view with the session’s title, its photos, videos and takes', async () => {
    const view = await openAndRead();
    openPreview(view, 0);
    expect(view.getByTestId('session-preview-title').textContent).toBe(
      'Sa 31.10. 21:30 – So 00:09',
    );
    expect(view.getAllByTestId('preview-photo').map((el) => el.textContent)).toEqual(['21:30:00']);
    expect(view.getAllByTestId('preview-video')).toHaveLength(1);
    // The thumbnails come through what main holds to the read, and nothing is cached.
    await waitFor(() =>
      expect(readPreviewThumbSource).toHaveBeenCalledWith('/card/DCIM/P1.JPG', expect.any(Number)),
    );
    await waitFor(() =>
      expect(vi.mocked(extractVideoPoster)).toHaveBeenCalledWith(
        'app://preview/card/DCIM/P2.MP4',
        expect.any(Number),
      ),
    );
    expect(window.api.loadThumbCache).not.toHaveBeenCalled();
    expect(window.api.saveThumbCache).not.toHaveBeenCalled();
    expect(window.api.readFile).not.toHaveBeenCalled();
    // Behind it the view takes no focus and no click.
    expect(view.getByTestId('import-view').hasAttribute('inert')).toBe(true);

    fireEvent.click(view.getByTestId('session-preview-close'));
    expect(view.queryByTestId('session-preview')).toBeNull();
    expect(view.getByTestId('import-view').hasAttribute('inert')).toBe(false);
    openPreview(view, 1);
    const take = view.getByTestId('preview-take');
    expect(take.textContent).toContain('20:45:02');
    expect(take.textContent).toContain('A_MIX.wav');
    expect(view.getByTestId('preview-take-player').getAttribute('src')).toBe(
      'app://preview/card/DCIM/A_MIX.wav',
    );
  });

  it('ticks a photo Löschen: struck through, out of the plan, and back to its event unticked', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Gig');
    await checkable(view);
    openPreview(view, 0);
    const photo = (): HTMLElement => view.getAllByTestId('preview-photo')[0]!.parentElement!;
    fireEvent.click(view.getByLabelText('21:30:00 P1.JPG löschen'));
    expect(photo().getAttribute('data-marked')).toBe('true');
    expect(photo().querySelector('.line-through')?.textContent).toBe('21:30:00');
    fireEvent.click(view.getByTestId('session-preview-close'));
    expect(view.getByTestId('import-marked').textContent).toBe('1 Datei zum Löschen');
    // The rest of its session keeps its target.
    await waitFor(() =>
      expect(
        (planImport.mock.calls.at(-1)![0] as ImportPlanRequest).files.map((f) => f.name),
      ).toEqual(['P2.MP4']),
    );

    openPreview(view, 0);
    fireEvent.click(view.getByLabelText('21:30:00 P1.JPG löschen'));
    expect(photo().getAttribute('data-marked')).toBe('false');
    fireEvent.click(view.getByTestId('session-preview-close'));
    expect(view.queryByTestId('import-marked')).toBeNull();
    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    const request = checkImport.mock.calls.at(-1)![0] as ImportRunRequest;
    expect(request.events[0]!.entries.map((e) => e.srcName)).toEqual(['P1.JPG', 'P2.MP4']);
    expect(request.marked).toEqual([]);
  });

  it('marks a RAW with its JPEG, and every track of a take with the take', async () => {
    const raw = { ...file('/card', 'P1.RW2', '2026-10-31 21-30-00-000', 'Photo', 100 * H) };
    const track = file('/card', 'A_3-4.wav', '2026-11-14 20-45-02-952', 'Audio', 400 * H);
    readCard.mockResolvedValue({ ...card, files: [...card.files, raw, track] });
    const view = await openAndRead();
    openPreview(view, 0);
    fireEvent.click(view.getByLabelText('21:30:00 P1.JPG löschen'));
    expect(view.getByLabelText('21:30:00 P1.RW2 löschen')).toHaveProperty('checked', true);
    fireEvent.click(view.getByTestId('session-preview-close'));
    expect(view.getByTestId('import-marked').textContent).toBe('2 Dateien zum Löschen');

    openPreview(view, 1);
    fireEvent.click(view.getByLabelText('Aufnahme A_MIX.wav löschen'));
    expect(view.getByTestId('preview-take').getAttribute('data-marked')).toBe('true');
    fireEvent.click(view.getByTestId('session-preview-close'));
    expect(view.getByTestId('import-marked').textContent).toBe('4 Dateien zum Löschen');
  });

  it('shows a photo large, steps with the arrows, and Escape goes back, then closes', async () => {
    readCard.mockResolvedValueOnce({
      root: '/card',
      files: [
        file('/card', 'P1.JPG', '2026-10-31 21-30-00-000', 'Photo', 100 * H),
        file('/card', 'P2.JPG', '2026-10-31 21-31-00-000', 'Photo', 100 * H + 60),
        file('/card', 'P3.JPG', '2026-10-31 21-32-00-000', 'Photo', 100 * H + 120),
      ],
      skipped: [],
    });
    const view = await openAndRead();
    pick(view, 0, 'new');
    openPreview(view, 0);
    fireEvent.click(view.getAllByTestId('preview-photo')[1]!);
    const photo = (): string | null =>
      view.getByTestId('session-preview-photo').getAttribute('src');
    expect(photo()).toBe('app://preview/card/DCIM/P2.JPG');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(photo()).toBe('app://preview/card/DCIM/P3.JPG');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(photo()).toBe('app://preview/card/DCIM/P3.JPG');
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(photo()).toBe('app://preview/card/DCIM/P1.JPG');

    // Escape: back to the grid, then the preview closes — never the view behind, whose
    // assignment stays.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.queryByTestId('session-preview-large')).toBeNull();
    expect(view.getByTestId('session-preview')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.queryByTestId('session-preview')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(view.getByTestId('import-port').getAttribute('data-assigned')).toBe('true');
  });

  it('closes on a click outside it, and its button starts no drag', async () => {
    const view = await openAndRead();
    openPreview(view, 0);
    fireEvent.click(view.getByTestId('session-preview'));
    expect(view.getByTestId('session-preview')).toBeTruthy();
    fireEvent.click(view.getByTestId('session-preview-backdrop'));
    expect(view.queryByTestId('session-preview')).toBeNull();

    // A press on the button that moves on is no drag: the session stays where it was.
    const at = (type: string, x: number): MouseEvent =>
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 10, button: 0 }), {
        pointerType: 'mouse',
      });
    fireEvent(view.getAllByTestId('import-session-preview')[0]!, at('pointerdown', 10));
    act(() => window.dispatchEvent(at('pointermove', 60)));
    expect(sessions(view)[0]!.style.opacity).toBe('1');
    await act(async () => window.dispatchEvent(at('pointerup', 60)));
  });

  it('decodes only the tiles on screen in its scroller, and takes back those scrolled past', async () => {
    // jsdom has no IntersectionObserver: one that is told which tile is on screen.
    const observers: {
      cb: IntersectionObserverCallback;
      root: unknown;
      margin?: string;
      el?: Element;
    }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        entry: (typeof observers)[number];
        constructor(cb: IntersectionObserverCallback, options: IntersectionObserverInit) {
          this.entry = { cb, root: options.root, margin: options.rootMargin };
          observers.push(this.entry);
        }
        observe(el: Element): void {
          this.entry.el = el;
        }
        disconnect(): void {}
      },
    );
    const workers: {
      onmessage: ((e: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
    }[] = [];
    vi.stubGlobal(
      'Worker',
      class {
        onmessage = null;
        postMessage = vi.fn();
        terminate = vi.fn();
        constructor() {
          workers.push(this);
        }
      },
    );
    // Four workers, fewer than the tiles, whatever machine this runs on.
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);
    const names = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
    readCard.mockResolvedValueOnce({
      root: '/card',
      files: names.map((n, i) =>
        file('/card', `${n}.JPG`, `2026-10-31 21-3${i}-00-000`, 'Photo', 100 * H + 60 * i),
      ),
      skipped: [],
    });
    const view = await openAndRead();
    openPreview(view, 0);
    const show = (name: string, on: boolean): void => {
      const o = observers.find(
        (x) => x.el?.getAttribute('data-path') === `/card/DCIM/${name}.JPG`,
      )!;
      act(() =>
        o.cb([{ isIntersecting: on, target: o.el } as IntersectionObserverEntry], {} as never),
      );
    };
    const read = (): string[] => readPreviewThumbSource.mock.calls.map((c) => c[0] as string);

    // Rooted at the overlay's scroller, so the margin reaches past what is shown.
    const body = view.getByTestId('session-preview-body');
    await waitFor(() => expect(observers.filter((o) => o.root === body)).toHaveLength(6));
    expect(observers[0]!.margin).toBe('200px 0px');
    expect(read()).toEqual([]);

    // Every tile on screen: as many reads as workers, the rest wait their turn.
    for (const n of names) show(n, true);
    await waitFor(() => expect(read()).toHaveLength(4));
    // The last one is scrolled past before its turn: when a worker is free, it is not read.
    show('P6', false);
    const free = (index: number): void => {
      const w = workers.filter((x) => x.postMessage.mock.calls.length > 0)[index]!;
      const id = w.postMessage.mock.calls[0]![0].id as string;
      act(() => w.onmessage!(new MessageEvent('message', { data: { id, error: true } })));
    };
    free(0);
    await waitFor(() => expect(read()).toHaveLength(5));
    // A freed worker takes its next request at once, within the message: nothing to wait for.
    free(1);
    expect(read()).toHaveLength(5);
    expect(read()).not.toContain('/card/DCIM/P6.JPG');
  });

  it('gives the focus back: to the tile shown last, and to Vorschau once it closes', async () => {
    readCard.mockResolvedValueOnce({
      root: '/card',
      files: [
        file('/card', 'P1.JPG', '2026-10-31 21-30-00-000', 'Photo', 100 * H),
        file('/card', 'P2.JPG', '2026-10-31 21-31-00-000', 'Photo', 100 * H + 60),
      ],
      skipped: [],
    });
    const view = await openAndRead();
    const button = view.getAllByTestId('import-session-preview')[0]!;
    button.focus();
    openPreview(view, 0);
    await waitFor(() =>
      expect(document.activeElement).toBe(view.getByTestId('session-preview-close')),
    );
    fireEvent.click(view.getAllByTestId('preview-photo')[0]!);
    await waitFor(() =>
      expect(document.activeElement).toBe(view.getByTestId('session-preview-back')),
    );
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(document.activeElement).toBe(view.getAllByTestId('preview-photo')[1]),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('closes when the drive of its session is pulled out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [{ path: 'F:\\', label: 'LUMIX', readOnly: true }]);
      Object.assign(window.api, { listDrives: drives });
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      fireEvent.click(await view.findByLabelText('F: LUMIX'));
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      openPreview(view, 0);
      expect(view.getByTestId('session-preview')).toBeTruthy();
      drives.mockResolvedValue([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      await waitFor(() => expect(view.queryByTestId('session-preview')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ImportView: every box opens its folder (Task-18)', () => {
  const SHARE = 'G:\\Meine Ablage\\Aufnahmen';
  let openFolder: ReturnType<typeof vi.fn>;
  let revealInFolder: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    openFolder = vi.fn(async () => ({ ok: true }));
    revealInFolder = vi.fn(async () => ({ ok: true }));
    Object.assign(window.api, {
      openFolder,
      revealInFolder,
      listShare: vi.fn(async (root: string) => ({
        root,
        events: [
          { path: `${SHARE}\\2026-10-31 - Gig`, name: '2026-10-31 - Gig', date: '2026-10-31' },
        ],
      })),
      getSession: vi.fn(async () => ({
        importRoot: ROOT,
        importShareRoot: SHARE,
        importGapMinutes: 90,
      })),
    });
    events = [existing('2026-10-31 - Gig', 100 * H, 101 * H)];
  });
  afterEach(() => vi.unstubAllGlobals());

  const button = (box: HTMLElement): HTMLElement | null =>
    box.querySelector('[data-testid="import-open-folder"]');

  it('opens the folder of a source, an event and a share event, and shows a session’s first file', async () => {
    const view = await openAndRead();
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));

    fireEvent.click(button(view.getByTestId('import-source'))!);
    await waitFor(() => expect(openFolder).toHaveBeenLastCalledWith('/card'));
    fireEvent.click(button(view.getByTestId('import-event'))!);
    await waitFor(() => expect(openFolder).toHaveBeenLastCalledWith(EVENT));
    fireEvent.click(button(view.getByTestId('import-share-event'))!);
    await waitFor(() => expect(openFolder).toHaveBeenLastCalledWith(`${SHARE}\\2026-10-31 - Gig`));

    // A session can span several folders: its first file is shown, selected, never run.
    fireEvent.click(button(sessions(view)[0]!)!);
    await waitFor(() => expect(revealInFolder).toHaveBeenCalledWith('/card/DCIM/P1.JPG'));
    expect(openFolder).toHaveBeenCalledTimes(3);
    expect(view.queryByTestId('import-status')).toBeNull();
  });

  it('has no button on a draft or on Löschen, and names the file manager', async () => {
    const view = await openAndRead();
    await toNewEvent(view, 0, 'Neu');
    expect(button(view.getByTestId('import-draft'))).toBeNull();
    expect(button(view.getByTestId('import-delete-target'))).toBeNull();
    const label = button(view.getByTestId('import-source'))!;
    // jsdom's user agent is a Linux one.
    expect(label.getAttribute('aria-label')).toBe('Im Dateimanager öffnen');
    expect(label.getAttribute('title')).toBe('Im Dateimanager öffnen');
    expect(openFolderLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Im Explorer öffnen');
    expect(openFolderLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(
      'Im Finder öffnen',
    );
  });

  it('says a folder that is gone, and leaves the view as it is', async () => {
    const view = await openAndRead();
    openFolder.mockResolvedValueOnce({ ok: false, missing: true });
    fireEvent.click(button(view.getByTestId('import-source'))!);
    await waitFor(() =>
      expect(view.getByTestId('import-status').textContent).toBe('Ordner nicht gefunden: /card'),
    );
    revealInFolder.mockResolvedValueOnce({ ok: false, error: 'File no longer exists' });
    fireEvent.click(button(sessions(view)[0]!)!);
    await waitFor(() =>
      expect(view.getByTestId('import-status').textContent).toBe(
        'Ordner nicht gefunden: /card/DCIM',
      ),
    );
    expect(sessions(view)).toHaveLength(3);

    // The shell's own refusal is passed on; a later open that works takes the message away.
    openFolder.mockResolvedValueOnce({ ok: false, missing: false, error: 'kein Ordner' });
    fireEvent.click(button(view.getByTestId('import-source'))!);
    await waitFor(() =>
      expect(view.getByTestId('import-status').textContent).toBe(
        'Ordner nicht geöffnet: /card (kein Ordner)',
      ),
    );
    fireEvent.click(button(view.getByTestId('import-source'))!);
    await waitFor(() => expect(view.queryByTestId('import-status')).toBeNull());
  });

  it('is no drag handle and opens no preview or picker', async () => {
    const view = await openAndRead();
    const at = (type: string, x: number): MouseEvent =>
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 10, button: 0 }), {
        pointerType: 'mouse',
      });
    document.elementFromPoint = vi.fn(() => view.getByTestId('import-delete-target'));
    fireEvent(button(sessions(view)[0]!)!, at('pointerdown', 10));
    act(() => window.dispatchEvent(at('pointermove', 60)));
    expect(sessions(view)[0]!.style.opacity).toBe('1');
    await act(async () => window.dispatchEvent(at('pointerup', 60)));
    fireEvent.click(button(sessions(view)[0]!)!);
    await waitFor(() => expect(revealInFolder).toHaveBeenCalled());
    expect(view.queryByTestId('session-preview')).toBeNull();
    expect(view.queryByTestId('import-pick-none')).toBeNull();
    // Nothing was dropped on Löschen.
    expect(view.queryByTestId('import-marked')).toBeNull();
  });
});

describe('ImportView: a card swapped in its slot, and Neu einlesen (Task-20)', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  const markSession = (view: View, index: number): void => {
    fireEvent.click(view.getAllByTestId('import-port')[index]!);
    fireEvent.click(view.getByTestId('import-pick-delete'));
  };
  /** The card's files on drive F:, each of `size` bytes. */
  const onDrive = (size: number): CardReadResult => ({
    ...card,
    root: 'F:\\',
    files: card.files.map((f) => ({
      ...f,
      path: f.path.replace('/card/', 'F:\\'),
      folder: f.folder.replace('/card/', 'F:\\'),
      size,
    })),
  });
  const poll = async (): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
  };

  it('reads another card under the same letter anew, with its own label, and drops its marks', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [
        { path: 'F:\\', label: 'LUMIX', readOnly: true, id: 'MOCK0001' },
      ]);
      Object.assign(window.api, { listDrives: drives });
      readCard.mockImplementation(async () => onDrive(1));
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      fireEvent.click(await view.findByLabelText('F: LUMIX'));
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      await toNewEvent(view, 0, 'Gig');
      markSession(view, 2);
      expect(view.getByTestId('import-marked').textContent).toBe('1 Datei zum Löschen');
      expect(view.getByTestId('import-unassigned').textContent).toBe('1 Session ohne Ziel');

      // Swapped between two polls: the same letter, but another medium under another label.
      drives.mockResolvedValue([{ path: 'F:\\', label: 'NIKON', readOnly: false, id: 'MOCK0002' }]);
      await poll();
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
      expect(view.getByLabelText('F: NIKON')).toBeTruthy();
      expect(view.getByTestId('import-source').textContent).not.toContain('schreibgeschützt');
      // The same files again keep their target; the marks went with the card.
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      expect(view.queryByTestId('import-marked')).toBeNull();
      expect(view.getByTestId('import-unassigned').textContent).toBe('2 Sessions ohne Ziel');

      // The same listing again changes nothing.
      await poll();
      expect(readCard).toHaveBeenCalledTimes(2);

      // Another card again, its files at the same paths but not the same files: no target kept.
      readCard.mockImplementation(async () => onDrive(2));
      drives.mockResolvedValue([{ path: 'F:\\', label: 'NIKON', readOnly: false, id: 'MOCK0003' }]);
      await poll();
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(3));
      await waitFor(() =>
        expect(view.getByTestId('import-unassigned').textContent).toBe('3 Sessions ohne Ziel'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the read of a folder source on a swapped card', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [{ path: '/', label: 'root', readOnly: false, id: '1' }]);
      Object.assign(window.api, { listDrives: drives });
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      await addFolder(view);
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      drives.mockResolvedValue([{ path: '/', label: 'root', readOnly: false, id: '2' }]);
      await poll();
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
      expect(readCard).toHaveBeenLastCalledWith('/card', expect.any(Number));
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a folder source on a card put back anew, and no failed read keeps old targets', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const drives = vi.fn(async () => [
        { path: 'F:\\', label: 'LUMIX', readOnly: false, id: 'MOCK0001' },
      ]);
      Object.assign(window.api, { listDrives: drives });
      let size = 1;
      readCard.mockImplementation(async () => onDrive(size));
      selectFolder.mockResolvedValueOnce('F:\\DCIM');
      const view = render(createElement(ImportView, { open: true, onClose, onOpenFolder }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      await addFolder(view);
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      await toNewEvent(view, 0, 'Gig');

      // Pulled: the folder is read again at once, with no card behind it.
      readCard.mockResolvedValueOnce({ root: 'F:\\DCIM', files: [], skipped: [], error: 'weg' });
      drives.mockResolvedValue([]);
      await poll();
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));

      // Another card, its files at the same paths but not the same files: read anew by itself,
      // and no target of the first card survives the failed read in between.
      size = 2;
      drives.mockResolvedValue([{ path: 'F:\\', label: 'LUMIX', readOnly: false, id: 'MOCK0002' }]);
      await poll();
      await waitFor(() => expect(readCard).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(sessions(view)).toHaveLength(3));
      expect(view.getByTestId('import-unassigned').textContent).toBe('3 Sessions ohne Ziel');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads every source, the target and the share anew, keeping what is unchanged', async () => {
    const listShare = vi.fn(async (root: string) => ({ root, events: [] }));
    const listDrives = vi.fn(async () => []);
    Object.assign(window.api, {
      listShare,
      listDrives,
      getSession: vi.fn(async () => ({
        importRoot: ROOT,
        importShareRoot: 'G:\\Share',
        importGapMinutes: 90,
      })),
    });
    // An event of the first night: shown, so its totals are counted.
    events = [existing('2026-10-31 - Party', 100 * H, 101 * H)];
    const view = await openAndRead();
    // The take: the first night stays without a target, and the event of it is proposed.
    await toNewEvent(view, 1, 'Gig');
    await waitFor(() => expect(eventTotals).toHaveBeenCalled());
    const listEvents = window.api.listEvents as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(listShare).toHaveBeenCalledTimes(1));
    const before = {
      drives: listDrives.mock.calls.length,
      events: listEvents.mock.calls.length,
      totals: eventTotals.mock.calls.length,
    };

    let finish: (r: CardReadResult) => void = () => undefined;
    readCard.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const button = view.getByTestId('import-reread');
    fireEvent.click(button);
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    // While it reads, neither a second re-read nor a check.
    expect(button).toHaveProperty('disabled', true);
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
    await act(async () => finish(card));
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    // The same files keep their targets.
    expect(view.getByTestId('import-draft-name')).toHaveProperty('value', 'Gig');
    expect(view.getByTestId('import-unassigned').textContent).toBe('2 Sessions ohne Ziel');
    expect(listDrives.mock.calls.length).toBeGreaterThan(before.drives);
    expect(listEvents.mock.calls.length).toBeGreaterThan(before.events);
    await waitFor(() => expect(eventTotals.mock.calls.length).toBeGreaterThan(before.totals));
    await waitFor(() => expect(listShare).toHaveBeenCalledTimes(2));
  });

  it('takes the run report with it, never the offer to delete the originals', async () => {
    const view = await planned();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    expect(view.getByTestId('import-report')).toBeTruthy();
    const button = view.getByTestId('import-reread');
    expect(button.getAttribute('title')).toContain('bleibt angeboten');
    // While the delete is offered it asks first: one click reads nothing.
    fireEvent.click(button);
    expect(button.textContent).toBe('Neu einlesen? Nochmal klicken');
    // A double-click is not the answer.
    fireEvent.click(button);
    expect(view.getByTestId('import-report')).toBeTruthy();
    expect(readCard).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, MIN_CONFIRM_MS + 10));
    await act(async () => fireEvent.click(button));
    await waitFor(() => expect(readCard).toHaveBeenCalledTimes(2));
    expect(button.textContent).toBe('Neu einlesen');
    expect(view.queryByTestId('import-report')).toBeNull();
    expect(view.getByTestId('import-delete')).toBeTruthy();
    // Main still holds the run: the delete goes by its id.
    fireEvent.click(view.getByTestId('import-delete'));
    await new Promise((r) => setTimeout(r, MIN_CONFIRM_MS + 10));
    await act(async () => fireEvent.click(view.getByTestId('import-delete')));
    expect(deleteImported).toHaveBeenCalledWith(7);
  });
});

describe('ImportView: renaming an event folder of the target or the share (Task-19)', () => {
  const SHARE = 'G:\\Meine Ablage\\Aufnahmen';
  const shared = (name: string): ShareListing['events'][number] => ({
    path: `${SHARE}\\${name}`,
    name,
    date: name.slice(0, 10),
    event: name.slice(13),
  });
  let share: ShareListing['events'];
  let listShare: ReturnType<typeof vi.fn>;
  let renameEventFolder: ReturnType<typeof vi.fn>;
  let onFolderRenamed: ReturnType<typeof vi.fn<(from: string, to: string) => void>>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    share = [shared('2026-10-31 - Gig'), shared('2026-11-13 - test')];
    listShare = vi.fn(async (root: string) => ({ root, events: [...share] }));
    // Main renames on disk: the next listing of either column holds the new name.
    renameEventFolder = vi.fn(async (column: string, folder: string, name: string) => {
      const base = column === 'share' ? SHARE : ROOT;
      const to = `${base}\\${name}`;
      if (column === 'share') {
        share = share.map((s) => (s.path === folder ? shared(name) : s));
      } else {
        events = events.map((e) => (e.path === folder ? existing(name, e.first, e.last) : e));
      }
      return { ok: true, path: to };
    });
    onFolderRenamed = vi.fn<(from: string, to: string) => void>();
    Object.assign(window.api, {
      listShare,
      renameEventFolder,
      getSession: vi.fn(async () => ({
        importRoot: ROOT,
        importShareRoot: SHARE,
        importGapMinutes: 90,
      })),
    });
    events = [
      existing('2026-10-31 - Gig', 100 * H, 101 * H),
      existing('2026-11-13 - Test', 398 * H, 399 * H + 1800),
    ];
  });
  afterEach(() => vi.unstubAllGlobals());

  async function read(): Promise<View> {
    const view = render(
      createElement(ImportView, { open: true, onClose, onOpenFolder, onFolderRenamed }),
    );
    await addFolder(view);
    await waitFor(() => expect(view.getAllByTestId('import-session').length).toBeGreaterThan(0));
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(1));
    return view;
  }

  const pencil = (box: HTMLElement): HTMLButtonElement =>
    box.querySelector('[data-testid="import-rename"]')!;
  const field = (view: View): HTMLInputElement =>
    view.getByTestId('import-rename-field') as HTMLInputElement;
  const hintOf = (el: HTMLElement): string => el.querySelector('.flex-wrap')?.textContent ?? '';
  /** The box of `name` in the target column, or in the share's. */
  const boxIn =
    (testId: string) =>
    (view: View, name: string): HTMLElement => {
      const box = view.getAllByTestId(testId).find((b) => b.getAttribute('aria-label') === name);
      if (!box) throw new Error(`no box ${name}`);
      return box;
    };
  const tgt = boxIn('import-event');
  const shr = boxIn('import-share-event');

  /** Press ✎ on `box`, type `name`, press Enter. */
  async function rename(view: View, box: HTMLElement, name: string): Promise<void> {
    fireEvent.click(pencil(box));
    fireEvent.change(field(view), { target: { value: name } });
    await act(async () => fireEvent.keyDown(field(view), { key: 'Enter' }));
  }

  it('renames a share folder to the target’s name: both boxes then match', async () => {
    const view = await read();
    const test = tgt(view, '2026-11-13 - Test');
    expect(hintOf(test)).toContain('noch nicht im Share');
    fireEvent.click(view.getByTestId('import-share-more'));
    const box = shr(view, '2026-11-13 - test');
    fireEvent.click(pencil(box));
    // The field holds the whole folder name, date included.
    expect(field(view).value).toBe('2026-11-13 - test');
    fireEvent.change(field(view), { target: { value: '2026-11-13 - Test' } });
    await act(async () => fireEvent.keyDown(field(view), { key: 'Enter' }));

    // A change of case alone is a real rename.
    expect(renameEventFolder).toHaveBeenCalledWith(
      'share',
      `${SHARE}\\2026-11-13 - test`,
      '2026-11-13 - Test',
    );
    await waitFor(() => expect(view.getAllByTestId('import-share-event')).toHaveLength(2));
    expect(hintOf(tgt(view, '2026-11-13 - Test'))).toContain('im Share');
    expect(hintOf(tgt(view, '2026-11-13 - Test'))).not.toContain('noch nicht');
    expect(view.queryByTestId('import-rename-field')).toBeNull();
    // The column is read again behind the new name.
    expect(listShare).toHaveBeenCalledTimes(2);
    expect(onFolderRenamed).toHaveBeenCalledWith(
      `${SHARE}\\2026-11-13 - test`,
      `${SHARE}\\2026-11-13 - Test`,
    );
  });

  it('refuses a name without the date or of another folder, and Esc keeps the old name', async () => {
    const view = await read();
    const gig = tgt(view, '2026-10-31 - Gig');
    await rename(view, gig, 'Blacklist');
    expect(view.getByTestId('import-rename-problem').textContent).toBe(
      'muss „JJJJ-MM-TT - Event“ lauten',
    );
    fireEvent.change(field(view), { target: { value: '2026-11-13 - test' } });
    expect(view.queryByTestId('import-rename-problem')).toBeNull();
    await act(async () => fireEvent.keyDown(field(view), { key: 'Enter' }));
    // Case aside, as on NTFS: folders are never merged.
    expect(view.getByTestId('import-rename-problem').textContent).toBe(
      'Gibt es schon: 2026-11-13 - Test',
    );
    fireEvent.change(field(view), { target: { value: '2026-10-31 - Gig.' } });
    await act(async () => fireEvent.keyDown(field(view), { key: 'Enter' }));
    expect(view.getByTestId('import-rename-problem').textContent).toContain('Punkt');

    fireEvent.keyDown(field(view), { key: 'Escape' });
    expect(view.queryByTestId('import-rename-field')).toBeNull();
    expect(tgt(view, '2026-10-31 - Gig').textContent).toContain('2026-10-31 - Gig');
    expect(onClose).not.toHaveBeenCalled();
    expect(renameEventFolder).not.toHaveBeenCalled();

    // Leaving the field cancels too.
    fireEvent.click(pencil(tgt(view, '2026-10-31 - Gig')));
    fireEvent.change(field(view), { target: { value: '2026-10-31 - Anders' } });
    fireEvent.blur(field(view));
    expect(view.queryByTestId('import-rename-field')).toBeNull();
    expect(renameEventFolder).not.toHaveBeenCalled();
  });

  it('keeps the sessions assigned to a renamed target event, and plans into its new name', async () => {
    const view = await read();
    pick(view, 0, '2026-10-31 - Gig');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(EVENT);
    await waitFor(() => expect(tgt(view, '2026-10-31 - Gig').textContent).toContain('13Fotos'));

    await rename(view, tgt(view, '2026-10-31 - Gig'), '2026-10-31 - Blacklist');
    const renamed = `${ROOT}\\2026-10-31 - Blacklist`;
    expect(renameEventFolder).toHaveBeenCalledWith('target', EVENT, '2026-10-31 - Blacklist');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    expect(planImport.mock.calls[1]![0].eventFolder).toBe(renamed);
    const box = tgt(view, '2026-10-31 - Blacklist');
    // Still the session's target: numbered, its photo arriving, and no longer in the share.
    expect(box.querySelector('[data-row="Photo"]')?.textContent).toContain('+1');
    expect(hintOf(box)).toContain('noch nicht im Share');
    expect(view.getAllByTestId('import-port')[0]!.getAttribute('data-assigned')).toBe('true');
    // Its totals follow it, the arriving photo added: nothing to count anew.
    expect(box.textContent).toContain('13Fotos');
    expect(eventTotals).not.toHaveBeenCalledWith([renamed]);

    await checkable(view);
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    const request = checkImport.mock.calls[0]![0] as ImportRunRequest;
    expect(request.events.map((e) => e.eventFolder)).toEqual([renamed]);
    expect(onFolderRenamed).toHaveBeenCalledWith(EVENT, renamed);
  });

  it('takes a draft that joined the renamed event along, and plans no folder under the old name', async () => {
    const view = await read();
    // A new event named Gig within the gap of the night: it joins the existing folder (Task-9).
    await toNewEvent(view, 0, 'Gig');
    await waitFor(() => expect(planImport).toHaveBeenCalled());
    expect(planImport.mock.calls.at(-1)![0].eventFolder).toBe(EVENT);

    await rename(view, tgt(view, '2026-10-31 - Gig'), '2026-10-31 - Blacklist');
    const renamed = `${ROOT}\\2026-10-31 - Blacklist`;
    await waitFor(() => expect(planImport.mock.calls.at(-1)![0].eventFolder).toBe(renamed));
    await checkable(view);
    expect(view.queryByTestId('import-draft')).toBeNull();
    await act(async () => fireEvent.click(view.getByTestId('import-check')));
    const request = checkImport.mock.calls[0]![0] as ImportRunRequest;
    expect(request.events.map((e) => e.eventFolder)).toEqual([renamed]);
  });

  it('plans again after a rename: a cached plan of a path holds what was there before', async () => {
    const view = await read();
    pick(view, 0, '2026-10-31 - Gig');
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    await rename(view, tgt(view, '2026-11-13 - Test'), '2026-11-13 - Neu');
    // Not this folder's own plan that changed: the target state did, so every folder plans anew.
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(2));
    expect(planImport.mock.calls[1]![0].eventFolder).toBe(EVENT);
  });

  it('renames nothing while a check runs or the copies in it wait for their delete', async () => {
    const view = await read();
    pick(view, 0, '2026-10-31 - Gig');
    await checkable(view);
    let pass: (r: ImportCheckResult) => void = () => undefined;
    checkImport.mockImplementationOnce(() => new Promise((resolve) => (pass = resolve)));
    fireEvent.click(view.getByTestId('import-check'));
    await waitFor(() => expect(pencil(tgt(view, '2026-11-13 - Test')).disabled).toBe(true));
    expect(pencil(tgt(view, '2026-11-13 - Test')).title).toBe(
      'Umbenennen nicht möglich: Prüfen oder Kopieren läuft',
    );
    await act(async () => pass(passed));

    await act(async () => fireEvent.click(view.getByTestId('import-copy')));
    const gig = pencil(tgt(view, '2026-10-31 - Gig'));
    expect(gig.disabled).toBe(true);
    expect(gig.title).toContain('Originale löschen');
    // Another folder, and the share, can be renamed meanwhile.
    expect(pencil(tgt(view, '2026-11-13 - Test')).disabled).toBe(false);
    expect(pencil(view.getAllByTestId('import-share-event')[0]!).disabled).toBe(false);
  });

  it('starts no second rename and no check while main renames', async () => {
    const view = await read();
    pick(view, 0, '2026-10-31 - Gig');
    await checkable(view);
    let finish: (r: unknown) => void = () => undefined;
    renameEventFolder.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await rename(view, tgt(view, '2026-11-13 - Test'), '2026-11-13 - Neu');
    expect(pencil(tgt(view, '2026-10-31 - Gig')).disabled).toBe(true);
    expect(view.getByTestId('import-check')).toHaveProperty('disabled', true);
    // Escape and leaving the field wait for main.
    fireEvent.keyDown(field(view), { key: 'Escape' });
    fireEvent.blur(field(view));
    expect(field(view)).toBeTruthy();
    await act(async () => finish({ ok: true, path: `${ROOT}\\2026-11-13 - Neu` }));
    await checkable(view);
    expect(pencil(tgt(view, '2026-10-31 - Gig')).disabled).toBe(false);
  });

  it('shows a refusal of main and keeps the old name', async () => {
    const view = await read();
    renameEventFolder.mockResolvedValueOnce({
      ok: false,
      error: 'in einem anderen Programm geöffnet oder schreibgeschützt (EBUSY)',
    });
    await rename(view, tgt(view, '2026-11-13 - Test'), '2026-11-13 - Neu');
    expect(view.getByTestId('import-status').textContent).toBe(
      'Umbenennen nicht möglich: in einem anderen Programm geöffnet oder schreibgeschützt (EBUSY)',
    );
    expect(tgt(view, '2026-11-13 - Test')).toBeTruthy();
    expect(view.queryByTestId('import-rename-field')).toBeNull();
    expect(onFolderRenamed).not.toHaveBeenCalled();
    // A rename that works afterwards takes the message away.
    await rename(view, tgt(view, '2026-11-13 - Test'), '2026-11-13 - Neu');
    await waitFor(() => expect(view.queryByTestId('import-status')).toBeNull());
    expect(tgt(view, '2026-11-13 - Neu')).toBeTruthy();
  });

  it('has no rename on a draft, on Löschen, a source or a session', async () => {
    const view = await read();
    await toNewEvent(view, 0, 'Neu');
    for (const id of ['import-draft', 'import-delete-target', 'import-source']) {
      expect(view.getByTestId(id).querySelector('[data-testid="import-rename"]'), id).toBeNull();
    }
    for (const s of sessions(view)) {
      expect(s.querySelector('[data-testid="import-rename"]')).toBeNull();
    }
  });
});
