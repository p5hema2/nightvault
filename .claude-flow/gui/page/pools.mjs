// managed by the flow -- an update replaces this file
import { laneItems, laneLeftovers, queuePlace } from './attention.mjs';
import { lineRead } from './line-state.mjs';
import { HOLDS, PENDING, laneShows, liveLanding, liveSession, sectionOfTicket } from './verbs.mjs';
import { LANE_STATES, LANE_STATE_ORDER, listWords, plural, sessionState, statusWord, stepWord } from './words.mjs';

export const POOLS_TITLE =
  'a pool is an ordered list of blocks and tickets; a lane walks its own list of pools in order and takes the first ready ticket';

export const EMPTY_POOL = 'empty: no block and no ticket';

const lanesOf = (state) => (Array.isArray(state?.lanes) ? state.lanes : []);
const waitsWithoutSession = (lane) => Boolean(lane.waits) && lane.session?.paneAlive !== true;
const POOL_LANE = /^lane-[1-9]\d*$/;
export const isLaneId = (id) => POOL_LANE.test(String(id ?? ''));
export const listOf = (lane) => (Array.isArray(lane?.pools) ? lane.pools : []);
const lists = (lane, name) => lane.kind === 'pool' && listOf(lane).includes(name);
export const laneHeading = (id, name) => (name ? `${id} · ${name}` : id);
export const byLaneNumber = (a, b) => Number(/\d+$/.exec(a.id)?.[0] ?? 0) - Number(/\d+$/.exec(b.id)?.[0] ?? 0) || String(a.id).localeCompare(String(b.id));

export const NO_LANE = 'no lane lists it';

export function poolRows(state) {
  if (!Array.isArray(state?.pools) || !Array.isArray(state?.lanes)) return null;
  const lanes = lanesOf(state);
  return state.pools.map(({ name, items = [], creating = false }) => ({
    name,
    items,
    ...(creating ? { creating: true } : {}),
    empty: items.length ? null : EMPTY_POOL,
    lanes: lanes.filter((lane) => lists(lane, name)).sort(byLaneNumber),
    noLane: NO_LANE,
  }));
}

export const OUTSIDE_TITLE = 'These lanes take nothing from a pool and end after their own tickets.';

export function waitingOutside(state) {
  return lanesOf(state)
    .filter((lane) => lane.kind !== 'pool' && waitsWithoutSession(lane))
    .sort(byLaneNumber);
}

export function poolsOfTicket(state, id) {
  if (!Array.isArray(state?.pools)) return null;
  const block = sectionOfTicket(state, id)?.id ?? null;
  const names = state.pools
    .filter((pool) => (pool.items ?? []).some((item) => item.ticket === id || (block != null && item.block === block)))
    .map((pool) => pool.name);
  return [...new Set(names)];
}

export const NO_POOL = { word: 'in no pool' };

const inWork = (state, id) => Boolean(holderOf(state, id));

export function noPoolTickets(state, sectionId) {
  if (!Array.isArray(state?.pools)) return [];
  return openTickets(state, sectionId).filter((id) => !inWork(state, id) && !poolsOfTicket(state, id).length);
}

const ticketsInNoPool = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'} in no pool`;

export function noPoolOf(state, section) {
  const n = noPoolTickets(state, section?.id).length;
  if (!n) return null;
  const title =
    n === 1
      ? 'no pool holds this open ticket, by its block or on its own: no lane takes it by itself'
      : 'no pool holds these open tickets, by their block or on their own: no lane takes them by itself';
  return { n, word: ticketsInNoPool(n), title };
}

const untaken = (state) => new Set(untakenPools(state));

export function poolCell(state, id) {
  const status = statusOf(state, id);
  if (!status || !openStatuses(state).includes(status)) return { text: '', title: '', warn: false };
  const held = poolsOfTicket(state, id);
  if (!held) return { text: '', title: '', warn: false };
  if (!held.length) {
    return inWork(state, id)
      ? { text: NO_POOL.word, title: `no pool holds ${id}; a lane builds it`, warn: false }
      : { text: NO_POOL.word, title: `no pool holds ${id}: no lane takes it by itself`, warn: true };
  }
  const loose = untaken(state);
  const text = held.map((name) => (loose.has(name) ? `${name} (no lane takes from it)` : name)).join(', ');
  return { text, title: text, warn: false };
}

