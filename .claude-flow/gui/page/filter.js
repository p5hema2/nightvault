// managed by the flow -- an update replaces this file
import { icon } from './actions.js';
import { ARROWS_FILTERED } from './moves.mjs';
import { BLOCK_SORTS, blockSortFrom } from './plan-sort.mjs';
import { finishedCount } from './plan-view.mjs';
import { RELEASE_SEPARATOR, ROW_PICKS, rowPasses as passes } from './row-picks.mjs';
import { NO_MILESTONE, NO_RELEASE, NO_SCOPE, NO_VERSION, STATUS_WORDS, byStatusOrder, el, otherMachines, remember, setChoice, statusMeaning, statusWord, stored, useIcon } from './shared.js';
import { NOT_IN_WORK, WORK_STATES, workOf } from './workstate.mjs';

const STORE_KEY = 'board-plan-filter';
const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const SVG = 'http://www.w3.org/2000/svg';
const TUNE =
  'M440-120v-240h80v80h320v80H520v80h-80Zm-320-80v-80h240v80H120Zm160-160v-80H120v-80h160v-80h80v240h-80Zm160-80v-80h400v80H440Zm160-160v-240h80v80h160v80H680v80h-80Zm-480-80v-80h400v80H120Z';

const kept = read();
let query = typeof kept.query === 'string' ? kept.query : '';
let noPool = kept.quick?.noPool === true;
let picksOpen = kept.picks === true;
let sheet = false;
let lastState = null;

const PICKS = [
  { key: 'work', name: 'Work state', title: 'who works it: Working, Paused, Finishing, not in work …' },
  { key: 'machine', name: 'Machine' },
  { key: 'type', name: 'Type' },
  { key: 'scope', name: 'Scope' },
  { key: 'status', name: 'Status' },
  { key: 'version', name: 'Version', title: 'the version a ticket is meant for, its target_version' },
  { key: 'milestone', name: 'Milestone', title: 'the milestone a ticket belongs to, its milestone' },
  { key: 'release', name: 'Release', title: 'the releases a ticket came in with, its released_in' },
];
export const SORTS = [
  { key: 'standard', name: 'Plan order' },
  { key: 'id', name: 'ID', first: 'ascending' },
  { key: 'title', name: 'Title', first: 'ascending' },
  { key: 'prio', name: 'Priority', head: 'Prio', first: 'descending' },
  { key: 'effort', name: 'Size', first: 'ascending' },
  { key: 'version', name: 'Version', head: 'Ver.', first: 'ascending' },
  { key: 'status', name: 'Status', first: 'ascending' },
  { key: 'created', name: 'Created', first: 'descending' },
  { key: 'statusdate', name: 'Status since', short: 'Since', first: 'descending' },
  { key: 'touched', name: 'Last change', first: 'descending' },
];
const ORDER_WORDS = {
  id: ['A to Z', 'Z to A'],
  title: ['A to Z', 'Z to A'],
  prio: ['lowest first', 'highest first'],
  effort: ['smallest first', 'largest first'],
  version: ['first version first', 'last version first'],
  status: ['in plan status order', 'in reverse status order'],
  created: ['oldest first', 'newest first'],
  statusdate: ['oldest first', 'newest first'],
  touched: ['oldest first', 'newest first'],
};
const WORK_WORDS = {
  running: 'Working',
  paused: 'Paused',
  stopping: 'Stopping',
  'finishes after its ticket': 'Finishing',
  stopped: 'Stopped',
  'not running': 'Not running',
  "another machine's": 'On another machine',
  [NOT_IN_WORK]: 'not in work',
};
const DIRECTIONS = ['ascending', 'descending'];
const sortFrom = (one) => {
  const known = SORTS.find((entry) => entry.key === one?.key);
  if (!known || known.key === 'standard') return { key: 'standard', dir: 'ascending' };
  return { key: known.key, dir: DIRECTIONS.includes(one.dir) ? one.dir : known.first };
};
let sort = sortFrom(kept.sort);
let sortFocus = null;
export const sortOf = () => sort;
let blockSort = blockSortFrom(kept.blockSort);

const VIEWS = [
  { key: 'grouped', name: 'By block' },
  { key: 'flat', name: 'One list' },
];
let view = VIEWS.some((one) => one.key === kept.view) ? kept.view : 'grouped';
export const viewOf = () => view;
export const blockSortOf = () => (view === 'flat' ? 'standard' : blockSort);

const HIDE_KEY = 'board-plan-hide-finished';
let hideFinished = stored(HIDE_KEY) === 'on';
export const hideFinishedOf = () => hideFinished && view !== 'flat';

const hidden = Object.fromEntries(
  PICKS.map(({ key }) => [key, new Set((Array.isArray(kept.hide?.[key]) ? kept.hide[key] : []).filter((v) => typeof v === 'string'))]),
);

function tuneIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('viewBox', '0 -960 960 960');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', TUNE);
  svg.append(path);
  return svg;
}

