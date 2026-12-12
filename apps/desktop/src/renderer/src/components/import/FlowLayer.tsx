import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  flow,
  type Arrowhead,
  type BoxGeometry,
  type EventLink,
  type PairLink,
  type SourceLink,
  type Stroke,
} from '../../lib/flow-arrows';

/**
 * The arrows between the columns, an SVG layer over the content. It lives inside the page's
 * one scroller, so scrolling moves it with the boxes and needs no new measure; a resize, a box
 * growing or any change of ticks, gap or assignment re-measures — after every render, and from a
 * ResizeObserver on the content and its columns.
 */

/** The page background: each line's halo, so a line drawn later crosses with a small gap. */
const HALO = '#111827';

export function FlowLayer({
  container,
  sourceLinks,
  eventLinks,
  pairLinks,
  highlight,
}: {
  container: React.RefObject<HTMLElement | null>;
  sourceLinks: readonly SourceLink[];
  eventLinks: readonly EventLink[];
  /** Target and share events of one name: thin grey lines, no heads. */
  pairLinks: readonly PairLink[];
  /** The hovered box: its paths stand out, the rest fade. */
  highlight: string | null;
}): React.JSX.Element {
  const [boxes, setBoxes] = useState<Record<string, BoxGeometry>>({});
  const signature = useRef('');

  const measure = useCallback(() => {
    const el = container.current;
    if (!el) return;
    const c = el.getBoundingClientRect();
    const out: Record<string, BoxGeometry> = {};
    el.querySelectorAll<HTMLElement>('[data-box]').forEach((b) => {
      const r = b.getBoundingClientRect();
      if (!r.height) return;
      const rows = [...b.querySelectorAll('[data-row]')].map((q) => {
        const z = q.getBoundingClientRect();
        return Math.round((z.top + z.bottom) / 2 - c.top);
      });
      out[b.dataset.box!] = {
        left: Math.round(r.left - c.left),
        right: Math.round(r.right - c.left),
        top: Math.round(r.top - c.top),
        bottom: Math.round(r.bottom - c.top),
        rows,
      };
    });
    const next = JSON.stringify(out);
    if (next !== signature.current) {
      signature.current = next;
      setBoxes(out);
    }
  }, [container]);

  // After every render: the boxes may have moved with anything that changed.
  useLayoutEffect(() => measure());

  useEffect(() => {
    const el = container.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    void document.fonts?.ready.then(() => measure());
    return () => observer.disconnect();
  }, [container, measure]);

  const { strokes, heads } = useMemo(
    () => flow(boxes, sourceLinks, eventLinks, pairLinks),
    [boxes, sourceLinks, eventLinks, pairLinks],
  );

  const lit = (item: { keys: string[] }): boolean =>
    highlight === null || item.keys.includes(highlight);

  /** Per lane: halos first, then the lines, then the heads. */
  const pass = (lines: Stroke[], tips: Arrowhead[], on: boolean): React.JSX.Element[] => {
    const out: React.JSX.Element[] = [];
    const laneIds = [...new Set([...lines.map((s) => s.lane), ...tips.map((h) => h.lane)])];
    for (const lane of laneIds) {
      const own = lines.filter((s) => s.lane === lane);
      own.forEach((s, i) =>
        out.push(
          <path
            key={`h${on}${lane}${i}`}
            d={s.d}
            fill="none"
            stroke={HALO}
            strokeWidth={s.thin ? 5 : 7}
          />,
        ),
      );
      own.forEach((s, i) =>
        out.push(
          <path
            key={`l${on}${lane}${i}`}
            d={s.d}
            fill="none"
            stroke={s.color}
            strokeWidth={s.thin ? 1 : highlight !== null && on ? 2.5 : 2}
            opacity={on ? 1 : 0.16}
            data-testid="flow-line"
            data-lane={lane}
          />,
        ),
      );
      tips
        .filter((h) => h.lane === lane)
        .forEach((h, i) =>
          out.push(
            <path
              key={`t${on}${lane}${i}`}
              d={`M${h.x - 8} ${h.y - 4.5}L${h.x} ${h.y}L${h.x - 8} ${h.y + 4.5}Z`}
              fill={h.color}
              opacity={on ? 1 : 0.16}
              data-testid="flow-head"
            />,
          ),
        );
    }
    return out;
  };

  return (
    <svg
      aria-hidden="true"
      data-testid="import-arrows"
      className="absolute left-0 top-0 w-full h-full overflow-visible pointer-events-none"
    >
      {pass(
        strokes.filter((s) => !lit(s) || highlight === null),
        heads.filter((h) => !lit(h) || highlight === null),
        highlight === null,
      )}
      {highlight !== null && pass(strokes.filter(lit), heads.filter(lit), true)}
    </svg>
  );
}
