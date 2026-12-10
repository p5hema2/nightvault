// managed by the flow -- an update replaces this file
import { isLive } from './commands.mjs';
import { planView } from './plan-view.mjs';

export const ARROW_MS = 600;
export const CHAIN_MS = 10_000;
export const ARROWS_FILTERED = 'Arrow keys move tickets only while nothing is filtered; the Actions menu still moves it.';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const placesWords = (n) => plural(n, 'place');

export const arrowTitle = ({ id, steps }) => `Move ${id} ${steps < 0 ? 'up' : 'down'} ${placesWords(Math.abs(steps))}`;

export const arrowWhere = (keys) => `${plural(keys, 'arrow key')}, one write`;

export function moveTitle(body) {
  if (body.kind === 'add-section') return `Add the block ${body.title}`;
  if (body.kind === 'section') return body.after ? `Move ${body.id} after ${body.after}` : `Move ${body.id} to the top`;
  if (body.block === null || body.block === undefined) return `Move ${body.id} to the backlog`;
  return body.after ? `Move ${body.id} in ${body.block}, after ${body.after}` : `Move ${body.id} to the top of ${body.block}`;
}

export function pushArrow(pending, { kind, id, step, body }, now = Date.now()) {
  const same = pending && pending.kind === kind && pending.id === id;
  const flush = pending && !same ? pending : null;
  const base = same ? pending : { kind, id, steps: 0, keys: 0, last: now, body, origin: body };
  return { flush, pending: { ...base, steps: base.steps + step, keys: base.keys + 1, last: now, body } };
}

export function arrowSettle(pending) {
  if (!pending || pending.steps === 0) return null;
  return { body: pending.body, title: arrowTitle(pending), where: arrowWhere(pending.keys) };
}

const bodyOf = (entry) => entry.target ?? {};

const addKept = (entry) => entry.verb === 'plan-add' && !entry.dismissed && (entry.phase === 'refused' || entry.phase === 'failed');
const taking = (entry) => entry.phase === 'done' && Boolean(entry.taking);

export const relevant = (entry) => entry.verb === 'plan-move' ? isLive(entry) || taking(entry) : entry.verb === 'plan-add' ? isLive(entry) || taking(entry) || addKept(entry) : false;

export function movesOf(entries, pending = null) {
  const out = entries.filter(relevant).map((entry) => ({ ...bodyOf(entry), settled: taking(entry) }));
  if (pending && pending.steps !== 0) out.push({ ...pending.body, settled: false });
  return out;
}

const idOf = (move) => (move.kind === 'add-section' ? null : move.id);

export function placedPlan(plan, entries = [], pending = null) {
  if (!Array.isArray(plan)) return plan;
  const moves = movesOf(entries, pending);
  if (!moves.length) return plan;
  const view = planView(
    plan,
    moves.map(({ settled, ...move }) => move),
  );
  const last = new Map();
  for (const move of moves) if (idOf(move)) last.set(`${move.kind}:${move.id}`, move);
  const settled = new Set([...last].filter(([, move]) => move.settled).map(([key]) => key));
  if (!settled.size) return view;
  const rowDone = (row) => settled.has(`ticket:${row.id}`);
  return view
    .filter((section) => !(section.was && settled.has(`section:${section.id}`)))
    .map((section) => {
      const done = section.ghost && settled.has(`section:${section.id}`);
      const tickets = (section.tickets ?? [])
        .filter((row) => !(row.was && rowDone(row)))
        .map((row) => (row.ghost && rowDone(row) ? { ...row, ghost: false } : row));
      return { ...section, ghost: done ? false : section.ghost, tickets };
    });
}

export const realSections = (view) => (view ?? []).filter((section) => section.id !== null && !section.was);
export const blockIsEmpty = (view, id) => {
  const block = realSections(view).find((section) => section.id === id);
  return Boolean(block) && (block.tickets ?? []).length === 0;
};
export const sectionOrder = (view) => realSections(view).map((section) => section.id);
export const blockOrder = (view) => realSections(view).filter((section) => !section.archive).map((section) => section.id);
export const ticketOrder = (view, sectionId) => (realSections(view).find((section) => section.id === sectionId)?.tickets ?? []).filter((row) => !row.was).map((row) => row.id);

export function stampFor(chain, stateStamp, now = Date.now()) {
  if (chain?.stamp && now - chain.at < CHAIN_MS && chain.stamp !== stateStamp) return chain.stamp;
  return stateStamp ?? null;
}

export function afterStep(order, id, step) {
  const place = order.indexOf(id);
  const target = place + step;
  if (place === -1 || target < 0 || target >= order.length) return undefined;
  const rest = order.filter((one) => one !== id);
  return target === 0 ? null : rest[target - 1];
}

export function refusalReason(reply, { id = 'it', status = '' } = {}) {
  if (reply?.reason === 'stale') return 'the plan changed on another board meanwhile';
  if (reply?.reason === 'locked') return `${id} is not landed yet, so its place is fixed`;
  if (reply?.reason === 'failed') return 'the plan writer failed; the board shows the plan as the remote holds it now, which may hold the change';
  if (reply?.reason === 'coordination') return 'the coordination branch could not be written; the board shows the plan as the remote holds it now';
  const line = String(reply?.error ?? `the board answered ${status}`).split('\n')[0].replace(/\s+--\s+/g, '; ').replace(/[.\s]+$/, '');
  return line;
}