const input = el('input', {
  type: 'search',
  id: 'plan-filter-text',
  class: 'filter-text',
  placeholder: 'Filter blocks and tickets',
  'aria-label': 'Filter blocks and tickets by ID or title',
  'aria-keyshortcuts': '/',
  autocomplete: 'off',
  spellcheck: 'false',
});
input.value = query;
const clearButton = el('button', { type: 'button', class: 'filter-clear btn icon', 'aria-label': 'Clear the filter', title: 'Clear the filter (Escape)' }, useIcon('close', { size: 14 }));
const countEl = el('span', { class: 'filter-count', role: 'status', 'aria-live': 'polite' });
const foldButton = el('button', { type: 'button', class: 'btn filter-fold', disabled: true }, 'Unfold all');
const hideCount = el('span', { class: 'fin-n' }, '(0)');
const hideButton = el(
  'button',
  { type: 'button', class: 'btn fin-switch filter-hide', role: 'switch', 'aria-checked': String(hideFinished), disabled: view === 'flat', title: 'Hide every block whose tickets are all at UAT, done or dropped' },
  el('span', { class: 'knob', 'aria-hidden': 'true' }),
  'Hide finished',
  hideCount,
);
const field = el('label', { class: 'filter-field' }, icon('search', 'ic'), input, el('kbd', { 'aria-hidden': 'true' }, '/'), clearButton);
const viewButtons = VIEWS.map((one) =>
  el('button', { type: 'button', dataset: { view: one.key }, onclick: () => setView(one.key) }, one.name),
);
const viewSwitch = el('span', { class: 'view-switch switch', role: 'group', 'aria-label': 'View' }, viewButtons);
const pickers = Object.fromEntries(PICKS.map((pick) => [pick.key, picker(pick)]));
const sortSelect = el(
  'select',
  { id: 'plan-sort', class: 'filter-sort-select' },
  SORTS.map((one) => el('option', { value: one.key }, one.name)),
);
const sortDir = el('button', { type: 'button', class: 'filter-sort-dir' });
const sortBox = el(
  'span',
  { class: 'filter-sort' },
  el('label', { for: 'plan-sort', class: 'filter-sort-label' }, 'Sort tickets'),
  sortSelect,
  sortDir,
);
const blockSortSelect = el(
  'select',
  { id: 'plan-block-sort', class: 'filter-sort-select' },
  BLOCK_SORTS.map((one) => el('option', { value: one.key }, one.name)),
);
const blockSortBox = el(
  'span',
  { class: 'filter-sort filter-block-sort' },
  el('label', { for: 'plan-block-sort', class: 'filter-sort-label' }, 'Sort blocks'),
  blockSortSelect,
);
const filtersCount = el('span', { class: 'cnt fill', hidden: true });
const filtersButton = el(
  'button',
  { type: 'button', class: 'btn fbtn', 'aria-expanded': 'false', 'aria-controls': 'plan-picks' },
  tuneIcon(),
  'Filters',
  filtersCount,
);
const chipsEl = el('div', { class: 'fb-chips', hidden: true });
const picksEl = el('div', { class: 'filter-picks', id: 'plan-picks', hidden: true }, PICKS.map(({ key }) => pickers[key].root));
const modeEl = el('p', { class: 'mode-line', role: 'status', hidden: true });
const sheetHead = el(
  'p',
  { class: 'sheet-head' },
  'Filter and sort',
  el('button', { type: 'button', class: 'btn icon', 'aria-label': 'Close the filters', onclick: () => setSheet(false) }, useIcon('close')),
);
const sheetDone = el('button', { type: 'button', class: 'btn primary sheet-done', onclick: () => setSheet(false) }, 'Show the tickets');
const scrim = el('div', { class: 'sheet-scrim', 'aria-hidden': 'true', onclick: () => setSheet(false) });
const bar = el(
  'div',
  { class: 'filter-bar', role: 'search', 'aria-label': 'Find tickets in the plan' },
  sheetHead,
  el('div', { class: 'fb-row' }, field, filtersButton, el('span', { class: 'fb-tools' }, blockSortBox, sortBox, viewSwitch, foldButton, hideButton), countEl),
  chipsEl,
  picksEl,
  sheetDone,
);
saySort();
sayView();

const host = document.getElementById('plan-filter');
host?.prepend(bar, modeEl, scrim);

function read() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? 'null');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function keep() {
  try {
    const hide = Object.fromEntries(PICKS.map(({ key }) => [key, [...hidden[key]]]));
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ query, hide, sort, blockSort, view, picks: picksOpen, quick: { noPool } }));
  } catch {
  }
}

