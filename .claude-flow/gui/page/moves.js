// managed by the flow -- an update replaces this file
import { again, confirm, give } from './commands.js';
import { STARTED_WITHIN_MS } from './commands.mjs';
import { ARROWS_FILTERED, ARROW_MS, afterStep, arrowSettle, blockIsEmpty, blockOrder, moveTitle, movesOf, placedPlan, pushArrow, refusalReason, sectionOrder, stampFor, ticketOrder } from './moves.mjs';
import { entryIndex, holdPools, placeEntry, stepEntry } from './pools.js';
import { removeBlockWords } from './words.mjs';
import { el, holdDrawing, refusalLine, request, reveal, say, useIcon } from './shared.js';

const START_PX = 4;
const EDGE_PX = 56;
const SCROLL_PX = 14;
const REFOCUS_MS = 8_000;
const POP_MS = 6_000;
const SPRING_MS = 500;

const POOL_TOO = 'It can still be dragged onto a pool.';
const RUNNING_TEXT = 'writing the plan, then reading it back';
const FOLLOWED = 'it followed a move that was refused';

const panelsEl = document.getElementById('panels');

let state = null;
let press = null;
let drag = null;
let refocus = null;
let dragged = false;
let pop = null;
let spring = null;
let pending = null;
let arrowTimer = null;
let chain = null;
let drawn = '[]';
const mine = new Set();


export function lockOf(current, id) {
  if (current?.tickets?.[id]) return null;
  return { text: `${id} is not landed yet and keeps its place.`, menu: 'Keeps its place: it is not landed yet.' };
}

export function ticketGrip(current, id, { section = null, off = null } = {}) {
  const lock = lockOf(current, id);
  const why = lock ? `${lock.text} ${POOL_TOO}` : off;
  return el(
    'button',
    {
      type: 'button',
      class: 'grip',
      dataset: { drag: 'ticket', id, focus: `grip:${id}`, key: `grip:${id}`, ...(section ? { section } : {}) },
      'aria-label': `Move ${id}`,
      'aria-disabled': why ? 'true' : null,
      title: why ?? (section ? 'Drag to move; arrow up or down moves it one place' : 'Drag into a block'),
    },
    useIcon(lock ? 'lock' : 'grip', { cls: lock ? 'lock' : null }),
  );
}

export const sectionGrip = (id, { off = null } = {}) =>
  el(
    'button',
    {
      type: 'button',
      class: 'grip',
      dataset: { drag: 'section', id, focus: `grip:${id}`, key: `grip:${id}` },
      'aria-label': `Move ${id}`,
      'aria-disabled': off ? 'true' : null,
      title: off ?? 'Drag to move the block; arrow up or down moves it one place',
    },
    useIcon('grip'),
  );

export function newSectionButton() {
  return el('button', { type: 'button', class: 'btn plan-tools', dataset: { focus: 'new-section', key: 'new-section' }, onclick: () => askTitle() }, useIcon('add'), 'New block');
}

function closePop() {
  if (!pop) return;
  clearTimeout(pop.timer);
  pop.node.remove();
  pop.grip?.classList.remove('pressed');
  pop = null;
}

function placePop() {
  if (!pop?.grip.isConnected) return closePop();
  const box = pop.grip.getBoundingClientRect();
  const { width, height } = pop.node.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.right + 6, innerWidth - width - 8));
  const below = box.bottom + 6 + height <= innerHeight - 8;
  pop.node.style.left = `${left}px`;
  pop.node.style.top = `${below ? box.top : Math.max(8, box.bottom - height)}px`;
}

function showPop(grip, words, { lock = true } = {}) {
  closePop();
  const node = el('div', { class: 'grip-pop', role: 'status' }, useIcon(lock ? 'lock' : 'info', { size: 14 }), el('span', {}, words));
  document.body.append(node);
  grip.classList.add('pressed');
  pop = { node, grip, timer: setTimeout(closePop, POP_MS) };
  placePop();
}

const subjectOf = (message) => String(message ?? '').replace(/^coordination: /, '');

