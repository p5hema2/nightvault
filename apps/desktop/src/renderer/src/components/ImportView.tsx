import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardFile,
  CardReadProgress,
  CardReadResult,
  ImportDestination,
  ImportDrive,
  ImportPlanEntry,
  ImportStatus,
} from '@photo-culler/types';
import {
  DEFAULT_SESSION_GAP_MINUTES,
  MAX_SESSION_GAP_MINUTES,
  MIN_SESSION_GAP_MINUTES,
  PLANNED_DESTINATIONS,
  buildSessions,
  clampGapMinutes,
  destinationFolder,
  eventFolderPath,
  eventNameProblem,
} from '@photo-culler/image-utils/import';

/**
 * The import view: pick a drive or a folder, read it file by file, tick sessions, name the event,
 * and see where every file would go. **Nothing is written** — copying is Task-3.
 *
 * Its state is its own and never touches `usePhotoStore`: the culling view's store is keyed by the
 * open folder, and an import reads a card that is usually not that folder at all.
 */

interface ImportViewProps {
  open: boolean;
  onClose: () => void;
}

const DESTINATIONS: readonly ImportDestination[] = ['DCIM', 'Audio', 'Video'];

/** Why a destination is only listed, while `PLANNED_DESTINATIONS` does not cover it. */
const LISTED_ONLY: Record<ImportDestination, string> = {
  DCIM: '',
  Audio: 'nur gelistet: der Audio-Import folgt',
  Video: 'nur gelistet: der Videokamera-Import folgt',
};

const STATUS_LABEL: Record<ImportStatus, string> = {
  new: 'neu',
  'already-there': 'schon da',
  'hash-suffix': 'Hash-Suffix',
  blocked: 'blockiert',
  'no-date': 'kein Datum',
};

const STATUS_CLASS: Record<ImportStatus, string> = {
  new: 'text-green-400',
  'already-there': 'text-gray-400',
  'hash-suffix': 'text-amber-400',
  blocked: 'text-red-400',
  'no-date': 'text-red-400',
};

/** Wait this long after the last change before planning: the plan reads the target folder. */
const PLAN_DEBOUNCE_MS = 300;