function picker(pick) {
  const name = el('span', { class: 'pk' }, pick.name);
  const label = el('span', { class: 'pv' }, 'all');
  const summary = el('summary', { class: 'filter-pick-button', title: pick.title ?? `Filter by ${pick.name.toLowerCase()}` }, name, label);
  const checkAll = el('button', { type: 'button', class: 'btn lk' }, 'Check all');
  const uncheckAll = el('button', { type: 'button', class: 'btn lk' }, 'Uncheck all');
  const list = el('ul', { class: 'filter-pick-list' });
  const panel = el('fieldset', { class: 'filter-pick-panel' }, el('legend', { class: 'sr' }, pick.name), el('div', { class: 'filter-pick-tools' }, checkAll, uncheckAll), list);
  const root = el('details', { class: 'filter-pick', dataset: { pick: pick.key } }, summary, panel);
  const one = { pick, root, summary, label, list, options: [], signature: '' };
  const setAll = (show) => {
    for (const option of one.options) {
      if (show) hidden[pick.key].delete(option.value);
      else hidden[pick.key].add(option.value);
    }
    for (const box of list.querySelectorAll('input')) box.checked = show;
    changed(pick.key);
  };
  checkAll.addEventListener('click', () => setAll(true));
  uncheckAll.addEventListener('click', () => setAll(false));
  list.addEventListener('change', (event) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement)) return;
    if (box.checked) hidden[pick.key].delete(box.value);
    else hidden[pick.key].add(box.value);
    changed(pick.key);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !root.open) return;
    event.preventDefault();
    event.stopPropagation();
    root.open = false;
    summary.focus();
  });
  root.addEventListener('toggle', () => {
    if (!root.open) return;
    for (const other of Object.values(pickers)) if (other.root !== root) other.root.open = false;
    if (!sheet) keepInView(panel, summary);
  });
  return one;
}

const EDGE = 8;

function keepInView(panel, summary) {
  panel.style.left = '';
  const start = summary.getBoundingClientRect().left;
  const { width } = panel.getBoundingClientRect();
  const room = document.documentElement.clientWidth - EDGE;
  const left = Math.max(EDGE, Math.min(start, room - width));
  panel.style.left = `${left - start}px`;
}

function setOptions(one, options) {
  const signature = JSON.stringify(options);
  if (signature !== one.signature) {
    one.signature = signature;
    one.options = options;
    const focused = one.list.contains(document.activeElement) ? document.activeElement.value : null;
    one.list.replaceChildren(
      ...options.map((option) =>
        el(
          'li',
          {},
          el(
            'label',
            { title: option.note ?? null },
            el('input', { type: 'checkbox', value: option.value, checked: !hidden[one.pick.key].has(option.value) }),
            option.st ? el('span', { class: `dot st-${option.st}`, 'aria-hidden': 'true' }) : el('span', { 'aria-hidden': 'true' }),
            el('span', { class: 'filter-pick-name' }, option.label),
            option.note ? el('span', { class: 'filter-pick-note' }, option.note) : null,
          ),
        ),
      ),
    );
    if (focused !== null) [...one.list.querySelectorAll('input')].find((box) => box.value === focused)?.focus();
  }
  sayPicked(one);
}

const shownOf = (one) => one.options.filter((option) => !hidden[one.pick.key].has(option.value));

function pickWords(one) {
  const shown = shownOf(one);
  if (shown.length === one.options.length) return 'all';
  if (!shown.length) return 'none';
  return shown.length <= 3 ? shown.map((option) => option.short ?? option.label).join(', ') : `${shown.length} of ${one.options.length}`;
}

function sayPicked(one) {
  const all = shownOf(one).length === one.options.length;
  one.label.textContent = pickWords(one);
  one.root.classList.toggle('narrowed', !all);
}

const listed = (values) => [...new Set(values.filter((value) => typeof value === 'string' && value))];

function machinesOf(state) {
  const held = new Map();
  for (const id of Object.keys(state.tickets ?? {})) {
    const work = workOf(state, id);
    if (work) held.set(work.machine, [...(held.get(work.machine) ?? []), id]);
  }
  const here = state.machine ?? null;
  const others = otherMachines(state);
  const nameOf = (machine) => {
    if (!machine) return 'no machine named';
    if (machine === here) return 'this machine';
    return others.find((one) => one.host === machine)?.name ?? 'another machine';
  };
  return [...held.keys()]
    .sort((a, b) => (b === here) - (a === here) || a.localeCompare(b))
    .map((machine) => ({
      value: machine,
      label: nameOf(machine),
      short: nameOf(machine),
      note: held.get(machine).join(', '),
    }));
}