const MOVED_WORDS = [
  [/^(\S+) moves to (.+) after (\S+)$/, (m) => `${m[1]} in ${m[2]}, after ${m[3]}.`],
  [/^(\S+) moves to the (top|end) of (.+)$/, (m) => `${m[1]} to the ${m[2]} of ${m[3]}.`],
  [/^(\S+) moves to the backlog$/, (m) => `${m[1]} to the backlog.`],
  [/^(.+) moves after (.+)$/, (m) => `${m[1]} after ${m[2]}.`],
  [/^(.+) moves to the (top|end)$/, (m) => `${m[1]} to the ${m[2]} of the plan.`],
  [/^the block (.+) is added$/, (m) => `${m[1]}, at the end of the plan.`],
];

function movedWords(message) {
  const line = subjectOf(message);
  for (const [pattern, words] of MOVED_WORDS) {
    const match = pattern.exec(line);
    if (match) return words(match);
  }
  return `${line}.`;
}

const nodeOfMove = ({ kind, id }) =>
  kind === 'section'
    ? [...panelsEl.querySelectorAll('.plan-section[data-section-id]')].find((one) => one.dataset.sectionId === id)
    : [...panelsEl.querySelectorAll('.plan li.ticket[data-ticket-id]')].find((one) => one.dataset.ticketId === id);

function showMoved(what) {
  if (!what) return;
  reveal(() => nodeOfMove(what)?.querySelector(what.kind === 'section' ? ':scope > h3' : ':scope') ?? null, { block: 'center' });
}

const redraw = () => document.dispatchEvent(new CustomEvent('board:redraw'));

function prune() {
  for (const entry of [...mine]) if (!movesOf([entry]).length) mine.delete(entry);
}

export const planMoves = () => movesOf([...mine], pending);

export function planViewOf(plan) {
  prune();
  drawn = JSON.stringify(planMoves());
  return placedPlan(plan, [...mine], pending);
}

const viewNow = (current) => placedPlan(current?.plan ?? [], [...mine], pending);

export const isBlockEmpty = (current, id) => blockIsEmpty(viewNow(current), id);
export const sectionIds = (current) => sectionOrder(viewNow(current));
export const blockIds = (current) => blockOrder(viewNow(current));
export const ticketIds = (current, sectionId) => ticketOrder(viewNow(current), sectionId);

const ticketBody = (id, section, after) => ({ kind: 'ticket', id, block: section ?? null, after: section == null ? null : (after ?? null) });
const sectionBody = (id, after) => ({ kind: 'section', id, after: after ?? null });

const payloadOf = (body, stamp) =>
  body.kind === 'add-section' ? { title: body.title } : body.kind === 'section' ? { id: body.id, after: body.after, stamp } : { id: body.id, block: body.block, after: body.after, stamp };

const pathOf = (body) => (body.kind === 'add-section' ? '/api/plan/add-block' : body.kind === 'section' ? '/api/plan/move-block' : '/api/plan/move-ticket');

function givePlan(body, { where, title = moveTitle(body), verbWord = null, menu = null } = {}) {
  commitArrow();
  const adding = body.kind === 'add-section';
  const keys = adding ? ['new-section'] : [`grip:${body.id}`, ...(menu ? [menu] : [])];
  const cmds = adding ? `plan:add:${body.title}` : body.kind === 'section' ? `section:${body.id}` : `ticket:${body.id}`;
  const lead = adding ? 'Not added:' : 'Not moved:';
  return give(
    adding ? 'plan-add' : 'plan-move',
    body,
    { key: keys, cmds, where },
    (entry) => request(pathOf(body), { method: 'POST', body: payloadOf(body, stampFor(chain, state?.planStamp)), timeout: STARTED_WITHIN_MS, command: entry.id }),
    {
      key: 'plan',
      label: adding ? 'New block' : 'Move',
      ...(adding ? { dismissLabel: 'Drop it' } : {}),
      title,
      object: adding ? body.title : body.id,
      spoken: title,
      verbWord: verbWord ?? (adding ? 'New block' : 'Move'),
      quick: false,
      runningText: RUNNING_TEXT,
      follows: true,
      followText: FOLLOWED,
      again: false,
      actions: (entry) =>
        ['refused', 'failed', 'noreply'].includes(entry.phase) && !entry.dismissed
          ? [{ id: 'again', label: adding || entry.phase === 'noreply' ? 'Send again' : 'Move it again', run: () => again(entry.id) }]
          : [],
      refuse: (answer) => refusalReason(answer.json, { id: body.id, status: String(answer.status) }),
      after: (entry, answer) => {
        const reply = answer.json ?? {};
        if (reply.changed) {
          chain = { stamp: reply.stamp ?? reply.planStamp ?? null, at: Date.now() };
          say('ok', movedWords(reply.message), { lead: adding ? 'Added:' : 'Moved:', show: adding ? null : () => showMoved(body) });
          return {};
        }
        say('ok', 'it stands there already.', { lead: 'Nothing to change:' });
        return { result: 'It stands there already.' };
      },
      onRefused: (entry) => {
        const followed = entry.reason === FOLLOWED;
        entry.target = { ...entry.target, followed };
        say('bad', refusalLine(entry.verb, entry.reason, { state, target: entry.target }).replace(/^Not (?:moved|added): /, ''), { lead });
      },
    },
  );
}

