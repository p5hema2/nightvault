import type { ImportDestination } from '@photo-culler/types';

/**
 * The import view's arrows, from the boxes' measured positions (`docs/design/import/BRIEF-3.md`,
 * rule 4): on the left one lane per source, branching to each session that holds its files, an
 * arrowhead per session; on the right the sessions of an event merging into one lane, one
 * arrowhead at the event. Ported from the draft's `route` and `lanes`. Pure: the view measures,
 * this draws. Right of the events, a thin grey line without a head ties an event to the share's
 * folder of the same name (Task-17): nothing flows there, the two only correspond.
 */

/** A box as measured, relative to the arrows' layer, with the centres of its three rows. */
export interface BoxGeometry {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Video, Photo, Audio; empty for a box without the rows. */
  rows: number[];
}

/** A source's files in one session: one branch of the source's lane. */
export interface SourceLink {
  source: string;
  session: string;
  color: string;
  /** What most of these files are: the branch meets the session at that row. */
  type: ImportDestination;
  /** What most of the source's files are: its lane leaves the source at that row. */
  sourceType: ImportDestination;
  /** The boxes whose hover lights this branch. */
  keys: string[];
}

/** A session's files going to one event box. */
export interface EventLink {
  session: string;
  event: string;
  color: string;
  keys: string[];
}

/** A target event and the share's event of the identical folder name. */
export interface PairLink {
  event: string;
  share: string;
  keys: string[];
}

export interface Stroke {
  /** The lane it belongs to: halos are drawn per lane, so a later lane crosses with a gap. */
  lane: string;
  color: string;
  keys: string[];
  d: string;
  /** A correspondence, not a flow: drawn thin. */
  thin?: boolean;
}

export interface Arrowhead {
  lane: string;
  color: string;
  keys: string[];
  x: number;
  y: number;
}

export interface Flow {
  strokes: Stroke[];
  heads: Arrowhead[];
}

const ROW_INDEX: Record<ImportDestination, number> = { Video: 0, Photo: 1, Audio: 2 };
/** The pair lines' grey: a line that carries no files takes no event's colour. */
export const PAIR_COLOR = '#6b7280';
const round = (v: number): number => Math.round(v * 10) / 10;

/**
 * Out horizontally, along the lane at `xm` vertically, in horizontally; corners of 6 px radius.
 */
export function route(x0: number, y0: number, xm: number, y1: number, x1: number): string {
  if (Math.abs(y1 - y0) < 2) return `M${round(x0)} ${round(y1)}H${round(x1)}`;
  const down = y1 > y0;
  const s = down ? 1 : -1;
  const r = Math.max(0, Math.min(6, Math.abs(y1 - y0) / 2, xm - x0, x1 - xm));
  let d = `M${round(x0)} ${round(y0)}H${round(xm - r)}`;
  if (r > 0) d += `A${round(r)} ${round(r)} 0 0 ${down ? 1 : 0} ${round(xm)} ${round(y0 + s * r)}`;
  d += `V${round(y1 - s * r)}`;
  if (r > 0) d += `A${round(r)} ${round(r)} 0 0 ${down ? 0 : 1} ${round(xm + r)} ${round(y1)}`;
  return `${d}H${round(x1)}`;
}

interface LaneSpec {
  outs: { x: number; y: number }[];
  ins: { x: number; y: number }[];
}

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length <= 1) return [[...list]];
  return list.flatMap((x, i) =>
    permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]),
  );
}

/**
 * Each id's lane x between `x0` and `x0 + room`: the order with the fewest crossings, and without
 * two lines running close beside each other. Every order is tried up to six lanes; beyond that the
 * given order stands.
 */