function baseName(p: string): string {
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return '?';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

/** `2026-10-31 21-30-00-123` -> `2026-10-31 21:30`. */
function stampLabel(stamp: string): string {
  return `${stamp.slice(0, 10)} ${stamp.slice(11, 13)}:${stamp.slice(14, 16)}`;
}

/** The end of a span: its time alone when it is on the start's day. */
function spanEnd(start: string, end: string): string {
  return start.slice(0, 10) === end.slice(0, 10) ? stampLabel(end).slice(11) : stampLabel(end);
}

function countBy(files: readonly CardFile[]): Record<ImportDestination, number> {
  const counts: Record<ImportDestination, number> = { DCIM: 0, Audio: 0, Video: 0 };
  for (const f of files) counts[f.destination] += 1;
  return counts;
}

function countsLabel(counts: Record<ImportDestination, number>): string {
  return DESTINATIONS.filter((d) => counts[d] > 0)
    .map((d) => `${d} ${counts[d]}`)
    .join(' · ');
}

export function ImportView({ open, onClose }: ImportViewProps): React.JSX.Element | null {
  const [drives, setDrives] = useState<ImportDrive[] | null>(null);
  const [card, setCard] = useState<CardReadResult | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [progress, setProgress] = useState<CardReadProgress | null>(null);
  const [gapMinutes, setGapMinutes] = useState(DEFAULT_SESSION_GAP_MINUTES);
  const [gapText, setGapText] = useState(String(DEFAULT_SESSION_GAP_MINUTES));
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [undatedTicked, setUndatedTicked] = useState(false);
  const [eventName, setEventName] = useState('');
  const [root, setRoot] = useState('');
  const [plan, setPlan] = useState<ImportPlanEntry[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);

  /** The read in flight; a report or a result of any other is stale. */
  const readIdRef = useRef(0);

  const refreshDrives = useCallback(() => {
    setDrives(null);
    void window.api.listDrives().then(setDrives);
  }, []);

  // On open: drives, settings, and the progress subscription for the reads to come.
  useEffect(() => {
    if (!open) return;
    refreshDrives();
    void window.api.getSession().then((session) => {
      setRoot(session.importRoot);
      const gap = clampGapMinutes(session.importGapMinutes);
      setGapMinutes(gap);
      setGapText(String(gap));
    });
    window.api.onReadCardProgress((p) => {
      if (p.readId === readIdRef.current) setProgress(p);
    });
    return () => window.api.removeReadCardProgressListener();
  }, [open, refreshDrives]);

  const gapRef = useRef(gapMinutes);
  gapRef.current = gapMinutes;
  const gapTextRef = useRef(gapText);
  gapTextRef.current = gapText;

  /**
   * A typed gap counts once the field is left — cutting on every keystroke would cut at 9 on the
   * way to 90 and drop the ticks. An emptied field keeps the gap it had.
   */
  const commitGap = useCallback((text: string) => {
    if (text.trim() === '') {
      setGapText(String(gapRef.current));
      return;
    }
    const gap = clampGapMinutes(Number(text));
    setGapMinutes(gap);
    setGapText(String(gap));
    void window.api.setSession({ importGapMinutes: gap });
  }, []);

  /** Escape removes the field without a blur, so a gap still being typed is committed here. */
  const close = useCallback(() => {
    if (gapTextRef.current !== String(gapRef.current)) commitGap(gapTextRef.current);
    onClose();
  }, [commitGap, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    // Capture, like the rename panel, so the grid behind never hears it.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  const read = useCallback(async (source: string) => {
    const readId = ++readIdRef.current;
    setReading(source);
    setProgress(null);
    setCard(null);
    setPlan(null);
    setTicked(new Set());
    setUndatedTicked(false);
    const result = await window.api.readCard(source, readId);
    if (readId !== readIdRef.current) return;
    setCard(result);
    setReading(null);
  }, []);

  const chooseFolder = useCallback(async () => {
    const folder = await window.api.selectFolder();
    if (folder) void read(folder);
  }, [read]);

  const chooseRoot = useCallback(async () => {
    const folder = await window.api.selectFolder();
    if (!folder) return;
    setRoot(folder);
    void window.api.setSession({ importRoot: folder });
  }, []);

  const { sessions, undated } = useMemo(
    () => buildSessions(card?.files ?? [], gapMinutes),
    [card, gapMinutes],
  );

  // A new cut renumbers the sessions, so the ticks no longer name what was ticked.
  useEffect(() => {
    setTicked(new Set());
  }, [sessions]);

  const selectedFiles = useMemo(() => {
    const files = sessions.filter((s) => ticked.has(s.index)).flatMap((s) => s.files);
    return undatedTicked ? [...files, ...undated] : files;
  }, [sessions, ticked, undated, undatedTicked]);

  /** The date of the earliest ticked session: sessions are in time order. */
  const eventDate = sessions.find((s) => ticked.has(s.index))?.date ?? null;
  const nameProblem = eventName === '' ? null : eventNameProblem(eventName);
  const eventFolder =
    eventDate && eventName !== '' && !nameProblem && root.trim() !== ''
      ? eventFolderPath(root.trim(), eventDate, eventName)
      : null;

  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    if (!eventFolder || selectedFiles.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setPlanning(true);
      void window.api
        .planImport({ eventFolder, files: selectedFiles })
        .then((result) => {
          if (cancelled) return;
          setPlan(result.entries);
          setPlanError(result.error ?? null);
        })
        .finally(() => {
          if (!cancelled) setPlanning(false);
        });
    }, PLAN_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setPlanning(false);
    };
  }, [eventFolder, selectedFiles]);

  const selectedCounts = useMemo(() => countBy(selectedFiles), [selectedFiles]);
  const listedOnly = useMemo(
    () => selectedFiles.filter((f) => !PLANNED_DESTINATIONS.has(f.destination)),
    [selectedFiles],
  );
  const statusCounts = useMemo(() => {
    const counts = new Map<ImportStatus, number>();
    for (const e of plan ?? []) counts.set(e.status, (counts.get(e.status) ?? 0) + 1);
    return counts;
  }, [plan]);

  if (!open) return null;

  const toggle = (index: number): void =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-gray-900 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Import"
      data-testid="import-view"
    >
      <header className="flex items-center gap-3 px-4 py-2 bg-gray-800 border-b border-gray-700">
        <h2 className="text-sm font-semibold">Import</h2>
        <span className="text-xs text-gray-500">
          Karte einlesen, Sessions wählen, Ziel prüfen — es wird nichts geschrieben
        </span>
        <button
          type="button"
          onClick={close}
          className="ml-auto px-2 py-1 text-xs text-gray-400 hover:text-white hover:bg-gray-700 rounded"
          data-testid="import-close"
        >
          Schließen
        </button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-[300px_minmax(0,1fr)_minmax(0,1.2fr)]">
        {/* ------------------------------------------------------------- source */}
        <section className="border-r border-gray-700 p-3 overflow-y-auto text-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-gray-400 uppercase tracking-wider text-[10px]">Laufwerke</h3>
            <button
              type="button"
              onClick={refreshDrives}
              className="text-gray-500 hover:text-white"
              title="Laufwerke neu einlesen"
            >
              &#x21BB;
            </button>
          </div>
          {drives === null ? (
            <p className="text-gray-500">suche…</p>
          ) : drives.length === 0 ? (
            <p className="text-gray-500">keine Laufwerke gefunden</p>
          ) : (
            <ul className="space-y-1" data-testid="import-drives">
              {drives.map((d) => (
                <li key={d.path}>
                  <button
                    type="button"
                    onClick={() => void read(d.path)}
                    disabled={reading !== null}
                    className="w-full text-left px-2 py-1.5 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50"
                  >
                    <span className="font-mono">{d.path}</span>
                    {d.hasDcim && <Chip>DCIM</Chip>}
                    {d.hasSound && <Chip>SOUND</Chip>}
                    <span className="block text-gray-500">
                      {formatBytes(d.freeBytes)} frei von {formatBytes(d.totalBytes)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => void chooseFolder()}
            disabled={reading !== null}
            className="w-full px-2 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 font-medium"
            data-testid="import-choose-folder"
          >
            Ordner wählen…
          </button>

          {reading !== null && (
            <div data-testid="import-progress">
              <p className="text-gray-400 break-all">{reading}</p>
              <p className="text-gray-500">
                {progress?.phase === 'tags'
                  ? `lese Tags: ${progress.done} von ${progress.total}`
                  : `durchsuche: ${progress?.done ?? 0} Dateien`}
              </p>
              {progress?.phase === 'tags' && progress.total > 0 && (
                <div className="h-1 bg-gray-700 rounded mt-1">
                  <div
                    className="h-1 bg-blue-500 rounded"
                    style={{ width: `${(100 * progress.done) / progress.total}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {card && (
            <div className="space-y-1" data-testid="import-card">
              <p className="text-gray-300 break-all font-mono">{card.root}</p>
              {card.error ? (
                <p className="text-red-400">{card.error}</p>
              ) : (
                <>
                  {card.warning && (
                    <p className="text-amber-400" data-testid="import-warning">
                      {card.warning}
                    </p>
                  )}
                  <p>
                    {card.files.length} Mediendateien
                    {card.files.length > 0 && <> · {countsLabel(countBy(card.files))}</>}
                  </p>
                  {card.skipped.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-gray-400">
                        {card.skipped.length} nicht importiert
                      </summary>
                      <ul className="mt-1 space-y-0.5" data-testid="import-skipped">
                        {card.skipped.map((s) => (
                          <li key={s.path} className="text-gray-500">
                            <span className="font-mono text-gray-400">{baseName(s.path)}</span>:{' '}
                            {s.reason}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </div>
          )}
        </section>

        {/* ----------------------------------------------------------- sessions */}
        <section className="border-r border-gray-700 flex flex-col min-h-0">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-700 text-xs">
            <h3 className="text-gray-400 uppercase tracking-wider text-[10px]">Sessions</h3>
            <label className="ml-auto flex items-center gap-1 text-gray-400">
              Lücke
              <input
                type="number"
                min={MIN_SESSION_GAP_MINUTES}
                max={MAX_SESSION_GAP_MINUTES}
                value={gapText}
                onChange={(e) => setGapText(e.target.value)}
                onBlur={(e) => commitGap(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitGap(e.currentTarget.value);
                }}
                className="w-16 px-1 py-0.5 bg-gray-800 border border-gray-600 rounded text-right"
                data-testid="import-gap"
              />
              min
            </label>
          </div>
          <ul
            className="flex-1 overflow-y-auto p-2 space-y-1 text-xs"
            data-testid="import-sessions"
          >
            {sessions.map((s) => (
              <li key={s.index}>
                <label className="flex items-start gap-2 px-2 py-1.5 rounded bg-gray-800 hover:bg-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ticked.has(s.index)}
                    onChange={() => toggle(s.index)}
                    className="mt-0.5"
                    data-testid={`import-session-${s.index}`}
                  />
                  <span className="flex-1">
                    <span className="font-mono">
                      {stampLabel(s.start)} → {spanEnd(s.start, s.end)}
                    </span>
                    <span className="ml-2 text-gray-300" data-testid="import-session-count">
                      {s.files.length} Dateien
                    </span>
                    {s.small && <Chip>klein</Chip>}
                    {s.isolated && <Chip>isoliert</Chip>}
                    <span className="block text-gray-500">{countsLabel(countBy(s.files))}</span>
                  </span>
                </label>
              </li>
            ))}
            {undated.length > 0 && (
              <li>
                <label className="flex items-start gap-2 px-2 py-1.5 rounded bg-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={undatedTicked}
                    onChange={() => setUndatedTicked((v) => !v)}
                    className="mt-0.5"
                  />
                  <span>
                    ohne Datum <span className="text-gray-300">{undated.length} Dateien</span>
                  </span>
                </label>
              </li>
            )}
            {card && !card.error && sessions.length === 0 && undated.length === 0 && (
              <li className="text-gray-500 px-2">keine Mediendateien</li>
            )}
          </ul>
        </section>

        {/* ------------------------------------------------------- target, plan */}
        <section className="flex flex-col min-h-0 text-xs">
          <div className="p-3 space-y-2 border-b border-gray-700">
            <label className="block">
              <span className="text-gray-400">Eventname</span>
              <input
                type="text"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="z. B. Überschall"
                className="mt-0.5 w-full px-2 py-1 bg-gray-800 border border-gray-600 rounded"
                data-testid="import-event-name"
              />
              {nameProblem && (
                <span className="text-red-400" data-testid="import-event-problem">
                  {nameProblem}
                </span>
              )}
            </label>
            <label className="block">
              <span className="text-gray-400">Zielwurzel</span>
              <span className="flex gap-1 mt-0.5">
                <input
                  type="text"
                  value={root}
                  onChange={(e) => {
                    // Saved as typed: Escape closes the view without a blur.
                    setRoot(e.target.value);
                    void window.api.setSession({ importRoot: e.target.value.trim() });
                  }}
                  className="flex-1 px-2 py-1 bg-gray-800 border border-gray-600 rounded font-mono"
                  data-testid="import-root"
                />
                <button
                  type="button"
                  onClick={() => void chooseRoot()}
                  className="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600"
                >
                  Wählen…
                </button>
              </span>
            </label>
            <div data-testid="import-target">
              {eventFolder ? (
                <ul className="font-mono space-y-0.5">
                  {DESTINATIONS.map((d) => (
                    <li key={d} className={selectedCounts[d] > 0 ? '' : 'text-gray-600'}>
                      {destinationFolder(eventFolder, d)}
                      <span className="ml-2 font-sans text-gray-400">
                        {selectedCounts[d]} Dateien
                        {selectedCounts[d] > 0 && LISTED_ONLY[d] && ` · ${LISTED_ONLY[d]}`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-gray-500">
                  {eventDate === null
                    ? 'Sessions ankreuzen: das Datum kommt von der frühesten'
                    : 'Eventnamen eingeben'}
                </p>
              )}
            </div>
          </div>

          <div className="px-3 py-2 border-b border-gray-700 flex items-center gap-3">
            <h3 className="text-gray-400 uppercase tracking-wider text-[10px]">Plan</h3>
            {planning && <span className="text-gray-500">plane…</span>}
            {[...statusCounts].map(([status, n]) => (
              <span key={status} className={STATUS_CLASS[status]}>
                {n} {STATUS_LABEL[status]}
              </span>
            ))}
            {listedOnly.length > 0 && (
              <span className="text-gray-500">{listedOnly.length} gelistet</span>
            )}
            <span className="ml-auto text-gray-500">nichts wird geschrieben</span>
          </div>
          {planError && <p className="px-3 py-1 text-red-400">{planError}</p>}
          <div className="flex-1 overflow-y-auto px-3 py-1" data-testid="import-plan">
            <table className="w-full">
              <tbody>
                {(plan ?? []).map((e) => (
                  <tr key={e.src} className="[content-visibility:auto]">
                    <td className="font-mono text-gray-400 pr-2 whitespace-nowrap">
                      {e.companionOf ? '↳ ' : ''}
                      {e.srcName}
                    </td>
                    <td className="text-gray-600 pr-2">→</td>
                    <td className="font-mono pr-2 break-all">
                      {e.targetName}
                      {e.reason && <span className="block text-gray-500">{e.reason}</span>}
                    </td>
                    <td className={`whitespace-nowrap ${STATUS_CLASS[e.status]}`}>
                      {STATUS_LABEL[e.status]}
                    </td>
                  </tr>
                ))}
                {eventFolder &&
                  listedOnly.map((f) => (
                    <tr key={f.path} className="[content-visibility:auto] text-gray-500">
                      <td className="font-mono pr-2 whitespace-nowrap">{f.name}</td>
                      <td className="pr-2">→</td>
                      <td className="font-mono pr-2 break-all">{f.destination}/</td>
                      <td className="whitespace-nowrap">{LISTED_ONLY[f.destination]}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="ml-1.5 px-1 py-px rounded bg-gray-700 text-gray-300 text-[10px]">
      {children}
    </span>
  );
}