function sync(state, root) {
  lastState = state;
  const rows = root ? [...root.querySelectorAll('li.ticket')] : [];
  const types = listed([...(state?.types ?? []), ...rows.map((row) => row.dataset.type)]);
  const statuses = byStatusOrder(listed([...(state?.statuses?.all ?? []), ...rows.map((row) => row.dataset.status)]));
  setOptions(pickers.work, [...WORK_STATES, NOT_IN_WORK].map((name) => ({ value: name, label: WORK_WORDS[name] ?? name })));
  setOptions(pickers.machine, machinesOf(state ?? {}));
  setOptions(pickers.type, types.map((name) => ({ value: name, label: name })));
  const scopes = listed([...(state?.scopes ?? []), ...rows.flatMap((row) => (row.dataset.scope ?? '').split(' '))]).filter((name) => name !== NO_SCOPE);
  setOptions(pickers.scope, [
    { value: NO_SCOPE, label: 'no scope', note: 'a ticket with no scope' },
    ...scopes.map((name) => ({ value: name, label: name })),
  ]);
  setOptions(
    pickers.status,
    statuses.map((name) => ({ value: name, label: statusWord(name), st: STATUS_WORDS[name] ? name : null, note: statusMeaning(name) ?? undefined })),
  );
  // The plan fields' choices: the values the rows carry, by text, after "none".
  const byText = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;
  const carried = (values, none) => listed(values).filter((name) => name !== none).sort(byText).map((name) => ({ value: name, label: name }));
  setOptions(pickers.version, [
    { value: NO_VERSION, label: 'no version', note: 'a ticket with an empty target_version' },
    ...carried(rows.map((row) => row.dataset.version), NO_VERSION),
  ]);
  setOptions(pickers.milestone, [
    { value: NO_MILESTONE, label: 'no milestone', note: 'a ticket with an empty milestone' },
    ...carried(rows.map((row) => row.dataset.milestone), NO_MILESTONE),
  ]);
  setOptions(pickers.release, [
    { value: NO_RELEASE, label: 'no release', note: 'a ticket with an empty released_in' },
    ...carried(rows.flatMap((row) => (row.dataset.release ?? '').split(RELEASE_SEPARATOR)), NO_RELEASE),
  ]);
}

const narrowed = (key) => pickers[key].options.some((option) => hidden[key].has(option.value));
const ticketsNarrowed = () => ROW_PICKS.some(narrowed) || noPool;
const ticketsFiltered = () => Boolean(needle()) || ticketsNarrowed();
const rowPasses = (row) => passes(row.dataset, hidden);

function changed(key) {
  if (key) sayPicked(pickers[key]);
  keep();
  apply();
}

const needle = () => query.trim().toLowerCase();
const panelOf = () => document.getElementById('panel-plan');
const rootOf = () => panelOf()?.querySelector('.plan-list') ?? null;
const sectionsOf = (root) => [...root.querySelectorAll(':scope > .plan-section[data-section-id]')];
const isOpen = (section) => section.querySelector('.sectionhead')?.getAttribute('aria-expanded') === 'true';
const fmt = (n) => Number(n).toLocaleString('en');

function setOpen(section, open) {
  section.querySelector('.sectionhead')?.setAttribute('aria-expanded', String(open));
  const body = section.querySelector(':scope > .section-body');
  if (body) body.hidden = !open;
}

function sayMatches(section, count) {
  const flags = section.querySelector(':scope > h3 .sflags');
  if (!flags) return;
  let badge = flags.querySelector(':scope > .smatch');
  if (count === null || isOpen(section)) {
    badge?.remove();
    return;
  }
  badge ??= flags.appendChild(el('span', { class: 'pill tone-idle smatch' }));
  badge.textContent = `${fmt(count)} ${count === 1 ? 'match' : 'matches'}`;
}

function mark(cell, find) {
  if (!cell) return false;
  const whole = cell.textContent;
  const lower = whole.toLowerCase();
  const found = find ? lower.indexOf(find) : -1;
  if (found < 0 || lower.length !== whole.length) {
    if (cell.querySelector('mark')) cell.textContent = whole;
    return found >= 0;
  }
  const parts = [];
  let from = 0;
  for (let at = found; at >= 0; at = lower.indexOf(find, from)) {
    if (at > from) parts.push(whole.slice(from, at));
    parts.push(el('mark', { class: 'filter-hit' }, whole.slice(at, at + find.length)));
    from = at + find.length;
  }
  if (from < whole.length) parts.push(whole.slice(from));
  cell.replaceChildren(...parts);
  return true;
}

function filterRows(list, find, all, { flat = false } = {}) {
  const shown = [];
  const narrow = ticketsNarrowed();
  for (const row of list?.querySelectorAll(':scope > li') ?? []) {
    const ticket = row.classList.contains('ticket');
    const own = ticket && (mark(row.querySelector('.tid'), find) | mark(row.querySelector('.ttitle'), find));
    if (flat && ticket) mark(row.querySelector('.schip:not(.unplaced)'), find);
    const inSection = flat && Boolean(find) && (row.dataset.sectionFind ?? '').includes(find);
    const pooled = !noPool || (row.dataset.noPool === 'true' && (!flat || Boolean(row.dataset.inSection)));
    const show = ticket ? rowPasses(row) && pooled && (!find || all || own || inSection) : row.classList.contains('thead') || (!narrow && !find);
    if (show && ticket) shown.push(row.dataset.ticketId);
    row.classList.toggle('filtered-out', !show);
  }
  return shown;
}

function folds(list, filtering) {
  const button = list?.querySelector(':scope > li.fin-fold > button');
  const open = filtering || button?.getAttribute('aria-expanded') === 'true';
  for (const row of list?.querySelectorAll(':scope > li[data-folded]') ?? []) row.hidden = !open;
}

