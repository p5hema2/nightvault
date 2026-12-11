import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardFile,
  CardReadProgress,
  CardReadResult,
  ExistingEvent,
  ImportDestination,
  ImportCheckResult,
  ImportCopyStatus,
  ImportDeleteResult,
  ImportDrive,
  ImportPlanEntry,
  ImportProgress,
  ImportRunEvent,
  ImportRunResult,
  ImportStatus,
} from '@photo-culler/types';
import {
  DEFAULT_SESSION_GAP_MINUTES,
  MAX_SESSION_GAP_MINUTES,
  MIN_SESSION_GAP_MINUTES,
  DESTINATIONS,
  buildSessions,
  clampGapMinutes,
  eventGroups,
  eventNameProblem,
  proposeEvent,
  suggestEventNames,
  type CardSession,
  type EventGroup,
} from '@photo-culler/image-utils/import';

/**
 * The import view: pick a drive or a folder, read it file by file, tick sessions and name each
 * one's event, see where every file would go, check the targets and copy — every event folder of
 * the card in one run. The copy is the main process's: it re-runs the check, never overwrites, and
 * verifies every file by MD5. The card changes only by the report's *Delete originals*, two
 * clicks, and only by what that copy verified.
 *
 * Its state is its own and never touches `usePhotoStore`: the culling view's store is keyed by the
 * open folder, and an import reads a card that is usually not that folder at all.
 */

interface ImportViewProps {
  open: boolean;
  onClose: () => void;
  /** Open a folder in the culling view; the import view is closed by it. */
  onOpenFolder: (folder: string) => void;
}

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

const NO_EVENTS: { root: string; events: ExistingEvent[] } = { root: '', events: [] };

/**
 * A session's name is kept by its first file, not by its number: a new gap renumbers the sessions,
 * and a name should stay with the photos it was typed for.
 */
const sessionKey = (session: CardSession): string => session.files[0]!.path;

/** An event folder of the run, with the files it is planned for. */
interface RunGroup extends EventGroup {
  files: CardFile[];
}

/** What a group's plan depends on: its folder and its files. */
const groupKey = (g: RunGroup): string => [g.folder, ...g.files.map((f) => f.path)].join('\u0000');

/** Wait this long after the last change before planning: the plan reads the target folder. */
const PLAN_DEBOUNCE_MS = 300;

function baseName(p: string): string {
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
}

/** An armed *Delete originals* falls back to its first state after this long. */
export const DISARM_MS = 6000;

/**
 * A second click sooner than this after arming is ignored: the two halves of a double-click are
 * not two decisions. A held Enter is stopped at its repeats instead (`DeleteOriginals`).
 */
export const MIN_CONFIRM_MS = 500;

/** The delete a copy left to offer: main's run id, what it verified, where from. */
interface DeleteOffer {
  runId: number;
  count: number;
  source: string;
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
  const counts: Record<ImportDestination, number> = { Photo: 0, Video: 0, Audio: 0 };
  for (const f of files) counts[f.destination] += 1;
  return counts;
}

/**
 * The device folders `files` go to, `Video/DJI Osmo Pocket 3 <serial>`, each with its number of
 * files, in the order of `DESTINATIONS` and then by name.
 */
function deviceFolders(files: readonly CardFile[]): { folder: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const f of files) {
    const folder = `${f.destination}/${f.device}`;
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  const rank = (folder: string): number =>
    DESTINATIONS.indexOf(folder.slice(0, folder.indexOf('/')) as ImportDestination);
  return [...counts]
    .map(([folder, n]) => ({ folder, n }))
    .sort((a, b) => rank(a.folder) - rank(b.folder) || a.folder.localeCompare(b.folder, 'de'));
}