export function removeBlock(id, { menu = null } = {}) {
  const keys = [...(menu ? [menu] : []), `grip:${id}`];
  const target = { id };
  const send = () =>
    give(
      'plan-remove',
      target,
      { key: keys, cmds: `section:${id}`, where: 'from its block head' },
      (entry) => request('/api/plan/remove-block', { method: 'POST', body: { id, stamp: stampFor(chain, state?.planStamp) }, timeout: STARTED_WITHIN_MS, command: entry.id }),
      {
        key: 'plan',
        label: 'Remove block',
        title: `Remove the block ${id}`,
        object: id,
        spoken: `Remove the block ${id}`,
        verbWord: 'Remove block',
        quick: false,
        runningText: RUNNING_TEXT,
        again: false,
        actions: (entry) => (['refused', 'failed', 'noreply'].includes(entry.phase) && !entry.dismissed ? [{ id: 'again', label: 'Send again', run: () => again(entry.id) }] : []),
        refuse: (answer) => refusalReason(answer.json, { id, status: String(answer.status) }),
        after: (entry, answer) => {
          const reply = answer.json ?? {};
          if (reply.changed) {
            chain = { stamp: reply.stamp ?? reply.planStamp ?? null, at: Date.now() };
            say('ok', `${id}.`, { lead: 'Removed:' });
            document.querySelector('[data-focus="new-section"]')?.focus({ preventScroll: true });
            return {};
          }
          say('ok', 'it is gone already.', { lead: 'Nothing to change:' });
          return { result: 'It is gone already.' };
        },
        onRefused: (entry) => say('bad', refusalLine(entry.verb, entry.reason, { state, target: entry.target }).replace(/^Not removed: /, ''), { lead: 'Not removed:' }),
      },
    );
  const originEl = [...document.querySelectorAll('.plan-section[data-section-id]')].find((one) => one.dataset.sectionId === id)?.querySelector(':scope > h3') ?? null;
  confirm({ verb: 'plan-remove', target, origin: menu ?? `grip:${id}`, originEl, words: removeBlockWords(id), onGo: send, onKeep: () => reveal(() => originEl, { block: 'center' }) });
}

let dialog = null;

function askTitle() {
  if (!dialog) {
    const input = el('input', { type: 'text', name: 'title', required: true, autocomplete: 'off', maxlength: 200 });
    const form = el(
      'form',
      { method: 'dialog' },
      el('h2', {}, 'New block'),
      el('label', {}, 'Name, then a colon and what it holds — Search: the search page and its filters', input),
      el(
        'p',
        { class: 'muted' },
        'The block stands at the end of the plan, empty.',
      ),
      el(
        'div',
        { class: 'dialog-buttons' },
        el('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
        el('button', { type: 'submit', class: 'btn primary' }, 'Create'),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title) return;
      dialog.close();
      givePlan({ kind: 'add-section', title }, { where: 'from New block' });
    });
    dialog = el('dialog', { class: 'new-section', 'aria-label': 'New block' }, form);
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') event.stopPropagation();
    });
    document.body.append(dialog);
  }
  dialog.querySelector('input').value = '';
  dialog.showModal();
}

export function moveByMenu({ kind, id, section = null, after = null }) {
  refocus = { kind, id, until: Date.now() + REFOCUS_MS };
  const menu = `menu:${kind === 'section' ? 'section' : 'ticket'}:${id}`;
  givePlan(kind === 'section' ? sectionBody(id, after) : ticketBody(id, section, after), { where: 'from its row', menu });
}

