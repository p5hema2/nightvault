// managed by the flow -- an update replaces this file
import * as pools from './pools.mjs';
import { HOLDS, PENDING, laneShows, liveLanding, liveSession } from './verbs.mjs';
import { LANE_STATES } from './words.mjs';
import { workOf } from './workstate.mjs';

export const FINISHED = ['done', 'dropped', 'uat'];
export const SETTLED = ['done', 'dropped', 'uat', 'deferred'];
export const LEGEND_ORDER = ['pending', 'todo', 'reopened', 'needs-input', 'wip', 'uat', 'done', 'deferred'];
export const PHRASE_ORDER = ['needs-input', 'reopened', 'todo', 'pending', 'deferred', 'elsewhere', 'uat'];
export const OTHER_MACHINE = "another machine's";

const numberOf = (id) => Number(/(\d+)$/.exec(String(id))?.[1] ?? 0);
const byId = (a, b) => numberOf(a.id) - numberOf(b.id);

export function statusOf(state, row) {
  const status = state?.tickets?.[row.id]?.status ?? row.status ?? null;
  if (status !== 'todo' && status !== 'reopened') return status;
  const progress = state?.progress?.[row.id];
  if (progress) return progress.stopped === 'needs-input' ? 'needs-input' : 'wip';
  return workOf(state, row.id)?.state === OTHER_MACHINE ? 'wip' : status;
}

export function sectionKind(statuses) {
  if (!statuses.length) return 'empty';
  if (statuses.some((status) => !SETTLED.includes(status))) return 'open';
  if (statuses.some((status) => status === 'uat' || status === 'deferred')) return 'built';
  return 'done';
}

export const sectionStatuses = (state, section) => (section?.tickets ?? []).map((row) => statusOf(state, row));

export const { blockBuilt, blockFinished } = pools;

export const isFinishedBlock = (state, section) => Boolean(section) && blockFinished(sectionStatuses(state, section));

export const isBuiltBlock = (state, section) => Boolean(section) && blockBuilt(sectionStatuses(state, section));

const hideable = (state, section) => !section.was && !section.archive && isFinishedBlock(state, section);

export const finishedCount = (state) => (state?.plan ?? []).filter((section) => hideable(state, section)).length;

export const hiddenBlocks = (state, hide) =>
  new Set(hide ? (state?.plan ?? []).filter((section) => hideable(state, section)).map((section) => section.id) : []);

export function countOf(statuses) {
  const counts = {};
  for (const status of statuses) counts[status ?? 'unknown'] = (counts[status ?? 'unknown'] ?? 0) + 1;
  return counts;
}

export function blockPercent(statuses) {
  const counts = countOf(statuses);
  const counted = statuses.length - (counts.dropped ?? 0);
  if (!counted) return statuses.length ? 100 : 0;
  return Math.round(((counts.done ?? 0) / counted) * 100);
}

export function planSummary(state) {
  const sections = Array.isArray(state?.plan) ? state.plan : [];
  const counts = {};
  const kinds = { open: 0, empty: 0, built: 0, done: 0 };
  const wip = [];
  let rows = 0;
  for (const section of sections) {
    const statuses = sectionStatuses(state, section);
    kinds[sectionKind(statuses)] += 1;
    for (const [status, n] of Object.entries(countOf(statuses))) counts[status] = (counts[status] ?? 0) + n;
    rows += statuses.length;
    const here = statuses.filter((status) => status === 'wip').length;
    if (here) wip.push({ id: section.id, n: here });
  }
  const dropped = counts.dropped ?? 0;
  const counted = rows - dropped;
  const done = counts.done ?? 0;
  return {
    counts,
    rows,
    counted,
    done,
    dropped,
    pct: counted ? Math.round((done / counted) * 100) : 0,
    wip,
    wipCount: wip.reduce((sum, one) => sum + one.n, 0),
    kinds,
    sections: sections.length,
  };
}

export const planIds = (state) => new Set((state?.plan ?? []).flatMap((section) => (section.tickets ?? []).map((row) => row.id)));

export const noPoolOpen = (state, section) => pools.noPoolOf(state, section)?.n ?? 0;

export function decisions(state) {
  const placed = planIds(state);
  const tickets = Object.values(state?.tickets ?? {});
  const at = (status) => tickets.filter((ticket) => ticket.status === status);
  const needs = at('needs-input');
  const uat = at('uat');
  const noPool = (state?.plan ?? []).map((section) => noPoolOpen(state, section)).filter(Boolean);
  return {
    needsInput: { n: needs.length, backlog: needs.filter((ticket) => !placed.has(ticket.id)).length },
    uat: { n: uat.length, outside: uat.filter((ticket) => !placed.has(ticket.id)).length },
    noPool: { sections: noPool.length, tickets: noPool.reduce((sum, n) => sum + n, 0) },
  };
}

export function leadingFinished(state, section) {
  const rows = section?.tickets ?? [];
  let end = 0;
  while (end < rows.length && FINISHED.includes(statusOf(state, rows[end]))) end += 1;
  const lead = rows.slice(0, end).map((row) => row.id);
  return { rows: lead, held: lead.filter((id) => workOf(state, id)) };
}

export function backlogRows(state) {
  const placed = planIds(state);
  return Object.values(state?.tickets ?? {})
    .filter((ticket) => !placed.has(ticket.id))
    .sort(byId)
    .map((ticket) => ({ id: ticket.id, status: ticket.status }));
}