function statusWords() {
  const one = pickers.status;
  const shown = shownOf(one);
  return shown.length && shown.length < one.options.length ? `with status ${shown.map((option) => option.label).join(' or ')}` : 'shown';
}

function countText(sections, tickets, nothing, { flat = false } = {}) {
  const find = query.trim();
  if (nothing) return find ? `Nothing matches “${find}”` : 'Nothing matches the filters';
  const t = `${fmt(tickets)} ${tickets === 1 ? 'ticket' : 'tickets'}`;
  const how = find ? (tickets === 1 ? `matches “${find}”` : `match “${find}”`) : statusWords();
  const s = flat ? '' : `${fmt(sections)} ${sections === 1 ? 'block' : 'blocks'} · `;
  return `${s}${t} ${how}`;
}

function wholeText(root, { flat = false } = {}) {
  const rows = root.querySelectorAll('li.ticket').length;
  if (flat) return `${fmt(rows)} tickets`;
  const backlog = root.querySelectorAll('.backlog li.ticket').length;
  const sections = sectionsOf(root).length;
  return `${fmt(sections)} blocks · ${fmt(rows - backlog)} tickets · ${fmt(backlog)} in the backlog`;
}

function sayEmpty(root, nothing, { flat = false } = {}) {
  let empty = root.querySelector(':scope > .filter-empty');
  if (!nothing) {
    empty?.remove();
    return;
  }
  const find = query.trim();
  const what = flat ? 'No ticket' : 'No block and no ticket';
  const whole = flat ? 'every ticket' : 'the whole plan';
  const picked = PICKS.some(({ key }) => narrowed(key)) || noPool;
  const hiding = !flat && hideFinishedOf() ? ' Hide finished is on, so the finished blocks are not searched.' : '';
  const words = !find
    ? `${what} matches the chosen filters. Widen them to see ${whole}.`
    : picked
      ? `${what} matches “${find}” and the chosen filters. Clear the field or widen the filters to see ${whole}.`
      : `${what} matches “${find}”. Clear the field to see ${whole}.`;
  empty ??= el(
    'p',
    { class: 'empty filter-empty', role: 'status' },
    useIcon('idle'),
    el('span', {}),
    el('button', { type: 'button', class: 'btn', onclick: () => clearAll({ text: true }) }, 'Clear the filter'),
  );
  empty.querySelector(':scope > span').textContent = `${words}${hiding}`;
  if (!empty.isConnected) root.prepend(empty);
}

function sayHead(filtering, text) {
  const kinds = panelOf()?.querySelector('.plan-head .pl-kinds');
  if (!kinds) return;
  kinds.classList.toggle('filtering', filtering);
  const count = kinds.querySelector('.pl-count');
  if (!count) return;
  count.hidden = !filtering;
  count.textContent = filtering ? text : '';
}

function sayChips() {
  const chips = [];
  for (const { key, name } of PICKS) {
    if (!narrowed(key)) continue;
    chips.push(
      el(
        'span',
        { class: 'chip' },
        `${name}: ${pickWords(pickers[key])}`,
        el('button', { type: 'button', class: 'x', 'aria-label': `Show every ${name.toLowerCase()} again`, onclick: () => clearPick(key) }, useIcon('close', { size: 14 })),
      ),
    );
  }
  if (noPool) {
    chips.push(
      el(
        'span',
        { class: 'chip' },
        'In no pool',
        el('button', { type: 'button', class: 'x', 'aria-label': 'Show every ticket again', onclick: () => setNoPool(false) }, useIcon('close', { size: 14 })),
      ),
    );
  }
  if (chips.length) chips.push(el('button', { type: 'button', class: 'btn lk', onclick: () => clearAll() }, 'Clear all'));
  chipsEl.replaceChildren(...chips);
  chipsEl.hidden = !chips.length;
  const count = PICKS.filter(({ key }) => narrowed(key)).length + (noPool ? 1 : 0);
  filtersButton.classList.toggle('narrowed', count > 0);
  filtersCount.hidden = !count;
  filtersCount.textContent = String(count);
  filtersButton.setAttribute('aria-label', count ? `Filters, ${count} narrowed` : 'Filters');
}

function sayQuick() {
  const status = pickers.status;
  const shown = shownOf(status);
  const only = shown.length === 1 && status.options.length > 1 ? shown[0].value : null;
  for (const node of panelOf()?.querySelectorAll('[data-quick]') ?? []) {
    const key = node.dataset.quick;
    const on = key === 'no-pool' ? noPool : key === `status:${only}`;
    node.setAttribute('aria-pressed', String(on));
  }
}