export const NO_POOL_LIST = 'no pool';

const ACTIVE_STATES = ['working', 'gate', 'landing'];

export const START_STEPS = [
  ['claim', 'claim'],
  ['worktree', 'worktree'],
  ['setup', 'project setup'],
  ['session', 'session'],
];

const lengthOf = (since, now) => {
  const minutes = Math.max(0, Math.round((now - (Date.parse(since) || now)) / 60e3));
  return minutes < 1 ? 'under a minute' : `${minutes} min`;
};

export function startSteps(start, now = Date.now()) {
  const at = START_STEPS.findIndex(([phase]) => phase === start?.phase);
  return START_STEPS.map(([, word], index) => ({ word, current: index === at, ...(index === at ? { length: lengthOf(start.since, now) } : {}) }));
}

export function laneWork(lane) {
  if (lane?.start) return { ticket: lane.start.ticket, state: 'starts', more: 0, start: lane.start };
  const held = Array.isArray(lane?.tickets) ? lane.tickets : [];
  const ranked = [...held].sort((a, b) => Number(!ACTIVE_STATES.includes(a.state)) - Number(!ACTIVE_STATES.includes(b.state)));
  if (ranked.length) return { ticket: ranked[0].id, state: ranked[0].state, more: ranked.length - 1 };
  if (lane?.session?.ticket && lane.session.paneAlive) return { ticket: lane.session.ticket, state: 'working', more: 0 };
  return null;
}

export function laneRows(state, assignments = state?.poolAssignments ?? []) {
  const known = lanesOf(state).filter((lane) => isLaneId(lane.id));
  const read = Array.isArray(assignments);
  const rows = (read ? assignments : []).filter((one) => isLaneId(one.lane));
  const ids = [...new Set([...known.map((lane) => lane.id), ...rows.map((one) => one.lane)])];
  return ids
    .map((id) => {
      const lane = known.find((one) => one.id === id) ?? null;
      const row = rows.find((one) => one.lane === id) ?? null;
      return {
        id,
        runs: Boolean(lane?.runs),
        name: row ? (row.name ?? null) : read ? null : (lane?.displayName ?? null),
        pools: row ? row.pools : read ? [] : listOf(lane),
        work: laneWork(lane),
        removing: Boolean(lane?.removing),
        adding: Boolean(row?.adding),
        lane,
      };
    })
    .sort(byLaneNumber);
}

const laneTarget = (state, id) => ({ lane: `${state?.machine ?? ''}/${id}` });
const markOfPaused = (lane) => Boolean(lane?.marks?.paused || lane?.marks?.pause);
const landingLane = (lane) => ({ id: lane.id, runs: lane.runs, session: lane.landing, marks: { end: lane.landing?.end ?? null } });
const holdsAny = (lane) => Boolean((lane?.tickets ?? []).length || (lane?.parked ?? []).length || lane?.landing);

export function dialogOpen(lane) {
  if (!lane) return false;
  if (sessionState(lane)?.ask) return true;
  return Boolean(lane.landing && sessionState(landingLane(lane))?.ask);
}

function laneStateKey(lane, state) {
  if (!lane) return 'idle';
  if (lane.removing) return 'removing';
  if (lane.start) return 'starting';
  if (dialogOpen(lane)) return 'dialog';
  const pause = laneShows(state, 'lane-pause', laneTarget(state, lane.id));
  if (pause?.state === PENDING) return 'pausing';
  if (pause?.state === HOLDS || (!lane.runs && markOfPaused(lane))) return 'paused';
  const stop = laneShows(state, 'lane-stop', laneTarget(state, lane.id));
  if (stop?.state === PENDING) return 'stopping';
  if (stop?.state === HOLDS) return 'stopped';
  if (!lane.runs) return 'idle';
  if (lane.session?.paneAlive === false || lane.landing?.paneAlive === false) return 'gone';
  if (lane.marks?.finish) return 'finishing';
  if (liveLanding(lane)) return 'landing';
  if (liveSession(lane) || holdsAny(lane)) return 'working';
  return 'waits';
}