function commitArrow() {
  clearTimeout(arrowTimer);
  arrowTimer = null;
  const held = pending;
  if (!held) return;
  const settle = arrowSettle(held);
  pending = null;
  if (!settle) return redraw();
  givePlan(settle.body, { where: settle.where, title: settle.title, verbWord: settle.title.replace(/^Move \S+ /, 'Move ') });
}

function queueArrow(move) {
  const next = pushArrow(pending, move);
  if (next.flush) {
    pending = next.flush;
    commitArrow();
  }
  pending = next.pending;
  clearTimeout(arrowTimer);
  arrowTimer = setTimeout(commitArrow, ARROW_MS);
  redraw();
}

function sectionUnits() {
  return [...panelsEl.querySelectorAll('.plan-list > .plan-section[data-section-id]:not(.archive)')].map((node) => ({ ids: [node.dataset.sectionId] }));
}

function stepSection(grip, step) {
  const { id } = grip.dataset;
  const units = sectionUnits();
  const at = units.findIndex((unit) => unit.ids.includes(id));
  const to = at + step;
  if (at === -1 || to < 0 || to >= units.length) return;
  const order = blockIds(state).filter((one) => one !== id);
  const after = step < 0 ? (order[order.indexOf(units[to].ids[0]) - 1] ?? null) : units[to].ids.at(-1);
  refocus = { kind: 'section', id, until: Date.now() + REFOCUS_MS };
  queueArrow({ kind: 'section', id, step, body: sectionBody(id, after) });
}

function stepTicket(grip, step) {
  const { id, section } = grip.dataset;
  const row = grip.closest('li.ticket');
  const list = row?.parentElement;
  if (!section || !list) return;
  const rows = [...list.querySelectorAll(':scope > li.ticket[data-ticket-id]')];
  const at = rows.indexOf(row);
  const next = rows[at + step];
  if (at === -1 || !next) return;
  if (next.hidden) {
    showPop(grip, `${id} stands first of the open tickets; the finished ones above it keep their place.`, { lock: false });
    return;
  }
  const after = afterStep(ticketIds(state, section), id, step);
  if (after === undefined) return;
  refocus = { kind: 'ticket', id, until: Date.now() + REFOCUS_MS };
  queueArrow({ kind: 'ticket', id, step, body: ticketBody(id, section, after) });
}

function ghostOf(label) {
  const ghost = el('div', { class: 'drag-ghost', 'aria-hidden': 'true' }, label);
  document.body.append(ghost);
  return ghost;
}

function begin(event) {
  dragged = true;
  closePop();
  const { grip } = press;
  const kind = grip.dataset.drag;
  const source = kind === 'section' ? grip.closest('.plan-section') : kind === 'pool-entry' ? grip.closest('.pool-entry') : grip.closest('[data-ticket-id]');
  const title = kind === 'pool-entry' ? null : source.querySelector(kind === 'section' ? '.stitle' : '.ttitle')?.textContent;
  holdDrawing(true);
  drag = {
    kind,
    id: grip.dataset.id,
    from: grip.dataset.section ?? null,
    source,
    ghost: ghostOf(kind === 'pool-entry' ? (source.querySelector('.pool-title')?.title ?? grip.dataset.id) : `${grip.dataset.id} · ${title ?? ''}`),
    marker: el(kind === 'section' ? 'div' : 'li', { class: 'drop-place', 'aria-hidden': 'true' }),
    poolMarker: el('li', { class: 'drop-place', 'aria-hidden': 'true' }),
    fromPool: grip.dataset.pool ?? null,
    poolOnly: press.poolOnly,
    into: null,
    target: null,
    x: event.clientX,
    y: event.clientY,
    scroll: null,
  };
  source.classList.add('dragging');
  document.body.classList.add('dragging-now');
  follow(event.clientX, event.clientY);
}

function clearMarks() {
  drag.marker.remove();
  drag.poolMarker.remove();
  drag.into?.classList.remove('drop-into');
  drag.into = null;
}

function markInto(node) {
  drag.marker.remove();
  if (drag.into !== node) {
    drag.into?.classList.remove('drop-into');
    node.classList.add('drop-into');
    drag.into = node;
  }
}

