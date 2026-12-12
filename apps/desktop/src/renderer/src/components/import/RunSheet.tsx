import { useEffect, useRef, useState } from 'react';
import type {
  ImportCheckResult,
  ImportCopyStatus,
  ImportDeleteResult,
  ImportProgress,
  ImportRunResult,
} from '@photo-culler/types';
import { baseName, formatCount, formatGb } from '../../lib/import-format';

/**
 * The run's panel: the check, the copy's progress, the report per event folder and, as a step of
 * its own, *Originale löschen*. One run over every assignment (Task-9); the delete under Task-4's
 * rules — two clicks, only what this run copied and verified, and what was marked *Löschen* in it
 * (Task-16).
 */

/** An armed *Originale löschen* falls back to its first state after this long. */
export const DISARM_MS = 6000;

/**
 * A second click sooner than this after arming is ignored: the two halves of a double-click are
 * not two decisions. A held Enter is stopped at its repeats instead (`DeleteOriginals`).
 */
export const MIN_CONFIRM_MS = 500;

/** The delete a copy left to offer: main's run id, what it verified and was marked, where from. */
export interface DeleteOffer {
  runId: number;
  count: number;
  /** Files marked for deletion, which have no copy: the marked media and their companions. */
  marked: number;
  /** Of those, the media the view counted as *zum Löschen*: the rest are their companions. */
  markedMedia: number;
  sources: string[];
  /** The event folders the run copied into: not renamed while the offer stands (Task-19). */
  folders: string[];
  /** Their names, as the view shows them. */
  titles: string[];
  /** The sources of the run that are read-only: their originals stay. */
  readOnly: string[];
}

export function RunSheet({
  check,
  copying,
  copyProgress,
  runResult,
  offer,
  deleting,
  deleteResult,
  canCopy,
  onCopy,
  onDelete,
  onOpenFolder,
  onClose,
}: {
  check: ImportCheckResult | null;
  copying: boolean;
  copyProgress: ImportProgress | null;
  runResult: ImportRunResult | null;
  offer: DeleteOffer | null;
  deleting: boolean;
  deleteResult: ImportDeleteResult | null;
  canCopy: boolean;
  onCopy: () => void;
  onDelete: (runId: number) => void;
  onOpenFolder: (folder: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const busy = copying || deleting;
  return (
    <div
      role="dialog"
      aria-label="Prüfen und Kopieren"
      data-testid="import-sheet"
      className="fixed left-0 right-0 top-[10vh] mx-auto z-50 w-[560px] max-w-[calc(100vw-32px)] max-h-[80vh] overflow-y-auto p-4 rounded-xl border border-gray-600 bg-gray-800 shadow-2xl text-xs space-y-3"
    >
      <div className="flex items-center gap-3">
        <strong className="flex-1 text-sm">Prüfen und Kopieren</strong>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="px-2 py-1 rounded border border-gray-600 hover:bg-gray-700 disabled:opacity-50"
          data-testid="import-sheet-close"
        >
          Schließen
        </button>
      </div>
      {check && !copying && !runResult && (
        <CheckList check={check} canCopy={canCopy} onCopy={onCopy} />
      )}
      {copying && <CopyProgress progress={copyProgress} />}
      {runResult && <RunReport result={runResult} onOpen={onOpenFolder} deleting={deleting} />}
      {(offer || deleteResult) && (
        <div className="space-y-1 pt-3 border-t border-gray-700" data-testid="import-delete-panel">
          {deleteResult && <DeleteReport result={deleteResult} />}
          {offer && (
            <>
              <p className="text-gray-400">
                Löscht nur, was dieser Lauf geprüft kopiert hat und was zum Löschen markiert ist;
                Nicht-Zugeordnetes, nicht Unterstütztes und PRIVATE/ bleiben. Vor dem Bewerten
                löschen: eine danach geänderte Kopie hält ihr Original auf der Karte.
              </p>
              {offer.readOnly.length > 0 && (
                <p className="text-amber-300" data-testid="import-delete-readonly">
                  {offer.readOnly.join(', ')} schreibgeschützt: dort bleiben die Originale
                  {offer.marked > 0 && ' und die markierten Dateien'}
                </p>
              )}
              <DeleteOriginals
                offer={offer}
                deleting={deleting}
                onDelete={() => onDelete(offer.runId)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CheckList({
  check,
  canCopy,
  onCopy,
}: {
  check: ImportCheckResult;
  canCopy: boolean;
  onCopy: () => void;
}): React.JSX.Element {
  return (
    <div data-testid="import-checks" className="space-y-1">
      <ul className="space-y-0.5">
        {check.checks.map((c, i) => (
          <li key={`${i}-${c.name}`} className={c.ok ? 'text-gray-400' : 'text-red-400'}>
            {c.ok ? '✓' : '✗'} {c.name}
            {c.detail && <span className="text-gray-500"> — {c.detail}</span>}
          </li>
        ))}
      </ul>
      <p className={check.ok ? 'text-green-400' : 'text-red-400'}>
        {check.ok
          ? `${formatCount(check.copyFiles)} Dateien, ${formatGb(check.copyBytes)} zu kopieren`
          : 'Kopieren ist gesperrt, bis die Prüfung besteht'}
      </p>
      {check.ok && (
        <button
          type="button"
          onClick={onCopy}
          disabled={!canCopy}
          className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 font-semibold"
          data-testid="import-sheet-copy"
        >
          Kopieren
        </button>
      )}
    </div>
  );
}

function CopyProgress({ progress }: { progress: ImportProgress | null }): React.JSX.Element {
  const share = progress && progress.totalBytes > 0 ? progress.doneBytes / progress.totalBytes : 0;
  return (
    <div data-testid="import-copy-progress">
      <p className="text-gray-300">
        {progress
          ? `kopiere ${progress.doneFiles} von ${progress.totalFiles} Dateien · ` +
            `${formatGb(progress.doneBytes)} von ${formatGb(progress.totalBytes)}`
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
    <div className="space-y-1" data-testid="import-report">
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
 * Two clicks, the second within `DISARM_MS` and no sooner than `MIN_CONFIRM_MS`: the delete is
 * permanent, and an armed button left standing would turn any later stray click into it. The
 * armed label names the sources, because folders can be read as well as cards.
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
  // Both counts, apart: a marked file has no copy anywhere.
  const companions = Math.max(0, offer.marked - offer.markedMedia);
  const what =
    offer.marked > 0
      ? `${offer.count} kopierte Originale und ${offer.marked} markierte Dateien ohne Kopie` +
        (companions > 0 ? ` (davon ${companions} Begleitdateien)` : '')
      : `${offer.count} Originale`;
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
      className={`px-2 py-1 rounded text-left disabled:opacity-50 ${
        armed ? 'bg-red-600 hover:bg-red-700 font-medium' : 'bg-gray-700 hover:bg-gray-600'
      }`}
      data-testid="import-delete"
    >
      {deleting
        ? 'lösche…'
        : armed
          ? `Wirklich ${what} endgültig aus ${offer.titles.join(', ')} löschen? Nochmal klicken`
          : `Originale löschen (${offer.count} geprüft kopiert${
              offer.marked > 0 ? `, ${offer.marked} markiert` : ''
            })`}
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
          {result.marked > 0 && (
            <span className="text-green-400"> · {result.marked} markierte gelöscht</span>
          )}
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