export function laneState(lane, state) {
  const key = laneStateKey(lane, state);
  return { key, ...LANE_STATES[key] };
}

const HELD_WORDS = {
  working: 'working',
  gate: 'in the gate',
  landing: 'landing',
  resting: 'resting',
  paused: 'paused',
  parked: 'parked',
  stopped: 'stopped',
  claimed: 'claimed, no session',
};

export const heldWord = (held) => HELD_WORDS[held?.state] ?? String(held?.state ?? '–');

function wordOfHeld(lane, id, held) {
  if (lane?.session?.ticket === id && lane.session.paneAlive === true) return sessionState(lane)?.word ?? 'working';
  if (lane?.landing?.ticket === id && lane.landing.paneAlive === true) return sessionState(landingLane(lane))?.word ?? 'landing';
  return heldWord(held);
}

const parkedWords = (one, lines) =>
  one.landing
    ? 'landing'
    : (lines?.[one.ticket]?.words ??
      (Number.isFinite(one.position) ? `parked · number ${one.position} in the merge queue` : 'parked, not queued'));

export function laneHeld(lane, lines = null) {
  if (!lane) return [];
  const rows = [];
  const seen = new Set();
  const add = (id, word) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    rows.push({ id, word });
  };
  const current = laneWork(lane);
  if (current?.start) add(current.ticket, 'starting');
  for (const held of lane.tickets ?? []) add(held.id, wordOfHeld(lane, held.id, held));
  if (current && !current.start) add(current.ticket, wordOfHeld(lane, current.ticket, { id: current.ticket, state: current.state }));
  if (lane.landing?.ticket) add(lane.landing.ticket, lane.landing.fix === true ? 'fixes its branch' : 'landing');
  for (const parked of lane.parked ?? []) add(parked.ticket, parkedWords(parked, lines));
  if (current && !current.start) rows.sort((a, b) => Number(b.id === current.ticket) - Number(a.id === current.ticket));
  return rows;
}

function queueFact(state, ticket) {
  if (!ticket) return null;
  const place = queuePlace(state, ticket);
  if (!place) return null;
  const read = lineRead(state, ticket);
  if (!read) return null;
  if (place > 1) return [read.words];
  if (!read.holds) return [read.words];
  const note = state?.progress?.[ticket]?.note;
  return [{ b: 'Holds the merge slot' }, note ? ` · ${note}` : ''];
}

export function laneFacts(lane, state, { pools = null, now = Date.now() } = {}) {
  const key = laneStateKey(lane, state);
  if (key === 'removing') return ['Lands what it holds, then the lane goes'];
  if (key === 'starting') {
    const steps = startSteps(lane.start, now);
    const at = steps.findIndex((step) => step.current);
    if (at < 0) return null;
    return [`Step ${at + 1} of ${steps.length}: `, { b: stepWord(steps[at].word) }, ` · for ${steps[at].length}`];
  }
  const ticket = laneWork(lane)?.ticket ?? null;
  const queue = queueFact(state, ticket);
  if (lane?.runs && lane.marks?.finish) return ['Ends after this ticket · ', ...(queue ?? [{ b: 'Resume' }, ' cancels the finish'])];
  if (key === 'pausing') return ['Its commands are being frozen · ', { b: 'Resume' }, ' carries it on'];
  if (key === 'paused') return [lane.waits?.room ? 'Waits until the lane limit has room · ' : 'Its commands are frozen · ', { b: 'Resume' }, ' carries it on'];
  if (key === 'stopped') return ['Its session committed and ended · ', { b: 'Resume' }, ' reopens it'];
  if (queue) return queue;
  if (Array.isArray(pools) && !pools.length && !holdsAny(lane)) return ['Its list holds no pool, so it takes no ticket: ', { b: 'Add…' }, ' picks one.'];
  return null;
}