function markBefore(list, before) {
  drag.into?.classList.remove('drop-into');
  drag.into = null;
  if (before) list.insertBefore(drag.marker, before);
  else list.append(drag.marker);
}

function idsAround(nodes, y, idOf) {
  const before = nodes.find((node) => {
    const box = node.getBoundingClientRect();
    return y < box.top + box.height / 2;
  });
  const at = before ? nodes.indexOf(before) : nodes.length;
  return { before: before ?? null, after: at === 0 ? null : idOf(nodes[at - 1]) };
}

function ticketTarget(x, y) {
  const under = document.elementFromPoint(x, y)?.closest('.plan-section');
  if (!under || !panelsEl.contains(under)) return null;
  if (under.classList.contains('backlog')) {
    markInto(under);
    return { section: null, after: null };
  }
  const section = under.dataset.sectionId;
  const list = under.querySelector('ul.tickets');
  const rows = list ? [...list.children].filter((node) => node.dataset.ticketId && node !== drag.source) : [];
  const head = under.querySelector(':scope > h3');
  if (!list || list.closest('[hidden]') || head?.contains(document.elementFromPoint(x, y))) {
    markInto(head ?? under);
    return { section, after: rows.length ? rows.at(-1).dataset.ticketId : null };
  }
  const { before, after } = idsAround(rows, y, (node) => node.dataset.ticketId);
  markBefore(list, before);
  return { section, after };
}

function sectionTarget(x, y) {
  const plan = panelsEl.querySelector('.plan-list');
  if (!plan) return null;
  const blocks = [...plan.querySelectorAll(':scope > .plan-section[data-section-id]:not(.archive)')].filter((node) => node !== drag.source);
  const { before, after } = idsAround(blocks, y, (node) => node.dataset.sectionId);
  markBefore(plan, before ?? plan.querySelector(':scope > .backlog'));
  return { after };
}

function springOpen(card) {
  if (!card || spring?.card === card) return;
  clearTimeout(spring?.timer);
  const list = card.querySelector(':scope > .pool-entries');
  if (!list?.hidden) {
    spring = null;
    return;
  }
  spring = {
    card,
    timer: setTimeout(() => {
      const opener =
        card.querySelector(`[aria-expanded="false"][aria-controls~="${CSS.escape(list.id || '-')}"]`) ?? card.querySelector('.lp-pmore [aria-expanded="false"], [data-focus^="pool-more:"][aria-expanded="false"]');
      opener?.click();
      if (drag) follow(drag.x, drag.y);
    }, SPRING_MS),
  };
}

function poolTarget(x, y) {
  const under = document.elementFromPoint(x, y)?.closest('.pool[data-pool]');
  if (!under || !panelsEl.contains(under)) {
    clearTimeout(spring?.timer);
    spring = null;
    return null;
  }
  if (drag.kind === 'pool-entry' && under.dataset.pool !== drag.fromPool) return null;
  springOpen(under);
  const list = under.querySelector(':scope > .pool-entries');
  if (!list) return null;
  const rows = [...list.children].filter((node) => node.dataset.entry && node.dataset.entry !== drag.id);
  const before = list.hidden
    ? null
    : rows.find((node) => {
        const box = node.getBoundingClientRect();
        return y < box.top + box.height / 2;
      });
  drag.marker.remove();
  drag.into?.classList.remove('drop-into');
  drag.into = null;
  if (list.hidden) {
    drag.poolMarker.remove();
    markInto(under.querySelector(':scope > .pool-head') ?? under);
  } else if (before) list.insertBefore(drag.poolMarker, before);
  else list.append(drag.poolMarker);
  const high = before ? rows.indexOf(before) : rows.length;
  let low = high;
  while (low > 0 && rows[low - 1].hidden) low -= 1;
  const own = entryIndex(under.dataset.pool, drag.id).at;
  return { pool: under.dataset.pool, at: own >= low && own <= high ? own : low };
}