const lanesOf = (state) => (Array.isArray(state?.lanes) ? state.lanes : []);
const shown = (state, verb, lane) => laneShows(state, verb, { lane: `${state?.machine ?? ''}/${lane.id}` })?.state ?? null;

function sharedKey(state, lane) {
  const read = typeof pools.laneState === 'function' ? pools.laneState(lane, state) : null;
  if (typeof read === 'string') return LANE_STATES[read] ? read : null;
  if (read?.key && LANE_STATES[read.key]) return read.key;
  const word = read?.word ?? read?.label ?? null;
  return word ? (Object.keys(LANE_STATES).find((key) => LANE_STATES[key].word === word) ?? null) : null;
}

export function laneKey(state, lane) {
  if (!lane) return 'idle';
  const shared = sharedKey(state, lane);
  if (shared) return shared;
  const session = liveSession(lane) ?? lane.session ?? null;
  if (lane.removing) return 'removing';
  if (lane.start) return 'starting';
  if (lane.session?.asks || lane.session?.activity?.urgent) return 'dialog';
  const pause = shown(state, 'lane-pause', lane);
  if (pause === PENDING) return 'pausing';
  if (pause === HOLDS) return 'paused';
  const stop = shown(state, 'lane-stop', lane);
  if (stop === PENDING) return 'stopping';
  if (stop === HOLDS) return 'stopped';
  if (lane.marks?.paused) return 'paused';
  if (lane.marks?.pause) return 'pausing';
  if (lane.runs && (lane.session?.paneAlive === false || lane.landing?.paneAlive === false)) return 'gone';
  if (lane.runs && lane.marks?.finish) return 'finishing';
  if (lane.runs && liveLanding(lane)) return 'landing';
  if (lane.runs && session) return 'working';
  if (lane.runs) return 'waits';
  return 'idle';
}

export function laneOfTicket(state, id) {
  const work = workOf(state, id);
  if (!work || work.state === OTHER_MACHINE) return { work, lane: null, key: null };
  const claim = (state?.coordination?.claims ?? []).find((one) => one.id === id && !one.gone);
  const laneId = work.lane?.id ?? String(claim?.lane ?? '').split('/').pop();
  const lane = work.lane ?? lanesOf(state).find((one) => one.id === laneId) ?? null;
  return { work, lane, id: laneId || null, key: laneKey(state, lane) };
}

export const laneWords = (key) => LANE_STATES[key] ?? LANE_STATES.idle;

const rowId = (row) => (typeof row === 'string' ? row : row?.id);
const isReal = (row) => !row?.was;

function locate(plan, id) {
  for (let s = 0; s < plan.length; s += 1) {
    const at = plan[s].tickets.findIndex((row) => isReal(row) && rowId(row) === id);
    if (at !== -1) return { s, at };
  }
  return null;
}

function moveTicket(plan, move) {
  const found = locate(plan, move.id);
  const current = found ? plan[found.s].tickets[found.at] : null;
  const target = move.block === null || move.block === undefined ? null : plan.findIndex((section) => section.id === move.block);
  if (move.block !== null && move.block !== undefined && target === -1) return plan;
  const ghost = { ...(typeof current === 'object' && current ? current : { id: move.id }), ghost: true };
  if (found) {
    const tickets = plan[found.s].tickets;
    const before = found.at === 0 ? null : tickets.slice(0, found.at).findLast(isReal)?.id ?? null;
    const same = !current.ghost && target === found.s && (move.after ?? null) === before;
    plan[found.s] = { ...plan[found.s], tickets: tickets.map((row, at) => (at === found.at && !current.ghost && !same ? { id: move.id, was: true } : row)) };
    if (same) {
      plan[found.s].tickets[found.at] = ghost;
      return plan;
    }
    if (current.ghost) plan[found.s].tickets = plan[found.s].tickets.filter((row, at) => at !== found.at);
  }
  if (target === null) return plan;
  const rows = plan[target].tickets;
  const afterAt = move.after ? rows.findIndex((row) => isReal(row) && rowId(row) === move.after) : -1;
  const at = move.after && afterAt !== -1 ? afterAt + 1 : 0;
  plan[target] = { ...plan[target], tickets: [...rows.slice(0, at), ghost, ...rows.slice(at)] };
  return plan;
}

function moveSection(plan, move) {
  const from = plan.findIndex((section) => section.id === move.id && !section.was);
  if (from === -1) return plan;
  const section = plan[from];
  const ghost = { ...section, ghost: true };
  const next = [...plan];
  if (section.ghost) next.splice(from, 1);
  else next[from] = { id: section.id, title: section.title, tickets: [], was: true };
  const afterAt = move.after ? next.findIndex((one) => one.id === move.after && !one.was) : -1;
  next.splice(move.after && afterAt !== -1 ? afterAt + 1 : 0, 0, ghost);
  return next;
}

export function planView(plan, moves = []) {
  if (!Array.isArray(plan)) return plan;
  let view = plan.map((section) => ({ ...section, tickets: [...(section.tickets ?? [])] }));
  for (const move of moves ?? []) {
    if (move?.kind === 'ticket') view = moveTicket(view, move);
    else if (move?.kind === 'section') view = moveSection(view, move);
    else if (move?.kind === 'add-section') view = [...view, { id: null, title: move.title ?? '', tickets: [], ghost: true, adding: true }];
  }
  return view;
}
