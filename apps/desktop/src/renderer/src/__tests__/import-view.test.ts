import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { CardFile, CardReadResult, ImportPlanRequest } from '@photo-culler/types';
import { ImportView } from '../components/ImportView';

/**
 * The import view's path, against a stubbed main process: read a card, tick a session, name the
 * event, see the target and the plan. Asserts what the UAT asks to see, and that nothing but
 * reads and plans is ever called.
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
    device: null,
    tags: {},
    stamp,
    tag: 'SubSecDateTimeOriginal',
    epoch,
    ms: 0,
  };
}

const H = 3600;
const card: CardReadResult = {
  root: '/card',
  files: [
    file('P1.JPG', '2026-10-31 21-30-00-000', 'DCIM', 100 * H),
    file('P2.MP4', '2026-11-01 00-09-00-000', 'DCIM', 100 * H + 2340),
    file('A_MIX.wav', '2026-11-14 20-45-02-952', 'Audio', 400 * H),
  ],
  skipped: [{ path: '/card/SOUND/A.bin', reason: 'kein Foto, Video oder Audio' }],
};

let planImport: ReturnType<typeof vi.fn>;

beforeEach(() => {
  planImport = vi.fn(async (request: ImportPlanRequest) => ({
    entries: request.files
      .filter((f) => f.destination === 'DCIM')
      .map((f) => ({
        src: f.path,
        srcName: f.name,
        targetFolder: `${request.eventFolder}\\DCIM`,
        targetName: `${f.stamp}.jpg`,
        targetPath: `${request.eventFolder}\\DCIM\\${f.stamp}.jpg`,
        status: 'new' as const,
      })),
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
      selectFolder: vi.fn(async () => '/card'),
      planImport,
    },
  });
});

afterEach(() => cleanup());

async function openAndRead() {
  const view = render(createElement(ImportView, { open: true, onClose: () => undefined }));
  await waitFor(() => expect(view.getByTestId('import-drives').textContent).toContain('F:\\'));
  await act(async () => {
    fireEvent.click(view.getByTestId('import-choose-folder'));
  });
  await waitFor(() => view.getByTestId('import-card'));
  return view;
}

describe('ImportView', () => {
  it('shows the sessions, one across midnight, and what is not imported', async () => {
    const view = await openAndRead();
    const counts = view.getAllByTestId('import-session-count').map((el) => el.textContent);
    expect(counts).toEqual(['2 Dateien', '1 Dateien']);
    expect(view.getByTestId('import-sessions').textContent).toContain(
      '2026-10-31 21:30 → 2026-11-01 00:09',
    );
    expect(view.getByTestId('import-skipped').textContent).toContain('A.bin');
  });

  it('builds the target from the earliest ticked session and the event name, then plans', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    fireEvent.change(view.getByTestId('import-event-name'), { target: { value: 'Überschall' } });

    expect(view.getByTestId('import-target').textContent).toContain(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall\\DCIM',
    );
    await waitFor(() => expect(planImport).toHaveBeenCalledTimes(1));
    expect(planImport.mock.calls[0]![0].eventFolder).toBe(
      'D:\\Aufnahmen\\Zu Bearbeiten\\2026-10-31 - Überschall',
    );
    await waitFor(() =>
      expect(view.getByTestId('import-plan').textContent).toContain('2026-10-31 21-30-00-000.jpg'),
    );
  });

  it('lists the audio of a ticked session under Audio without planning it', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-2'));
    fireEvent.change(view.getByTestId('import-event-name'), { target: { value: 'Gig' } });
    await waitFor(() => expect(view.getByTestId('import-plan').textContent).toContain('A_MIX.wav'));
    expect(view.getByTestId('import-plan').textContent).toContain('der Audio-Import folgt');
    expect(view.getByTestId('import-target').textContent).toContain('2026-11-14 - Gig\\Audio');
  });

  it('refuses an event name Windows would refuse', async () => {
    const view = await openAndRead();
    fireEvent.click(view.getByTestId('import-session-1'));
    fireEvent.change(view.getByTestId('import-event-name'), { target: { value: 'CON' } });
    expect(view.getByTestId('import-event-problem').textContent).toContain('reserviert');
    expect(view.getByTestId('import-target').textContent).not.toContain('CON');
  });

  it('keeps the gap when its field is emptied, and saves a typed one on close', async () => {
    const onClose = vi.fn();
    const view = render(createElement(ImportView, { open: true, onClose }));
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