function standsThere(target) {
  if (!target) return true;
  if (target.pool) return entryIndex(target.pool, drag.id).at === target.at;
  if (drag.kind === 'section') {
    const order = blockIds(state);
    const at = order.indexOf(drag.id);
    return (at === 0 ? null : order[at - 1]) === target.after;
  }
  if (target.section !== drag.from) return false;
  if (target.section === null) return true;
  const order = ticketIds(state, drag.from);
  const at = order.indexOf(drag.id);
  return (at === 0 ? null : order[at - 1]) === target.after;
}

function follow(x, y) {
  drag.x = x;
  drag.y = y;
  drag.ghost.style.transform = `translate(${x + 12}px, ${y + 8}px)`;
  drag.target = poolTarget(x, y);
  if (!drag.target) {
    drag.poolMarker.remove();
    const overPanel = document.elementFromPoint(x, y)?.closest('.pool-panel');
    if (!overPanel && !drag.poolOnly && drag.kind !== 'pool-entry') drag.target = drag.kind === 'section' ? sectionTarget(x, y) : ticketTarget(x, y);
  }
  if (!drag.target) clearMarks();
  drag.scroll ??= requestAnimationFrame(scrollStep);
}

function scrollPools() {
  const panel = [...panelsEl.querySelectorAll('.scroller, .pool-col')].find((node) => {
    if (node.scrollHeight <= node.clientHeight || getComputedStyle(node).overflowY !== 'auto') return false;
    const at = node.getBoundingClientRect();
    return at.width > 0 && drag.x >= at.left && drag.x <= at.right && drag.y >= at.top && drag.y <= at.bottom;
  });
  if (!panel) return false;
  const box = panel.getBoundingClientRect();
  const step = drag.y < box.top + EDGE_PX ? -SCROLL_PX : drag.y > box.bottom - EDGE_PX ? SCROLL_PX : 0;
  const top = panel.scrollTop;
  panel.scrollTop += step;
  if (panel.scrollTop === top) return false;
  follow(drag.x, drag.y);
  return true;
}

function scrollStep() {
  drag.scroll = null;
  if (scrollPools()) return;
  const step = drag.y < EDGE_PX ? -SCROLL_PX : drag.y > innerHeight - EDGE_PX ? SCROLL_PX : 0;
  if (!step) return;
  const top = scrollY;
  scrollBy(0, step);
  if (scrollY !== top) follow(drag.x, drag.y);
}

function end({ drop }) {
  if (drag.scroll) cancelAnimationFrame(drag.scroll);
  clearTimeout(spring?.timer);
  spring = null;
  clearMarks();
  drag.ghost.remove();
  drag.source.classList.remove('dragging');
  document.body.classList.remove('dragging-now');
  const { kind, id, target, poolOnly } = drag;
  const go = drop && !standsThere(target);
  drag = null;
  if (!go) {
    if (drop && !target && poolOnly) say('bad', /^(?:Drag|One|Blocks) /.test(poolOnly) ? `${poolOnly.charAt(0).toLowerCase()}${poolOnly.slice(1)}` : poolOnly, { lead: 'Not moved:' });
    return holdDrawing(false);
  }
  if (target.pool) {
    holdDrawing(false);
    return placeEntry(target.pool, id, target.at);
  }
  refocus = { kind, id, until: Date.now() + REFOCUS_MS };
  givePlan(kind === 'section' ? sectionBody(id, target.after) : ticketBody(id, target.section, target.after), { where: 'dragged' });
  holdDrawing(false);
}

panelsEl.addEventListener('pointerdown', (event) => {
  const grip = event.target instanceof Element ? event.target.closest('.grip[data-drag]') : null;
  if (!grip || event.button !== 0) return;
  dragged = false;
  const poolOnly = grip.getAttribute('aria-disabled') === 'true' ? grip.title : null;
  event.preventDefault();
  grip.setPointerCapture(event.pointerId);
  holdDrawing(true);
  holdPools(true);
  press = { grip, poolOnly, pointer: event.pointerId, x: event.clientX, y: event.clientY };
});

panelsEl.addEventListener('pointermove', (event) => {
  if (!press || event.pointerId !== press.pointer) return;
  if (!drag) {
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_PX) return;
    begin(event);
  }
  follow(event.clientX, event.clientY);
});

