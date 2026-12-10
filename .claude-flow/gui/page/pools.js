// managed by the flow -- an update replaces this file
import { call } from './actions.js';
import { confirm, give, originSlot } from './commands.js';
import { lanesBlock, lanesLive, showLane } from './lanes.js';
import {
  EMPTY_POOL,
  OUTSIDE_TITLE,
  POOLS_TITLE,
  entryBusy,
  entryCount,
  laneHeading,
  laneRows,
  laneState,
  nextLaneId,
  nextReady,
  noPoolCount,
  noPoolCounts,
  noPoolSections,
  noPoolTickets,
  openTickets,
  opDepends,
  opOrigin,
  opTitle,
  opWords,
  poolRows,
  poolSummary,
  readiness,
  readyInTakenPools,
  ticketEntryLabel,
  untakenPools,
  waitingOutside,
} from './pools.mjs';
import { areaHead, choice, claimChip, doneWords, el, flash, lanesOf, listWords, plural, reasonWords, remember, reveal, seg, setChoice, stored, toneIcon, useIcon } from './shared.js';
import { isBuiltBlock } from './plan-view.mjs';
import { laneHandle } from './split.js';
import { ticketIdPatternOf } from './verbs.mjs';

const WORKING_STATES = new Set(['working', 'gate', 'landing']);
const FOLD_KEY = 'board-pools-fold';
const WIDE = '(min-width: 1100px) and (min-height: 860px)';
const FIRST_ROWS = 10;
const NOPOOL_KEY = 'pools:nopool';
const HIDE_KEY = 'board-pools-hide-finished';
let hideFinished = stored(HIDE_KEY) === 'on';

let state = null;
let confirmed = null;
let held = false;
let owed = false;
let draft = null;
let focusAfter = null;
let keptFocus = null;
let poolsOpen = null;
const pending = [];
const outcomes = new Map();
const flashes = new Map();
const headNotes = new Map();
const HEAD_NOTE_MS = 9000;
let opSequence = 0;
const allRows = new Set();

const wordOf = (item) => item.ticket ?? item.block;
const itemOf = (word) => (ticketIdPatternOf(state?.ticketPrefix).test(word) ? { ticket: word } : { block: word });
const wide = () => (typeof matchMedia === 'function' ? matchMedia(WIDE).matches : true);

function foldAtLoad() {
  if (poolsOpen === null) {
    const kept = stored(FOLD_KEY);
    poolsOpen = kept ? kept === 'open' : wide();
  }
  return poolsOpen;
}

function setPoolsOpen(open) {
  poolsOpen = open;
  remember(FOLD_KEY, open ? 'open' : 'folded');
}

function truth() {
  if (confirmed && confirmed.revision > (state?.poolsRevision ?? 0)) return confirmed;
  return { pools: state?.pools ?? null, assignments: state?.poolAssignments ?? [] };
}

function applied(view, op) {
  if (!Array.isArray(view.pools)) return view;
  const pools = view.pools.map((pool) => ({ ...pool, items: [...pool.items] }));
  let assignments = [...view.assignments];
  const pool = pools.find((one) => one.name === op.pool);
  if (op.kind === 'place' && pool) {
    const rest = pool.items.filter((item) => wordOf(item) !== op.entry);
    rest.splice(Math.min(op.at, rest.length), 0, itemOf(op.entry));
    pool.items = rest;
  } else if (op.kind === 'remove' && pool) {
    pool.items = pool.items.filter((item) => wordOf(item) !== op.entry);
  } else if (op.kind === 'delete') {
    assignments = assignments.map((one) => (one.pools.includes(op.pool) ? { ...one, pools: one.pools.filter((name) => name !== op.pool) } : one));
    return { pools: pools.filter((one) => one.name !== op.pool), assignments };
  } else if (op.kind === 'create') {
    if (!pools.some((one) => one.name === op.name)) {
      pools.push({ name: op.name, items: op.entry ? [itemOf(op.entry)] : [], creating: true });
    }
  } else if (op.kind === 'add') {
    assignments = [...assignments, { lane: op.lane, pool: null, pools: [], name: null, adding: true }];
  } else if (op.kind === 'list' || op.kind === 'name') {
    const before = assignments.find((one) => one.lane === op.lane) ?? laneRows(state, assignments).find((row) => row.id === op.lane);
    const row = { lane: op.lane, pool: null, pools: [...(before?.pools ?? [])], name: before?.name ?? null };
    if (op.kind === 'name') row.name = op.name.replace(/\s+/g, ' ').trim() || null;
    else row.pools = listAfter(row.pools, op.verb, op.pools);
    assignments = [...assignments.filter((one) => one.lane !== op.lane), row];
  }
  return { pools, assignments };
}

function listAfter(current, verb, names) {
  if (verb === 'replace') return [...names];
  if (verb === 'remove') return current.filter((name) => !names.includes(name));
  const rest = names.filter((name) => !current.includes(name));
  return verb === 'append' ? [...current, ...rest] : [...rest, ...current];
}

export const poolsView = () => pending.reduce((view, one) => applied(view, one.op), truth());

export const listPools = () => {
  const view = poolsView();
  return Array.isArray(view.pools) ? view.pools : [];
};

const pendingOps = () => pending.map((one) => one.op);

const FLASH_MS = 2600;

function flashKey(op) {
  if (op.kind === 'place' || op.kind === 'remove') return `pe:${op.pool}:${op.entry}`;
  return null;
}

const isBatched = (op) => op.kind === 'place' || op.kind === 'remove';
export const savingPools = () => new Set(pending.filter((one) => isBatched(one.op)).map((one) => one.op.pool));
const batchedPools = () => new Set(pending.filter((one) => isBatched(one.op)).map((one) => one.op.pool));