export function lanes(
  ids: readonly string[],
  x0: number,
  room: number,
  spec: (id: string) => LaneSpec,
): Record<string, number> {
  const step = ids.length > 1 ? Math.max(4, Math.min(10, room / (ids.length - 1))) : 0;
  const specs = new Map(ids.map((id) => [id, spec(id)]));
  type Seg =
    | { id: string; h: true; x0: number; x1: number; y: number }
    | { id: string; h: false; x: number; y0: number; y1: number };
  const score = (order: readonly string[]): number => {
    const segs: Seg[] = [];
    order.forEach((id, i) => {
      const x = Math.round(x0 + i * step);
      const q = specs.get(id)!;
      const ys = [...q.outs, ...q.ins].map((o) => o.y);
      for (const o of q.outs) segs.push({ id, h: true, x0: o.x, x1: x, y: o.y });
      for (const o of q.ins) segs.push({ id, h: true, x0: x, x1: o.x, y: o.y });
      segs.push({ id, h: false, x, y0: Math.min(...ys), y1: Math.max(...ys) });
    });
    let n = 0;
    segs.forEach((a, i) => {
      for (const b of segs.slice(i + 1)) {
        if (a.id === b.id) continue;
        if (a.h && b.h) {
          if (Math.abs(a.y - b.y) < 10 && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 2) n += 20;
          continue;
        }
        if (!a.h && !b.h) continue;
        const h = (a.h ? a : b) as Extract<Seg, { h: true }>;
        const v = (a.h ? b : a) as Extract<Seg, { h: false }>;
        if (v.x > h.x0 + 1 && v.x < h.x1 - 1 && h.y > v.y0 + 1 && h.y < v.y1 - 1) n += 1;
      }
    });
    return n;
  };
  let best: readonly string[] = ids;
  let bestScore = score(ids);
  if (ids.length <= 6) {
    for (const order of permutations(ids)) {
      const v = score(order);
      if (v < bestScore) {
        bestScore = v;
        best = order;
      }
    }
  }
  return Object.fromEntries(best.map((id, i) => [id, Math.round(x0 + i * step)]));
}

/** The middle row of a box, or its middle where it has no rows. */
const middle = (b: BoxGeometry): number =>
  b.rows.length === 3 ? b.rows[1]! : Math.round((b.top + b.bottom) / 2);

const rowOf = (b: BoxGeometry, type: ImportDestination): number =>
  b.rows.length === 3 ? b.rows[ROW_INDEX[type]]! : middle(b);