/** Each device of `files` with its number of files, `Lumix S5D <serial> 120 · Zoom H6 3`. */
function devicesLabel(files: readonly CardFile[]): string {
  const counts = new Map<string, number>();
  for (const f of files) counts.set(f.device, (counts.get(f.device) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b, 'de'))
    .map(([device, n]) => `${device} ${n}`)
    .join(' · ');
}

/**
 * A target folder below its event folder, `Video/DJI Osmo Pocket 3 <serial>/`, with `/`; empty for
 * a file that stays on the card (no date, blocked), whose folder is its own.
 */
function belowEvent(folder: string, eventFolder: string): string {
  const separator = folder[eventFolder.length];
  if (!folder.startsWith(eventFolder) || (separator !== '/' && separator !== '\\')) return '';
  return `${folder.slice(eventFolder.length + 1).replaceAll('\\', '/')}/`;
}

function countsLabel(counts: Record<ImportDestination, number>): string {
  return DESTINATIONS.filter((d) => counts[d] > 0)
    .map((d) => `${d} ${counts[d]}`)
    .join(' · ');
}

export function ImportView({
  open,
  onClose,
  onOpenFolder,
}: ImportViewProps): React.JSX.Element | null {
  const [drives, setDrives] = useState<ImportDrive[] | null>(null);
  const [card, setCard] = useState<CardReadResult | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [progress, setProgress] = useState<CardReadProgress | null>(null);
  const [gapMinutes, setGapMinutes] = useState(DEFAULT_SESSION_GAP_MINUTES);
  const [gapText, setGapText] = useState(String(DEFAULT_SESSION_GAP_MINUTES));
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [undatedTicked, setUndatedTicked] = useState(false);
  /** Each session's event name, by `sessionKey`. */
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  /** The session whose name field was focused last: it alone shows the existing spellings. */
  const [activeSession, setActiveSession] = useState<string | null>(null);
  const [root, setRoot] = useState('');
  /**
   * The event folders under a root — what a second card of a night is offered — with the root they
   * were read for: a list of the root before counts for nothing under the next.
   */
  const [listed, setListed] = useState<{ root: string; events: ExistingEvent[] }>(NO_EVENTS);
  /** The plan of every event folder of the run, in the order of their earliest sessions. */
  const [plan, setPlan] = useState<ImportRunEvent[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  /** Bumped after a copy, so the plan is read again against what is now in the target. */
  const [planRevision, setPlanRevision] = useState(0);
  const [check, setCheck] = useState<ImportCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyProgress, setCopyProgress] = useState<ImportProgress | null>(null);
  const [runResult, setRunResult] = useState<ImportRunResult | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteResult, setDeleteResult] = useState<ImportDeleteResult | null>(null);
  /**
   * Its own state, not part of the run's report: that report goes with any edit of the event or
   * the ticks, and the delete must not — afterwards every file plans as already there, and those
   * are never deleted, so a lost offer could not be got back. Main still holds the run's set.
   */
  const [offer, setOffer] = useState<DeleteOffer | null>(null);
  /** Originals left the card: what was read is out of date until it is read again. */
  const [cardChanged, setCardChanged] = useState(false);
  /** A copy or a delete is running in main: the view stays open to show how it ends. */
  const busyRef = useRef(false);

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
    window.api.onImportProgress(setCopyProgress);
    // The target may have changed while the view was closed — a copy, a cull, another import.
    setPlanRevision((r) => r + 1);
    return () => {
      window.api.removeReadCardProgressListener();
      window.api.removeImportProgressListener();
    };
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
    // A copy or a delete runs on in main whatever the view does; it stays open to show how it ends.
    if (busyRef.current) return;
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
    setCardChanged(false);
    setOffer(null);
    setDeleteResult(null);
    setPlan(null);
    setTicked(new Set());
    setUndatedTicked(false);
    setNames(new Map());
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

  // The root's event folders, again after a copy (planRevision): a new one may be there now.
  useEffect(() => {
    const trimmed = root.trim();
    if (!open || trimmed === '') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void window.api.listEvents(trimmed).then((events) => {
        if (!cancelled) setListed({ root: trimmed, events });
      });
    }, PLAN_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, root, planRevision]);

  const events =
    listed.root !== '' && listed.root === root.trim() ? listed.events : NO_EVENTS.events;
  const tickedSessions = useMemo(
    () => sessions.filter((s) => ticked.has(s.index)),
    [sessions, ticked],
  );
  const nameOf = useCallback((s: CardSession): string => names.get(sessionKey(s)) ?? '', [names]);

  /**
   * The event folders of the run (Task-6's rules per session, `eventGroups`). Files without a date go
   * with the first: they are listed in its plan and never copied.
   */
  const computedGroups = useMemo((): RunGroup[] => {
    const trimmed = root.trim();
    if (trimmed === '') return [];
    return eventGroups(tickedSessions, nameOf, events, gapMinutes, trimmed).map((g, i) => ({
      ...g,
      files: [...g.sessions.flatMap((s) => s.files), ...(i === 0 && undatedTicked ? undated : [])],
    }));
  }, [root, tickedSessions, nameOf, events, gapMinutes, undated, undatedTicked]);

  /**
   * The same groups while their folders and files stay the same: a keystroke in another session's
   * name, or a new list of events after a copy that leaves them alike, must not plan again.
   */
  const groupsKey = computedGroups.map(groupKey).join('\u0001');
  const groupsRef = useRef<{ key: string; groups: RunGroup[] }>({ key: '', groups: [] });
  if (groupsRef.current.key !== groupsKey) {
    groupsRef.current = { key: groupsKey, groups: computedGroups };
  }
  const groups = groupsRef.current.groups;
  /** Which group each ticked session went to, for its row; the live groups, existing included. */
  const groupOf = useMemo(() => {
    const of = new Map<number, EventGroup>();
    for (const g of computedGroups) for (const s of g.sessions) of.set(s.index, g);
    return of;
  }, [computedGroups]);
  /** Ticked, but without a name the import can use: left out of the run. */
  const unnamed = tickedSessions.filter((s) => !groupOf.has(s.index)).length;

  const setName = useCallback((session: CardSession, name: string) => {
    setNames((prev) => new Map(prev).set(sessionKey(session), name));
  }, []);

  /**
   * Each folder's plan by `groupKey`, for the card and the target state it was made against: a
   * name typed in one session plans that folder again, not every folder of the card — each plan
   * hashes 64 kB of both sides of every file already there. A copy (`planRevision`) or another
   * read (`card`) forgets them all.
   */
  const planCacheRef = useRef<{
    card: CardReadResult | null;
    revision: number;
    plans: Map<string, ImportPlanEntry[]>;
  }>({ card: null, revision: -1, plans: new Map() });

  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    if (planCacheRef.current.card !== card || planCacheRef.current.revision !== planRevision) {
      planCacheRef.current = { card, revision: planRevision, plans: new Map() };
    }
    const cache = planCacheRef.current.plans;
    if (groups.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setPlanning(true);
      // One folder after the other: each plan reads its targets and hashes on a collision.
      void (async () => {
        const planned: ImportRunEvent[] = [];
        for (const g of groups) {
          const key = groupKey(g);
          let entries = cache.get(key);
          if (!entries) {
            const result = await window.api.planImport({ eventFolder: g.folder, files: g.files });
            if (cancelled) return;
            if (!result.entries) {
              setPlanError(result.error ?? 'Planen fehlgeschlagen');
              return;
            }
            entries = result.entries;
            cache.set(key, entries);
          }
          planned.push({ eventFolder: g.folder, entries });
        }
        if (cancelled) return;
        setPlan(planned);
      })().finally(() => {
        if (!cancelled) setPlanning(false);
      });
    }, PLAN_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setPlanning(false);
    };
  }, [groups, planRevision, card]);

  /**
   * What the user asked of the run: the root and each ticked session with its name. Not the groups,
   * which a relist after the copy can re-cut on its own — a copy stopped before a name's later
   * session plans that session into a folder of its own next, and the report is what says why.
   */
  const runInputsKey = [
    root.trim(),
    undatedTicked,
    ...tickedSessions.map((s) => `${sessionKey(s)}\u0002${nameOf(s)}`),
  ].join('\u0001');

  // A check holds for the plan it checked, and a run's report for the import asked of it.
  useEffect(() => setCheck(null), [plan]);
  useEffect(() => setRunResult(null), [runInputsKey]);

  const planRef = useRef(plan);
  planRef.current = plan;

  const runCheck = useCallback(async () => {
    if (!plan || !card) return;
    setChecking(true);
    try {
      const result = await window.api.checkImport({ source: card.root, events: plan });
      // A check holds only for the plan it checked; a newer plan waits for its own.
      if (planRef.current === plan) setCheck(result);
    } finally {
      setChecking(false);
    }
  }, [plan, card]);

  const runCopy = useCallback(async () => {
    if (!plan || !card) return;
    busyRef.current = true;
    setCopying(true);
    setCopyProgress(null);
    setRunResult(null);
    // Main forgets the last run's set as this one starts.
    setOffer(null);
    setDeleteResult(null);
    let result: ImportRunResult;
    try {
      result = await window.api.executeImport({ source: card.root, events: plan });
    } catch (err) {
      // Main reports every file itself; this is the call failing, with part of the copy maybe done.
      result = {
        results: [],
        copied: 0,
        alreadyThere: 0,
        failed: 0,
        stopped: false,
        error: `Kopieren abgebrochen: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      busyRef.current = false;
      setCopying(false);
      // Planned again either way: what was "new" may be in the target now.
      setPlanRevision((r) => r + 1);
    }
    // Shown even after a clean run, which used to open the culler at once: the report is where
    // the originals are deleted, and the culler is one click from it.
    setRunResult(result);
    if (result.runId !== undefined && result.copied > 0) {
      setOffer({ runId: result.runId, count: result.copied, source: card.root });
    }
  }, [plan, card]);

  const runDelete = useCallback(async (runId: number) => {
    busyRef.current = true;
    setDeleting(true);
    let result: ImportDeleteResult;
    // A call that failed part-way may have deleted some, so it counts as a change of the card.
    let changed = true;
    try {
      result = await window.api.deleteImported(runId);
      changed = result.deleted > 0;
    } catch (err) {
      result = {
        deleted: 0,
        kept: 0,
        failed: [],
        error: `Löschen abgebrochen: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      busyRef.current = false;
      setDeleting(false);
    }
    // Main took the set: offered once, whatever came of it.
    setOffer(null);
    if (changed) setCardChanged(true);
    setDeleteResult(result);
  }, []);

  const statusCounts = useMemo(() => {
    const counts = new Map<ImportStatus, number>();
    for (const e of (plan ?? []).flatMap((p) => p.entries)) {
      counts.set(e.status, (counts.get(e.status) ?? 0) + 1);
    }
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
          Karte einlesen, Sessions wählen, prüfen, kopieren — Originale löschen ist ein eigener
          Schritt
        </span>
        <button
          type="button"
          onClick={close}
          disabled={copying || deleting}
          className="ml-auto px-2 py-1 text-xs text-gray-400 hover:text-white hover:bg-gray-700 rounded disabled:opacity-50"
          data-testid="import-close"
        >
          Schließen
        </button>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-[300px_minmax(0,1fr)_minmax(0,1.2fr)]">
        {/* ------------------------------------------------------------- source */}
        <section
          inert={copying || deleting}
          className={`border-r border-gray-700 p-3 overflow-y-auto text-xs space-y-3 ${copying || deleting ? 'opacity-50' : ''}`}
        >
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
              {cardChanged && (
                <p className="text-amber-400" data-testid="import-card-changed">
                  Originale gelöscht — neu einlesen, um den Stand der Karte zu sehen
                </p>
              )}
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
        <section
          inert={copying || deleting}
          className={`border-r border-gray-700 flex flex-col min-h-0 ${copying || deleting ? 'opacity-50' : ''}`}
        >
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
              <SessionRow
                key={s.index}
                session={s}
                ticked={ticked.has(s.index)}
                onToggle={() => toggle(s.index)}
                name={nameOf(s)}
                onName={(name) => setName(s, name)}
                onFocus={() => setActiveSession(sessionKey(s))}
                active={activeSession === sessionKey(s)}
                group={groupOf.get(s.index) ?? null}
                events={events}
                gapMinutes={gapMinutes}
              />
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
                    <span className="block text-gray-500">
                      mit dem ersten Event-Ordner gelistet, ohne Datum nie kopiert
                    </span>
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
              <span className="text-gray-400">Zielwurzel</span>
              <span className="flex gap-1 mt-0.5">
                <input
                  type="text"
                  value={root}
                  disabled={copying || deleting}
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
                  disabled={copying || deleting}
                  className="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                >
                  Wählen…
                </button>
              </span>
            </label>
            <div data-testid="import-target" className="space-y-1.5">
              {groups.length === 0 ? (
                <p className="text-gray-500">
                  Sessions ankreuzen und benennen: gleiche Namen kommen in einen Event-Ordner
                </p>
              ) : (
                computedGroups.map((g) => (
                  <div key={g.folder} data-testid="import-target-group">
                    {g.existing && (
                      <p className="text-gray-400" data-testid="import-target-existing">
                        bestehender Ordner: es kommt nur dazu, nichts dort wird überschrieben
                      </p>
                    )}
                    <p className="font-mono">{g.folder}</p>
                    <ul className="font-mono space-y-0.5 pl-3" data-testid="import-target-devices">
                      {deviceFolders(g.files).map(({ folder, n }) => (
                        <li key={folder}>
                          {folder}/<span className="ml-2 font-sans text-gray-400">{n} Dateien</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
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
            {unnamed > 0 && (
              <span className="text-amber-400" data-testid="import-unnamed">
                {unnamed} angekreuzt ohne Eventnamen: nicht dabei
              </span>
            )}
            <span className="ml-auto flex gap-2">
              <button
                type="button"
                onClick={() => void runCheck()}
                disabled={!plan || planning || checking || copying || deleting || cardChanged}
                title={cardChanged ? 'Erst die Karte neu einlesen' : undefined}
                className="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                data-testid="import-check"
              >
                {checking ? 'prüfe…' : 'Prüfen'}
              </button>
              <button
                type="button"
                onClick={() => void runCopy()}
                disabled={!check?.ok || planning || copying || deleting || cardChanged}
                title={
                  check?.ok
                    ? undefined
                    : 'Erst prüfen: Kopieren startet nur nach bestandener Prüfung'
                }
                className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 font-medium"
                data-testid="import-copy"
              >
                Kopieren
              </button>
            </span>
          </div>
          {planError && <p className="px-3 py-1 text-red-400">{planError}</p>}
          {check && !copying && <CheckList check={check} />}
          {copying && <CopyProgress progress={copyProgress} />}
          {runResult && <RunReport result={runResult} onOpen={onOpenFolder} deleting={deleting} />}
          {(offer || deleteResult) && (
            <div
              className="px-3 py-2 border-b border-gray-700 space-y-1"
              data-testid="import-delete-panel"
            >
              {deleteResult && <DeleteReport result={deleteResult} />}
              {offer && (
                <>
                  <p className="text-gray-500">
                    Löscht nur, was dieser Lauf geprüft kopiert hat; Nicht-Ausgewähltes, nicht
                    Unterstütztes und PRIVATE/ bleiben. Vor dem Bewerten löschen: eine danach
                    geänderte Kopie hält ihr Original auf der Karte.
                  </p>
                  <DeleteOriginals
                    offer={offer}
                    deleting={deleting}
                    onDelete={() => void runDelete(offer.runId)}
                  />
                </>
              )}
            </div>
          )}
          <div className="flex-1 overflow-y-auto px-3 py-1" data-testid="import-plan">
            <table className="w-full">
              {(plan ?? []).map((p) => (
                <tbody key={p.eventFolder} data-testid="import-plan-event">
                  {plan!.length > 1 && (
                    <tr>
                      <td colSpan={5} className="pt-2 pb-0.5 font-mono text-gray-300">
                        {baseName(p.eventFolder)}
                      </td>
                    </tr>
                  )}
                  {p.entries.map((e) => (
                    <tr key={e.src} className="[content-visibility:auto]">
                      <td className="font-mono text-gray-400 pr-2 whitespace-nowrap">
                        {e.companionOf ? '↳ ' : ''}
                        {e.srcName}
                      </td>
                      <td className="text-gray-600 pr-2">→</td>
                      <td className="font-mono text-gray-400 pr-2 whitespace-nowrap">
                        {belowEvent(e.targetFolder, p.eventFolder)}
                      </td>
                      <td className="font-mono pr-2 break-all">
                        {e.targetName}
                        {e.reason && <span className="block text-gray-500">{e.reason}</span>}
                      </td>
                      <td className={`whitespace-nowrap ${STATUS_CLASS[e.status]}`}>
                        {STATUS_LABEL[e.status]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function CheckList({ check }: { check: ImportCheckResult }): React.JSX.Element {
  return (
    <div className="px-3 py-2 border-b border-gray-700" data-testid="import-checks">
      <ul className="space-y-0.5">
        {check.checks.map((c, i) => (
          <li key={`${i}-${c.name}`} className={c.ok ? 'text-gray-400' : 'text-red-400'}>
            {c.ok ? '✓' : '✗'} {c.name}
            {c.detail && <span className="text-gray-500"> — {c.detail}</span>}
          </li>
        ))}
      </ul>
      <p className={`mt-1 ${check.ok ? 'text-green-400' : 'text-red-400'}`}>
        {check.ok
          ? `${check.copyFiles} Dateien, ${formatBytes(check.copyBytes)} zu kopieren`
          : 'Kopieren ist gesperrt, bis die Prüfung besteht'}
      </p>
    </div>
  );
}

function CopyProgress({ progress }: { progress: ImportProgress | null }): React.JSX.Element {
  const share = progress && progress.totalBytes > 0 ? progress.doneBytes / progress.totalBytes : 0;
  return (
    <div className="px-3 py-2 border-b border-gray-700" data-testid="import-copy-progress">
      <p className="text-gray-300">
        {progress
          ? `kopiere ${progress.doneFiles} von ${progress.totalFiles} Dateien · ` +
            `${formatBytes(progress.doneBytes)} von ${formatBytes(progress.totalBytes)}`
          : 'prüfe das Ziel…'}
        {progress?.current && (
          <span className="ml-2 font-mono text-gray-500">{progress.current}</span>
        )}
      </p>
      <div className="h-1 bg-gray-700 rounded mt-1">
        <div className="h-1 bg-blue-500 rounded" style={{ width: `${100 * share}%` }} />
      </div>
    </div>
  );
}

/** The run's report: what it did in total, then per event folder, each one to open. */
function RunReport({
  result,
  onOpen,
  deleting,
}: {
  result: ImportRunResult;
  onOpen: (folder: string) => void;
  deleting: boolean;
}): React.JSX.Element {
  const problems = result.results.filter((r) => r.status === 'failed');
  const notReached = result.results.filter((r) => r.status === 'not-reached').length;
  const folders = [...new Set(result.results.map((r) => r.eventFolder))];
  const count = (folder: string, status: ImportCopyStatus): number =>
    result.results.filter((r) => r.eventFolder === folder && r.status === status).length;
  return (
    <div className="px-3 py-2 border-b border-gray-700 space-y-1" data-testid="import-report">
      {result.error ? (
        <p className="text-red-400">{result.error}</p>
      ) : (
        <p>
          <span className="text-green-400">{result.copied} kopiert und geprüft</span>
          <span className="text-gray-400"> · {result.alreadyThere} schon da</span>
          {result.failed > 0 && <span className="text-red-400"> · {result.failed} Fehler</span>}
          {notReached > 0 && <span className="text-gray-400"> · {notReached} nicht erreicht</span>}
        </p>
      )}
      {result.stopped && (
        <p className="text-red-400">
          abgebrochen nach zu vielen Fehlern in Folge — Karte abgezogen oder Ziel voll?
        </p>
      )}
      {folders.length > 0 && (
        <ul className="space-y-1" data-testid="import-report-events">
          {folders.map((folder) => {
            const [copied, there, failed] = (['copied', 'already-there', 'failed'] as const).map(
              (status) => count(folder, status),
            ) as [number, number, number];
            return (
              <li key={folder} className="flex items-center gap-2">
                <span className="font-mono text-gray-300">{baseName(folder)}</span>
                <span className="text-gray-400">
                  {copied} kopiert · {there} schon da
                  {failed > 0 && <span className="text-red-400"> · {failed} Fehler</span>}
                </span>
                {copied + there > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpen(folder)}
                    disabled={deleting}
                    className="ml-auto px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                    data-testid="import-open"
                  >
                    Im Culler öffnen
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {problems.length > 0 && (
        <ul className="max-h-32 overflow-y-auto space-y-0.5">
          {problems.map((r) => (
            <li key={r.src} className="text-gray-500">
              <span className="font-mono text-gray-400">{baseName(r.src)}</span>: {r.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One session: its tick, its event name — with the folder this night already has, offered, and
 * the existing spellings while its field is the one in use — and where its files go.
 */
function SessionRow({
  session,
  ticked,
  onToggle,
  name,
  onName,
  onFocus,
  active,
  group,
  events,
  gapMinutes,
}: {
  session: CardSession;
  ticked: boolean;
  onToggle: () => void;
  name: string;
  onName: (name: string) => void;
  onFocus: () => void;
  active: boolean;
  /** The event folder it goes to; null while it is not ticked or has no usable name. */
  group: EventGroup | null;
  events: readonly ExistingEvent[];
  gapMinutes: number;
}): React.JSX.Element {
  const s = session;
  const counts = countBy(s.files);
  const problem = name === '' ? null : eventNameProblem(name);
  /**
   * An event folder this night already has, from another card — unless the session goes there: a
   * folder its name merely shares a date with leaves it shown, the hint of a misnamed session.
   */
  const proposal = useMemo(() => {
    const night = proposeEvent([s], events, gapMinutes);
    return night && night.date === group?.date && night.event === group.event ? null : night;
  }, [group, s, events, gapMinutes]);
  const suggestions = useMemo(
    () => (active ? suggestEventNames(name, events) : []),
    [active, name, events],
  );
  return (
    <li className="px-2 py-1.5 rounded bg-gray-800 space-y-1">
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={ticked}
          onChange={onToggle}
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
          <span className="block text-gray-500">{countsLabel(counts)}</span>
          <span className="block text-gray-500" data-testid={`import-session-devices-${s.index}`}>
            {devicesLabel(s.files)}
          </span>
        </span>
      </label>
      <div className="pl-5 space-y-1">
        <input
          type="text"
          value={name}
          onChange={(e) => onName(e.target.value)}
          onFocus={onFocus}
          placeholder="Eventname, z. B. Überschall"
          aria-label={`Eventname der Session ${s.index}`}
          className="w-full px-2 py-0.5 bg-gray-900 border border-gray-600 rounded"
          data-testid={`import-event-name-${s.index}`}
        />
        {problem && (
          <p className="text-red-400" data-testid={`import-event-problem-${s.index}`}>
            {problem}
          </p>
        )}
        {proposal && (
          <p className="flex items-center gap-2" data-testid={`import-event-proposal-${s.index}`}>
            <span className="text-gray-400">Zur selben Zeit:</span>
            <span className="font-mono">{proposal.name}</span>
            <button
              type="button"
              onClick={() => onName(proposal.event)}
              className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700"
              data-testid={`import-event-accept-${s.index}`}
            >
              Übernehmen
            </button>
          </p>
        )}
        {suggestions.length > 0 && (
          <p className="flex flex-wrap items-center gap-1" data-testid="import-event-suggestions">
            <span className="text-gray-400">Bestehende Namen:</span>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => onName(suggestion)}
                className="px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600"
              >
                {suggestion}
              </button>
            ))}
          </p>
        )}
        {ticked && (
          <p
            className={`font-mono break-all ${group ? 'text-gray-300' : 'text-gray-500'}`}
            data-testid={`import-session-target-${s.index}`}
          >
            {group
              ? DESTINATIONS.filter((d) => counts[d] > 0)
                  .map((d) => `…/${baseName(group.folder)}/${d}`)
                  .join(' · ')
              : 'Eventnamen eingeben'}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * Two clicks, the second within `DISARM_MS` and no sooner than `MIN_CONFIRM_MS`: the delete is
 * permanent, and an armed button left standing would turn any later stray click into it. The
 * armed label names the source, because a folder can be read as well as a card.
 */
function DeleteOriginals({
  offer,
  deleting,
  onDelete,
}: {
  offer: DeleteOffer;
  deleting: boolean;
  onDelete: () => void;
}): React.JSX.Element {
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), DISARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      onClick={() => {
        if (!armed) {
          armedAt.current = Date.now();
          setArmed(true);
          return;
        }
        if (Date.now() - armedAt.current < MIN_CONFIRM_MS) return;
        setArmed(false);
        onDelete();
      }}
      // Enter clicks a button on every repeat of a held key; only a fresh press counts.
      onKeyDown={(event) => {
        if (event.repeat) event.preventDefault();
      }}
      disabled={deleting}
      className={`px-2 py-1 rounded disabled:opacity-50 ${
        armed ? 'bg-red-600 hover:bg-red-700 font-medium' : 'bg-gray-700 hover:bg-gray-600'
      }`}
      data-testid="import-delete"
    >
      {deleting
        ? 'lösche…'
        : armed
          ? `Wirklich ${offer.count} Originale endgültig aus ${offer.source} löschen? Nochmal klicken`
          : `Originale löschen (${offer.count} geprüft kopiert)`}
    </button>
  );
}

function DeleteReport({ result }: { result: ImportDeleteResult }): React.JSX.Element {
  return (
    <div className="space-y-1" data-testid="import-delete-report">
      {result.error ? (
        <p className="text-red-400">{result.error}</p>
      ) : (
        <p>
          <span className="text-green-400">{result.deleted} Originale gelöscht</span>
          <span className="text-gray-400">
            {' '}
            · {result.kept} behalten (schon da oder nicht kopiert)
          </span>
          {result.failed.length > 0 && (
            <span className="text-red-400"> · {result.failed.length} nicht gelöscht</span>
          )}
        </p>
      )}
      {result.failed.length > 0 && (
        <ul className="max-h-32 overflow-y-auto space-y-0.5">
          {result.failed.map((f) => (
            <li key={f.src} className="text-gray-500">
              <span className="font-mono text-gray-400">{baseName(f.src)}</span>: {f.reason}
            </li>
          ))}
        </ul>
      )}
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