const SEGMENT_TONES = { working: 'run', landing: 'run', starting: 'run', pausing: 'attn', paused: 'attn' };
const NEEDS_A_PERSON = new Set(['dialog', 'gone']);

function limitTail(state) {
  const limits = state?.limits;
  const active = limits?.running?.machine;
  const limit = limits?.effective;
  if (!Number.isFinite(active) || !Number.isFinite(limit)) return null;
  const account = limits?.account?.inForce;
  const machine = limits?.machine?.inForce;
  const parts = [Number.isFinite(account) ? `the account allows ${account}` : null, Number.isFinite(machine) ? `this machine ${machine}` : null].filter(Boolean);
  return {
    active,
    limit,
    reached: active >= limit,
    room: Math.max(0, limit - active),
    words: active >= limit ? 'the lane limit is reached' : `room for ${limit - active} more under the lane limit`,
    title: `At most ${plural(limit, 'ticket')} ${limit === 1 ? 'is' : 'are'} active at once on this machine${parts.length ? `: ${parts.join(', ')}` : ''}.`,
  };
}

export function laneSummary(state, rows = laneRows(state)) {
  const counts = new Map();
  const named = new Map();
  for (const row of rows) {
    const key = laneStateKey(row.lane, state);
    named.set(key, (named.get(key) ?? 0) + 1);
    if (!NEEDS_A_PERSON.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const segments = LANE_STATE_ORDER.filter((key) => counts.get(key)).map((key) => ({
    key,
    count: counts.get(key),
    word: LANE_STATES[key].word.toLowerCase(),
    tone: SEGMENT_TONES[key] ?? (key === 'finishing' ? null : 'idle'),
    st: key === 'finishing' ? 'uat' : null,
    hollow: !SEGMENT_TONES[key] && key !== 'finishing',
  }));
  const listed = [...named.entries()].map(([key, count]) => `${count} ${LANE_STATES[key].word.toLowerCase()}`);
  return {
    segments,
    runs: rows.some((row) => row.runs),
    lanes: rows.length,
    title: rows.length ? `${plural(rows.length, 'lane')}: ${listed.join(', ')}` : 'no lane',
    tail: limitTail(state),
  };
}

export function laneRecords(state) {
  const all = laneLeftovers(state);
  return { pids: new Map(all.filter((one) => one.exists && one.pid).map((one) => [one.lane, one.pid])), rows: all.filter((one) => !one.exists) };
}

export function leftoverText(record) {
  const named = [
    record.claims.length ? `${record.claims.length === 1 ? 'Its claim' : 'Its claims'} on ${listWords(record.claims)}` : null,
    record.session ? 'a record of its session' : null,
    record.pid ? 'a record of its run' : null,
  ].filter(Boolean);
  if (!named.length) return 'No lane here any more.';
  const joined = listWords(named);
  return `No lane here any more. ${joined.charAt(0).toUpperCase()}${joined.slice(1)} stayed.`;
}

export const laneProblems = (state, id, now = Date.now()) => laneItems(state, now, id);

const DEFAULT_OPEN = ['todo', 'reopened', 'wip', 'needs-input'];
const openStatuses = (state) => state?.statuses?.open ?? DEFAULT_OPEN;
const statusOf = (state, id, fallback = null) => state?.tickets?.[id]?.status ?? fallback;

export const FINISHED = ['uat', 'done', 'dropped'];

export const blockFinished = (statuses) => statuses.length > 0 && statuses.every((status) => FINISHED.includes(status));

export const BUILT = [...FINISHED, 'deferred'];

export const blockBuilt = (statuses) => statuses.length > 0 && statuses.every((status) => BUILT.includes(status));
const DEPENDS_MET = new Set(['uat', 'done']);

function holderOf(state, id) {
  for (const lane of lanesOf(state)) {
    if ((lane.tickets ?? []).some((one) => one.id === id) || lane.start?.ticket === id) return lane.id;
  }
  const claim = (state?.coordination?.claims ?? []).find((one) => one.id === id && !one.gone);
  if (!claim) return null;
  const host = String(claim.lane ?? '');
  const at = host.lastIndexOf('/');
  const lane = at < 0 ? host : host.slice(at + 1);
  return at >= 0 && state?.machine && host.slice(0, at) !== state.machine ? `${lane} of another machine` : lane;
}

export function readiness(state, id, fallback = null) {
  const status = statusOf(state, id, fallback);
  if (!openStatuses(state).includes(status)) return { kind: 'closed', status };
  if (status === 'needs-input') return { kind: 'needs-input' };
  const lane = holderOf(state, id);
  if (lane || status === 'wip') return { kind: 'work', lane };
  const unmet = (state?.tickets?.[id]?.depends ?? []).filter((other) => !DEPENDS_MET.has(statusOf(state, other)));
  if (unmet.length) return { kind: 'after', unmet };
  return { kind: 'ready' };
}

const sectionOf = (state, id) => (state?.plan ?? []).find((section) => section.id === id) ?? null;

function claimRank(state, row) {
  const ticket = state?.tickets?.[row.id];
  const status = ticket?.status ?? row.status;
  if (['todo', 'reopened'].includes(status) && ticket?.type === 'bug') return 0;
  return status === 'reopened' ? 1 : 2;
}

export function openTickets(state, sectionId) {
  const open = openStatuses(state);
  return (sectionOf(state, sectionId)?.tickets ?? [])
    .filter((row) => open.includes(statusOf(state, row.id, row.status)))
    .map((row, index) => ({ row, rank: claimRank(state, row), index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row.id);
}

const itemIds = (state, item) => (item.ticket ? (openStatuses(state).includes(statusOf(state, item.ticket)) ? [item.ticket] : []) : openTickets(state, item.block));

function tally(state, ids) {
  const counts = { open: ids.length, ready: 0, work: 0, after: 0, needsInput: 0 };
  for (const id of ids) {
    const kind = readiness(state, id).kind;
    if (kind === 'ready') counts.ready += 1;
    else if (kind === 'work') counts.work += 1;
    else if (kind === 'after') counts.after += 1;
    else if (kind === 'needs-input') counts.needsInput += 1;
  }
  return counts;
}

export function splitTitle(counts) {
  const parts = [
    counts.ready ? `${counts.ready} ready` : null,
    counts.work ? `${counts.work} in work` : null,
    counts.after ? `${counts.after} wait for other tickets` : null,
    counts.needsInput ? `${counts.needsInput} needs input` : null,
  ].filter(Boolean);
  return `${counts.open} open${parts.length ? `: ${parts.join(', ')}` : ''}`;
}

export const BACKLOG_BLOCK = 'Backlog';

export function ticketEntryLabel(state, id) {
  const ticket = state?.tickets?.[id] ?? null;
  const title = ticket?.title ?? null;
  const block = ticket ? (sectionOfTicket(state, id)?.id ?? BACKLOG_BLOCK) : null;
  return { block, id, title, hover: [block, id, title].filter(Boolean).join(' · ') };
}

export function entryCount(state, item) {
  if (item.ticket) {
    const read = readiness(state, item.ticket);
    if (!state?.tickets?.[item.ticket]) return { word: 'not in the plan', quiet: true, title: 'No ticket of this name is on the base branch' };
    const word =
      read.kind === 'ready'
        ? 'ready'
        : read.kind === 'work'
          ? 'in work'
          : read.kind === 'after'
            ? `after ${read.unmet.length === 1 ? read.unmet[0] : plural(read.unmet.length, 'ticket')}`
            : read.kind === 'needs-input'
              ? 'needs input'
              : statusWord(read.status);
    const tone = { ready: { tone: 'ok' }, work: { st: 'wip' }, 'needs-input': { st: 'needs-input' } }[read.kind] ?? null;
    return { word, ...(tone ?? { quiet: true }), title: read.kind === 'after' ? `waits for ${listWords(read.unmet)}` : word };
  }
  const section = sectionOf(state, item.block);
  if (!section) return { word: 'not in the plan', quiet: true, title: 'No block of this name is in the plan' };
  if (!(section.tickets ?? []).length) return { word: 'no ticket', quiet: true, title: 'The block holds no ticket' };
  const counts = tally(state, openTickets(state, item.block));
  if (blockFinished(section.tickets.map((row) => statusOf(state, row.id, row.status)))) {
    return { word: 'finished', quiet: true, title: 'Every ticket of it is at UAT, done or dropped', counts };
  }
  if (section.finished || !counts.open) return { word: 'nothing left to build', quiet: true, title: 'Nothing of it is open, and not every ticket of it is finished', counts };
  return countsWord(counts);
}

export const noPoolCount = (state, sectionId) => countsWord(tally(state, noPoolTickets(state, sectionId)));

function countsWord(counts) {
  const title = splitTitle(counts);
  if (counts.ready) return { word: `${counts.ready} ready`, tone: 'ok', title, counts };
  if (counts.needsInput) return { word: `${counts.needsInput} needs input`, st: 'needs-input', title, counts };
  if (counts.work) return { word: `${counts.work} in work`, st: 'wip', title, counts };
  return { word: `${counts.after} not ready`, quiet: true, title, counts };
}

export function poolSummary(state, pool) {
  const items = pool?.items ?? [];
  const ids = [...new Set(items.flatMap((item) => itemIds(state, item)))];
  const counts = tally(state, ids);
  const next = ids.find((id) => readiness(state, id).kind === 'ready') ?? null;
  return {
    ...counts,
    sections: items.filter((item) => item.block).length,
    tickets: items.filter((item) => item.ticket).length,
    next,
    title: splitTitle(counts),
  };
}

export function nextReady(state, rows = laneRows(state)) {
  const pools = Array.isArray(state?.pools) ? state.pools : [];
  for (const row of rows) {
    for (const name of row.pools) {
      const pool = pools.find((one) => one.name === name);
      for (const item of pool?.items ?? []) {
        const found = itemIds(state, item).find((id) => readiness(state, id).kind === 'ready');
        if (found) return found;
      }
    }
  }
  return null;
}

export function readyInTakenPools(state, rows = laneRows(state)) {
  const taken = new Set(rows.flatMap((row) => row.pools));
  const pools = (Array.isArray(state?.pools) ? state.pools : []).filter((pool) => taken.has(pool.name));
  const ids = new Set(pools.flatMap((pool) => (pool.items ?? []).flatMap((item) => itemIds(state, item))));
  return [...ids].filter((id) => readiness(state, id).kind === 'ready').length;
}

export function untakenPools(state, rows = laneRows(state)) {
  const taken = new Set(rows.flatMap((row) => row.pools));
  return (Array.isArray(state?.pools) ? state.pools : []).filter((pool) => (pool.items ?? []).length && !taken.has(pool.name)).map((pool) => pool.name);
}

export function noPoolSections(state) {
  return (state?.plan ?? []).filter((section) => noPoolOf(state, section));
}

export function addToPoolChoices(pools, entry) {
  return (Array.isArray(pools) ? pools : []).map((pool) => {
    const items = pool.items ?? [];
    return { pool: pool.name, at: items.length, reason: items.some((item) => (item.ticket ?? item.block) === entry) ? 'It stands in this pool already.' : null };
  });
}

export function focusAfterAdding(boxIds, id, pool) {
  const at = boxIds.indexOf(id);
  const neighbour = at === -1 ? null : (boxIds[at + 1] ?? boxIds[at - 1]);
  return neighbour ? `nopool-add:${neighbour}` : `menu:${pool}`;
}

export function noPoolCounts(state) {
  const ids = [...new Set(noPoolSections(state).flatMap((section) => noPoolTickets(state, section.id)))];
  return tally(state, ids);
}

export const OP_VERB = {
  place: 'change-entry',
  remove: 'change-entry',
  delete: 'remove-pool',
  list: 'change-list',
  name: 'rename-lane',
  add: 'add-lane',
  create: 'create-pool',
};

export const OP_KEPT = {
  place: 'The entry is back as it was.',
  remove: 'The entry is back as it was.',
  delete: 'The pool stays.',
  list: 'The list is as it was.',
  name: 'The old name stays.',
  add: 'No lane was added.',
  create: 'Your name is kept.',
};

export const nextLaneId = (ids) => `lane-${Math.max(0, ...ids.map((id) => Number(/\d+$/.exec(id)?.[0] ?? 0))) + 1}`;

export function opWords(op) {
  const base = { verb: OP_VERB[op.kind] ?? 'change-entry', kept: OP_KEPT[op.kind] ?? '' };
  switch (op.kind) {
    case 'place':
      return { ...base, label: op.adding ? 'Add' : 'Move', object: op.adding ? `${op.entry} to ${op.pool}` : `${op.entry} in ${op.pool}`, where: 'from its pool', running: null };
    case 'remove':
      return { ...base, label: 'Remove', object: `${op.entry} from ${op.pool}`, where: 'from its pool', running: null };
    case 'delete':
      return { ...base, label: 'Delete', object: `the pool ${op.pool}`, where: 'from the pool menu', running: null };
    case 'list':
      return { ...base, label: 'Change list', object: `of ${op.lane}`, where: 'from its lane row', running: null };
    case 'name':
      return { ...base, label: 'Rename', object: op.lane, where: 'from its lane row', running: null };
    case 'add':
      return { ...base, label: '+ Lane', object: '', where: 'from the Lanes head', running: `adds ${op.lane}, not started, with no pool yet` };
    case 'create':
      return { ...base, label: 'Create', object: `the pool ${op.name}`, where: 'from the pools head', running: null };
    default:
      return { ...base, label: 'Change', object: '', where: 'from the pools', running: null };
  }
}

export const opTitle = (words) => [words.label, words.object].filter(Boolean).join(' ');

export function opOrigin(op) {
  const words = opWords(op);
  switch (op.kind) {
    case 'place':
    case 'remove':
      return { key: [`pe:${op.pool}:${op.entry}`], cmds: `pe:${op.pool}:${op.entry}`, where: words.where };
    case 'delete':
      return { key: [`pool-delete:${op.pool}`], cmds: `pool:${op.pool}`, where: words.where };
    case 'list':
      return { key: [`ll:${op.lane}`], cmds: `lane-edit:${op.lane}`, where: words.where };
    case 'name':
      return { key: [`lane-rename:${op.lane}`], cmds: `lane-edit:${op.lane}`, where: words.where };
    case 'add':
      return { key: ['lane-add'], cmds: 'lane-add', where: words.where };
    case 'create':
      return { key: ['new-create'], cmds: 'new', where: words.where };
    default:
      return { key: [], cmds: 'pools', where: words.where };
  }
}

const ENTRY_OPS = new Set(['place', 'remove']);

export function opDepends(later, earlier) {
  if (earlier.kind === 'create') return later.pool === earlier.name || (later.kind === 'list' && (later.pools ?? []).includes(earlier.name));
  if (ENTRY_OPS.has(earlier.kind) && ENTRY_OPS.has(later.kind)) return later.pool === earlier.pool && later.entry === earlier.entry;
  if (earlier.kind === 'list' && later.kind === 'list') return later.lane === earlier.lane;
  return false;
}

export function chipsTouched(ops, lane) {
  const names = new Set();
  for (const op of ops) {
    if (op.lane !== lane) continue;
    if (op.kind === 'list' && op.moved) names.add(op.moved);
    if (op.kind === 'list' && (op.verb === 'append' || op.verb === 'prepend')) for (const name of op.pools ?? []) names.add(name);
  }
  return names;
}

export const laneNaming = (ops, lane) => ops.some((op) => op.kind === 'name' && op.lane === lane);
export const entryBusy = (ops, pool, entry) => ops.some((op) => ENTRY_OPS.has(op.kind) && op.pool === pool && op.entry === entry);