function noteHead(pool, text, tone) {
  if (!pool || !text) return;
  headNotes.set(pool, { text, tone, until: Date.now() + HEAD_NOTE_MS });
  setTimeout(redraw, HEAD_NOTE_MS + 50);
}

function headNoteOf(pool) {
  const note = headNotes.get(pool);
  if (!note) return null;
  if (note.until <= Date.now()) {
    headNotes.delete(pool);
    return null;
  }
  return note;
}

function heardBack(op, answer) {
  if (!isSharedWrite(op)) return;
  if (answer.ok) for (const note of answer.json?.notes ?? []) noteHead(note.pool, note.text, 'merged');
  else noteHead(op.pool, String(answer.json?.error ?? '').replace(/[.\s]+$/, ''), 'rolled-back');
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (!pending.some((one) => isBatched(one.op))) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

function settleItem(item, ok, error = null) {
  const at = pending.indexOf(item);
  if (at >= 0) pending.splice(at, 1);
  outcomes.set(item.id, ok);
  item.done(ok ? { ok: true } : { ok: false, error });
}

function sendOf(item, path, body) {
  return async (entry) => {
    const failed = item.parents.find((id) => outcomes.get(id) === false);
    if (failed !== undefined) return { ok: false, status: 400, json: { error: 'it followed a change that was refused' } };
    return call(path, body, entry.id);
  };
}

function edit(path, body, op, { origin = null } = {}) {
  return new Promise((done) => {
    opSequence += 1;
    const words = opWords(op);
    const item = { id: opSequence, op, entry: null, done, parents: pending.filter((one) => opDepends(op, one.op)).map((one) => one.id) };
    pending.push(item);
    redraw();
    item.entry = give(words.verb, { ...op, op: op.kind }, { ...opOrigin(op), ...(origin ?? {}) }, sendOf(item, path, body), {
      item,
      label: words.label,
      title: opTitle(words),
      object: words.object,
      spoken: `${words.label}${words.object ? ` ${words.object}` : ''}`,
      runningText: words.running,
      again: false,
      outcome: (answer) => {
        if (Array.isArray(answer.json?.pools)) confirmed = answer.json;
        if (!answer.json?.command) heardBack(op, answer);
        return answer;
      },
      refuse: (answer) => `${reasonWords(answer.json?.error ?? `the board answered ${answer.status}`, { state })}. ${words.kept}`.replace(/[.\s]+$/, ''),
      onDone: (entry) => {
        const key = flashKey(op);
        if (key) {
          flashes.set(key, { text: doneWords(Math.max(0, Math.round(((entry.ended ?? Date.now()) - (entry.started ?? entry.given)) / 1000))), until: Date.now() + FLASH_MS });
          setTimeout(redraw, FLASH_MS + 50);
        }
        settleItem(item, true);
        redraw();
      },
      onRefused: (entry) => {
        settleItem(item, false, entry.reason);
        redraw();
      },
      onCancel: (entry) => {
        settleItem(item, false, entry.reason);
        redraw();
      },
    });
    if (item.entry?.opts?.item !== item) {
      settleItem(item, false, 'it is already given');
      redraw();
    }
  });
}

export function placeEntry(pool, entry, at) {
  const adding = !(poolsView().pools?.find((one) => one.name === pool)?.items ?? []).some((item) => wordOf(item) === entry);
  return edit('/api/pools/place', { pool, entry, at }, { kind: 'place', pool, entry, at, adding });
}

function sendDelete(pool) {
  focusAfter = 'new';
  return edit('/api/pools/delete', { name: pool }, { kind: 'delete', pool });
}

const deleteWords = (pool, names) => ({
  kicker: 'Delete asks first',
  title: `Delete the pool “${pool}”?`,
  text: `${listWords(names)} ${names.length === 1 ? 'takes' : 'take'} from ${pool}. Deleted, it leaves their lists; their tickets in work go on.`,
  keep: 'Keep it',
  go: 'Delete the pool',
  hint: 'Escape keeps it. A pool no lane takes from is deleted at once.',
  danger: true,
});

export function deletePool(pool) {
  const names = lanesListing(pool).map((one) => one.id);
  if (!names.length) return sendDelete(pool);
  return new Promise((resolve) => {
    const originEl = [...document.querySelectorAll('.pool-menu[data-pool-menu]')].find((node) => node.dataset.poolMenu === pool) ?? null;
    confirm({
      verb: 'pool-delete',
      target: { pool },
      origin: `pool-delete:${pool}`,
      originEl,
      words: deleteWords(pool, names),
      onGo: () => resolve(sendDelete(pool)),
      onKeep: () => {
        focusAfter = `menu:${pool}`;
        resolve({ ok: false, error: 'kept' });
      },
    });
  });
}
export const editLaneList = (lane, verb, pools, moved = null) => edit('/api/lanes/list', { lane, verb, pools }, { kind: 'list', lane, verb, pools, moved });
export const nameLane = (lane, name) => edit('/api/lanes/name', { lane, name }, { kind: 'name', lane, name });
export const addingLane = () => pending.find((one) => one.op.kind === 'add')?.op.lane ?? null;
export function addLane() {
  if (addingLane()) return null;
  const lane = nextLaneId(laneRows(state, poolsView().assignments).map((row) => row.id));
  return edit('/api/lanes/add', {}, { kind: 'add', lane });
}
export const poolOpsOpen = pendingOps;
export const laneList = (lane) => laneRows(state, poolsView().assignments).find((row) => row.id === lane)?.pools ?? [];
export const focusNext = (key) => {
  focusAfter = key;
};
export const createPool = (name, entry = null) => edit('/api/pools/create', { name, ...(entry ? { entry } : {}) }, { kind: 'create', name, entry });

export function lanesListing(name) {
  return laneRows(state, poolsView().assignments)
    .filter((row) => row.pools.includes(name))
    .map((row) => ({ id: row.id, label: laneHeading(row.id, row.name), note: row.pools.join(' → ') }));
}

export function removeEntry(pool, entry) {
  const items = poolsView().pools?.find((one) => one.name === pool)?.items ?? [];
  const at = items.findIndex((item) => wordOf(item) === entry);
  const neighbour = items[at + 1] ?? items[at - 1];
  focusAfter = neighbour ? `entry:${pool}:${wordOf(neighbour)}` : `menu:${pool}`;
  return edit('/api/pools/remove', { pool, entry }, { kind: 'remove', pool, entry });
}

export function entryIndex(pool, entry) {
  const items = poolsView().pools?.find((one) => one.name === pool)?.items ?? [];
  return { at: items.findIndex((item) => wordOf(item) === entry), length: items.length };
}

const hiddenEntries = (pool) => new Set([...(document.getElementById(`pool-${encodeURIComponent(pool)}-entries`)?.children ?? [])].filter((row) => row.hidden).map((row) => row.dataset.entry));

export function stepEntry(pool, entry, step) {
  const items = poolsView().pools?.find((one) => one.name === pool)?.items ?? [];
  const { at, length } = entryIndex(pool, entry);
  const hidden = hiddenEntries(pool);
  let to = at + step;
  while (to >= 0 && to < length && hidden.has(wordOf(items[to]))) to += step;
  if (at === -1 || to < 0 || to >= length) return;
  placeEntry(pool, entry, to);
}

export function holdPools(on) {
  held = on;
  if (!on && owed) {
    owed = false;
    redraw();
  }
}

const focusKey = () => document.activeElement?.closest?.('.pool-panel [data-focus]')?.dataset.focus ?? null;

function restoreFocus(key) {
  if (!key) return;
  const node = [...document.querySelectorAll('.pool-panel [data-focus]')].find((one) => one.dataset.focus === key);
  node?.focus({ preventScroll: true });
  if (node instanceof HTMLInputElement && node.dataset.caret) node.setSelectionRange(Number(node.dataset.caret), Number(node.dataset.caret));
}

export function redraw() {
  if (held) {
    owed = true;
    return;
  }
  if (!side.isConnected || !state) return;
  const key = focusAfter ?? focusKey();
  focusAfter = null;
  poolPanel(state);
  keptFocus = null;
  restoreFocus(key);
}

const poolCol = el('aside', { class: 'pool-panel pool-col', 'aria-label': 'Pools' });
const laneCol = el('aside', { class: 'pool-panel lane-col', 'aria-label': 'Lanes' });
const side = el('div', { class: 'pool-side' }, poolCol, laneHandle(), laneCol);
const poolHead = el('div', { class: 'col-head pool-col-head' });
const poolScroll = el('div', { class: 'scroller pool-scroll' });
const laneHead = el('div', { class: 'col-head lane-head lane-block' });
const laneBand = el('div', { class: 'lane-band lane-block' });
const laneScroll = el('div', { class: 'scroller lane-scroll lane-block' });
poolCol.append(poolHead, poolScroll);
laneCol.append(laneHead, laneBand, laneScroll);

const sectionOf = (id) => (state.plan ?? []).find((section) => section.id === id) ?? null;

function workingTickets(lane) {
  const list = Array.isArray(lane.tickets) ? lane.tickets.filter((one) => WORKING_STATES.has(one.state)).map((one) => one.id) : [];
  if (list.length) return list;
  return lane.session?.ticket && lane.session.paneAlive !== false ? [lane.session.ticket] : [];
}

const listedLanes = (view) =>
  laneRows(state, view.assignments).map((row) => ({ ...(row.lane ?? {}), id: row.id, kind: 'pool', runs: row.runs, pools: row.pools, displayName: row.name, row }));

function rowsOf(view) {
  const others = lanesOf(state).filter((lane) => lane.kind !== 'pool');
  return poolRows({ pools: view.pools, lanes: [...listedLanes(view), ...others] });
}

function holdsTicket(pool, id) {
  return (pool?.items ?? []).some((item) => item.ticket === id || (item.block && (sectionOf(item.block)?.tickets ?? []).some((row) => row.id === id)));
}

function workingFrom(view, lane) {
  const working = workingTickets(lane);
  if (!working.length) return null;
  const byName = new Map(view.pools.map((pool) => [pool.name, pool]));
  return lane.pools.find((name) => working.some((id) => holdsTicket(byName.get(name), id))) ?? lane.pools[0] ?? null;
}

export function lanesToOffer(name) {
  return laneRows(state, poolsView().assignments)
    .filter((row) => !row.pools.includes(name))
    .map((row) => ({ id: row.id, label: laneHeading(row.id, row.name), note: row.pools.length ? row.pools.join(' → ') : 'no pool' }));
}

const alone = (handler) => (event) => {
  event.stopPropagation();
  handler(event);
};

const viewState = (view) => ({ ...state, pools: view.pools, poolAssignments: view.assignments });

function countWord(count) {
  const tone = count.tone ? `tone-${count.tone}` : count.st ? `st-${count.st}` : null;
  return el(
    'span',
    { class: ['cw', count.quiet ? 'quiet' : null, tone].filter(Boolean).join(' '), title: count.title ?? null },
    count.quiet ? null : el('span', { class: 'dot', 'aria-hidden': 'true' }),
    count.word,
  );
}

function entryGrip(pool, word) {
  return el(
    'button',
    {
      type: 'button',
      class: 'grip',
      dataset: { drag: 'pool-entry', pool, id: word, focus: `entry:${pool}:${word}`, key: `pe:${pool}:${word}` },
      'aria-label': `Move ${word} in ${pool}`,
      title: 'Drag to move it in the pool; arrow up or down moves it one place',
    },
    useIcon('grip', { size: 14 }),
  );
}

function removeButton(pool, word) {
  return el(
    'button',
    {
      type: 'button',
      class: 'pool-x ex',
      dataset: { focus: `x:${pool}:${word}` },
      'aria-label': `Remove ${word} from ${pool}`,
      title: `Remove ${word} from the pool; lanes stop taking it from here`,
      onclick: alone(() => removeEntry(pool, word)),
    },
    useIcon('close', { size: 14 }),
  );
}

const isBusy = (pool, word) => entryBusy(pendingOps(), pool, word);

function doneFlash(pool, word) {
  const key = `pe:${pool}:${word}`;
  const one = flashes.get(key);
  if (!one) return null;
  if (Date.now() > one.until) {
    flashes.delete(key);
    return null;
  }
  return one.text;
}

const entryCountCell = (pool, word, count) => {
  const said = doneFlash(pool, word);
  return said ? el('span', { class: 'cnt tone-ok', title: 'The pool is changed' }, said) : countWord(count);
};

function ticketEntry(pool, word, ctx) {
  const label = ticketEntryLabel(ctx.vs, word);
  const adding = isBusy(pool, word);
  return el(
    'li',
    { class: adding ? 'pool-entry e-pending' : 'pool-entry', tabindex: 0, dataset: { entry: word, pool, ticketId: word, focus: `row:${pool}:${word}` } },
    entryGrip(pool, word),
    el('span', { class: 'efold-gap', 'aria-hidden': 'true' }),
    el(
      'span',
      { class: 'pool-title', title: label.hover },
      label.block ? el('span', { class: 'pool-of' }, label.block, el('span', { class: 'pool-sep', 'aria-hidden': 'true' }, '>')) : null,
      el('span', { class: 'pool-id' }, word),
      claimChip(ctx.vs, word),
      label.title ?? '',
    ),
    entryCountCell(pool, word, entryCount(ctx.vs, { ticket: word })),
    removeButton(pool, word),
    originSlot(`pe:${pool}:${word}`),
  );
}

function ticketWord(ctx, id, next) {
  const read = readiness(ctx.vs, id);
  if (read.kind === 'ready') return { word: id === next ? 'ready · next' : 'ready', tone: 'ok' };
  if (read.kind === 'work') return { word: read.lane ? `in work · ${read.lane}` : 'in work', st: 'wip' };
  if (read.kind === 'needs-input') return { word: 'needs input', st: 'needs-input' };
  if (read.kind === 'after') return { word: `after ${read.unmet.length === 1 ? read.unmet[0] : plural(read.unmet.length, 'ticket')}`, quiet: true, title: `waits for ${listWords(read.unmet)}` };
  return { word: 'not open', quiet: true };
}

function sectionTickets(pool, word, ctx) {
  const ids = openTickets(ctx.vs, word);
  const key = `${pool}:${word}`;
  const all = allRows.has(key);
  const shown = all ? ids : ids.slice(0, FIRST_ROWS);
  const rest = ids.length - shown.length;
  return [
    el(
      'ol',
      { class: 'pool-tickets', 'aria-label': `Open tickets of ${word}, in the order a lane takes them` },
      ids.length
        ? shown.map((id) => {
            const look = ticketWord(ctx, id, ctx.next);
            return el(
              'li',
              { class: id === ctx.next ? 'pool-ticket next' : 'pool-ticket', tabindex: 0, dataset: { ticketId: id, focus: `ticket:${pool}:${word}:${id}` } },
              el('b', { class: 'pt-id' }, id),
              claimChip(ctx.vs, id),
              countWord(look),
              el('span', { class: 'pt-title' }, state.tickets?.[id]?.title ?? ''),
            );
          })
        : el('li', { class: 'pool-empty' }, 'no open ticket'),
    ),
    rest > 0 || (all && ids.length > FIRST_ROWS)
      ? el(
          'button',
          {
            type: 'button',
            class: 'btn lk pool-showall',
            dataset: { focus: `show-more:${pool}:${word}` },
            onclick: alone(() => {
              if (all) allRows.delete(key);
              else allRows.add(key);
              focusAfter = `show-more:${pool}:${word}`;
              redraw();
            }),
          },
          all ? `Show the first ${FIRST_ROWS} only` : `Show the other ${rest} open ${rest === 1 ? 'ticket' : 'tickets'}`,
        )
      : null,
  ];
}

function workedLine(pool, word, ctx) {
  const ids = openTickets(ctx.vs, word);
  const lanes = [...new Set(ids.map((id) => readiness(ctx.vs, id)).filter((read) => read.kind === 'work' && read.lane).map((read) => read.lane))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  const count = ids.filter((id) => readiness(ctx.vs, id).kind === 'work').length;
  const also = ctx.pools.filter((other) => other.name !== pool && other.items.some((item) => item.block === word)).map((other) => other.name);
  if (!count) return null;
  return el(
    'p',
    { class: 'e-work' },
    also.length ? `also in ${listWords(also)} · ` : null,
    el('b', {}, `${count} in work`),
    lanes.length ? ` by ${lanes.join(', ')}` : null,
  );
}

function sectionEntry(pool, word, ctx) {
  const section = sectionOf(word);
  const key = `pool:${pool}:${word}`;
  const open = choice(key) === true;
  const adding = isBusy(pool, word);
  const toggle = el(
    'button',
    {
      type: 'button',
      class: 'pool-fold efold',
      dataset: { focus: `fold:${pool}:${word}` },
      'aria-expanded': String(open),
      'aria-label': `${open ? 'Fold' : 'Unfold'} ${word}`,
      onclick: alone(() => {
        setChoice(key, !open);
        focusAfter = `fold:${pool}:${word}`;
        redraw();
      }),
    },
    useIcon('chevr', { size: 14 }),
  );
  return el(
    'li',
    { class: adding ? 'pool-entry section e-pending' : 'pool-entry section', dataset: { entry: word, pool } },
    entryGrip(pool, word),
    toggle,
    el('span', { class: 'pool-title', title: section ? `${word} · ${section.title}` : word }, el('span', { class: 'pool-id' }, word), section ? section.title : 'no block of the plan'),
    entryCountCell(pool, word, entryCount(ctx.vs, { block: word })),
    removeButton(pool, word),
    originSlot(`pe:${pool}:${word}`),
    open ? null : workedLine(pool, word, ctx),
    open ? sectionTickets(pool, word, ctx) : null,
  );
}

const entryRow = (pool, item, ctx) => (item.block ? sectionEntry(pool, wordOf(item), ctx) : ticketEntry(pool, wordOf(item), ctx));

const laneWords = (look, lane) => {
  if (look.key === 'paused' || look.key === 'pausing') return 'lists it but is paused';
  if (look.key === 'stopped' || look.key === 'stopping') return 'lists it but is stopped';
  if (!lane.runs) return 'lists it but does not run';
  return null;
};

function takers(pool, view) {
  return pool.lanes.map((lane) => {
    const from = workingFrom(view, lane);
    const look = laneState(lane.row?.lane ?? null, state);
    return { lane, from, look, works: from === pool.name, words: from && from !== pool.name ? `lists it but works from ${from}` : laneWords(look, lane) };
  });
}

function takerNote(list) {
  const working = list.filter((one) => one.works).map((one) => one.lane.id);
  const others = list.filter((one) => !one.works && one.words).map((one) => `${one.lane.id} ${one.words}`);
  const parts = [];
  if (working.length && working.length === list.length && working.length > 1) parts.push(`All ${working.length} work a ticket from it now`);
  else if (working.length) parts.push(`${listWords(working)} ${working.length === 1 ? 'works' : 'work'} a ticket from it now`);
  parts.push(...others);
  return parts.length ? `${parts.join('; ')}.` : null;
}

const waitWords = (summary) => (summary.ready ? `${summary.ready === 1 ? 'its 1 ready ticket waits' : `its ${summary.ready} ready tickets wait`}` : 'nothing in it is ready now');

function warnBox(pool, list, summary) {
  if (!pool.items.length) return null;
  if (!list.length) {
    return el(
      'div',
      { class: 'prob tone-attn pool-warn' },
      toneIcon('attn', { size: 16 }),
      el('p', {}, `No lane takes from ${pool.name}: ${waitWords(summary)}.`),
      el(
        'div',
        { class: 'prob-acts' },
        el('button', { type: 'button', class: 'btn', dataset: { poolMenu: pool.name, menuLevel: 'lanes', focus: `offer:${pool.name}` } }, 'Let a lane take from it…'),
      ),
    );
  }
  if (list.some((one) => one.lane.runs)) return null;
  const first = list[0].lane.id;
  const why = list.map((one) => `${one.lane.id} ${one.words ?? 'lists it but does not run'}`).join('; ');
  return el(
    'div',
    { class: 'prob tone-attn pool-warn' },
    toneIcon('attn', { size: 16 }),
    el('p', {}, `No running lane takes from it. ${why}; ${summary.ready ? `${plural(summary.ready, 'ready ticket')} ${summary.ready === 1 ? 'waits' : 'wait'}` : 'nothing in it is ready now'}.`),
    el('div', { class: 'prob-acts' }, el('button', { type: 'button', class: 'btn', dataset: { focus: `feed:${pool.name}:${first}` }, onclick: () => showLane(first) }, `Show ${first}`)),
  );
}

function takenBy(pool, list) {
  return el(
    'div',
    { class: 'pool-taken' },
    el('span', {}, 'Taken by'),
    list.map(({ lane }) =>
      el(
        'span',
        { class: 'ltok-wrap' },
        el(
          'button',
          { type: 'button', class: 'ltok', title: `Show ${lane.id}`, dataset: { focus: `feed:${pool.name}:${lane.id}` }, onclick: () => showLane(lane.id) },
          lane.id,
        ),
      ),
    ),
  );
}

function countLine(pool, summary, taken) {
  const b = (value) => el('b', {}, String(value));
  if (!pool.items.length) {
    return el(
      'p',
      { class: 'pool-count' },
      `${EMPTY_POOL.charAt(0).toUpperCase()}${EMPTY_POOL.slice(1)}. Drag one here from the plan, or use `,
      el('b', {}, 'Add to pool…'),
      ' on a row.',
    );
  }
  const what = [
    summary.sections ? [b(summary.sections), summary.sections === 1 ? ' block' : ' blocks'] : null,
    summary.tickets ? [b(summary.tickets), summary.tickets === 1 ? ' ticket' : ' tickets'] : null,
  ].filter(Boolean);
  const parts = taken
      ? [[b(summary.open), ' open'], [b(summary.work), ' in work'], [b(summary.ready), ' ready'], summary.next ? ['next ', el('span', { class: 'pc-next' }, summary.next)] : null]
      : [...what, [b(summary.open), ' open'], [b(summary.ready), ' ready']];
  return el('p', { class: 'pool-count', title: summary.title }, parts.filter(Boolean).flatMap((part, index) => [index ? ' · ' : '', ...part]));
}

function moreToggle(pool, open) {
  const sections = pool.items.every((item) => item.block);
  const tickets = pool.items.every((item) => item.ticket);
  const noun = sections ? 'blocks' : tickets ? 'tickets' : 'entries';
  const one = sections ? 'block' : tickets ? 'ticket' : 'entry';
  const words = (shown) => (shown ? `Hide its ${noun}` : `Show its ${pool.items.length === 1 ? one : `${pool.items.length} ${noun}`}`);
  return el(
    'div',
    { class: 'lp-pmore' },
    el(
      'button',
      {
        type: 'button',
        class: 'btn lk',
        'aria-expanded': String(open),
        'aria-controls': `pool-${encodeURIComponent(pool.name)}-entries`,
        dataset: { focus: `pool-more:${pool.name}` },
        onclick: (event) => {
          const button = event.currentTarget;
          const next = button.getAttribute('aria-expanded') !== 'true';
          setChoice(`pool:${pool.name}`, next);
          const list = document.getElementById(`pool-${encodeURIComponent(pool.name)}-entries`);
          if (list) list.hidden = !next;
          button.setAttribute('aria-expanded', String(next));
          button.textContent = words(next);
          focusAfter = `pool-more:${pool.name}`;
          redraw();
        },
      },
      words(open),
    ),
  );
}

function finishedNote(pool, hidden, shown) {
  if (!hidden) return null;
  const blocks = hidden === 1 ? '1 block finished or waiting for UAT' : `${hidden} blocks finished or waiting for UAT`;
  return el(
    'p',
    { class: 'pool-fin' },
    shown ? `${blocks} shown — ` : `${blocks} hidden — `,
    el(
      'button',
      {
        type: 'button',
        class: 'btn lk',
        dataset: { focus: `pool-fin:${pool.name}` },
        'aria-label': shown ? `Hide the ${blocks} in ${pool.name}` : `Show the ${blocks} in ${pool.name}`,
        onclick: () => {
          setChoice(`pool:${pool.name}:finished`, !shown);
          focusAfter = `pool-fin:${pool.name}`;
          redraw();
        },
      },
      shown ? 'hide' : 'show',
    ),
  );
}

function hideSwitch() {
  return el(
    'button',
    {
      type: 'button',
      class: 'btn fin-switch',
      role: 'switch',
      'aria-checked': String(hideFinished),
      dataset: { focus: 'hide-finished' },
      title: 'Hide in every pool the blocks with nothing left to build: every ticket at UAT, done, deferred or dropped',
      onclick: () => {
        hideFinished = !hideFinished;
        remember(HIDE_KEY, hideFinished ? 'on' : null);
        focusAfter = 'hide-finished';
        redraw();
      },
    },
    el('span', { class: 'knob', 'aria-hidden': 'true' }),
    'Hide finished',
  );
}

function poolBlock(pool, view, ctx) {
  const list = takers(pool, view);
  const summary = poolSummary(ctx.vs, pool);
  const active = list.some((one) => one.works);
  const taken = list.length > 0;
  const open = taken || choice(`pool:${pool.name}`) === true;
  const warn = warnBox(pool, list, summary);
  const saving = savingPools();
  const batched = batchedPools();
  const headNote = headNoteOf(pool.name);
  const poolCtx = { ...ctx, next: taken ? summary.next : null };
  const finished = hideFinished
    ? new Set(pool.items.filter((item) => item.block && !isBusy(pool.name, item.block) && isBuiltBlock(ctx.vs, sectionOf(item.block))).map(wordOf))
    : new Set();
  const revealed = choice(`pool:${pool.name}:finished`) === true;
  const entries = pool.items.map((item) => {
    const row = entryRow(pool.name, item, poolCtx);
    if (finished.has(wordOf(item)) && !revealed) row.hidden = true;
    return row;
  });
  return el(
    'section',
    { class: `pool${active ? ' active' : ''}${pool.creating ? ' p-pending' : ''}`, id: `pool-${pool.name}`, dataset: { pool: pool.name } },
    el(
      'div',
      { class: 'pool-head' },
      el('h3', { class: 'pool-name', title: POOLS_TITLE }, useIcon('list', { size: 18 }), pool.name),
      pool.creating ? el('span', { class: 'ptag', title: 'The board is creating it' }, 'being created') : null,
      saving.has(pool.name)
        ? el(
            'span',
            {
              class: 'ptag p-saving',
              title: batched.has(pool.name)
                ? 'Shown here, not yet on the coordination branch: pushed after 3 s without a further edit'
                : 'Shown here, being written to the coordination branch as one commit',
            },
            'saving…',
          )
        : null,
      active ? el('span', { class: 'ptag st-wip', title: 'A lane works a ticket from this pool now' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), 'in work') : null,
      el(
        'button',
        {
          type: 'button',
          class: 'pool-menu',
          dataset: { poolMenu: pool.name, focus: `menu:${pool.name}`, key: `pool-delete:${pool.name}` },
          'aria-label': `Menu of the pool “${pool.name}”`,
          title: 'Menu of the pool',
        },
        useIcon('more', { size: 18 }),
      ),
    ),
    originSlot(`pool:${pool.name}`),
    headNote ? el('p', { class: `pool-note pool-head-note ${headNote.tone}`, role: 'status' }, headNote.text) : null,
    warn ?? (taken ? takenBy(pool, list) : null),
    warn ? null : taken ? el('p', { class: 'pool-note' }, takerNote(list)) : null,
    countLine(pool, summary, taken),
    el(
      'ol',
      { class: 'pool-entries', id: `pool-${encodeURIComponent(pool.name)}-entries`, hidden: !open && pool.items.length ? true : null },
      entries,
    ),
    open ? finishedNote(pool, finished.size, revealed) : null,
    !taken && pool.items.length ? moreToggle(pool, open) : null,
  );
}

function openDraft() {
  draft = { value: '', caret: 0, error: null };
  focusAfter = 'new-name';
  redraw();
}

function closeDraft() {
  draft = null;
  focusAfter = 'new';
  redraw();
}

async function submitDraft() {
  const name = draft?.value.trim();
  if (!name || draft.creating) return;
  draft.creating = true;
  const outcome = await createPool(name);
  if (!draft) return;
  draft.creating = false;
  if (outcome.ok) draft = null;
  focusAfter = outcome.ok ? 'new' : 'new-name';
  redraw();
}

function draftForm() {
  if (!draft) return null;
  const input = el('input', {
    type: 'text',
    class: 'pool-name-input',
    'aria-label': 'Name of the new pool',
    placeholder: 'name of the pool',
    autocomplete: 'off',
    spellcheck: 'false',
    dataset: { focus: 'new-name' },
    value: draft.value,
  });
  input.dataset.caret = String(draft.caret);
  input.addEventListener('input', () => {
    draft.value = input.value;
    draft.caret = input.selectionStart ?? input.value.length;
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDraft();
    }
  });
  return el(
    'div',
    { class: 'draft-wrap' },
    el(
      'form',
      {
        class: 'draft',
        role: 'group',
        'aria-label': 'New pool',
        onsubmit: (event) => {
          event.preventDefault();
          submitDraft();
        },
      },
      input,
      el('button', { type: 'submit', class: 'btn primary', 'aria-disabled': draft.creating ? 'true' : null, dataset: { focus: 'new-create', key: 'new-create' } }, 'Create'),
      el('button', { type: 'button', class: 'btn', dataset: { focus: 'new-cancel' }, onclick: closeDraft }, 'Cancel'),
    ),
    originSlot('new'),
  );
}

function outsideNote() {
  const lanes = waitingOutside(state);
  if (!lanes.length) return null;
  const said = lanes.map((lane) => {
    const ticket = lane.tickets?.[0]?.id ?? lane.session?.ticket ?? lane.ticket?.id ?? null;
    return ticket ? `${lane.id} waits to resume ${ticket}.` : `${lane.id} waits.`;
  });
  return el('div', { class: 'outside' }, el('h3', {}, 'Older lanes, outside the pools'), el('p', {}, `${said.join(' ')} ${OUTSIDE_TITLE}`));
}

function noPoolBox(vs) {
  const sections = noPoolSections(vs);
  if (!sections.length) return null;
  const open = choice(NOPOOL_KEY) === true;
  const counts = noPoolCounts(vs);
  return el(
    'section',
    { class: 'nopool tone-attn', id: 'pools-nopool' },
    el(
      'div',
      { class: 'nopool-head' },
      toneIcon('attn', { size: 16 }),
      el('h3', {}, `${plural(counts.open, 'ticket')} ${counts.open === 1 ? 'stands' : 'stand'} in no pool`),
      el(
        'button',
        {
          type: 'button',
          class: 'btn lk',
          'aria-expanded': String(open),
          'aria-controls': 'nopool-list',
          dataset: { focus: 'nopool' },
          onclick: () => {
            setChoice(NOPOOL_KEY, !open);
            focusAfter = 'nopool';
            redraw();
          },
        },
        open ? 'Hide' : 'Show',
      ),
    ),
    el('p', { class: 'nopool-sub' }, `No lane takes them until a pool lists them · ${counts.ready} ready.`),
    el(
      'ol',
      { class: 'nopool-list', id: 'nopool-list', hidden: !open },
      sections.map((section) =>
        el(
          'li',
          { dataset: { section: section.id } },
          el('span', { class: 'pool-title', title: `${section.id} · ${section.title}` }, el('span', { class: 'pool-id' }, section.id), section.title),
          countWord(noPoolCount(vs, section.id)),
          el('button', { type: 'button', class: 'btn', dataset: { addToPool: section.id, focus: `nopool-add:${section.id}` } }, 'Add to pool…'),
          el(
            'ul',
            { class: 'nopool-tickets', 'aria-label': `Tickets of ${section.id} in no pool` },
            noPoolTickets(vs, section.id).map((id) => el('li', {}, el('span', { class: 'pool-id' }, id), vs.tickets?.[id]?.title ?? '')),
          ),
        ),
      ),
    ),
  );
}

function poolsAnswer(vs, rows) {
  const next = nextReady(vs, rows);
  const ready = readyInTakenPools(vs, rows);
  const untaken = untakenPools(vs, rows);
  const nopool = noPoolCounts(vs).open;
  const answer = next
    ? el(
        'button',
        { type: 'button', class: 'lp-next', dataset: { ticketId: next, focus: 'pools-next' }, title: 'The first ready ticket by the board’s reading of the lanes’ lists' },
        el('span', { class: 'ln-k' }, 'Next'),
        el('span', { class: 'ln-id' }, next),
        el('span', { class: 'ln-t' }, vs.tickets?.[next]?.title ?? ''),
      )
    : 'Next: nothing ready in the pools the lanes take from.';
  const parts = [
    ready ? seg({ n: ready, word: 'ready', tone: 'ok', focus: 'seg:pools:ready', onclick: () => showPoolPart(nextPool(vs, rows, next)) }) : null,
    untaken.length
      ? seg({
          n: untaken.length === 1 ? '' : untaken.length,
          word: untaken.length === 1 ? `no lane takes from ${untaken[0]}` : 'pools no lane takes from',
          tone: 'attn',
          focus: 'seg:pools:untaken',
          onclick: () => showPoolPart(`pool-${untaken[0]}`),
        })
      : null,
    nopool ? seg({ n: nopool, word: nopool === 1 ? 'ticket in no pool' : 'tickets in no pool', tone: 'attn', focus: 'seg:pools:nopool', onclick: () => showPoolPart('pools-nopool') }) : null,
  ].filter(Boolean);
  for (const node of parts) {
    const n = node.querySelector('.n');
    if (n && !n.textContent) n.remove();
  }
  return { tone: next ? 'ok' : 'attn', answer, more: parts.length ? el('div', { class: 'ah-more segs' }, parts) : null, next, ready };
}

function nextPool(vs, rows, next) {
  if (!next) return null;
  for (const row of rows) {
    for (const name of row.pools) {
      const pool = (vs.pools ?? []).find((one) => one.name === name);
      if (pool && (pool.items ?? []).some((item) => item.ticket === next || (item.block && openTickets(vs, item.block).includes(next)))) return `pool-${name}`;
    }
  }
  return null;
}

function showPoolPart(id) {
  if (!id) return;
  const node = reveal(() => document.getElementById(id), { focus: false, block: 'nearest' });
  node?.querySelector('button, [tabindex]')?.focus({ preventScroll: true });
}

const liveEl = el('p', { id: 'lanes-pools-live', class: 'sr', 'aria-live': 'polite' });
const panelsEl = document.getElementById('panels');
if (panelsEl) panelsEl.after(liveEl);
else document.body.append(liveEl);

function speak(text) {
  if (liveEl.textContent !== text) liveEl.textContent = text;
}

export function poolPanel(current) {
  state = current;
  keptFocus = focusKey();
  const view = poolsView();
  const read = Array.isArray(view.pools);
  const rows = laneRows(state, view.assignments);
  const vs = read ? viewState(view) : state;
  const shown = foldAtLoad();
  const said = read ? poolsAnswer(vs, rows) : null;
  speak(`${lanesLive(state, rows)} Pools: ${said ? `${said.next ? `next ${said.next}` : 'nothing ready'}, ${said.ready} ready` : 'not read yet'}.`);
  const ctx = { vs, pools: read ? view.pools : [] };
  const lanes = lanesBlock(state, view);
  poolHead.replaceChildren(poolsHead(vs, rows, read, shown));
  poolScroll.replaceChildren(
    ...(read
      ? [el('div', { class: 'pool-body', id: 'pools-body' }, draftForm(), el('div', { class: 'pool-cards' }, rowsOf(view).map((pool) => poolBlock(pool, view, ctx)), noPoolBox(vs), outsideNote()))]
      : []),
  );
  laneBand.replaceChildren(...(lanes.band ? [lanes.band] : []));
  laneBand.hidden = !lanes.band;
  laneHead.replaceChildren(...lanes.head);
  laneScroll.replaceChildren(...lanes.body);
  return side;
}

function poolsHead(vs, rows, read, shown) {
  const said = read ? poolsAnswer(vs, rows) : { tone: 'unknown', answer: 'The pools are not read yet.', more: null };
  return areaHead({
    name: 'Pools',
    level: 1,
    question: 'What do the lanes take next?',
    headingId: 'pools-h',
    cls: 'pool-panel-head',
    tone: said.tone,
    answer: said.answer,
    more: said.more,
    explain:
      'Ordered lists that lanes take tickets from; drag blocks and tickets in to choose what comes next. The order of the pools here is the column’s only: a lane works the pools in the order of its own list.',
    tools: [
      hideSwitch(),
      el(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-pressed': draft ? 'true' : null,
          dataset: { focus: 'new' },
          title: 'Creates a pool; you name it here.',
          onclick: () => {
            if (!read) return;
            if (draft) {
              focusAfter = 'new-name';
              redraw();
            } else openDraft();
          },
        },
        '+ Pool',
      ),
    ],
    fold: { head: true, open: shown, labels: ['Fold the pools’ summary into one line', 'Unfold the pools’ summary'], focus: 'fold-pools', onToggle: setPoolsOpen },
  });
}

export function showPool(name) {
  requestAnimationFrame(() => {
    const block = document.getElementById(`pool-${name}`);
    if (!block) return;
    reveal(block, { focus: false, block: 'nearest' });
    flash(block);
  });
}

export function poolLink(name) {
  return el('a', { href: '#plan', class: 'pool-link', title: `Show the pool ${name} beside the plan`, onclick: () => showPool(name) }, name);
}

export const laneOfPools = (lane) => {
  if (lane.kind !== 'pool') return null;
  return lane.poolName ? el('span', { class: 'muted' }, 'pool ', poolLink(lane.poolName)) : el('span', { class: 'muted' }, 'no pool');
};

document.addEventListener('board:state', (event) => {
  state = event.detail.state;
});

document.addEventListener('board:rendered', (event) => {
  if (event.detail.tab !== 'plan') return;
  restoreFocus(keptFocus);
  keptFocus = null;
});