function sortWords() {
  const blocks = BLOCK_SORTS.find((one) => one.key === blockSortOf() && one.key !== 'standard');
  const tickets = sort.key === 'standard' ? null : `${SORTS.find((one) => one.key === sort.key)?.name.toLowerCase() ?? sort.key}, ${ORDER_WORDS[sort.key]?.[sort.dir === 'ascending' ? 0 : 1] ?? sort.dir}`;
  if (blocks && tickets) return `Blocks sorted ${blocks.words}; tickets sorted by ${tickets}. Drag works in plan order only; the Actions menu still moves blocks and tickets.`;
  if (blocks) return `Blocks sorted ${blocks.words}; tickets in plan order. Blocks drag in plan order only; the Actions menu still moves them.`;
  if (tickets && view === 'flat') return `Sorted by ${tickets}. Drag works in plan order only; the Actions menu still moves tickets.`;
  if (tickets) return `Blocks in plan order; tickets sorted by ${tickets}. Tickets drag in plan order only; the Actions menu still moves them.`;
  return null;
}

function backToPlanOrder() {
  if (view !== 'flat') blockSort = 'standard';
  sayBlockSort();
  setSort({ key: 'standard' });
}

function sayMode() {
  const parts = [];
  const sorted = sortWords();
  if (sorted) {
    parts.push(sorted, el('button', { type: 'button', class: 'btn', onclick: backToPlanOrder }, 'Back to plan order'));
  } else if (view === 'flat') {
    parts.push(
      'One list: every ticket once, finished ones folded at the top, then open ones in plan order, then the backlog. Drag a ticket onto a pool to add it there.',
      el('button', { type: 'button', class: 'btn', onclick: () => setView('grouped') }, 'Group by block'),
    );
  }
  modeEl.hidden = !parts.length;
  if (parts.length) modeEl.replaceChildren(useIcon('info'), el('span', {}, parts[0]), parts[1]);
}

function applyFlat(root, filtering) {
  const list = root.querySelector('.plan-flat');
  const shown = filterRows(list?.querySelector('.tickets'), needle(), false, { flat: true });
  folds(list?.querySelector('.tickets'), filtering);
  const nothing = filtering && !shown.length;
  list?.classList.toggle('filtered-out', nothing);
  sayEmpty(root, nothing, { flat: true });
  const text = filtering ? countText(0, shown.length, nothing, { flat: true }) : wholeText(root, { flat: true });
  countEl.textContent = text;
  sayHead(filtering, text);
  foldButton.textContent = 'Fold all';
  foldButton.title = 'One list has no block to fold';
  foldButton.disabled = true;
}

function sayGrips(root, filtering) {
  for (const grip of root?.querySelectorAll('.grip[data-drag="ticket"][data-section]') ?? []) {
    if (grip.getAttribute('aria-disabled') === 'true') continue;
    grip.dataset.tip ??= grip.title;
    grip.title = filtering ? ARROWS_FILTERED : grip.dataset.tip;
  }
}

function apply() {
  const root = rootOf();
  const find = needle();
  const filtering = ticketsFiltered();
  bar.classList.toggle('filtering', filtering);
  sayGrips(root, filtering);
  field.classList.toggle('typed', Boolean(find));
  clearButton.hidden = !query;
  sayChips();
  sayMode();
  sayQuick();
  if (!root) {
    foldButton.disabled = true;
    countEl.textContent = '';
    return;
  }
  if (root.classList.contains('flat')) {
    applyFlat(root, filtering);
    sayDone();
    return;
  }
  const tickets = new Set();
  let shownSections = 0;
  const shown = [];
  for (const section of sectionsOf(root)) {
    const pooled = !noPool || section.dataset.noPool === 'open';
    const self = Boolean(mark(section.querySelector('.sid'), find) | mark(section.querySelector('.stitle'), find));
    const list = section.querySelector('.tickets');
    const rows = pooled ? filterRows(list, find, self) : [];
    folds(list, filtering);
    const visible = pooled && (!filtering || rows.length > 0 || (self && !ticketsNarrowed()));
    section.classList.toggle('filtered-out', !visible);
    if (!visible) continue;
    for (const row of rows) tickets.add(row);
    shownSections += 1;
    shown.push(section);
    setOpen(section, section.dataset.open === 'true');
    sayMatches(section, filtering ? rows.length : null);
  }
  const backlog = root.querySelector('.backlog');
  let backlogShown = false;
  if (backlog) {
    const rows = noPool ? [] : filterRows(backlog.querySelector('.tickets'), find, false);
    backlogShown = !filtering || rows.length > 0;
    backlog.classList.toggle('filtered-out', !backlogShown);
    const body = backlog.querySelector(':scope > .section-body');
    const fold = backlog.querySelector(':scope > .ah > .ah-fold');
    if (body) body.hidden = !(fold?.getAttribute('aria-expanded') === 'true' || (filtering && rows.length > 0));
    if (backlogShown) for (const row of rows) tickets.add(row);
  }
  const nothing = filtering && !shownSections && !backlogShown;
  sayEmpty(root, nothing);
  const text = filtering ? countText(shownSections, tickets.size, nothing) : wholeText(root);
  countEl.textContent = text;
  sayHead(filtering, text);
  const anyFolded = shown.some((section) => !isOpen(section));
  foldButton.textContent = anyFolded ? 'Unfold all' : 'Fold all';
  const scope = filtering ? 'every block the filter shows' : 'every block';
  foldButton.title = anyFolded ? `Unfold ${scope}` : `Fold ${scope}`;
  foldButton.disabled = shown.length === 0;
  sayDone();
}