/** The arrows for the measured `boxes`; a link whose box is not measured is left out. */
export function flow(
  boxes: Readonly<Record<string, BoxGeometry>>,
  sourceLinks: readonly SourceLink[],
  eventLinks: readonly EventLink[],
  pairLinks: readonly PairLink[] = [],
): Flow {
  const strokes: Stroke[] = [];
  const heads: Arrowhead[] = [];

  const left = sourceLinks.filter((l) => boxes[l.source] && boxes[l.session]);
  if (left.length > 0) {
    const sources = [...new Set(left.map((l) => l.source))];
    const xs = Math.max(...sources.map((s) => boxes[s]!.right));
    const xt = Math.min(...left.map((l) => boxes[l.session]!.left));
    // Where each branch meets its session: on the row of what it brings, fanned out ±6 px where
    // several sources bring the same type.
    const entry = new Map<string, number>();
    for (const session of new Set(left.map((l) => l.session))) {
      for (const type of ['Video', 'Photo', 'Audio'] as const) {
        const incoming = left.filter((l) => l.session === session && l.type === type);
        const y = rowOf(boxes[session]!, type);
        incoming.forEach((l, i) => {
          const n = incoming.length;
          entry.set(
            `${l.source}>${session}`,
            Math.round(y + (n > 1 ? -6 + (12 * i) / (n - 1) : 0)),
          );
        });
      }
    }
    const exitY = (source: string): number =>
      rowOf(boxes[source]!, left.find((l) => l.source === source)!.sourceType);
    const laneX = lanes(sources, xs + 8, xt - xs - 28, (s) => ({
      outs: [{ x: boxes[s]!.right, y: exitY(s) }],
      ins: left
        .filter((l) => l.source === s)
        .map((l) => ({ x: boxes[l.session]!.left, y: entry.get(`${l.source}>${l.session}`)! })),
    }));
    for (const l of left) {
      const y1 = entry.get(`${l.source}>${l.session}`)!;
      const x1 = boxes[l.session]!.left;
      const lane = `s${l.source}`;
      strokes.push({
        lane,
        color: l.color,
        keys: l.keys,
        d: route(boxes[l.source]!.right - 2, exitY(l.source), laneX[l.source]!, y1, x1 - 6),
      });
      heads.push({ lane, color: l.color, keys: l.keys, x: x1 - 1, y: y1 });
    }
  }

  const right = eventLinks.filter((l) => boxes[l.session] && boxes[l.event]);
  if (right.length > 0) {
    const events = [...new Set(right.map((l) => l.event))].sort(
      (a, b) => boxes[a]!.top - boxes[b]!.top,
    );
    const xr = Math.max(...right.map((l) => boxes[l.session]!.right));
    const xe = Math.min(...events.map((e) => boxes[e]!.left));
    // Straight in where a session already lies level with the event; else at the event's row
    // nearest to its sessions.
    const entry = new Map<string, number>();
    for (const e of events) {
      const ys = right.filter((l) => l.event === e).map((l) => middle(boxes[l.session]!));
      const box = boxes[e]!;
      const rows = box.rows.length === 3 ? box.rows : [middle(box)];
      const avg = ys.reduce((a, y) => a + y, 0) / ys.length;
      const level = ys.find((y) => y >= rows[0]! - 11 && y <= rows[rows.length - 1]! + 11);
      entry.set(
        e,
        level ?? rows.reduce((a, y) => (Math.abs(y - avg) < Math.abs(a - avg) ? y : a), rows[0]!),
      );
    }
    const laneX = lanes(events, xr + 14, xe - xr - 34, (e) => ({
      outs: right
        .filter((l) => l.event === e)
        .map((l) => ({ x: boxes[l.session]!.right, y: middle(boxes[l.session]!) })),
      ins: [{ x: boxes[e]!.left, y: entry.get(e)! }],
    }));
    for (const e of events) {
      const incoming = right.filter((l) => l.event === e);
      const y1 = entry.get(e)!;
      const lane = `e${e}`;
      for (const l of incoming) {
        const s = boxes[l.session]!;
        strokes.push({
          lane,
          color: l.color,
          keys: l.keys,
          d: route(s.right, middle(s), laneX[e]!, y1, boxes[e]!.left - 6),
        });
      }
      heads.push({
        lane,
        color: incoming[0]!.color,
        keys: [...new Set(incoming.flatMap((l) => l.keys))],
        x: boxes[e]!.left - 1,
        y: y1,
      });
    }
  }
  const pairs = pairLinks.filter((l) => boxes[l.event] && boxes[l.share]);
  if (pairs.length > 0) {
    const id = (l: PairLink): string => `${l.event}>${l.share}`;
    const byId = new Map(pairs.map((l) => [id(l), l]));
    const xr = Math.max(...pairs.map((l) => boxes[l.event]!.right));
    const xs = Math.min(...pairs.map((l) => boxes[l.share]!.left));
    const laneX = lanes([...byId.keys()], xr + 8, xs - xr - 16, (k) => {
      const l = byId.get(k)!;
      return {
        outs: [{ x: boxes[l.event]!.right, y: middle(boxes[l.event]!) }],
        ins: [{ x: boxes[l.share]!.left, y: middle(boxes[l.share]!) }],
      };
    });
    for (const [k, l] of byId) {
      const e = boxes[l.event]!;
      const s = boxes[l.share]!;
      strokes.push({
        lane: `p${k}`,
        color: PAIR_COLOR,
        keys: l.keys,
        d: route(e.right, middle(e), laneX[k]!, middle(s), s.left),
        thin: true,
      });
    }
  }
  return { strokes, heads };
}
