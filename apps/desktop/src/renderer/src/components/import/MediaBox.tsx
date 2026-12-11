import type { ReactNode } from 'react';
import type { ImportDestination } from '@photo-culler/types';
import { KINDS, formatCount, formatGb, kindWord, type Totals } from '../../lib/import-format';

/**
 * The one box of the import view: a title, the device line, three fixed rows Videos, Fotos,
 * Audio — each a count and GB in tabular figures and fixed columns, "–" in grey for none — and an
 * optional hint line. Nothing else goes in it (`docs/design/import/BRIEF-3.md`, rule 1): a source,
 * a session and an event show the same thing, grouped differently.
 */

const ICONS: Record<ImportDestination, string> = {
  Video: 'M3 7h12v10H3zM15 11l6-3.5v9L15 13',
  Photo: 'M3 8h4l2-3h6l2 3h4v11H3zM9 13.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  Audio: 'M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2',
};

function TypeIcon({ type }: { type: ImportDestination }): React.JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-gray-400"
    >
      <path d={ICONS[type]} />
    </svg>
  );
}

/**
 * The three rows. `added`, on an event box, is what the import brings per row, shown as "+N" in
 * the accent colour; `port` goes into the Fotos row, at the box's right edge.
 */
export function TypeRows({
  totals,
  added,
  port,
}: {
  totals: Totals;
  added?: Totals;
  port?: ReactNode;
}): React.JSX.Element {
  const columns = added
    ? 'grid-cols-[16px_minmax(3.4em,1fr)_minmax(4.2em,1.2fr)_minmax(4.6em,1fr)_minmax(4.2em,1fr)]'
    : 'grid-cols-[16px_minmax(3.4em,1fr)_minmax(4.2em,1.3fr)_minmax(4.6em,1fr)]';
  return (
    <>
      {KINDS.map((kind) => {
        const { files, bytes } = totals[kind.type];
        const plus = added?.[kind.type].files ?? 0;
        return (
          <div
            key={kind.type}
            data-row={kind.type}
            data-testid={`row-${kind.type}`}
            className={`relative grid ${columns} gap-x-2 items-center h-[22px] text-[13px] tabular-nums ${
              files ? 'text-gray-100' : 'text-gray-400'
            } ${port !== undefined ? 'pr-2.5' : ''}`}
          >
            <TypeIcon type={kind.type} />
            <span className="text-right whitespace-nowrap">{files ? formatCount(files) : '–'}</span>
            <span className="truncate">{kindWord(kind, files)}</span>
            <span className="text-right whitespace-nowrap">{files ? formatGb(bytes) : '–'}</span>
            {added && (
              <span className="text-right whitespace-nowrap font-semibold text-blue-300">
                {plus ? `+${formatCount(plus)}` : ''}
              </span>
            )}
            {kind.type === 'Photo' && port}
          </div>
        );
      })}
    </>
  );
}

export type PillTone = 'amber' | 'gray' | 'blue' | 'outline';

const PILL_TONE: Record<PillTone, string> = {
  amber: 'bg-amber-950 text-amber-300 border-amber-950',
  gray: 'bg-gray-700 text-gray-200 border-gray-700',
  blue: 'bg-blue-900 text-blue-100 border-blue-900',
  outline: 'bg-transparent text-blue-200 border-blue-500',
};

export function Pill({
  tone,
  children,
  title,
}: {
  tone: PillTone;
  children: ReactNode;
  title?: string;
}): React.JSX.Element {
  return (
    <span
      title={title}
      className={`text-xs leading-4 font-semibold px-2 py-px rounded-full whitespace-nowrap border ${PILL_TONE[tone]}`}
    >
      {children}
    </span>
  );
}

/** A coloured dot, with an event's number on it where it has one. */
export function Token({ color, label }: { color: string; label?: string }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className="w-[18px] h-[18px] flex-none inline-flex items-center justify-center rounded-full text-[11px] leading-none font-bold text-gray-900"
      style={{ background: color }}
    >
      {label}
    </span>
  );
}

/** The device line; a single line, cut with an ellipsis. */
export function DeviceLine({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="h-5 mb-1 text-xs leading-5 text-gray-400 truncate" data-testid="box-devices">
      {text || '–'}
    </div>
  );
}

/** The hint line: pills and short words, shown only when there is one. */
export function HintLine({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs">{children}</div>;
}