function sayDone() {
  const tickets = /(\d[\d,]*) tickets?/.exec(countEl.textContent)?.[1];
  sheetDone.textContent = tickets ? `Show ${tickets} ${tickets === '1' ? 'ticket' : 'tickets'}` : 'Show the tickets';
}

function saySort() {
  const standard = sort.key === 'standard';
  sortSelect.value = sort.key;
  sortBox.classList.toggle('narrowed', !standard);
  sortDir.disabled = standard;
  sortDir.textContent = standard || sort.dir === 'descending' ? '↓' : '↑';
  const order = ORDER_WORDS[sort.key];
  sortDir.setAttribute(
    'aria-label',
    standard ? 'Direction: plan order has none' : `Direction: ${order?.[sort.dir === 'ascending' ? 0 : 1] ?? sort.dir}; switch to ${order?.[sort.dir === 'ascending' ? 1 : 0] ?? 'the other way'}`,
  );
  sortDir.title = sortDir.getAttribute('aria-label');
}

function sayBlockSort() {
  blockSortSelect.value = blockSort;
  blockSortBox.classList.toggle('narrowed', blockSort !== 'standard');
  blockSortBox.hidden = view === 'flat';
}

function sayView() {
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  sayBlockSort();
}

function sayHide(state = lastState) {
  const drawn = rootOf()?.dataset.finished;
  const n = drawn === undefined ? finishedCount(state) : Number(drawn);
  hideCount.textContent = `(${fmt(n)})`;
  hideButton.setAttribute('aria-checked', String(hideFinished));
  hideButton.setAttribute('aria-label', `Hide finished blocks, ${n} ${n === 1 ? 'block' : 'blocks'}`);
  hideButton.disabled = view === 'flat';
  hideButton.title = view === 'flat' ? 'One list lists tickets, not blocks' : 'Hide every block whose tickets are all at UAT, done or dropped';
}

hideButton.addEventListener('click', () => {
  hideFinished = !hideFinished;
  remember(HIDE_KEY, hideFinished ? 'on' : null);
  sayHide();
  document.dispatchEvent(new CustomEvent('board:redraw'));
});

function setView(next) {
  if (next === view || !VIEWS.some((one) => one.key === next)) return;
  view = next;
  sayView();
  sayHide();
  keep();
  document.dispatchEvent(new CustomEvent('board:redraw'));
}

function setSort(next, { focus = null } = {}) {
  sort = sortFrom(next);
  sortFocus = focus;
  saySort();
  keep();
  document.dispatchEvent(new CustomEvent('board:redraw'));
}

export function sortBy(key, { scope = null } = {}) {
  const known = SORTS.find((entry) => entry.key === key);
  if (!known) return;
  const dir = sort.key === key ? (sort.dir === 'ascending' ? 'descending' : 'ascending') : known.first;
  setSort({ key, dir }, { focus: scope ? { scope, key } : null });
}

function clearPick(key) {
  hidden[key].clear();
  for (const box of pickers[key].list.querySelectorAll('input')) box.checked = true;
  changed(key);
}

function setNoPool(on) {
  noPool = on;
  changed(null);
}

function clearAll({ text = false } = {}) {
  for (const { key } of PICKS) {
    hidden[key].clear();
    for (const box of pickers[key].list.querySelectorAll('input')) box.checked = true;
    sayPicked(pickers[key]);
  }
  noPool = false;
  if (text) {
    input.value = '';
    query = '';
  }
  keep();
  apply();
}

function quick(key) {
  if (key === 'no-pool') return setNoPool(!noPool);
  const status = /^status:(.+)$/.exec(String(key ?? ''))?.[1];
  if (!status) return;
  const one = pickers.status;
  const shown = shownOf(one);
  const only = shown.length === 1 && shown[0].value === status;
  hidden.status.clear();
  if (!only) for (const option of one.options) if (option.value !== status) hidden.status.add(option.value);
  for (const box of one.list.querySelectorAll('input')) box.checked = !hidden.status.has(box.value);
  changed('status');
}

document.addEventListener('board:quick', (event) => quick(event.detail?.key));

const headerOf = (event) => (event.target instanceof Element ? event.target.closest('.th-sort') : null);
document.addEventListener('focusin', (event) => {
  const button = headerOf(event);
  sortFocus = button ? { scope: button.dataset.scope, key: button.dataset.sort } : null;
});
document.addEventListener(
  'pointerdown',
  (event) => {
    if (!headerOf(event)) sortFocus = null;
  },
  true,
);

