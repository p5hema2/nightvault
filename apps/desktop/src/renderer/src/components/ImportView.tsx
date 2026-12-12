import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CardFile,
  CardReadProgress,
  CardReadResult,
  EventColumn,
  EventTotals,
  ExistingEvent,
  ImportCheckResult,
  ImportDeleteResult,
  ImportDrive,
  ImportPlanEntry,
  ImportProgress,
  ImportRunEvent,
  ImportRunResult,
  ImportStatus,
  ShareListing,
} from '@photo-culler/types';
import {
  DEFAULT_SESSION_GAP_MINUTES,
  GAP_STEPS,
  buildSessions,
  clampGapMinutes,
  eventFolderNameProblem,
  eventNameProblem,
  folderNameKey,
  gapStepIndex,
  markKey,
  parseEventFolderName,
  proposeEvent,
  runGroups,
  sameEventName,
  splitByTarget,
  suggestEventNames,
  type CardSession,
  type RunGroup,
  type SessionPart,
  type TargetSpec,
} from '@photo-culler/image-utils/import';
import {
  EVENT_COLORS,
  KINDS,
  SOURCE_COLORS,
  addTotals,
  baseName,
  deviceLine,
  driveTitle,
  formatCount,
  formatGb,
  gapLabel,
  kindWord,
  mainType,
  noTotals,
  spanLabel,
  totalsOf,
  type Totals,
} from '../lib/import-format';
import type { EventLink, PairLink, SourceLink } from '../lib/flow-arrows';
import { DeviceLine, HintLine, Pill, Token, TypeRows } from './import/MediaBox';
import { FlowLayer } from './import/FlowLayer';
import { FolderButton } from './import/FolderButton';
import { EventNameField, RenameButton } from './import/EventRename';
import { DISARM_MS, MIN_CONFIRM_MS, RunSheet, type DeleteOffer } from './import/RunSheet';
import { SessionPreview } from './import/SessionPreview';
import { TargetPicker, type PickerEvent } from './import/TargetPicker';
import { useSessionDrag } from './import/useSessionDrag';

export { DISARM_MS, MIN_CONFIRM_MS } from './import/RunSheet';

/**
 * The import view (`docs/design/import/`): the sources on the left, the sessions formed across
 * every ticked source in the middle, the target folder's events right of them, and arrows showing
 * where the files go. The fourth column, the share folder's events (Task-17), is read only: it
 * says which events are shared yet, matched by their folder names alone. A session is dragged onto an event or onto *Neues Event*; *Prüfen* and
 * *Kopieren* run once over every assignment. The copy is the main process's: it re-runs the check,
 * never overwrites, and verifies every file by MD5. A card changes only by the report's *Originale
 * löschen*, two clicks, and only by what that copy verified and what the user marked *Löschen*
 * (Task-16): a session dropped there, or files ticked in its preview, are never copied.
 *
 * Its state is its own and never touches `usePhotoStore`: the culling view's store is keyed by the
 * open folder, and an import reads cards that are usually not that folder at all.
 */

interface ImportViewProps {
  open: boolean;
  onClose: () => void;
  /** Open a folder in the culling view; the import view is closed by it. */
  onOpenFolder: (folder: string) => void;
  /** An event folder was renamed (Task-19): the culling view behind may show it by its old path. */
  onFolderRenamed?: (from: string, to: string) => void;
}

/** A card or folder offered as a source. */
interface Source {
  path: string;
  title: string;
  folder: boolean;
  readOnly: boolean;
  /** The medium in a drive (`ImportDrive.id`); '' for a folder. */
  id: string;
}

type SourceRead =
  | { reading: true; readId: number; progress: CardReadProgress | null }
  | { reading: false; readId: number; result: CardReadResult };

/** A new event of this run: a name, and the files sent to it by `n:<id>`. */
interface Draft {
  id: string;
  name: string;
}

/** A file as a read found it: a file at the same path with another size or time is another file. */
const fileKey = (f: CardFile): string => `${f.size}\u0000${f.stamp ?? ''}`;

/** A session is known by its first file: a new gap renumbers the sessions. */
const sessionKey = (s: CardSession): string => s.files[0]!.path;

/** What a group's plan depends on: its folder and its files. */
const groupKey = (g: RunGroup): string => [g.folder, ...g.files.map((f) => f.path)].join('\u0000');

/**
 * The target of a file marked for deletion (Task-16): never planned or copied, deleted from the card
 * by *Originale löschen*. A target like an event's, so a mark is kept per file as an assignment is.
 */
const DELETE = 'd';
/** The lane, arrow and port of the files marked for deletion. */
const DELETE_COLOR = '#ef4444';

/** A file on a source: below its root, whichever separator the root ends in (`F:\`, `/card`). */
const isBelow = (file: string, root: string): boolean =>
  /[\\/]$/.test(root)
    ? file.startsWith(root)
    : file.startsWith(`${root}/`) || file.startsWith(`${root}\\`);

/** Wait this long after the last change before planning: the plan reads the target folder. */
const PLAN_DEBOUNCE_MS = 300;

/** How often the plugged-in drives are listed again while the view is open. */
const DRIVE_POLL_MS = 4000;

const NO_EVENTS: { root: string; events: ExistingEvent[] } = { root: '', events: [] };

type ShareEvent = ShareListing['events'][number];
const NO_SHARE_EVENTS: ShareEvent[] = [];

/**
 * The same array while its paths stay the same. The totals effects depend on it, and their
 * cleanup drops a walk still on its way: an edit (a name typed, a session assigned) makes the
 * lists anew with the same paths, and must not start the same walk again — on a share on Google
 * Drive that is seconds per event, and main cancels nothing.
 */
function useByValue(paths: string[]): string[] {
  const ref = useRef(paths);
  if (ref.current.join('\u0000') !== paths.join('\u0000')) ref.current = paths;
  return ref.current;
}

/** A file a plan copies: one it says nothing about yet counts, as it will most likely be new. */
const arrives = (status: ImportStatus | undefined): boolean =>
  status === undefined || status === 'new' || status === 'hash-suffix';