function release(event, drop) {
  if (!press || event.pointerId !== press.pointer) return;
  press = null;
  holdPools(false);
  if (drag) end({ drop });
  else holdDrawing(false);
}
panelsEl.addEventListener('pointerup', (event) => release(event, true));
panelsEl.addEventListener('pointercancel', (event) => release(event, false));
panelsEl.addEventListener('lostpointercapture', (event) => release(event, false));

document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape') return;
    if (drag) {
      event.preventDefault();
      event.stopPropagation();
      press = null;
      holdPools(false);
      end({ drop: false });
      return;
    }
    if (pop) {
      event.preventDefault();
      event.stopPropagation();
      const { grip } = pop;
      closePop();
      grip.focus({ preventScroll: true });
    }
  },
  true,
);

const filtering = () => Boolean(document.querySelector('#plan-filter .filtering'));

document.addEventListener('keydown', (event) => {
  const grip = event.target instanceof Element ? event.target.closest('.grip[data-drag]') : null;
  if (!grip || press || drag) return;
  if ((event.key === 'Enter' || event.key === ' ') && grip.getAttribute('aria-disabled') === 'true') {
    event.preventDefault();
    showPop(grip, grip.title, { lock: Boolean(grip.querySelector('.lock')) });
    return;
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const step = event.key === 'ArrowUp' ? -1 : 1;
  if (grip.dataset.drag === 'pool-entry') return stepEntry(grip.dataset.pool, grip.dataset.id, step);
  if (grip.getAttribute('aria-disabled') === 'true') return showPop(grip, grip.title, { lock: Boolean(grip.querySelector('.lock')) });
  if (filtering() && grip.dataset.drag === 'ticket') return showPop(grip, ARROWS_FILTERED, { lock: false });
  if (grip.dataset.drag === 'section') stepSection(grip, step);
  else stepTicket(grip, step);
});

document.addEventListener(
  'click',
  (event) => {
    const grip = event.target instanceof Element ? event.target.closest('.grip[data-drag]') : null;
    if (!grip) return;
    event.stopPropagation();
    event.preventDefault();
    if (grip.getAttribute('aria-disabled') === 'true' && !dragged) showPop(grip, grip.title, { lock: Boolean(grip.querySelector('.lock')) });
    dragged = false;
  },
  true,
);

document.addEventListener(
  'pointerdown',
  (event) => {
    if (pop && !(event.target instanceof Node && (pop.node.contains(event.target) || pop.grip.contains(event.target)))) closePop();
  },
  true,
);
document.addEventListener('scroll', () => pop && placePop(), true);
window.addEventListener('resize', closePop);
document.addEventListener('board:tab', closePop);

document.addEventListener('board:state', (event) => {
  state = event.detail.state;
  if (chain?.stamp && state.planStamp === chain.stamp) chain = null;
});

document.addEventListener('board:commands', (event) => {
  for (const entry of event.detail?.entries ?? []) {
    if (entry.verb !== 'plan-move' && entry.verb !== 'plan-add' && entry.verb !== 'plan-remove') continue;
    if (entry.verb !== 'plan-remove') mine.add(entry);
    if (entry.phase === 'noreply' && !entry.echoed) {
      entry.echoed = true;
      say('attn', `the board did not reply in 150 s. The next read shows whether ${entry.verb === 'plan-add' ? 'the block' : entry.verb === 'plan-remove' ? 'the removal' : 'the move'} was written.`, { lead: 'No reply:' });
    }
  }
  prune();
  const panel = document.getElementById('panel-plan');
  if (panel && !panel.hidden && JSON.stringify(planMoves()) !== drawn) redraw();
});

document.addEventListener('board:rendered', (event) => {
  if (event.detail.tab !== 'plan') return;
  state = event.detail.state;
  if (pop && !pop.grip.isConnected) closePop();
  if (!refocus) return;
  if (refocus.until && refocus.until < Date.now()) {
    refocus = null;
    return;
  }
  if (document.activeElement && document.activeElement !== document.body) return;
  const { kind, id } = refocus;
  const grip = [...panelsEl.querySelectorAll(`.grip[data-drag="${kind}"]`)].find((node) => node.dataset.id === id && node.getAttribute('aria-disabled') !== 'true');
  const row = grip ? null : nodeOfMove({ kind, id });
  (grip ?? row?.querySelector('.tact .acts') ?? row?.querySelector('.sectionhead'))?.focus({ preventScroll: true });
});