sortSelect.addEventListener('change', () => {
  const known = SORTS.find((entry) => entry.key === sortSelect.value);
  setSort({ key: sortSelect.value, dir: known?.first });
});
blockSortSelect.addEventListener('change', () => {
  blockSort = blockSortFrom(blockSortSelect.value);
  sayBlockSort();
  keep();
  document.dispatchEvent(new CustomEvent('board:redraw'));
});
sortDir.addEventListener('click', () => setSort({ key: sort.key, dir: sort.dir === 'ascending' ? 'descending' : 'ascending' }));

function refocusSort() {
  if (!sortFocus) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const { scope, key } = sortFocus;
  const button = [...(rootOf()?.querySelectorAll('.th-sort') ?? [])].find((one) => one.dataset.scope === scope && one.dataset.sort === key);
  button?.focus({ preventScroll: true });
}

export function toggleSection(section) {
  const open = !isOpen(section);
  setChoice(`plan:${section.dataset.sectionId}`, open);
  section.dataset.open = String(open);
  apply();
}

function setQuery(next) {
  if (next === query) return;
  query = next;
  keep();
  apply();
}

function clear() {
  input.value = '';
  setQuery('');
}

const narrowWidth = () => window.innerWidth < 600;

function setSheet(on) {
  sheet = on;
  host?.classList.toggle('sheet-open', on);
  bar.classList.toggle('sheet', on);
  bar.setAttribute('role', on ? 'dialog' : 'search');
  bar.setAttribute('aria-modal', on ? 'true' : 'false');
  bar.setAttribute('aria-label', on ? 'Filter and sort' : 'Find tickets in the plan');
  picksEl.hidden = !(on || picksOpen);
  filtersButton.setAttribute('aria-expanded', String(on || picksOpen));
  if (on) sheetHead.querySelector('button')?.focus();
  else filtersButton.focus({ preventScroll: true });
}

const SHEET_STOPS = 'a[href], button, input, select, textarea, summary, [tabindex]';

function sheetStops() {
  return [...bar.querySelectorAll(SHEET_STOPS)].filter((one) => one.tabIndex >= 0 && !one.disabled && one.getClientRects().length > 0);
}

document.addEventListener('keydown', (event) => {
  if (!sheet || event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const stops = sheetStops();
  if (!stops.length) return;
  const first = stops[0];
  const last = stops.at(-1);
  const at = document.activeElement;
  if (at instanceof Element && at.closest('#ticket-overlay, #action')) return;
  if (event.shiftKey && (at === first || !bar.contains(at))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (at === last || !bar.contains(at))) {
    event.preventDefault();
    first.focus();
  }
});

filtersButton.addEventListener('click', () => {
  if (narrowWidth()) return setSheet(!sheet);
  picksOpen = !picksOpen;
  picksEl.hidden = !picksOpen;
  filtersButton.setAttribute('aria-expanded', String(picksOpen));
  keep();
});
picksEl.hidden = !picksOpen;
filtersButton.setAttribute('aria-expanded', String(picksOpen));

input.addEventListener('input', () => setQuery(input.value));
input.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !input.value) return;
  event.preventDefault();
  event.stopPropagation();
  clear();
});
clearButton.addEventListener('click', (event) => {
  event.preventDefault();
  clear();
  input.focus();
});
foldButton.addEventListener('click', () => {
  const root = rootOf();
  if (!root) return;
  const shown = sectionsOf(root).filter((section) => !section.classList.contains('filtered-out'));
  const open = shown.some((section) => !isOpen(section));
  for (const section of shown) {
    setChoice(`plan:${section.dataset.sectionId}`, open);
    section.dataset.open = String(open);
  }
  apply();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && sheet && !event.defaultPrevented) {
    event.preventDefault();
    setSheet(false);
    return;
  }
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  if (event.target instanceof Element && event.target.closest(TYPING)) return;
  if (!document.getElementById('ticket-overlay')?.hidden) return;
  const panel = panelOf();
  if (!panel || panel.hidden || !host || host.hidden) return;
  event.preventDefault();
  input.focus();
  input.select();
});

document.addEventListener('board:rendered', (event) => {
  if (event.detail?.tab !== 'plan') return;
  sync(event.detail.state, rootOf());
  sayHide(event.detail.state);
  apply();
  refocusSort();
});
document.addEventListener('pointerdown', (event) => {
  if (sheet) return;
  for (const one of Object.values(pickers)) {
    if (one.root.open && !(event.target instanceof Node && one.root.contains(event.target))) one.root.open = false;
  }
});
const topRow = document.querySelector('.top-row');
const filterBar = document.getElementById('plan-filter');

function measureBars() {
  if (topRow) document.documentElement.style.setProperty('--top-row-h', `${topRow.offsetHeight}px`);
}

document.addEventListener('board:tab', (event) => {
  if (host) host.hidden = event.detail?.tab !== 'plan';
  if (sheet) setSheet(false);
  measureBars();
});

if (topRow && 'ResizeObserver' in window) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--top-row-h', `${topRow.offsetHeight}px`);
  }).observe(topRow);
}
if (filterBar && 'ResizeObserver' in window) {
  new ResizeObserver(() => {
    if (sheet && !narrowWidth()) setSheet(false);
  }).observe(filterBar);
}