export function ImportView({
  open,
  onClose,
  onOpenFolder,
  onFolderRenamed,
}: ImportViewProps): React.JSX.Element | null {
  const [drives, setDrives] = useState<ImportDrive[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reads, setReads] = useState<ReadonlyMap<string, SourceRead>>(new Map());
  const [gapMinutes, setGapMinutes] = useState(DEFAULT_SESSION_GAP_MINUTES);
  const [root, setRoot] = useState('');
  /** The event folders under a root, with the root they were read for. */
  const [listed, setListed] = useState<{ root: string; events: ExistingEvent[] }>(NO_EVENTS);
  /** What the shown events hold, by path; forgotten after a copy. */
  const [eventTotals, setEventTotals] = useState<ReadonlyMap<string, EventTotals>>(new Map());
  /** Each file's target, `e:<event path>`, `n:<draft id>` or `DELETE`, by path. */
  const [targets, setTargets] = useState<ReadonlyMap<string, string>>(new Map());
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  /** The share folder, read only: a setting of its own, never derived from the target. */
  const [shareRoot, setShareRoot] = useState('');
  /** Its event folders, with the root they were read for; null until a listing is back. */
  const [shareListed, setShareListed] = useState<ShareListing | null>(null);
  /** What the shown share events hold, by path; kept through a copy, which never touches it. */
  const [shareTotals, setShareTotals] = useState<ReadonlyMap<string, EventTotals>>(new Map());
  const [shareMoreOpen, setShareMoreOpen] = useState(false);
  const [menu, setMenu] = useState<'src' | 'ses' | 'tgt' | 'shr' | null>(null);
  const [picker, setPicker] = useState<{
    session: string;
    anchor: { x: number; y: number } | null;
  } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  /**
   * The session whose preview is open, as it was when *Vorschau* was clicked: a gap moved meanwhile
   * re-cuts the sessions behind it, not the files it shows.
   */
  const [preview, setPreview] = useState<CardSession | null>(null);
  /**
   * The *Vorschau* that opened it, which takes the focus back once it closes — after the commit that
   * lifts `inert`, or the button could not take it. Kept here at the click, not read from the
   * focus when the overlay mounts: StrictMode runs that mount twice, the second time with the
   * focus already inside the overlay.
   */
  const previewOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (preview || !previewOpener.current) return;
    previewOpener.current.focus();
    previewOpener.current = null;
  }, [preview]);
  /** A short line in the footer: what a drop did not do, a folder already a source. */
  const [status, setStatus] = useState('');
  /**
   * The event box whose title is a rename field (Task-19), `e:<path>` or `h:<path>`, with what is
   * typed, why it cannot be the name, and whether main is renaming it.
   */
  const [renaming, setRenaming] = useState<{
    box: string;
    value: string;
    problem: string | null;
    pending: boolean;
  } | null>(null);

  const [plan, setPlan] = useState<ImportRunEvent[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  /** Bumped after a copy, so the plan and the events are read again against the target. */
  const [planRevision, setPlanRevision] = useState(0);
  const [check, setCheck] = useState<ImportCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyProgress, setCopyProgress] = useState<ImportProgress | null>(null);
  const [runResult, setRunResult] = useState<ImportRunResult | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteResult, setDeleteResult] = useState<ImportDeleteResult | null>(null);
  /**
   * Its own state, not part of the run's report: that report goes with any edit of the
   * assignments, and the delete must not — afterwards every file plans as already there, and those
   * are never deleted, so a lost offer could not be got back. Main still holds the run's set.
   */
  const [offer, setOffer] = useState<DeleteOffer | null>(null);
  /** While the delete is offered, *Neu einlesen* asks first: a second click within `DISARM_MS`. */
  const [rereadArmed, setRereadArmed] = useState(false);
  const rereadArmedAt = useRef(0);
  useEffect(() => {
    if (!rereadArmed) return;
    const timer = setTimeout(() => setRereadArmed(false), DISARM_MS);
    return () => clearTimeout(timer);
  }, [rereadArmed]);
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Bumped by every change the user makes to the import: the report goes with it. */
  const [edits, setEdits] = useState(0);
  const edited = useCallback(() => setEdits((n) => n + 1), []);
  /** A copy or a delete is running in main: the view stays open to show how it ends. */
  const busyRef = useRef(false);
  const busy = copying || deleting;

  const readIdRef = useRef(0);
  const draftCount = useRef(0);
  /** A draft just made by a drop: its name field takes the focus once it is rendered. */
  const focusDraft = useRef<string | null>(null);
  const draftInputs = useRef(new Map<string, HTMLInputElement>());
  const ports = useRef(new Map<string, HTMLElement>());
  const scrollerRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** A source keeps its colour while the view is open, ticked or not. */
  const colors = useRef(new Map<string, string>());

  /* ------------------------------------------------------------- sources -- */

  /** A listing on its way: the next poll waits for the one before it. */
  const listingRef = useRef(false);
  const refreshDrives = useCallback(() => {
    if (listingRef.current) return;
    listingRef.current = true;
    void window.api
      .listDrives()
      .then((next) =>
        // The same drives again keep their array: nothing below is worked out anew.
        setDrives((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
      )
      .finally(() => {
        listingRef.current = false;
      });
  }, []);

  const readsRef = useRef(reads);
  readsRef.current = reads;
  /**
   * What a forgotten read held, by source, as path → size and capture time: the read that follows
   * keeps a file's target only where the same file is there again.
   */
  const previousRef = useRef(new Map<string, ReadonlyMap<string, string>>());
  /**
   * Forget what was read of these sources: the card in a slot may be another one now. A ticked one
   * is read again, and its files keep their targets only where they are the same files — a reset
   * counter on another card repeats the paths, and its files must not take the last card's targets.
   */
  const forget = useCallback((paths: readonly string[]) => {
    const gone = paths.filter((p) => readsRef.current.has(p));
    if (gone.length === 0) return;
    const forgotten = new Set<string>();
    for (const p of gone) {
      const r = readsRef.current.get(p);
      // A failed read found nothing, and must not stand in for what the last good read held: the
      // files of the card after it would keep every target.
      if (r && !r.reading && !r.result.error) {
        previousRef.current.set(p, new Map(r.result.files.map((f) => [f.path, fileKey(f)])));
        for (const f of r.result.files) forgotten.add(f.path);
      }
    }
    // A preview of a forgotten read would show another card's files under this one's times.
    setPreview((open) => (open?.files.some((f) => forgotten.has(f.path)) ? null : open));
    setReads((prev) => {
      const next = new Map(prev);
      for (const p of gone) next.delete(p);
      return next;
    });
  }, []);

  /** After a read: drop the targets of the files that are not what the forgotten read held. */
  const settleTargets = useCallback((source: string, result: CardReadResult) => {
    const before = previousRef.current.get(source);
    // A failed read proves nothing about the files: the next read that succeeds decides.
    if (!before || result.error) return;
    previousRef.current.delete(source);
    const now = new Map(result.files.map((f) => [f.path, fileKey(f)]));
    const changed = [...before].filter(([p, key]) => now.get(p) !== key).map(([p]) => p);
    if (changed.length === 0) return;
    setTargets((prev) => {
      const next = new Map(prev);
      for (const p of changed) next.delete(p);
      return next;
    });
  }, []);

  /** Bumped by *Neu einlesen*: the share is listed again. */
  const [shareRevision, setShareRevision] = useState(0);
  /**
   * Every source read anew, every event counted anew: what opening the view does, and *Neu
   * einlesen* (which lists the share again too: opening does that by `open`). A file keeps its target only where the new read finds it unchanged (`forget`).
   */
  const readAnew = useCallback(() => {
    forget([...readsRef.current.keys()]);
    setEventTotals(new Map());
    setShareTotals(new Map());
    // The target may have changed meanwhile — a copy, a cull, another import.
    setPlanRevision((r) => r + 1);
    refreshDrives();
  }, [forget, refreshDrives]);

  // On open: drives (and again every few seconds), settings, the progress subscriptions.
  useEffect(() => {
    if (!open) return;
    // Whatever was plugged in while the view was closed.
    readAnew();
    const timer = setInterval(() => {
      if (!busyRef.current) refreshDrives();
    }, DRIVE_POLL_MS);
    void window.api.getSession().then((session) => {
      setRoot(session.importRoot);
      setShareRoot(session.importShareRoot ?? '');
      setGapMinutes(clampGapMinutes(session.importGapMinutes));
    });
    window.api.onReadCardProgress((p) => {
      setReads((prev) => {
        const entry = [...prev].find(([, r]) => r.reading && r.readId === p.readId);
        if (!entry) return prev;
        return new Map(prev).set(entry[0], {
          ...(entry[1] as SourceRead & { reading: true }),
          progress: p,
        });
      });
    });
    window.api.onImportProgress(setCopyProgress);
    return () => {
      clearInterval(timer);
      window.api.removeReadCardProgressListener();
      window.api.removeImportProgressListener();
      // A preview of a read the next opening makes anew does not come back with the view.
      setPreview(null);
      setRenaming(null);
    };
  }, [open, refreshDrives, readAnew]);

  const sources = useMemo((): Source[] => {
    const list: Source[] = drives.map((d) => ({
      path: d.path,
      title: driveTitle(d.path, d.label),
      folder: false,
      readOnly: d.readOnly,
      id: d.id,
    }));
    for (const f of folders) {
      if (!list.some((s) => s.path === f)) {
        list.push({ path: f, title: baseName(f) || f, folder: true, readOnly: false, id: '' });
      }
    }
    return list;
  }, [drives, folders]);
  // A drive pulled out, or holding another card than at the last listing (`id`: a swap in the same
  // slot, under the same letter and label), takes its read with it, and the marks for deletion of
  // every file on it: a card put back is marked anew, not by what was marked on whatever card sat
  // there before. By path, not by the read: the read may be on its way, or forgotten as the view
  // opened. A folder source on such a drive loses its read too, and so does one on a drive that
  // comes back: read while its card was out, it holds nothing but an error.
  const shownSources = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const now = new Map(sources.map((s) => [s.path, s.id]));
    const before = shownSources.current;
    const gone = [...before].filter(([p, id]) => !now.has(p) || now.get(p) !== id).map(([p]) => p);
    const back = [...now.keys()].filter((p) => !before.has(p));
    shownSources.current = now;
    if (gone.length > 0) {
      // A folder source below the drive is on that card too, and loses its marks with it: kept, they
      // would mark the files of another card put in the slot, at the same paths of a reset counter.
      // A drive that only drops out of the list while still mounted costs marks, never a file.
      const on = (file: string): boolean => gone.some((root) => isBelow(file, root));
      setTargets((prev) => {
        if (![...prev].some(([f, t]) => t === DELETE && on(f))) return prev;
        return new Map([...prev].filter(([f, t]) => t !== DELETE || !on(f)));
      });
    }
    const stale = [...gone, ...back];
    forget(
      [...readsRef.current.keys()].filter(
        (p) => !now.has(p) || stale.some((root) => p === root || isBelow(p, root)),
      ),
    );
  }, [sources, forget]);
  for (const s of sources) {
    if (!colors.current.has(s.path)) {
      colors.current.set(s.path, SOURCE_COLORS[colors.current.size % SOURCE_COLORS.length]!);
    }
  }

  // One read at a time, each ticked source that has none: they share ExifTool's one child.
  useEffect(() => {
    if (!open || busy || [...reads.values()].some((r) => r.reading)) return;
    const next = sources.find((s) => ticked.has(s.path) && !reads.has(s.path));
    if (!next) return;
    const readId = ++readIdRef.current;
    setReads((prev) => new Map(prev).set(next.path, { reading: true, readId, progress: null }));
    void window.api.readCard(next.path, readId).then((result) => {
      // A read the view has forgotten since — closed, the drive pulled — lands nowhere.
      setReads((prev) => {
        const current = prev.get(next.path);
        if (!current?.reading || current.readId !== readId) return prev;
        return new Map(prev).set(next.path, { reading: false, readId, result });
      });
    });
  }, [open, busy, sources, ticked, reads]);

  const reading = [...reads.entries()].some(([p, r]) => r.reading && ticked.has(p));

  const toggleSource = (path: string): void => {
    setHover(null);
    edited();
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const addFolder = useCallback(async () => {
    setMenu(null);
    const folder = await window.api.selectFolder();
    if (!folder) return;
    if (sources.some((s) => s.path === folder)) {
      setStatus(`${folder} ist schon in den Quellen.`);
    } else {
      setFolders((prev) => [...prev, folder]);
    }
    setTicked((prev) => new Set(prev).add(folder));
    edited();
  }, [sources, edited]);

  /**
   * The finished reads, the same map while they stay the same: a read's progress changes `reads`
   * many times a second, and must neither cut the sessions anew nor throw the plans away.
   */
  const readsKey = [...reads]
    .filter(([, r]) => !r.reading)
    .map(([p, r]) => `${p}\u0000${r.readId}`)
    .sort()
    .join('\u0001');
  const finishedRef = useRef<{ key: string; map: ReadonlyMap<string, CardReadResult> }>({
    key: '',
    map: new Map(),
  });
  if (finishedRef.current.key !== readsKey) {
    const map = new Map<string, CardReadResult>();
    for (const [p, r] of reads) if (!r.reading) map.set(p, r.result);
    finishedRef.current = { key: readsKey, map };
  }
  const finished = finishedRef.current.map;

  // A read that follows a forgotten one settles which targets its files keep.
  useEffect(() => {
    for (const [p, result] of finished) {
      if (previousRef.current.has(p)) settleTargets(p, result);
    }
  }, [finished, settleTargets]);

  /** Every file of the ticked, read sources, each once, with the source it came from. */
  const { files, sourceOf } = useMemo(() => {
    const seen = new Map<string, string>();
    const all: CardFile[] = [];
    for (const s of sources) {
      const result = finished.get(s.path);
      if (!ticked.has(s.path) || !result) continue;
      for (const f of result.files) {
        if (seen.has(f.path)) continue;
        seen.set(f.path, s.path);
        all.push(f);
      }
    }
    return { files: all, sourceOf: seen };
  }, [sources, ticked, finished]);

  const { sessions, undated } = useMemo(
    () => buildSessions(files, gapMinutes),
    [files, gapMinutes],
  );

  const changeGap = (step: number): void => {
    const gap = GAP_STEPS[step] ?? DEFAULT_SESSION_GAP_MINUTES;
    setGapMinutes(gap);
    edited();
    void window.api.setSession({ importGapMinutes: gap });
  };

  /* -------------------------------------------------------------- target -- */

  const chooseRoot = useCallback(async () => {
    setMenu(null);
    const folder = await window.api.selectFolder();
    if (!folder) return;
    setRoot(folder);
    setMoreOpen(false);
    edited();
    void window.api.setSession({ importRoot: folder });
  }, [edited]);

  // The root's event folders, again after a copy (planRevision): a new one may be there now.
  useEffect(() => {
    const trimmed = root.trim();
    if (!open || trimmed === '') return;
    let cancelled = false;
    void window.api.listEvents(trimmed).then((events) => {
      if (!cancelled) setListed({ root: trimmed, events });
    });
    return () => {
      cancelled = true;
    };
  }, [open, root, planRevision]);

  /* --------------------------------------------------------------- share -- */

  const chooseShare = useCallback(async () => {
    setMenu(null);
    const folder = await window.api.selectFolder();
    if (!folder) return;
    setShareRoot(folder);
    setShareMoreOpen(false);
    // Not an edit of the import: the run and its report do not depend on the share.
    void window.api.setSession({ importShareRoot: folder });
  }, []);

  // Read on every open: the share is filled by hand between imports. A slow or offline drive
  // holds up this column alone.
  useEffect(() => {
    const trimmed = shareRoot.trim();
    if (!open || trimmed === '') return;
    let cancelled = false;
    void window.api.listShare(trimmed).then((listing) => {
      if (!cancelled) setShareListed(listing);
    });
    return () => {
      cancelled = true;
      // Forgotten as the view closes, the root changes or *Neu einlesen* asks, not as the next read
      // starts: the next opening must not paint one frame of this one's hints.
      setShareListed(null);
    };
  }, [open, shareRoot, shareRevision]);

  const shareListing =
    shareListed && shareRoot.trim() !== '' && shareListed.root === shareRoot.trim()
      ? shareListed
      : null;
  const shareEvents = shareListing?.events ?? NO_SHARE_EVENTS;

  const events =
    listed.root !== '' && listed.root === root.trim() ? listed.events : NO_EVENTS.events;
  const eventByPath = useMemo(() => new Map(events.map((e) => [e.path, e])), [events]);
  const draftById = useMemo(() => new Map(drafts.map((d) => [d.id, d])), [drafts]);

  /** A target that still names something: an event of this root, a draft of this run, *Löschen*. */
  const valid = useCallback(
    (target: string): boolean =>
      target === DELETE ||
      (target.startsWith('e:') ? eventByPath.has(target.slice(2)) : draftById.has(target.slice(2))),
    [eventByPath, draftById],
  );

  const parts = useMemo(
    () =>
      splitByTarget(sessions, (f) => {
        const t = targets.get(f.path);
        return t !== undefined && valid(t) ? t : null;
      }),
    [sessions, targets, valid],
  );

  // A file marked for deletion goes to no event folder: it is never planned.
  const specOf = useCallback(
    (target: string): TargetSpec | null =>
      target === DELETE
        ? null
        : target.startsWith('e:')
          ? { folder: target.slice(2) }
          : { name: draftById.get(target.slice(2))?.name.trim() ?? '' },
    [draftById],
  );

  /** The files of the ticked, read sources marked for deletion: what the run hands to main. */
  const marked = useMemo(
    () => files.filter((f) => targets.get(f.path) === DELETE),
    [files, targets],
  );
  const markedPaths = useMemo(() => marked.map((f) => f.path), [marked]);
  const markedKey = markedPaths.join('\u0000');

  /** The event folders of the run: Task-9's rules for named drafts, a drop's folder as it is. */
  const computedGroups = useMemo(
    () => (root.trim() === '' ? [] : runGroups(parts, specOf, events, gapMinutes, root.trim())),
    [parts, specOf, events, gapMinutes, root],
  );

  /**
   * The same groups while their folders and files stay the same: a keystroke in another draft's
   * name, or a new list of events after a copy that leaves them alike, must not plan again.
   */
  const groupsKey = computedGroups.map(groupKey).join('\u0001');
  const groupsRef = useRef<{ key: string; groups: RunGroup[] }>({ key: '', groups: [] });
  if (groupsRef.current.key !== groupsKey) {
    groupsRef.current = { key: groupsKey, groups: computedGroups };
  }
  const groups = groupsRef.current.groups;

  /** The box each part's arrow points at: an existing folder's own, else its draft's. */
  const boxOfPart = useMemo(() => {
    const of = new Map<SessionPart, string>();
    for (const g of computedGroups) {
      // A new folder is one box: drafts of one name that share it point at the first one's.
      for (const p of g.parts) of.set(p, g.existing ? `e:${g.folder}` : g.parts[0]!.target);
    }
    for (const p of parts) if (!of.has(p)) of.set(p, p.target);
    return of;
  }, [computedGroups, parts]);

  // A draft lives while a file points at it, read or not; one nothing points at goes.
  useEffect(() => {
    const used = new Set<string>();
    for (const t of targets.values()) if (t.startsWith('n:')) used.add(t.slice(2));
    if (drafts.some((d) => !used.has(d.id)))
      setDrafts((prev) => prev.filter((d) => used.has(d.id)));
  }, [targets, drafts]);

  /* ---------------------------------------------------------------- plan -- */

  /**
   * Each folder's plan by `groupKey`, for the reads and the target state it was made against: a
   * name typed in one draft plans that folder again, not every folder — each plan hashes 64 kB of
   * both sides of every file already there. A copy (`planRevision`) or another read forgets them.
   */
  const planCacheRef = useRef<{
    reads: ReadonlyMap<string, CardReadResult> | null;
    revision: number;
    plans: Map<string, ImportPlanEntry[]>;
  }>({ reads: null, revision: -1, plans: new Map() });

  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    if (planCacheRef.current.reads !== finished || planCacheRef.current.revision !== planRevision) {
      planCacheRef.current = { reads: finished, revision: planRevision, plans: new Map() };
    }
    const cache = planCacheRef.current.plans;
    // Nothing to copy: a plan of no folder, which a run of marked files alone checks and runs.
    if (groups.length === 0) {
      setPlan([]);
      return;
    }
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
  }, [groups, planRevision, finished]);

  const statusBySrc = useMemo(() => {
    const of = new Map<string, ImportStatus>();
    for (const e of (plan ?? []).flatMap((p) => p.entries)) of.set(e.src, e.status);
    return of;
  }, [plan]);

  // A check holds for the plan it checked, and a run's report until the user changes the import:
  // a tick, the root, the gap, a name or a target. Not what the view does on its own — a copy
  // turning its new events into their folders, a re-read after a delete.
  // The check also holds for the marked files it was shown: a mark more, and it is checked anew.
  useEffect(() => setCheck(null), [plan, markedKey]);
  useEffect(() => setRunResult(null), [edits]);

  /** The sources of the run: every ticked source that was read. */
  const runSources = useMemo(
    () => sources.filter((s) => ticked.has(s.path) && finished.has(s.path)),
    [sources, ticked, finished],
  );

  const planRef = useRef(plan);
  planRef.current = plan;
  const markedRef = useRef(markedKey);
  markedRef.current = markedKey;

  const runCheck = useCallback(async () => {
    if (!plan) return;
    const key = markedKey;
    setSheetOpen(true);
    setChecking(true);
    try {
      const result = await window.api.checkImport({
        sources: runSources.map((s) => s.path),
        events: plan,
        marked: markedPaths,
      });
      // A check holds only for the plan and the marks it checked; newer ones wait for their own.
      if (planRef.current === plan && markedRef.current === key) setCheck(result);
    } finally {
      setChecking(false);
    }
  }, [plan, runSources, markedPaths, markedKey]);

  const runCopy = useCallback(async () => {
    if (!plan) return;
    busyRef.current = true;
    setSheetOpen(true);
    setCopying(true);
    setCopyProgress(null);
    setRunResult(null);
    // Main forgets the last run's set as this one starts.
    setOffer(null);
    setDeleteResult(null);
    const sourcePaths = runSources.map((s) => s.path);
    let result: ImportRunResult;
    try {
      result = await window.api.executeImport({
        sources: sourcePaths,
        events: plan,
        marked: markedPaths,
      });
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
      setEventTotals(new Map());
    }
    setRunResult(result);
    // A new event the copy made is an event of the target now: its files point at the folder
    // itself, so the draft does not sit beside it, and a later run adds to that very folder.
    const made = new Set(
      result.results
        .filter((r) => r.status === 'copied' || r.status === 'already-there')
        .map((r) => r.eventFolder),
    );
    const moved = new Map<string, string>();
    for (const g of groups) {
      if (!made.has(g.folder)) continue;
      for (const f of g.files) moved.set(f.path, `e:${g.folder}`);
    }
    if (moved.size > 0) setTargets((prev) => new Map([...prev, ...moved]));
    // A run of marked files alone copies nothing and still has them to delete.
    if (result.runId !== undefined && (result.copied > 0 || (result.marked ?? 0) > 0)) {
      setOffer({
        runId: result.runId,
        count: result.copied,
        marked: result.marked ?? 0,
        markedMedia: markedPaths.length,
        sources: sourcePaths,
        folders: [
          ...new Set(result.results.filter((r) => r.status === 'copied').map((r) => r.eventFolder)),
        ],
        titles: runSources.map((s) => s.title),
        readOnly: runSources.filter((s) => s.readOnly).map((s) => s.title),
      });
    }
  }, [plan, runSources, groups, markedPaths]);

  const runDelete = useCallback(
    async (runId: number) => {
      busyRef.current = true;
      setDeleting(true);
      let result: ImportDeleteResult;
      // A call that failed part-way may have deleted some, so it counts as a change of the card.
      let changed = true;
      const runFrom = offer?.sources ?? [];
      try {
        result = await window.api.deleteImported(runId);
        changed = result.deleted > 0 || result.marked > 0;
      } catch (err) {
        result = {
          deleted: 0,
          kept: 0,
          marked: 0,
          failed: [],
          error: `Löschen abgebrochen: ${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        busyRef.current = false;
        setDeleting(false);
      }
      // Main took the set: offered once, whatever came of it.
      setOffer(null);
      setDeleteResult(result);
      // What was read is out of date: those sources are read again, as they are ticked.
      if (changed) {
        setReads((prev) => {
          const next = new Map(prev);
          for (const s of runFrom) next.delete(s);
          return next;
        });
      }
    },
    [offer],
  );

  /* --------------------------------------------------------- assignments -- */

  const sessionByKey = useMemo(() => new Map(sessions.map((s) => [sessionKey(s), s])), [sessions]);
  const sessionOf = useMemo(
    () => new Map(sessions.flatMap((s) => s.files.map((f) => [f.path, s] as const))),
    [sessions],
  );

  /** The files marked for deletion together (`markKey`): a RAW with its JPEG, a take's tracks. */
  const markGroups = useMemo(() => {
    const of = new Map<string, CardFile[]>();
    for (const f of files) of.set(markKey(f), [...(of.get(markKey(f)) ?? []), f]);
    return of;
  }, [files]);
  /** `own` and every file marked together with one of them, each once. */
  const withMates = useCallback(
    (own: readonly CardFile[]): CardFile[] => [
      ...new Set(own.flatMap((f) => markGroups.get(markKey(f)) ?? [f])),
    ],
    [markGroups],
  );

  /**
   * Send every file of a session to a target: an event's, a new draft's, *Löschen*, or none. A file
   * of another session marked together with one of them follows where a mark is set or lifted, so
   * a JPEG is never copied while its RAW is deleted.
   */
  const assign = useCallback(
    (key: string, target: 'none' | 'new' | string) => {
      const session = sessionByKey.get(key);
      if (!session) return;
      let to = target;
      if (target === 'new') {
        const id = String(++draftCount.current);
        setDrafts((prev) => [...prev, { id, name: '' }]);
        to = `n:${id}`;
        focusDraft.current = id;
      }
      const own = new Set(session.files);
      const touched = withMates(session.files);
      setTargets((prev) => {
        const next = new Map(prev);
        for (const f of touched) {
          if (!own.has(f) && to !== DELETE && prev.get(f.path) !== DELETE) continue;
          if (to === 'none') next.delete(f.path);
          else next.set(f.path, to);
        }
        return next;
      });
      setStatus('');
      edited();
    },
    [sessionByKey, withMates, edited],
  );

  /**
   * Tick or untick files *Löschen* in the preview, with the files marked together with them.
   * Unticked, a file takes its session's target back: the one most of its other files have, none
   * when they have none.
   */
  const markFiles = useCallback(
    (own: readonly CardFile[], on: boolean) => {
      const touched = withMates(own);
      const paths = new Set(touched.map((f) => f.path));
      setTargets((prev) => {
        const next = new Map(prev);
        for (const f of touched) {
          if (on) {
            next.set(f.path, DELETE);
            continue;
          }
          const counts = new Map<string, number>();
          for (const g of sessionOf.get(f.path)?.files ?? []) {
            const t = prev.get(g.path);
            if (paths.has(g.path) || t === undefined || t === DELETE || !valid(t)) continue;
            counts.set(t, (counts.get(t) ?? 0) + 1);
          }
          const back = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
          if (back === undefined) next.delete(f.path);
          else next.set(f.path, back);
        }
        return next;
      });
      edited();
    },
    [withMates, sessionOf, valid, edited],
  );
  const isMarked = useCallback((f: CardFile) => targets.get(f.path) === DELETE, [targets]);

  const { drag, onPointerDown, justDropped } = useSessionDrag({
    scroller: () => scrollerRef.current,
    topEdge: () => bandRef.current?.getBoundingClientRect().bottom ?? 0,
    portOf: (session) => ports.current.get(session) ?? null,
    onDrop: (session, target) => {
      if (target === null) {
        setStatus(
          'Nicht zugeordnet: auf ein Event oder auf „Neues Event“ ziehen und dort loslassen.',
        );
      } else if (target === 'more') {
        const port = ports.current.get(session)?.getBoundingClientRect();
        setPicker({ session, anchor: port ? { x: port.right, y: port.top } : null });
      } else {
        assign(session, target);
      }
    },
  });

  // A draft made by a drop or the picker: its name field, in its title, takes the focus.
  useEffect(() => {
    const id = focusDraft.current;
    if (!id) return;
    const input = draftInputs.current.get(id);
    if (input) {
      focusDraft.current = null;
      input.focus();
    }
  });

  /* ------------------------------------------------------- what is shown -- */

  /** Each box's arriving files, by the parts pointing at it. */
  const filesOfBox = useMemo(() => {
    const of = new Map<string, CardFile[]>();
    for (const p of parts) {
      const box = boxOfPart.get(p)!;
      of.set(box, [...(of.get(box) ?? []), ...p.part.files]);
    }
    return of;
  }, [parts, boxOfPart]);

  /** What a box gains: its arriving files a plan copies. */
  const addedOf = useCallback(
    (box: string): Totals =>
      totalsOf((filesOfBox.get(box) ?? []).filter((f) => arrives(statusBySrc.get(f.path)))),
    [filesOfBox, statusBySrc],
  );

  /** Existing events a session without a target fits in time: shown and marked. */
  const proposed = useMemo(() => {
    const out = new Set<string>();
    const placed = new Set(parts.map((p) => sessionKey(p.session)));
    for (const s of sessions) {
      if (placed.has(sessionKey(s))) continue;
      const night = proposeEvent([s], events, gapMinutes);
      if (night) out.add(night.path);
    }
    return out;
  }, [parts, sessions, events, gapMinutes]);

  /** A draft's date: its new folder's, else that of its earliest file. */
  const draftDate = useCallback(
    (id: string): string | null => {
      const own = computedGroups.find(
        (g) => !g.existing && g.parts.some((p) => p.target === `n:${id}`),
      );
      if (own) return own.date;
      const dates = parts.filter((p) => p.target === `n:${id}`).map((p) => p.part.date);
      return dates.length > 0 ? dates.sort()[0]! : null;
    },
    [computedGroups, parts],
  );

  /**
   * The same array while drafts and parts stay the same: the lists below derive from it, and a new
   * one on every render (a hover, a read's progress) re-ran the totals effects, each cancelling its
   * walk and starting it again — on a share on Google Drive, seconds per event, for ever.
   */
  const shownDrafts = useMemo(
    () => drafts.filter((d) => parts.some((p) => p.target === `n:${d.id}`)),
    [drafts, parts],
  );

  /** The target column's upper list: the run's events and drafts, and what fits, by date. */
  const mainList = useMemo(() => {
    const items: { box: string; date: string; existing: boolean }[] = [];
    for (const e of events) {
      if (filesOfBox.has(`e:${e.path}`) || proposed.has(e.path)) {
        items.push({ box: `e:${e.path}`, date: e.date, existing: true });
      }
    }
    for (const d of shownDrafts) {
      items.push({ box: `n:${d.id}`, date: draftDate(d.id) ?? '9999', existing: false });
    }
    return items.sort(
      (a, b) => a.date.localeCompare(b.date) || Number(b.existing) - Number(a.existing),
    );
  }, [events, filesOfBox, proposed, shownDrafts, draftDate]);

  /** The number and colour of each event box files arrive at, and of each draft. */
  const numbers = useMemo(() => {
    const of = new Map<string, { n: number; color: string }>();
    for (const item of mainList) {
      if (filesOfBox.has(item.box)) {
        const n = of.size + 1;
        of.set(item.box, { n, color: EVENT_COLORS[(n - 1) % EVENT_COLORS.length]! });
      }
    }
    return of;
  }, [mainList, filesOfBox]);

  const others = useMemo(() => {
    const shown = new Set(mainList.map((i) => i.box));
    return events
      .filter((e) => !shown.has(`e:${e.path}`))
      .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, 'de'));
  }, [events, mainList]);

  // What the shown events hold: the upper list at once, the folded ones once unfolded.
  const wantedTotals = useByValue([
    ...mainList.filter((i) => i.existing).map((i) => i.box.slice(2)),
    ...(moreOpen ? others.map((e) => e.path) : []),
  ]);
  useEffect(() => {
    const missing = wantedTotals.filter((p) => !eventTotals.has(p));
    if (!open || missing.length === 0) return;
    let cancelled = false;
    void window.api.eventTotals(missing).then((list) => {
      if (cancelled) return;
      setEventTotals((prev) => {
        const next = new Map(prev);
        for (const t of list) next.set(t.path, t);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, wantedTotals, eventTotals]);

  /**
   * The share's event of each target event: the IDENTICAL folder name, nothing folded — not case,
   * not `Überschall`/`Ueberschall`. A name spelled a little differently shows on both sides as
   * unmatched, and that is wanted: aligning the folders is a task of its own (Martin, 2026-12-12).
   */
  const shareByName = useMemo(() => new Map(shareEvents.map((s) => [s.name, s])), [shareEvents]);
  /** The target's events are known: an unmatched share event is then *nur im Share*. */
  const targetKnown = root.trim() !== '' && listed.root === root.trim();
  const targetNames = useMemo(() => new Set(events.map((e) => e.name)), [events]);

  /** The share column's upper list: the folders matching the target's upper list, in its order. */
  const shareMain = useMemo(
    () =>
      mainList
        .filter((i) => i.existing)
        .flatMap((i) => {
          const s = shareByName.get(eventByPath.get(i.box.slice(2))!.name);
          return s ? [s] : [];
        }),
    [mainList, shareByName, eventByPath],
  );
  const shareOthers = useMemo(() => {
    const shown = new Set(shareMain.map((s) => s.path));
    return shareEvents
      .filter((s) => !shown.has(s.path))
      .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, 'de'));
  }, [shareEvents, shareMain]);

  // Names and sizes only — a share on Google Drive for desktop downloads whatever is read.
  const wantedShareTotals = useByValue(
    [...shareMain, ...(shareMoreOpen ? shareOthers : [])].map((s) => s.path),
  );
  useEffect(() => {
    const missing = wantedShareTotals.filter((p) => !shareTotals.has(p));
    if (!open || missing.length === 0) return;
    let cancelled = false;
    void window.api.eventTotals(missing).then((list) => {
      if (cancelled) return;
      setShareTotals((prev) => {
        const next = new Map(prev);
        for (const t of list) next.set(t.path, t);
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, wantedShareTotals, shareTotals]);

  const pairLinks = useMemo(
    (): PairLink[] =>
      events.flatMap((e) => {
        const s = shareByName.get(e.name);
        return s
          ? [{ event: `e:${e.path}`, share: `h:${s.path}`, keys: [`e:${e.path}`, `h:${s.path}`] }]
          : [];
      }),
    [events, shareByName],
  );

  /** Per session: the boxes its files go to, and whether some of them go nowhere. */
  const sessionTargets = useMemo(() => {
    const of = new Map<string, { boxes: string[]; loose: boolean }>();
    for (const s of sessions) of.set(sessionKey(s), { boxes: [], loose: false });
    for (const p of parts) {
      const entry = of.get(sessionKey(p.session))!;
      const box = boxOfPart.get(p)!;
      if (!entry.boxes.includes(box)) entry.boxes.push(box);
    }
    for (const s of sessions) {
      const placed = parts
        .filter((p) => p.session === s)
        .reduce((n, p) => n + p.part.files.length, 0);
      of.get(sessionKey(s))!.loose = placed < s.files.length;
    }
    return of;
  }, [sessions, parts, boxOfPart]);

  const sourceLinks = useMemo((): SourceLink[] => {
    const links: SourceLink[] = [];
    const sourceType = new Map<string, Totals>();
    for (const f of files) {
      const src = sourceOf.get(f.path)!;
      sourceType.set(src, addTotals(sourceType.get(src) ?? noTotals(), totalsOf([f])));
    }
    for (const s of sessions) {
      const bySource = new Map<string, CardFile[]>();
      for (const f of s.files) {
        const src = sourceOf.get(f.path)!;
        bySource.set(src, [...(bySource.get(src) ?? []), f]);
      }
      const key = sessionKey(s);
      const boxes = sessionTargets.get(key)?.boxes ?? [];
      for (const [src, own] of bySource) {
        links.push({
          source: `s:${src}`,
          session: `x:${key}`,
          color: colors.current.get(src)!,
          type: mainType(totalsOf(own)),
          sourceType: mainType(sourceType.get(src)!),
          keys: [`s:${src}`, `x:${key}`, ...boxes],
        });
      }
    }
    return links;
  }, [files, sessions, sourceOf, sessionTargets]);

  const eventLinks = useMemo((): EventLink[] => {
    const links: EventLink[] = [];
    for (const s of sessions) {
      const key = sessionKey(s);
      const srcs = [...new Set(s.files.map((f) => `s:${sourceOf.get(f.path)!}`))];
      for (const box of sessionTargets.get(key)?.boxes ?? []) {
        const color = box === DELETE ? DELETE_COLOR : numbers.get(box)?.color;
        if (!color) continue;
        links.push({
          session: `x:${key}`,
          event: box,
          color,
          keys: [`x:${key}`, box, ...srcs],
        });
      }
    }
    return links;
  }, [sessions, sourceOf, sessionTargets, numbers]);

  const loose = sessions.filter((s) => sessionTargets.get(sessionKey(s))?.loose).length;
  const unnamed = shownDrafts.filter(
    (d) => d.name.trim() === '' || eventNameProblem(d.name.trim()) !== null,
  );

  const runTotals = useMemo(
    () => totalsOf(groups.flatMap((g) => g.files).filter((f) => arrives(statusBySrc.get(f.path)))),
    [groups, statusBySrc],
  );

  // Escape closes what is open on top first, then the view.
  const close = useCallback(() => {
    // A copy or a delete runs on in main whatever the view does; it stays open to show how it ends.
    if (busyRef.current) return;
    onClose();
  }, [onClose]);
  const layers = useRef({ picker, menu, sheetOpen, renaming });
  layers.current = { picker, menu, sheetOpen, renaming };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const { picker: p, menu: m, sheetOpen: s, renaming: r } = layers.current;
      // A rename field cancels first, and not while main renames.
      if (r) {
        if (!r.pending) setRenaming(null);
      } else if (p) setPicker(null);
      else if (m) setMenu(null);
      else if (s && !busyRef.current) setSheetOpen(false);
      else close();
    };
    // Capture, like the rename panel, so the grid behind never hears it.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;

  const highlight = drag ? `x:${drag.session}` : hover;
  const enter = (key: string) => (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && !drag) setHover(key);
  };
  const leave = (e: React.PointerEvent): void => {
    if (e.pointerType === 'mouse') setHover(null);
  };
  /** A box's border: lit when it is hovered or on a path of the hovered box. */
  const lineColor = (key: string): string => (highlight === key ? '#9ca3af' : '#374151');

  const tickedCount = sources.filter((s) => ticked.has(s.path)).length;
  const draggedSession = drag ? sessionByKey.get(drag.session) : undefined;
  const dropTitle = (target: string | null): string => {
    if (!target) return '';
    if (target === 'new') return 'Neues Event';
    if (target === 'more') return 'Weitere im Ziel…';
    if (target === DELETE) return 'Löschen';
    if (target.startsWith('e:')) return eventByPath.get(target.slice(2))?.name ?? '';
    const d = draftById.get(target.slice(2));
    return d ? `${draftDate(d.id) ?? ''} - ${d.name || '…'}` : '';
  };

  /** A drop zone's look while a session is dragged: dashed, and lit under the pointer. */
  const zone = (target: string): { className: string; over: boolean } => {
    const over = drag?.over === target;
    return {
      over,
      className: over
        ? 'border-blue-300 bg-blue-950 ring-[3px] ring-blue-400/45'
        : drag
          ? 'border-dashed border-blue-500'
          : '',
    };
  };

  const pickerSession = picker ? sessionByKey.get(picker.session) : undefined;
  const pickerEvents = (s: CardSession): PickerEvent[] => {
    const own = sessionTargets.get(sessionKey(s));
    const current = (box: string): boolean =>
      !!own && !own.loose && own.boxes.length === 1 && own.boxes[0] === box;
    const fits = new Set(
      events
        .filter((e) => e.first !== null && e.last !== null)
        .filter((e) => proposeEvent([s], [e], gapMinutes) !== null)
        .map((e) => e.path),
    );
    const numbered: PickerEvent[] = mainList
      .filter((i) => numbers.has(i.box))
      .map((i) => {
        const n = numbers.get(i.box)!;
        const title = i.existing
          ? eventByPath.get(i.box.slice(2))!.name
          : `${draftDate(i.box.slice(2)) ?? ''} - ${draftById.get(i.box.slice(2))?.name || '…'}`;
        return {
          target: i.box,
          title,
          color: n.color,
          number: n.n,
          fits: i.existing && fits.has(i.box.slice(2)),
          current: current(i.box),
        };
      });
    const rest = events
      .filter((e) => !numbers.has(`e:${e.path}`))
      .sort(
        (a, b) =>
          Number(fits.has(b.path)) - Number(fits.has(a.path)) ||
          Math.abs((a.first ?? Infinity) - s.first) - Math.abs((b.first ?? Infinity) - s.first) ||
          b.date.localeCompare(a.date),
      )
      .map((e) => ({
        target: `e:${e.path}`,
        title: e.name,
        fits: fits.has(e.path),
        current: current(`e:${e.path}`),
      }));
    return [...numbered, ...rest];
  };

  const gapText = gapLabel(gapMinutes);
  const heads = [
    { id: 'src' as const, title: 'Quellen', info: `${tickedCount} von ${sources.length}` },
    { id: 'ses' as const, title: 'Sessions', info: `${sessions.length} · Lücke ${gapText}` },
    { id: 'tgt' as const, title: 'Ziel', info: baseName(root.trim()) || 'kein Zielordner' },
    {
      id: 'shr' as const,
      title: 'Share',
      info: baseName(shareRoot.trim()) || 'kein Share-Ordner',
    },
  ];

  // Sessions sent to events while no target folder is chosen are planned nowhere: a run of the marks
  // alone would leave them out without a word.
  const waiting = root.trim() === '' && parts.some((p) => p.target !== DELETE);
  const canCheck =
    !!plan &&
    !planning &&
    !checking &&
    !busy &&
    !reading &&
    unnamed.length === 0 &&
    !waiting &&
    !renaming?.pending &&
    (groups.length > 0 || marked.length > 0);
  const canCopy =
    !!check?.ok &&
    !planning &&
    !busy &&
    !reading &&
    unnamed.length === 0 &&
    !waiting &&
    !renaming?.pending;
  const canReread = !busy && !reading && !checking;
  /**
   * *Neu einlesen*: an edit, so the run's report goes — it described the old read. The delete's
   * offer is its own state and stays: main deletes by its record of the run (`lastRun`), sized and
   * timed per file, never by what the view read, as reopening the view keeps it too. It asks first
   * all the same, so nothing changes under the offer unasked.
   */
  const rereadAll = (): void => {
    if (offer && !rereadArmed) {
      rereadArmedAt.current = Date.now();
      setRereadArmed(true);
      return;
    }
    // A double-click is not two decisions, as on the delete.
    if (rereadArmed && Date.now() - rereadArmedAt.current < MIN_CONFIRM_MS) return;
    setRereadArmed(false);
    readAnew();
    setShareRevision((r) => r + 1);
    edited();
  };

  /* -------------------------------------------------------------- boxes -- */

  /**
   * A box's folder button (Task-18): a folder box opens its folder, a session box shows its first
   * file in its folder (a session can span several folders of a card). A folder that is gone is
   * said in the footer, never opened as nothing.
   */
  const openBox = async (target: { folder: string } | { file: string; folder: string }) => {
    const result =
      'file' in target
        ? await window.api.revealInFolder(target.file)
        : await window.api.openFolder(target.folder);
    // A message of an earlier press that is no longer true goes; any other stays.
    if (result.ok) {
      setStatus((prev) => (prev.startsWith('Ordner nicht ') ? '' : prev));
      return;
    }
    setStatus(
      'missing' in result && !result.missing
        ? `Ordner nicht geöffnet: ${target.folder} (${result.error ?? 'unbekannter Fehler'})`
        : `Ordner nicht gefunden: ${target.folder}`,
    );
  };

  /**
   * Why an event folder may not be renamed now, or null (Task-19): not while *Prüfen* or *Kopieren*
   * runs, and not a folder the open run copied into while *Originale löschen* is offered — the
   * delete checks each copy at its path. Main refuses both as well.
   */
  const renameBlocked = (column: EventColumn, folder: string): string | null => {
    if (checking || busy) return deleting ? 'Löschen läuft' : 'Prüfen oder Kopieren läuft';
    if (renaming?.pending) return 'ein anderer Ordner wird gerade umbenannt';
    const key = folderNameKey(folder);
    if (column === 'target' && offer?.folders.some((f) => folderNameKey(f) === key)) {
      return 'seine Kopien warten auf „Originale löschen“';
    }
    return null;
  };

  /** What is against `value` as the new name of `old` in its column, as main asks it too. */
  const renameProblem = (column: EventColumn, old: string, value: string): string | null => {
    const problem = eventFolderNameProblem(value);
    if (problem) return problem;
    const names = column === 'target' ? events.map((e) => e.name) : shareEvents.map((e) => e.name);
    const taken = names.find((n) => n !== old && folderNameKey(n) === folderNameKey(value));
    return taken === undefined ? null : `Gibt es schon: ${taken}`;
  };

  /**
   * Rename an event folder in place. The box keeps its place: the column's listing takes the new
   * name at once and is read again behind it; a target's files assigned to the folder follow it, and
   * its totals are re-keyed — a rename moves every file, so there is nothing to count anew.
   */
  const submitRename = async (column: EventColumn, folder: string, old: string): Promise<void> => {
    const r = renaming;
    if (!r) return;
    const value = r.value;
    if (value === old) {
      setRenaming(null);
      return;
    }
    const problem = renameProblem(column, old, value) ?? renameBlocked(column, folder);
    if (problem) {
      setRenaming({ ...r, problem });
      return;
    }
    setRenaming({ ...r, pending: true });
    let result: Awaited<ReturnType<typeof window.api.renameEventFolder>>;
    try {
      result = await window.api.renameEventFolder(column, folder, value);
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    setRenaming(null);
    if (!result.ok) {
      setStatus(`Umbenennen nicht möglich: ${result.error}`);
      return;
    }
    setStatus((prev) => (prev.startsWith('Umbenennen nicht möglich') ? '' : prev));
    const to = result.path;
    const renamed = { path: to, name: value, ...parseEventFolderName(value)! };
    const rekey = <T,>(map: ReadonlyMap<string, T>, patch: (t: T) => T): ReadonlyMap<string, T> => {
      const own = map.get(folder);
      if (own === undefined) return map;
      const next = new Map(map);
      next.delete(folder);
      return next.set(to, patch(own));
    };
    if (column === 'target') {
      const at = root.trim();
      setListed((prev) =>
        prev.root !== at
          ? prev
          : {
              root: at,
              events: prev.events.map((e) => (e.path === folder ? { ...e, ...renamed } : e)),
            },
      );
      // Every file the run plans into the folder goes with it: those sent to it, and those of a
      // draft that joined it by its name (Task-9) — left as a draft, that name would now plan a new
      // folder under the old name beside the renamed one.
      const joined = computedGroups
        .filter((g) => g.existing && g.folder === folder)
        .flatMap((g) => g.files.map((f) => f.path));
      setTargets((prev) => {
        const next = new Map([...prev].map(([f, t]) => [f, t === `e:${folder}` ? `e:${to}` : t]));
        for (const f of joined) next.set(f, `e:${to}`);
        return next;
      });
      setEventTotals((prev) => rekey(prev, (t) => ({ ...t, path: to })));
      edited();
      // Planned again, and the events read again: a cached plan of a folder path holds what was at
      // that path before — the old name is vacant now, and the new one held nothing until now.
      setPlanRevision((n) => n + 1);
    } else {
      const at = shareRoot.trim();
      setShareListed((prev) =>
        prev && prev.root === at
          ? { ...prev, events: prev.events.map((e) => (e.path === folder ? renamed : e)) }
          : prev,
      );
      setShareTotals((prev) => rekey(prev, (t) => ({ ...t, path: to })));
      void window.api.listShare(at).then((listing) => {
        setShareListed((prev) => (prev && prev.root === listing.root ? listing : prev));
      });
    }
    onFolderRenamed?.(folder, to);
  };

  /** An event box's title: its name, or the rename field while it is renamed. */
  const eventTitle = (
    column: EventColumn,
    box: string,
    e: { path: string; name: string },
  ): React.JSX.Element => {
    if (renaming?.box !== box) {
      return (
        <>
          <span className="font-mono truncate" title={e.name}>
            {e.name}
          </span>
          <FolderButton onOpen={() => void openBox({ folder: e.path })} />
          <RenameButton
            blocked={renameBlocked(column, e.path)}
            onStart={() => setRenaming({ box, value: e.name, problem: null, pending: false })}
          />
        </>
      );
    }
    return (
      <EventNameField
        name={e.name}
        value={renaming.value}
        invalid={renaming.problem !== null}
        pending={renaming.pending}
        onChange={(value) => setRenaming((r) => r && { ...r, value, problem: null })}
        onSubmit={() => void submitRename(column, e.path, e.name)}
        onCancel={() => setRenaming(null)}
      />
    );
  };

  /** Why the typed name cannot be, below the header of the box being renamed. */
  const renameHint = (box: string): React.JSX.Element | null =>
    renaming?.box === box && renaming.problem ? (
      <p className="m-0 mt-1 text-xs text-red-400 break-words" data-testid="import-rename-problem">
        {renaming.problem}
      </p>
    ) : null;

  const sourceBox = (s: Source): React.JSX.Element => {
    const r = reads.get(s.path);
    const color = colors.current.get(s.path)!;
    const own = r && !r.reading ? r.result : null;
    const ownFiles = own?.files ?? [];
    if (!ticked.has(s.path)) {
      const devices = deviceLine(ownFiles.map((f) => f.device));
      return (
        <label
          key={s.path}
          className="relative flex items-center gap-2 min-h-[52px] px-3 rounded-[10px] border border-gray-700 bg-gray-800 text-gray-400 cursor-pointer"
          data-testid="import-source-off"
        >
          <input
            type="checkbox"
            checked={false}
            onChange={() => toggleSource(s.path)}
            className="w-5 h-5 accent-blue-500 flex-none"
            aria-label={s.title}
          />
          <span aria-hidden="true" className="w-[18px] flex-none" />
          <span className={`truncate ${s.folder ? 'font-mono' : ''}`} title={s.path}>
            {s.title}
            {devices && ` · ${devices}`}
          </span>
        </label>
      );
    }
    const key = `s:${s.path}`;
    return (
      <div
        key={s.path}
        data-box={key}
        data-testid="import-source"
        onPointerEnter={enter(key)}
        onPointerLeave={leave}
        className="relative rounded-[10px] border bg-gray-800 px-3 py-[11px] select-none"
        style={{ borderColor: lineColor(key) }}
      >
        <div className="h-7 flex items-center gap-2 min-w-0">
          <label className="flex-1 h-7 flex items-center gap-2 min-w-0 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked
              onChange={() => toggleSource(s.path)}
              className="w-5 h-5 accent-blue-500 flex-none"
              aria-label={s.title}
            />
            <Token color={color} />
            <span className={`truncate ${s.folder ? 'font-mono' : ''}`} title={s.path}>
              {s.title}
            </span>
          </label>
          <FolderButton onOpen={() => void openBox({ folder: s.path })} />
        </div>
        <DeviceLine text={deviceLine(ownFiles.map((f) => f.device))} />
        <TypeRows totals={totalsOf(ownFiles)} />
        {(s.readOnly ||
          r?.reading ||
          own?.error ||
          own?.warning ||
          (own?.skipped.length ?? 0) > 0) && (
          <HintLine>
            {s.readOnly && <Pill tone="amber">schreibgeschützt</Pill>}
            {r?.reading && (
              <span className="text-gray-400" data-testid="import-source-reading">
                {r.progress?.phase === 'tags'
                  ? `lese Tags: ${r.progress.done} von ${r.progress.total}`
                  : `durchsuche: ${r.progress?.done ?? 0} Dateien`}
              </span>
            )}
            {own?.error && <span className="text-red-400">{own.error}</span>}
            {own?.warning && (
              <span className="text-amber-300" data-testid="import-warning">
                {own.warning}
              </span>
            )}
            {own && own.skipped.length > 0 && (
              <span
                className="text-gray-400"
                title={own.skipped
                  .slice(0, 30)
                  .map((k) => `${baseName(k.path)}: ${k.reason}`)
                  .join('\n')}
                data-testid="import-skipped"
              >
                {own.skipped.length} nicht importiert
              </span>
            )}
          </HintLine>
        )}
      </div>
    );
  };

  const sessionBox = (s: CardSession): React.JSX.Element => {
    const key = sessionKey(s);
    const box = `x:${key}`;
    const own = sessionTargets.get(key)!;
    const first = own.boxes.find((b) => numbers.has(b) || b === DELETE);
    const firstColor = !first ? null : first === DELETE ? DELETE_COLOR : numbers.get(first)!.color;
    const title = spanLabel(s.start, s.end);
    const dragging = drag?.session === key;
    const names = own.boxes.map((b) => dropTitle(b)).join(', ');
    const portLabel = firstColor
      ? `Ziel von ${title}: ${names}. Ändern`
      : `Ziel für ${title} wählen`;
    return (
      <div
        key={key}
        data-box={box}
        data-testid="import-session"
        onPointerDown={(e) => onPointerDown(e, key)}
        onPointerEnter={enter(box)}
        onPointerLeave={leave}
        className="relative rounded-[10px] border bg-gray-800 px-3 py-[11px] select-none touch-pan-y"
        style={{
          borderColor: dragging ? '#93c5fd' : lineColor(box),
          opacity: dragging ? 0.55 : 1,
          cursor: drag ? 'grabbing' : 'grab',
        }}
      >
        <div className="h-7 flex items-center gap-2 min-w-0 font-semibold">
          <span className="truncate" data-testid="import-session-title">
            {title}
          </span>
          {/* A button, so a press on it starts no drag (`useSessionDrag`). */}
          {s.files[0] && (
            <FolderButton
              onOpen={() => {
                if (justDropped()) return;
                const f = s.files[0]!;
                void openBox({ file: f.path, folder: f.folder });
              }}
            />
          )}
          <button
            type="button"
            onClick={(e) => {
              if (justDropped()) return;
              previewOpener.current = e.currentTarget;
              setPreview(s);
            }}
            title={`Vorschau von ${title}`}
            className="flex-none rounded-md px-2 py-0.5 text-xs font-semibold text-gray-300 bg-gray-700 hover:bg-gray-600"
            data-testid="import-session-preview"
          >
            Vorschau
          </button>
        </div>
        <DeviceLine text={deviceLine(s.files.map((f) => f.device))} />
        <TypeRows
          totals={totalsOf(s.files)}
          port={
            <button
              type="button"
              ref={(el) => {
                if (el) ports.current.set(key, el);
                else ports.current.delete(key);
              }}
              onClick={(e) => {
                if (justDropped()) return;
                const r = e.currentTarget.getBoundingClientRect();
                setPicker({ session: key, anchor: { x: r.right, y: r.top } });
              }}
              aria-label={portLabel}
              title={portLabel}
              data-testid="import-port"
              data-assigned={firstColor ? 'true' : 'false'}
              className="absolute -right-[35px] -top-[11px] w-11 h-11 p-0 border-0 rounded-full bg-transparent flex items-center justify-center"
            >
              <span
                className="rounded-full"
                style={{
                  width: firstColor ? 12 : 14,
                  height: firstColor ? 12 : 14,
                  border: `2px solid ${firstColor ?? '#9ca3af'}`,
                  background: firstColor ?? '#1f2937',
                  boxShadow: '0 0 0 3px #111827',
                }}
              />
            </button>
          }
        />
        {(s.isolated || s.small) && (
          <HintLine>
            {s.isolated ? <Pill tone="gray">isoliert</Pill> : <Pill tone="amber">klein</Pill>}
          </HintLine>
        )}
      </div>
    );
  };

  const existingBox = (e: ExistingEvent, upper: boolean): React.JSX.Element => {
    const box = `e:${e.path}`;
    const number = numbers.get(box);
    const base = eventTotals.get(e.path);
    const added = addedOf(box);
    const arriving = filesOfBox.get(box) ?? [];
    const z = zone(box);
    const fits = upper && proposed.has(e.path) && arriving.length === 0;
    // Unknown while the share is unset, on its way or unreadable: no hint rather than a wrong one.
    const shared = shareListing && !shareListing.error ? shareByName.has(e.name) : null;
    return (
      <article
        key={box}
        data-box={box}
        data-drop={box}
        data-testid="import-event"
        aria-label={e.name}
        onPointerEnter={enter(box)}
        onPointerLeave={leave}
        className={`relative rounded-[10px] border bg-gray-800 px-3 py-[11px] select-none ${z.className}`}
        style={z.className ? undefined : { borderColor: lineColor(box) }}
      >
        <div className="h-7 flex items-center gap-2 min-w-0 font-semibold">
          {number && <Token color={number.color} label={String(number.n)} />}
          {eventTitle('target', box, e)}
        </div>
        {renameHint(box)}
        <DeviceLine
          text={deviceLine([...(base?.devices ?? []), ...arriving.map((f) => f.device)])}
        />
        <TypeRows totals={addTotals(base?.totals ?? noTotals(), added)} added={added} />
        {(fits || shared !== null) && (
          <HintLine>
            {fits && <Pill tone="outline">passt zeitlich</Pill>}
            {shared === true && <Pill tone="gray">im Share</Pill>}
            {shared === false && <Pill tone="amber">noch nicht im Share</Pill>}
          </HintLine>
        )}
      </article>
    );
  };

  /** A share event: the same box as the target's, read only — no drop, no number, no arrival. */
  const shareBox = (s: ShareEvent): React.JSX.Element => {
    const box = `h:${s.path}`;
    const own = shareTotals.get(s.path);
    return (
      <article
        key={box}
        data-box={box}
        data-testid="import-share-event"
        aria-label={s.name}
        onPointerEnter={enter(box)}
        onPointerLeave={leave}
        className="relative rounded-[10px] border bg-gray-800 px-3 py-[11px] select-none"
        style={{ borderColor: lineColor(box) }}
      >
        <div className="h-7 flex items-center gap-2 min-w-0 font-semibold">
          {eventTitle('share', box, s)}
        </div>
        {renameHint(box)}
        <DeviceLine text={deviceLine(own?.devices ?? [])} />
        <TypeRows totals={own?.totals ?? noTotals()} />
        {targetKnown && !targetNames.has(s.name) && (
          <HintLine>
            <Pill tone="gray">nur im Share</Pill>
          </HintLine>
        )}
      </article>
    );
  };

  const draftBox = (d: Draft): React.JSX.Element => {
    const box = `n:${d.id}`;
    const number = numbers.get(box);
    const name = d.name.trim();
    const problem = name === '' ? null : eventNameProblem(name);
    const own = parts.filter((p) => p.target === box);
    // Where its parts went: a folder already on disk takes those within its gap (Task-9).
    const joined = [
      ...new Set(own.map((p) => boxOfPart.get(p)!).filter((b) => b.startsWith('e:'))),
    ].map((b) => eventByPath.get(b.slice(2))!.name);
    // Or into the new folder of another draft of the same name: one folder, shown once.
    const shared = [
      ...new Set(own.map((p) => boxOfPart.get(p)!).filter((b) => b.startsWith('n:') && b !== box)),
    ].map((b) => numbers.get(b)?.n);
    const sameName = name !== '' && events.some((e) => sameEventName(e.event, name));
    const hint = problem
      ? { text: problem, tone: 'text-red-400' }
      : shared.length > 0
        ? {
            text: `gleicher Name: ein Ordner mit Event ${shared.join(', ')}`,
            tone: 'text-blue-300',
          }
        : joined.length > 0
          ? {
              text: `geht zu ${joined.join(', ')}: gleicher Name, passt zeitlich`,
              tone: 'text-blue-300',
            }
          : sameName
            ? {
                text: 'Gleicher Name, passt zeitlich nicht: eigener Ordner',
                tone: 'text-amber-300',
              }
            : null;
    const suggestions = suggestEventNames(name, events).slice(0, 3);
    const added = addedOf(box);
    const arriving = filesOfBox.get(box) ?? [];
    const date = draftDate(d.id) ?? 'JJJJ-MM-TT';
    const z = zone(box);
    return (
      <article
        key={box}
        data-box={box}
        data-drop={box}
        data-testid="import-draft"
        aria-label={`Neues Event ${date}`}
        onPointerEnter={enter(box)}
        onPointerLeave={leave}
        className={`relative rounded-[10px] border bg-gray-800 px-3 py-[11px] select-none ${z.className}`}
        style={z.className ? undefined : { borderColor: lineColor(box) }}
      >
        <div className="h-7 flex items-center gap-2 min-w-0 font-semibold">
          {number && <Token color={number.color} label={String(number.n)} />}
          <span className="font-mono flex-none whitespace-nowrap">{date} -</span>
          <input
            ref={(el) => {
              if (el) draftInputs.current.set(d.id, el);
              else draftInputs.current.delete(d.id);
            }}
            type="text"
            value={d.name}
            onChange={(ev) => {
              const value = ev.target.value;
              edited();
              setDrafts((prev) => prev.map((x) => (x.id === d.id ? { ...x, name: value } : x)));
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') ev.currentTarget.blur();
            }}
            spellCheck={false}
            autoComplete="off"
            placeholder="Name…"
            aria-label={`Name für das neue Event ${date}`}
            aria-invalid={problem !== null}
            data-testid="import-draft-name"
            className={`min-w-0 flex-1 h-7 px-2 rounded-md font-mono text-[13px] bg-gray-900 border ${
              problem ? 'border-red-400' : 'border-gray-600'
            }`}
          />
        </div>
        <DeviceLine text={deviceLine(arriving.map((f) => f.device))} />
        <TypeRows totals={added} added={added} />
        <HintLine>
          <Pill tone="blue">neu</Pill>
          {hint && (
            <span className={`${hint.tone} break-words`} data-testid="import-draft-hint">
              {hint.text}
            </span>
          )}
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                edited();
                setDrafts((prev) => prev.map((x) => (x.id === d.id ? { ...x, name: s } : x)));
              }}
              className="px-2 py-0.5 rounded border border-gray-600 hover:bg-gray-700"
              data-testid="import-draft-suggestion"
            >
              {s}
            </button>
          ))}
        </HintLine>
      </article>
    );
  };

  /**
   * *Löschen* (Task-16): a target like an event's, at the end of the column. What is sent here is
   * never copied, and goes from the card with the originals, by the report's *Originale löschen*.
   */
  const deleteBox = (): React.JSX.Element => {
    const z = zone(DELETE);
    const own = totalsOf(marked);
    const count = KINDS.reduce((n, k) => n + own[k.type].files, 0);
    const parts = (['Photo', 'Video', 'Audio'] as const)
      .map((type) => KINDS.find((k) => k.type === type)!)
      .filter((k) => own[k.type].files > 0)
      .map((k) => `${formatCount(own[k.type].files)} ${kindWord(k, own[k.type].files)}`);
    return (
      <div
        data-box={DELETE}
        data-drop={DELETE}
        data-testid="import-delete-target"
        onPointerEnter={enter(DELETE)}
        onPointerLeave={leave}
        className={`relative rounded-[10px] border-2 px-[11px] py-2.5 ${
          z.className ||
          (count > 0 ? 'border-red-500/70 bg-gray-800' : 'border-dashed border-gray-600')
        }`}
      >
        <div className="h-7 flex items-center gap-2 font-semibold text-red-300">
          <Token color={DELETE_COLOR} label="✕" />
          <span className="truncate">Löschen</span>
        </div>
        <div className="pl-[26px] text-xs text-gray-300" data-testid="import-delete-target-info">
          {count > 0
            ? `${parts.join(', ')} ${count === 1 ? 'wird' : 'werden'} gelöscht`
            : z.over
              ? 'Loslassen: wird nicht kopiert'
              : 'Session hierher ziehen: nicht kopieren, mit den Originalen löschen'}
        </div>
      </div>
    );
  };

  const newZone = zone('new');
  const moreZone = zone('more');
  // Four columns down to 1280 px without a horizontal scroll: the target's box carries a fifth
  // figure (+new), so its column is the wider one; 48 px between columns holds the ports and lanes.
  const columns =
    'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)] gap-x-12';

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-gray-900 text-gray-100 text-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Import"
      data-testid="import-view"
      // Behind an open preview nothing takes the focus or a click: its state stays as it was.
      inert={preview !== null}
    >
      <div ref={scrollerRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        {/* --------------------------------------------------------- the band */}
        <div ref={bandRef} className="sticky top-0 z-20 bg-gray-900 border-b border-gray-700">
          <div className={`mx-auto max-w-[1600px] px-5 ${columns}`}>
            {heads.map((h) => (
              <div key={h.id} className="relative h-14 flex items-center gap-2 min-w-0">
                <h2 className="m-0 flex-none text-[13px] leading-5 font-bold tracking-wider uppercase text-gray-200">
                  {h.title}
                </h2>
                <span
                  className="flex-1 min-w-0 truncate text-[13px] text-gray-400"
                  data-testid={`import-head-${h.id}`}
                >
                  · {h.info}
                </span>
                <button
                  type="button"
                  onClick={() => setMenu(menu === h.id ? null : h.id)}
                  aria-label={`Menü ${h.title}`}
                  aria-haspopup="true"
                  aria-expanded={menu === h.id}
                  disabled={busy}
                  data-testid={`import-menu-${h.id}`}
                  className={`w-11 h-11 flex-none flex items-center justify-center rounded-lg border disabled:opacity-50 ${
                    menu === h.id
                      ? 'border-blue-500 bg-blue-900'
                      : 'border-transparent hover:bg-gray-800'
                  }`}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M4 7h16M4 12h16M4 17h16" />
                  </svg>
                </button>
                {menu === h.id && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      aria-hidden="true"
                      onClick={() => setMenu(null)}
                    />
                    <div
                      role="group"
                      aria-label={h.title}
                      className={`absolute ${h.id === 'src' ? 'left-0' : 'right-0'} top-[52px] z-20 w-[330px] max-w-[calc(100vw-24px)] flex flex-col gap-2 p-3 rounded-[10px] border border-gray-600 bg-gray-800 shadow-2xl`}
                    >
                      {h.id === 'src' && (
                        <button
                          type="button"
                          onClick={() => void addFolder()}
                          className="h-11 px-3.5 flex items-center gap-2 rounded-lg border border-gray-600 hover:bg-gray-700 text-left"
                          data-testid="import-add-folder"
                        >
                          Ordner hinzufügen…
                        </button>
                      )}
                      {h.id === 'ses' && (
                        <>
                          <label htmlFor="import-gap" className="text-gray-300">
                            Neue Session nach Lücke von
                          </label>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-gray-400 flex-none">1 min</span>
                            <input
                              id="import-gap"
                              type="range"
                              min={0}
                              max={GAP_STEPS.length - 1}
                              step={1}
                              value={gapStepIndex(gapMinutes)}
                              onChange={(e) => changeGap(Number(e.target.value))}
                              aria-valuetext={`mehr als ${gapLabel(gapMinutes, true)} Lücke`}
                              className="flex-1 min-w-0 h-11 accent-blue-500"
                              data-testid="import-gap"
                            />
                            <span className="text-xs text-gray-400 flex-none">24 h</span>
                          </div>
                          <output
                            htmlFor="import-gap"
                            className="text-center font-semibold tabular-nums"
                          >
                            {gapText}
                          </output>
                        </>
                      )}
                      {h.id === 'tgt' && (
                        <>
                          <span className="text-gray-300">Zielordner</span>
                          <div className="flex items-center gap-2">
                            <span className="flex-1 min-w-0 truncate font-mono font-semibold">
                              {root.trim() || '–'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void chooseRoot()}
                              className="h-11 px-3.5 rounded-lg border border-gray-600 hover:bg-gray-700"
                              data-testid="import-choose-root"
                            >
                              Ändern…
                            </button>
                          </div>
                        </>
                      )}
                      {h.id === 'shr' && (
                        <>
                          <span className="text-gray-300">Share-Ordner</span>
                          <div className="flex items-center gap-2">
                            <span className="flex-1 min-w-0 truncate font-mono font-semibold">
                              {shareRoot.trim() || '–'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void chooseShare()}
                              className="h-11 px-3.5 rounded-lg border border-gray-600 hover:bg-gray-700"
                              data-testid="import-choose-share"
                            >
                              Ändern…
                            </button>
                          </div>
                          <span className="text-xs text-gray-400">
                            Nur angezeigt: hier wird nichts kopiert oder geändert.
                          </span>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* ------------------------------------------------------ the columns */}
        <div
          ref={contentRef}
          className={`relative mx-auto max-w-[1600px] px-5 pt-4 pb-8 items-start ${columns}`}
        >
          <FlowLayer
            container={contentRef}
            sourceLinks={sourceLinks}
            eventLinks={eventLinks}
            pairLinks={pairLinks}
            highlight={highlight}
          />

          <section
            aria-label="Quellen"
            inert={busy}
            className="flex flex-col gap-4 min-w-0"
            data-testid="import-sources"
          >
            {sources.map(sourceBox)}
            {sources.length === 0 && (
              <p className="m-0 text-gray-400">
                Keine Wechseldatenträger gefunden. Einen Ordner fügt ☰ hinzu.
              </p>
            )}
          </section>

          <section
            aria-label="Sessions"
            inert={busy}
            className="flex flex-col gap-4 min-w-0"
            data-testid="import-sessions"
          >
            {sessions.map(sessionBox)}
            {undated.length > 0 && (
              <div
                className="relative rounded-[10px] border border-dashed border-gray-700 px-3 py-[11px]"
                data-testid="import-undated"
              >
                <div className="font-semibold">
                  {formatCount(undated.length)} Dateien ohne Datum
                </div>
                <div className="text-xs text-gray-400">werden nicht kopiert</div>
              </div>
            )}
            {tickedCount === 0 && <p className="m-0 text-gray-400">Keine Quelle angekreuzt.</p>}
            {tickedCount > 0 && !reading && sessions.length === 0 && undated.length === 0 && (
              <p className="m-0 text-gray-400">Keine Mediendateien.</p>
            )}
          </section>

          <section
            aria-label="Ziel"
            inert={busy}
            className="flex flex-col gap-4 min-w-0"
            data-testid="import-targets"
          >
            {mainList.map((item) =>
              item.existing
                ? existingBox(eventByPath.get(item.box.slice(2))!, true)
                : draftBox(draftById.get(item.box.slice(2))!),
            )}
            <div
              data-drop="new"
              data-testid="import-new-event"
              className={`relative rounded-[10px] border-2 border-dashed px-[11px] py-2.5 ${
                newZone.className || 'border-gray-600'
              }`}
            >
              <div
                className={`h-7 flex items-center gap-2 font-semibold ${newZone.over ? 'text-blue-100' : 'text-gray-200'}`}
              >
                <span aria-hidden="true">+</span>
                <span className="truncate">
                  {newZone.over && draggedSession
                    ? `Neues Event ${draggedSession.date}`
                    : 'Neues Event'}
                </span>
              </div>
              <div className="pl-5 text-xs text-gray-400">
                {newZone.over ? 'Loslassen legt es an' : 'Session hierher ziehen'}
              </div>
            </div>
            {others.length > 0 && (
              <button
                type="button"
                data-drop="more"
                onClick={() => setMoreOpen((v) => !v)}
                aria-expanded={moreOpen}
                data-testid="import-more"
                className={`min-h-[44px] flex items-center justify-between gap-2 px-3 rounded-[10px] border text-left text-gray-300 ${
                  moreZone.className || 'border-gray-700'
                }`}
              >
                <span>Weitere im Ziel ({others.length})</span>
                <span aria-hidden="true">{moreOpen ? '▴' : '▾'}</span>
              </button>
            )}
            {moreOpen && others.map((e) => existingBox(e, false))}
            {deleteBox()}
            {root.trim() === '' && (
              <p className="m-0 text-xs text-gray-400">Den Zielordner wählt ☰ dieser Spalte.</p>
            )}
            {root.trim() !== '' && events.length === 0 && (
              <p className="m-0 text-xs text-gray-400">Noch keine Events in {root.trim()}.</p>
            )}
          </section>

          <section
            aria-label="Share"
            className="flex flex-col gap-4 min-w-0"
            data-testid="import-share"
          >
            {shareMain.map(shareBox)}
            {shareOthers.length > 0 && (
              <button
                type="button"
                onClick={() => setShareMoreOpen((v) => !v)}
                aria-expanded={shareMoreOpen}
                data-testid="import-share-more"
                className="min-h-[44px] flex items-center justify-between gap-2 px-3 rounded-[10px] border border-gray-700 text-left text-gray-300"
              >
                <span>Weitere im Share ({shareOthers.length})</span>
                <span aria-hidden="true">{shareMoreOpen ? '▴' : '▾'}</span>
              </button>
            )}
            {shareMoreOpen && shareOthers.map(shareBox)}
            {shareRoot.trim() === '' && (
              <div className="flex flex-col items-start gap-2">
                <p className="m-0 text-xs text-gray-400">Kein Share-Ordner gewählt.</p>
                <button
                  type="button"
                  onClick={() => void chooseShare()}
                  className="h-11 px-3.5 rounded-lg border border-gray-600 hover:bg-gray-700"
                  data-testid="import-share-choose"
                >
                  Share-Ordner wählen…
                </button>
              </div>
            )}
            {shareRoot.trim() !== '' && !shareListing && (
              <p className="m-0 text-xs text-gray-400" data-testid="import-share-reading">
                lese {shareRoot.trim()}…
              </p>
            )}
            {shareListing?.error && (
              <p
                className="m-0 text-xs text-amber-300 break-words"
                data-testid="import-share-error"
              >
                {shareRoot.trim()} ist nicht lesbar: {shareListing.error}
              </p>
            )}
            {shareListing && !shareListing.error && shareEvents.length === 0 && (
              <p className="m-0 text-xs text-gray-400">Keine Events in {shareRoot.trim()}.</p>
            )}
          </section>
        </div>
      </div>

      {/* --------------------------------------------------------------- footer */}
      <footer className="flex-none bg-gray-800 border-t border-gray-700">
        <div className="mx-auto max-w-[1600px] px-5 min-h-16 py-2 flex items-center gap-4">
          <div className="flex-1 min-w-0 flex flex-col">
            <span className="font-semibold truncate" data-testid="import-summary">
              {groups.length > 0
                ? `→ ${groups.length} ${groups.length === 1 ? 'Event' : 'Events'}: ` +
                  (KINDS.filter((k) => runTotals[k.type].files > 0)
                    .map(
                      (k) =>
                        `${formatCount(runTotals[k.type].files)} ${kindWord(k, runTotals[k.type].files)} ${formatGb(runTotals[k.type].bytes)}`,
                    )
                    .join(' · ') || 'nichts Neues')
                : marked.length > 0
                  ? 'Nichts zu kopieren'
                  : 'Noch nichts zugeordnet'}
            </span>
            {marked.length > 0 && (
              <span className="text-xs text-red-300" data-testid="import-marked">
                {formatCount(marked.length)} {marked.length === 1 ? 'Datei' : 'Dateien'} zum Löschen
              </span>
            )}
            {loose > 0 && (
              <span className="text-xs text-gray-400" data-testid="import-unassigned">
                {loose} {loose === 1 ? 'Session' : 'Sessions'} ohne Ziel
              </span>
            )}
            {unnamed.length > 0 && (
              <span className="text-xs text-amber-300" data-testid="import-unnamed">
                {unnamed.length === 1
                  ? 'Ein neues Event braucht'
                  : `${unnamed.length} neue Events brauchen`}{' '}
                einen gültigen Namen
              </span>
            )}
            {planning && <span className="text-xs text-gray-400">plane…</span>}
            {planError && <span className="text-xs text-red-400">{planError}</span>}
            {status && (
              <span className="text-xs text-blue-200" role="status" data-testid="import-status">
                {status}
              </span>
            )}
          </div>
          <div className="flex-none flex gap-2">
            <button
              type="button"
              onClick={close}
              disabled={busy}
              className="h-11 px-3.5 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700 disabled:opacity-50"
              data-testid="import-close"
            >
              Schließen
            </button>
            {!sheetOpen && (runResult || offer || deleteResult) && (
              <button
                type="button"
                onClick={() => setSheetOpen(true)}
                className="h-11 px-3.5 rounded-lg border border-gray-600 hover:bg-gray-700"
                data-testid="import-show-report"
              >
                Bericht
              </button>
            )}
            <button
              type="button"
              onClick={rereadAll}
              disabled={!canReread}
              // Enter clicks a button on every repeat of a held key; only a fresh press counts.
              onKeyDown={(event) => {
                if (event.repeat) event.preventDefault();
              }}
              title={
                offer
                  ? 'Liest alle Quellen, Ziel und Share neu ein, nach einem zweiten Klick; „Originale löschen“ bleibt angeboten'
                  : 'Liest alle Quellen, Ziel und Share neu ein'
              }
              className={`h-11 px-3.5 rounded-lg border border-gray-600 disabled:opacity-50 ${
                rereadArmed ? 'bg-amber-700 hover:bg-amber-600' : 'hover:bg-gray-700'
              }`}
              data-testid="import-reread"
            >
              {rereadArmed ? 'Neu einlesen? Nochmal klicken' : 'Neu einlesen'}
            </button>
            <button
              type="button"
              onClick={() => void runCheck()}
              disabled={!canCheck}
              className="h-11 px-3.5 rounded-lg border border-gray-600 hover:bg-gray-700 disabled:opacity-50"
              data-testid="import-check"
            >
              {checking ? 'prüfe…' : 'Prüfen'}
            </button>
            <button
              type="button"
              onClick={() => void runCopy()}
              disabled={!canCopy}
              title={
                check?.ok ? undefined : 'Erst prüfen: Kopieren startet nur nach bestandener Prüfung'
              }
              className="h-11 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 font-semibold"
              data-testid="import-copy"
            >
              Kopieren
            </button>
          </div>
        </div>
      </footer>

      {sheetOpen && (
        <RunSheet
          check={check}
          copying={copying}
          copyProgress={copyProgress}
          runResult={runResult}
          offer={offer}
          deleting={deleting}
          deleteResult={deleteResult}
          canCopy={canCopy}
          onCopy={() => void runCopy()}
          onDelete={(runId) => void runDelete(runId)}
          onOpenFolder={onOpenFolder}
          onClose={() => setSheetOpen(false)}
        />
      )}

      {picker && pickerSession && (
        <TargetPicker
          title={`Ziel für ${spanLabel(pickerSession.start, pickerSession.end)}`}
          subtitle={`${deviceLine(pickerSession.files.map((f) => f.device))} · ${formatCount(pickerSession.files.length)} Dateien`}
          newDate={pickerSession.date}
          unassigned={(sessionTargets.get(picker.session)?.boxes.length ?? 0) === 0}
          deleting={(() => {
            const own = sessionTargets.get(picker.session);
            return !!own && !own.loose && own.boxes.length === 1 && own.boxes[0] === DELETE;
          })()}
          events={pickerEvents(pickerSession)}
          anchor={picker.anchor}
          onPick={(target) => {
            assign(picker.session, target);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}

      {preview && (
        <SessionPreview
          session={preview}
          isMarked={isMarked}
          onMark={markFiles}
          onClose={() => setPreview(null)}
        />
      )}

      {drag &&
        drag.sx !== null &&
        drag.sy !== null &&
        Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 12 && (
          <svg
            aria-hidden="true"
            className="fixed inset-0 w-full h-full z-[45] pointer-events-none"
          >
            <line
              x1={drag.sx}
              y1={drag.sy}
              x2={drag.x}
              y2={drag.y}
              stroke="#93c5fd"
              strokeWidth={2}
              strokeDasharray="6 5"
            />
            <path
              d="M-9 -5L0 0L-9 5Z"
              fill="#93c5fd"
              transform={`translate(${drag.x} ${drag.y}) rotate(${(Math.atan2(drag.y - drag.sy, drag.x - drag.sx) * 180) / Math.PI})`}
            />
          </svg>
        )}
      {drag && draggedSession && (
        <div
          aria-hidden="true"
          className="fixed left-0 top-0 z-50 pointer-events-none max-w-[320px] px-2.5 py-1.5 rounded-lg border border-blue-400 bg-blue-900 text-blue-50 text-[13px] font-semibold shadow-xl"
          style={{
            transform: `translate(${drag.x + 330 > window.innerWidth ? drag.x - 326 : drag.x + 18}px, ${Math.min(drag.y + 16, window.innerHeight - 60)}px)`,
          }}
        >
          {spanLabel(draggedSession.start, draggedSession.end)}
          {drag.over && ` → ${dropTitle(drag.over)}`}
        </div>
      )}
    </div>
  );
}
