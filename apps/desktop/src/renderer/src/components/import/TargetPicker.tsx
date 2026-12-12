import { useEffect, useRef, useState } from 'react';
import { Token } from './MediaBox';

/**
 * Where a session goes, without dragging: *Ohne Ziel*, *Neues Event*, then the events of the run
 * and the rest of the target, those that fit in time first, and last *Löschen* (Task-16). Opened
 * from a session's port, or by a drop on *Weitere im Ziel*.
 */

export interface PickerEvent {
  /** The target it sets: `e:<path>` or `n:<id>`; `d`, *Löschen*, is a tile of its own. */
  target: string;
  title: string;
  color?: string;
  number?: number;
  /** Within the session gap of the session being placed. */
  fits: boolean;
  /** Already the session's whole target. */
  current: boolean;
}

/** At most this many events are tiles; a search narrows the rest. */
const MAX_TILES = 10;

export function TargetPicker({
  title,
  subtitle,
  newDate,
  unassigned,
  deleting,
  events,
  anchor,
  onPick,
  onClose,
}: {
  title: string;
  subtitle: string;
  /** The date a new event would take, `YYYY-MM-DD`. */
  newDate: string;
  /** The session has no target at all. */
  unassigned: boolean;
  /** Every file of the session is marked for deletion. */
  deleting: boolean;
  events: readonly PickerEvent[];
  /** Where it opens: the right and top edge of what opened it, in the viewport. */
  anchor: { x: number; y: number } | null;
  onPick: (target: 'none' | 'new' | string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);

  const q = query.trim().toLowerCase();
  const shown = events.filter((e) => !q || e.title.toLowerCase().includes(q));
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const style = anchor
    ? {
        left: Math.max(8, Math.min(anchor.x + 8, vw - 368)),
        top: Math.max(8, Math.min(anchor.y - 24, vh - 488)),
      }
    : { left: Math.max(8, (vw - 360) / 2), top: Math.round(vh * 0.1) };

  const tile = (
    key: string,
    label: React.ReactNode,
    sub: string | null,
    token: React.ReactNode,
    onClick: () => void,
    current = false,
    testId?: string,
  ): React.JSX.Element => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      aria-pressed={current}
      data-testid={testId}
      className={`w-full flex items-center gap-2 px-3 py-1.5 min-h-[40px] text-left rounded-lg border bg-gray-900 hover:bg-gray-700 ${
        current ? 'border-gray-400' : 'border-gray-700'
      }`}
    >
      {token}
      <span className="flex-1 min-w-0 font-semibold break-words">{label}</span>
      {sub && <span className="flex-none text-xs text-gray-300">{sub}</span>}
    </button>
  );

  return (
    <>
      <div className="fixed inset-0 z-40" aria-hidden="true" onClick={onClose} />
      <div
        role="dialog"
        aria-label={title}
        data-testid="import-picker"
        className="fixed z-50 w-[360px] max-h-[480px] overflow-y-auto flex flex-col gap-2 p-3 rounded-xl border border-gray-600 bg-gray-800 shadow-2xl text-sm"
        style={style}
      >
        <div className="flex items-center gap-3">
          <span className="flex-1 min-w-0 flex flex-col">
            <strong className="break-words">{title}</strong>
            <span className="text-xs text-gray-400">{subtitle}</span>
          </span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="w-9 h-9 flex-none rounded-lg border border-gray-600 hover:bg-gray-700"
          >
            ×
          </button>
        </div>
        {events.length > 8 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Event suchen"
            aria-label="Event suchen"
            className="w-full h-9 px-2 rounded-md border border-gray-600 bg-gray-900"
          />
        )}
        {tile(
          'none',
          'Ohne Ziel',
          unassigned ? 'aktuell' : 'bleibt auf der Karte',
          <span
            aria-hidden="true"
            className="w-[18px] h-[18px] flex-none rounded-full border-2 border-gray-400"
          />,
          () => onPick('none'),
          unassigned,
          'import-pick-none',
        )}
        {tile(
          'new',
          <span className="text-blue-200">Neues Event</span>,
          newDate,
          <Token color="#1e3a8a" label="+" />,
          () => onPick('new'),
          false,
          'import-pick-new',
        )}
        {shown.slice(0, MAX_TILES).map((e) =>
          tile(
            e.target,
            <span className="font-mono">
              {e.title}
              {e.fits && (
                <span className="ml-2 font-sans text-xs text-blue-200 border border-blue-500 rounded-full px-2">
                  passt zeitlich
                </span>
              )}
            </span>,
            e.current ? 'aktuelles Ziel' : null,
            e.number ? (
              <Token color={e.color ?? 'transparent'} label={String(e.number)} />
            ) : (
              <span
                aria-hidden="true"
                className="w-[18px] h-[18px] flex-none rounded-full border border-gray-600"
              />
            ),
            () => onPick(e.target),
            e.current,
            'import-pick-event',
          ),
        )}
        {shown.length > MAX_TILES && (
          <span className="text-xs text-gray-400">
            {shown.length - MAX_TILES} weitere: Suche verfeinern
          </span>
        )}
        {tile(
          'delete',
          <span className="text-red-300">Löschen</span>,
          deleting ? 'aktuell' : 'nicht kopieren, mit den Originalen löschen',
          <Token color="#ef4444" label="✕" />,
          () => onPick('d'),
          deleting,
          'import-pick-delete',
        )}
      </div>
    </>
  );
}
