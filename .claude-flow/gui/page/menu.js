// managed by the flow -- an update replaces this file
import { closeTip, icon, run as runVerb, verbIcon } from './actions.js';
import { confirm } from './commands.js';
import { viewOf } from './filter.js';
import { blockIds, isBlockEmpty, lockOf, moveByMenu, removeBlock, sectionIds, ticketIds } from './moves.js';
import { leadingFinished, sectionKind, sectionStatuses, statusOf } from './plan-view.mjs';
import { addToPoolChoices, focusAfterAdding, laneHeading, laneRows } from './pools.mjs';
import { createPool, deletePool, editLaneList, entryIndex, focusNext, laneList, lanesToOffer, listPools, placeEntry, poolsView, removeEntry } from './pools.js';
import { ASKS_FIRST, SECTION_BAR, TICKET_BAR, TIPS, VERBS, WALKS, asksFirst, availability } from './verbs.mjs';
import { el, laneLabel, statusWord } from './shared.js';
import { workOf } from './workstate.mjs';

const EDGE_PX = 8;

const panelsEl = document.getElementById('panels');

let state = null;
let menu = null;

const ADD_TO_POOL = { icon: 'playlist_add', label: 'Add to pool…', what: 'Puts it on a pool’s list as an entry of its own.', free: true, level: () => drawAddToPool() };

const MENU_WHAT = {
  'ticket-start': 'Builds it now on its own, beside the block’s lanes.',
  'ticket-pause': 'Freezes its session now; Resume carries it on.',
  'ticket-resume': 'Carries its paused or stopped session on.',
  'ticket-stop': 'Its session commits once and ends; the ticket stays in work.',
  'ticket-finish': 'Lands it, then ends its session.',
  'ticket-abort': 'Asks first: names what would be lost, then throws the work away.',
  'ticket-release': 'Gives its claim back once no session of it runs.',
  'ticket-needs-input': 'Walks its open questions in a session of its own.',
  'ticket-uat': 'Walks its UAT in a session of its own.',
  'section-needs-input': 'Walks the open questions of its tickets at needs input, in one session.',
  'section-uat': 'Walks its tickets at UAT in one session: what tests cover, then the rest, one sign-off.',
};

const titleOf = (sectionId) => (state?.plan ?? []).find((section) => section.id === sectionId)?.title ?? '';
const enabled = (node) => node.getAttribute('aria-disabled') !== 'true';
const sectionOf = (sectionId) => (state?.plan ?? []).find((section) => section.id === sectionId) ?? null;

function poolTargetOf(node) {
  const entry = node.closest('.pool-entry[data-entry]');
  if (entry) return { kind: 'pool-entry', id: entry.dataset.entry, pool: entry.dataset.pool };
  const head = node.closest('.pool[data-pool] > .pool-head');
  return head ? { kind: 'pool', id: head.parentElement.dataset.pool } : null;
}

function targetOf(node) {
  if (!(node instanceof Element)) return null;
  if (node.closest('#panels .pool-panel')) return poolTargetOf(node);
  if (!node.closest('#panels .plan')) return null;
  const row = node.closest('li.ticket[data-ticket-id]');
  if (row) return { kind: 'ticket', id: row.dataset.ticketId, section: row.dataset.inSection ?? null };
  const head = node.closest('.plan-section[data-section-id] > h3');
  if (head) return { kind: 'section', id: head.parentElement.dataset.sectionId };
  return null;
}

function nodeOf({ kind, id, pool }) {
  if (kind === 'lane') return [...panelsEl.querySelectorAll('.lane-row[data-lane]')].find((one) => one.dataset.lane === id);
  if (kind === 'pool') return panelsEl.querySelector(`.pool[data-pool="${CSS.escape(id)}"] > .pool-head`);
  if (kind === 'nopool') return [...panelsEl.querySelectorAll('#pools-nopool li[data-section]')].find((one) => one.dataset.section === id);
  if (kind === 'pool-entry') return [...panelsEl.querySelectorAll(`.pool[data-pool="${CSS.escape(pool)}"] .pool-entry[data-entry]`)].find((one) => one.dataset.entry === id);
  if (kind === 'section') {
    return [...panelsEl.querySelectorAll('.plan-section[data-section-id] > h3')].find((one) => one.parentElement.dataset.sectionId === id);
  }
  return [...panelsEl.querySelectorAll('.plan li.ticket[data-ticket-id]')].find((one) => one.dataset.ticketId === id);
}

const actsOf = (target) => (target.kind === 'ticket' || target.kind === 'section' ? (nodeOf(target)?.querySelector('button.acts') ?? null) : null);

function placeReasons(order, id, only, { top = 0 } = {}) {
  const at = order.indexOf(id);
  if (order.length === 1 && at === 0) return { top: only, bottom: only };
  return {
    top: at === top ? (top ? 'It stands first of the open tickets already.' : 'It stands at the top already.') : null,
    bottom: at !== -1 && at === order.length - 1 ? 'It stands at the bottom already.' : null,
  };
}

function verbGroups(target, verbs) {
  const fits = [];
  const off = new Map();
  for (const verb of verbs) {
    const can = availability(state, verb, target);
    if (can.ok) fits.push(verb);
    else {
      const why = String(can.why ?? 'not possible now').replace(/[.\s]+$/, '');
      off.set(why, [...(off.get(why) ?? []), verb]);
    }
  }
  const plain = fits.filter((verb) => !ASKS_FIRST.has(verb));
  const asks = fits.filter((verb) => ASKS_FIRST.has(verb));
  const items = [...plain.map((verb) => ({ verb, target })), ...(plain.length && asks.length ? [null] : []), ...asks.map((verb) => ({ verb, target }))];
  const reasons = [...off.entries()].map(([why, list]) => ({
    icon: 'block',
    label: list.map((verb) => TIPS[verb]?.name ?? verb).join(', '),
    reason: `${why}.`,
    still: true,
  }));
  const count = [...off.values()].reduce((sum, list) => sum + list.length, 0);
  return { items, reasons, count, names: [...off.values()].flat().map((verb) => TIPS[verb]?.name ?? verb) };
}

function whatOf(verb, target) {
  if (verb === 'ticket-takeover') {
    const claim = (state?.coordination?.claims ?? []).find((one) => one.id === target.ticket && !one.gone);
    return `Asks first: this machine takes it over from ${claim ? laneLabel(state, claim.lane) : 'the lane that holds it'}, keeping or dropping its branch.`;
  }
  if (verb === 'ticket-tell') {
    const runs = (state?.lanes ?? []).some((lane) => lane.session?.ticket === target.ticket && lane.session?.paneAlive);
    return runs ? 'Sends one line to its running session.' : 'Leaves one line in its inbox for its next session.';
  }
  return MENU_WHAT[verb] ?? TIPS[verb]?.what ?? '';
}

function ticketPlace({ id, section }) {
  const pick = { icon: 'drive_file_move', label: 'Move to block…', what: 'Puts it at the end of another block.', pick: true };
  if (!section) return [pick, ADD_TO_POOL];
  const order = ticketIds(state, section);
  const lead = leadingFinished(state, sectionOf(section)).rows;
  const top = lead.length < order.length ? lead.length : 0;
  const why = placeReasons(order, id, 'It is the only ticket of its block.', { top });
  const where = viewOf() === 'flat' ? ' of its block' : '';
  return [
    pick,
    { icon: 'vertical_align_top', label: `Move to top${where}`, what: 'First of the open tickets.', reason: why.top, move: { section, after: top ? lead.at(-1) : null } },
    {
      icon: 'vertical_align_bottom',
      label: `Move to bottom${where}`,
      what: 'Last of its block.',
      reason: why.bottom,
      move: { section, after: order.filter((one) => one !== id).at(-1) ?? null },
    },
    { icon: 'inventory_2', label: 'Move to backlog', what: 'Out of its block; no lane takes it there.', move: { section: null } },
    ADD_TO_POOL,
  ];
}

function ticketEntries(target) {
  const { items, reasons, count, names } = verbGroups({ ticket: target.id }, TICKET_BAR);
  return [
    ...(items.length ? [{ group: 'What fits now' }, ...items] : []),
    ...(count ? [{ icon: 'block', label: `Not available now (${count})`, what: names.join(', '), level: () => drawLevel('Not available now, and why', reasons), sub: true }] : []),
    { group: 'Place' },
    ...(menu.lock ? [{ lockLine: menu.lock }, ADD_TO_POOL] : ticketPlace(target)),
  ];
}

// The blocks in the order the board draws them; the archive, drawn apart, places itself by the plan's whole order.
const placeOrder = (id) => (sectionOf(id)?.archive ? sectionIds(state) : blockIds(state));

function sectionEntries({ id }) {
  const order = placeOrder(id);
  const rest = order.filter((one) => one !== id);
  const why = placeReasons(order, id, 'No other block stands where it is drawn.');
  const { items, reasons, count, names } = verbGroups({ section: id }, SECTION_BAR);
  const verbs = [
    ...(items.length ? [{ group: 'What fits now' }, ...items] : []),
    ...(count ? [{ icon: 'block', label: `Not available now (${count})`, what: names.join(', '), level: () => drawLevel('Not available now, and why', reasons), sub: true }] : []),
  ];
  return [
    ...verbs,
    { group: 'Place' },
    { icon: 'vertical_align_top', label: 'Move to top', what: 'First of the plan; lanes take it first.', reason: why.top, move: { after: null } },
    { icon: 'vertical_align_bottom', label: 'Move to bottom', what: 'Last of the plan.', reason: why.bottom, move: { after: rest.at(-1) ?? null } },
    {
      icon: 'move_down',
      label: 'Move after block…',
      what: 'Puts it right after the block you pick.',
      pick: true,
      reason: rest.length ? null : 'No other block stands where it is drawn.',
    },
    ADD_TO_POOL,
    ...(isBlockEmpty(state, id)
      ? [null, { icon: 'delete', label: 'Remove block', what: 'It holds no ticket: out of the plan and the pools. Asks first.', danger: true, run: () => removeBlock(id, { menu: menuKey({ kind: 'section', id }) }) }]
      : []),
  ];
}

const listingLanes = (pool) => laneRows(state, poolsView().assignments).filter((row) => row.pools.includes(pool));

function poolEntries({ id }) {
  const taking = listingLanes(id);
  return [
    {
      icon: 'playlist_add',
      label: 'Let a lane take from it…',
      level: drawLanes,
      reason: lanesToOffer(id).length ? null : 'Every lane of this machine takes from it already; + Lane adds one.',
    },
    {
      icon: 'close',
      label: 'Stop a lane taking from it…',
      level: drawStopLanes,
      reason: taking.length ? null : 'No lane takes from it.',
    },
    null,
    {
      icon: 'delete_forever',
      label: 'Delete the pool',
      danger: true,
      run: () => deletePool(id),
    },
  ];
}

function poolEntryEntries({ id, pool }) {
  const { at, length } = entryIndex(pool, id);
  return [
    { icon: 'close', label: 'Remove from the pool', run: () => removeEntry(pool, id) },
    null,
    { icon: 'vertical_align_top', label: 'Move to top', reason: at === 0 ? 'It stands at the top already.' : null, run: () => placeEntry(pool, id, 0) },
    {
      icon: 'vertical_align_bottom',
      label: 'Move to bottom',
      reason: at === length - 1 ? 'It stands at the bottom already.' : null,
      run: () => placeEntry(pool, id, length - 1),
    },
  ];
}

function laneEntries({ id }) {
  const list = laneList(id);
  const offered = listPools()
    .filter((pool) => !list.includes(pool.name))
    .map((pool) => ({ icon: 'playlist_add', label: pool.name, run: () => editLaneList(id, 'append', [pool.name]) }));
  return offered.length ? offered : [{ icon: 'playlist_add', label: 'Add a pool', reason: 'Every pool stands in its list already; + Pool in the pools head makes one.' }];
}

const boxBlocks = () => [...panelsEl.querySelectorAll('#pools-nopool li[data-section]')].map((one) => one.dataset.section);

function focusAfterAdd(target, pool) {
  if (target.kind === 'nopool') focusNext(focusAfterAdding(boxBlocks(), target.id, pool));
}

function addToPoolEntries(target) {
  const { id } = target;
  const entries = addToPoolChoices(listPools(), id).map((one) => ({
    icon: 'playlist_add',
    label: one.pool,
    reason: one.reason,
    run: () => {
      focusAfterAdd(target, one.pool);
      return placeEntry(one.pool, id, one.at);
    },
  }));
  return [...entries, ...(entries.length ? [null] : []), { icon: 'edit', label: 'New pool…', level: drawNewPool }];
}

const ENTRIES = { section: sectionEntries, ticket: ticketEntries, pool: poolEntries, 'pool-entry': poolEntryEntries, lane: laneEntries, nopool: addToPoolEntries };

function choicesOf(target) {
  if (target.kind === 'section') {
    const order = placeOrder(target.id);
    const before = order[order.indexOf(target.id) - 1];
    return order.map((sectionId) => ({
      id: sectionId,
      current: sectionId === target.id,
      mark: sectionId === target.id ? 'current' : sectionId === before ? 'already after it' : null,
      move: { after: sectionId },
    }));
  }
  return sectionIds(state).map((sectionId) => ({
    id: sectionId,
    current: sectionId === target.section,
    mark: sectionId === target.section ? 'current' : null,
    move: { section: sectionId, after: ticketIds(state, sectionId).filter((one) => one !== target.id).at(-1) ?? null },
  }));
}

function place() {
  const { node, at } = menu;
  node.style.left = '0px';
  node.style.top = '0px';
  node.style.maxHeight = '';
  const { width, height } = node.getBoundingClientRect();
  const left = Math.max(EDGE_PX, Math.min(at.x, innerWidth - width - EDGE_PX));
  let top = at.y;
  if (top + height > innerHeight - EDGE_PX) top = at.up - height >= EDGE_PX ? at.up - height : EDGE_PX;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  node.style.maxHeight = `${innerHeight - top - EDGE_PX}px`;
}

function run(move) {
  const { target } = menu;
  close({ refocus: false });
  moveByMenu({ kind: target.kind, id: target.id, ...move });
}

const menuKey = ({ kind, id }) => `menu:${kind}:${id}`;
const WHERE = { ticket: 'from its row', section: 'from its block head' };

function giveFromMenu(event) {
  const button = event.target instanceof Element ? event.target.closest('button.cm-verb') : null;
  if (!button?.verbTip || !menu) return;
  const { verb, target } = button.verbTip;
  if (VERBS[verb]?.page || button.getAttribute('aria-disabled') === 'true') return;
  event.stopPropagation();
  event.preventDefault();
  const holder = menu.target;
  const opener = actsOf(holder);
  const given = Object.hasOwn(WALKS, verb) ? { ...target, root: state?.board?.root } : target;
  const from = { key: [menuKey(holder)], where: WHERE[holder.kind] ?? 'from its row' };
  if (asksFirst(state, verb, given)) {
    close({ refocus: false });
    confirm({ verb, target: given, origin: menuKey(holder), originEl: opener, onGo: () => runVerb(verb, given, from) });
    return;
  }
  close();
  runVerb(verb, given, from);
}

const itemsOf = () => [...menu.node.querySelectorAll('[role="menuitem"]')];

function focusItem(index) {
  const items = itemsOf();
  if (items.length) items[(index + items.length) % items.length].focus();
}

function headLine() {
  const { target } = menu;
  let sub = null;
  if (target.kind === 'ticket') {
    const work = workOf(state, target.id);
    const status = statusOf(state, { id: target.id, status: state?.tickets?.[target.id]?.status ?? null });
    sub = work?.lane?.id || work?.label
      ? `${statusWord(status)} in ${work.lane?.id ?? work.label}`
      : `${statusWord(status)} ${target.section ? `in ${target.section}` : 'in no block'}`;
  } else if (target.kind === 'section') {
    const section = sectionOf(target.id);
    const kind = section ? sectionKind(sectionStatuses(state, section)) : null;
    sub = { open: 'with work to build', built: 'nothing left to build', done: 'every ticket done', empty: 'empty' }[kind] ?? null;
  } else if (target.kind === 'pool') sub = 'pool';
  else if (target.kind === 'lane') sub = 'its list of pools';
  else if (target.kind === 'nopool') sub = 'add to a pool';
  return el('div', { class: 'cm-head' }, el('b', {}, target.kind === 'lane' ? laneHeading(target.id, null) : target.id), sub ? el('span', {}, sub) : null);
}

function verbItem(entry) {
  const { verb, target } = entry;
  const tip = TIPS[verb];
  const button = verbIcon(state, verb, target, 'menu', { word: tip?.name ?? verb, slot: false });
  const glyph = button.querySelector('svg');
  button.className = `cm-item cm-verb${verb === 'ticket-abort' ? ' cm-danger' : ''}`;
  button.setAttribute('role', 'menuitem');
  button.tabIndex = -1;
  const name = button.querySelector('.vb-word')?.textContent ?? tip?.name ?? verb;
  const label = ASKS_FIRST.has(verb) || verb === 'ticket-tell' ? `${name}…` : name;
  button.replaceChildren(
    glyph ?? icon(tip?.icon ?? 'help', 'cm-icon'),
    el('span', { class: 'cm-text' }, el('span', { class: 'cm-label' }, label), el('span', { class: 'cm-what' }, whatOf(verb, target))),
  );
  glyph?.setAttribute('class', 'gl-icon cm-icon');
  button.addEventListener('click', () => close({ refocus: false }));
  return button;
}

function menuItems(entries, { lock = null } = {}) {
  const out = [];
  let group = null;
  entries.forEach((entry, index) => {
    if (entry && 'group' in entry) {
      group = el('div', { class: 'cm-group', role: 'group', 'aria-label': entry.group }, el('div', { class: 'cm-gh', 'aria-hidden': 'true' }, entry.group));
      out.push(group);
      return;
    }
    const node = itemNode(entry, index, { lock });
    if (group) group.append(node);
    else out.push(node);
  });
  return out;
}

function itemNode(entry, index, { lock }) {
  if (!entry) return el('div', { class: 'cm-sep', role: 'separator' });
  if (entry.verb) return verbItem(entry);
  if (entry.lockLine) return el('p', { class: 'cm-lock', id: 'cm-lock', role: 'note' }, icon('lock', 'cm-icon'), el('span', {}, entry.lockLine));
  const locked = lock && !entry.free;
  const why = locked ? null : entry.reason;
  const whyId = `cm-why-${index}`;
  return el(
    'button',
    {
      type: 'button',
      role: 'menuitem',
      tabindex: -1,
      class: ['cm-item', entry.danger ? 'cm-danger' : null, entry.still ? 'cm-still' : null].filter(Boolean).join(' '),
      'aria-disabled': locked || why ? 'true' : null,
      'aria-describedby': locked ? 'cm-lock' : why ? whyId : null,
      'aria-haspopup': entry.pick ? 'dialog' : entry.sub ? 'menu' : null,
      onclick: () => {
        if (locked || why) return;
        if (entry.pick) drawPicker();
        else if (entry.level) entry.level(menu.target);
        else if (entry.run) {
          close();
          entry.run();
        } else if (entry.move) run(entry.move);
      },
    },
    icon(entry.icon, 'cm-icon'),
    el(
      'span',
      { class: 'cm-text' },
      el('span', { class: 'cm-label' }, entry.label),
      why ? el('span', { class: 'cm-why', id: whyId }, why) : entry.what ? el('span', { class: 'cm-what' }, entry.what) : null,
    ),
    entry.sub ? icon('chevron_right', 'cm-icon cm-chev') : null,
  );
}

const MENU_LABEL = { lane: (id) => `Pools for the list of ${id}`, nopool: (id) => `Pools to add ${id} to` };

function drawMenu() {
  const { target, lock } = menu;
  const items = menuItems(ENTRIES[target.kind](target), { lock: target.kind === 'ticket' ? null : lock });
  menu.node.className = 'context-menu';
  menu.node.removeAttribute('role');
  menu.node.removeAttribute('aria-label');
  menu.node.replaceChildren(
    headLine(),
    el('div', { role: 'menu', 'aria-label': MENU_LABEL[target.kind]?.(target.id) ?? `Actions of ${target.id}` }, items),
  );
  menu.picking = false;
  place();
  const first = itemsOf().findIndex(enabled);
  focusItem(first === -1 ? 0 : first);
}

function drawLevel(title, entries) {
  menu.node.className = 'context-menu';
  menu.node.removeAttribute('role');
  menu.node.removeAttribute('aria-label');
  menu.node.replaceChildren(
    headLine(),
    el(
      'div',
      { class: 'cm-back' },
      el('button', { type: 'button', class: 'cm-backbtn', 'aria-label': 'Back to the menu', title: 'Back to the menu', onclick: () => drawMenu() }, icon('arrow_back', 'cm-icon'), 'Back'),
      el('span', { class: 'cm-title' }, title),
    ),
    el('div', { role: 'menu', 'aria-label': title }, menuItems(entries)),
  );
  menu.picking = false;
  place();
  const first = itemsOf().findIndex(enabled);
  focusItem(first === -1 ? 0 : first);
}

function drawAddToPool() {
  drawLevel('Add to pool', addToPoolEntries(menu.target));
}

const backToPools = () => (menu.target.kind === 'nopool' ? drawMenu() : drawAddToPool());

function drawLanes({ id }) {
  drawLevel(
    `Let a lane take from ${id}`,
    lanesToOffer(id).map((lane) => ({
      icon: 'playlist_add',
      label: `${lane.label} (${lane.note})`,
      run: () => editLaneList(lane.id, 'append', [id]),
    })),
  );
}

function drawStopLanes({ id }) {
  drawLevel(
    `Stop a lane taking from ${id}`,
    listingLanes(id).map((lane) => ({
      icon: 'close',
      label: `${laneHeading(lane.id, lane.name)} (${lane.pools.join(' → ')})`,
      run: () => editLaneList(lane.id, 'remove', [id]),
    })),
  );
}

function drawNewPool() {
  const entry = menu.target.id;
  const input = el('input', {
    type: 'text',
    class: 'cm-input',
    'aria-label': 'Name of the new pool',
    placeholder: 'Name of the new pool',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const refusal = el('p', { class: 'cm-why', role: 'alert', hidden: true });
  const form = el(
    'form',
    {
      onsubmit: async (event) => {
        event.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        focusAfterAdd(menu.target, name);
        const outcome = await createPool(name, entry);
        if (!menu) return;
        if (outcome.ok) close({ refocus: menu.target.kind !== 'nopool' });
        else {
          input.focus();
          refusal.hidden = false;
          refusal.textContent = `Not created: ${String(outcome.error ?? '').replace(/[.\s]+$/, '')}. Your name is kept.`;
          place();
        }
      },
    },
    el('label', { class: 'cm-filter' }, icon('edit', 'cm-icon'), input),
  );
  input.addEventListener('keydown', (event) => {
    if ((event.key === 'Backspace' || event.key === 'ArrowLeft') && !input.value) {
      event.preventDefault();
      backToPools();
    }
  });
  menu.node.className = 'context-menu picking';
  menu.node.setAttribute('role', 'dialog');
  menu.node.setAttribute('aria-label', `New pool with ${entry}`);
  menu.node.replaceChildren(
    headLine(),
    el(
      'div',
      { class: 'cm-back' },
      el('button', { type: 'button', class: 'cm-backbtn', 'aria-label': 'Back to the pools', title: 'Back to the pools', onclick: backToPools }, icon('arrow_back', 'cm-icon'), 'Back'),
      el('span', { class: 'cm-title' }, 'New pool'),
    ),
    form,
    refusal,
  );
  menu.picking = true;
  place();
  input.focus();
}

function drawPicker() {
  const { target } = menu;
  const title = target.kind === 'section' ? 'Move after block' : 'Move to block';
  const input = el('input', {
    type: 'text',
    class: 'cm-input',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-controls': 'cm-choices',
    'aria-autocomplete': 'list',
    'aria-label': 'Filter by ID or title',
    placeholder: 'Filter by ID or title',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const list = el('ul', { class: 'cm-choices', id: 'cm-choices', role: 'listbox', 'aria-label': 'Blocks' });
  const empty = el('p', { class: 'cm-empty', role: 'status', hidden: true });
  const options = choicesOf(target).map((choice, index) => {
    const sectionTitle = titleOf(choice.id);
    const option = el(
      'li',
      {
        role: 'option',
        id: `cm-choice-${index}`,
        class: 'cm-choice',
        'aria-disabled': choice.mark ? 'true' : null,
        'aria-current': choice.current ? 'true' : null,
        'aria-selected': 'false',
        title: `${choice.id} · ${sectionTitle}`,
        dataset: { find: `${choice.id} ${sectionTitle}`.toLowerCase() },
      },
      el('span', { class: 'cm-sid' }, choice.id),
      el('span', { class: 'cm-dot', 'aria-hidden': 'true' }, '·'),
      el('span', { class: 'cm-stitle' }, sectionTitle),
      choice.mark ? el('span', { class: 'cm-mark' }, choice.current ? icon('check', 'cm-icon') : null, choice.mark) : null,
    );
    option.addEventListener('pointermove', () => activate(option));
    option.addEventListener('click', () => choose(option));
    return { option, choice };
  });
  list.append(...options.map(({ option }) => option));

  const shown = () => options.filter(({ option }) => !option.hidden).map(({ option }) => option);
  function activate(option) {
    for (const { option: one } of options) one.setAttribute('aria-selected', String(one === option));
    if (!option) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }
  function choose(option) {
    const found = options.find((one) => one.option === option);
    if (found && !found.choice.mark) run(found.choice.move);
  }
  function filter() {
    const typed = input.value.trim();
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    for (const { option } of options) option.hidden = !words.every((word) => option.dataset.find.includes(word));
    const visible = shown();
    list.hidden = !visible.length;
    input.setAttribute('aria-expanded', String(Boolean(visible.length)));
    empty.hidden = Boolean(visible.length);
    empty.textContent = visible.length ? '' : `No block matches “${typed}”.`;
    activate(visible.find(enabled) ?? visible[0] ?? null);
  }
  input.addEventListener('input', filter);
  input.addEventListener('keydown', (event) => {
    const visible = shown();
    const at = visible.findIndex((option) => option.getAttribute('aria-selected') === 'true');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!visible.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activate(visible[at === -1 ? 0 : (at + step + visible.length) % visible.length]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (at !== -1) choose(visible[at]);
    } else if ((event.key === 'Backspace' || event.key === 'ArrowLeft') && !input.value) {
      event.preventDefault();
      drawMenu();
    }
  });

  menu.node.className = 'context-menu picking';
  menu.node.setAttribute('role', 'dialog');
  menu.node.setAttribute('aria-label', `${title}: ${target.id}`);
  menu.node.replaceChildren(
    headLine(),
    el(
      'div',
      { class: 'cm-back' },
      el('button', { type: 'button', class: 'cm-backbtn', 'aria-label': 'Back to the menu', title: 'Back to the menu', onclick: () => drawMenu() }, icon('arrow_back', 'cm-icon'), 'Back'),
      el('span', { class: 'cm-title' }, title),
    ),
    el('label', { class: 'cm-filter' }, icon('search', 'cm-icon'), input),
    list,
    empty,
  );
  menu.picking = true;
  filter();
  place();
  input.focus();
}

function markOpener(on) {
  if (!menu) return;
  nodeOf(menu.target)?.classList.toggle('menu-open', on);
  actsOf(menu.target)?.setAttribute('aria-expanded', String(on));
}

function open(target, at) {
  close({ refocus: false });
  closeTip();
  const node = el('div', { class: 'context-menu', tabindex: -1 });
  node.addEventListener('keydown', onMenuKey);
  node.addEventListener('click', giveFromMenu, true);
  menu = { target, at, node, lock: target.kind === 'ticket' ? (lockOf(state, target.id)?.menu ?? null) : null, picking: false, from: null };
  document.body.append(node);
  markOpener(true);
  drawMenu();
}

function close({ refocus = true } = {}) {
  if (!menu) return;
  const { node, target, from } = menu;
  markOpener(false);
  menu = null;
  node.remove();
  for (const one of panelsEl.querySelectorAll('.menu-open')) one.classList.remove('menu-open');
  for (const one of panelsEl.querySelectorAll('button.acts[aria-expanded="true"]')) one.setAttribute('aria-expanded', 'false');
  if (!refocus) return;
  const opener = nodeOf(target);
  const inner = from === 'acts' ? 'button.acts' : { section: '.sectionhead', pool: '.pool-menu', 'pool-entry': '.grip', lane: '.lane-add-pool', nopool: '[data-add-to-pool]' }[target.kind];
  const focusable = inner ? opener?.querySelector(inner) : opener;
  focusable?.focus({ preventScroll: true });
}

function onMenuKey(event) {
  if (!menu) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    close();
    return;
  }
  if (menu.picking) return;
  const items = itemsOf();
  const at = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown') focusItem(at + 1);
  else if (event.key === 'ArrowUp') focusItem(at === -1 ? -1 : at - 1);
  else if (event.key === 'Home') focusItem(0);
  else if (event.key === 'End') focusItem(-1);
  else return;
  event.preventDefault();
}

function keyboardPoint(target, fallback) {
  const node = (target.kind === 'lane' || target.kind === 'nopool' ? null : nodeOf(target)) ?? fallback;
  const box = node.getBoundingClientRect();
  const start = node.querySelector(target.kind === 'section' ? '.sid' : '.tid')?.getBoundingClientRect() ?? box;
  return { x: start.left, y: box.bottom, up: box.top };
}

function buttonPoint(button) {
  const box = button.getBoundingClientRect();
  return { x: box.right - 4, y: box.bottom + 2, up: box.top - 2, right: true };
}

document.addEventListener(
  'click',
  (event) => {
    const button = event.target instanceof Element ? event.target.closest('#panels button.acts') : null;
    if (!button || !state) return;
    event.stopPropagation();
    event.preventDefault();
    const target = targetOf(button);
    if (!target) return;
    if (menu && menu.target.kind === target.kind && menu.target.id === target.id) {
      close();
      return;
    }
    const at = buttonPoint(button);
    open(target, at);
    if (menu) {
      menu.from = 'acts';
      const { width } = menu.node.getBoundingClientRect();
      menu.at = { ...at, x: at.x - width };
      place();
    }
  },
  true,
);

panelsEl.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-pool-menu], [data-lane-menu], [data-add-to-pool]') : null;
  if (!button || !state) return;
  event.stopPropagation();
  const target = button.dataset.addToPool
    ? { kind: 'nopool', id: button.dataset.addToPool }
    : button.dataset.laneMenu
      ? { kind: 'lane', id: button.dataset.laneMenu }
      : { kind: 'pool', id: button.dataset.poolMenu };
  open(target, keyboardPoint(target, button));
});

document.addEventListener('contextmenu', (event) => {
  if (menu?.node.contains(event.target)) {
    event.preventDefault();
    return;
  }
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const target = targetOf(event.target);
  if (!target || !state) return;
  event.preventDefault();
  const keyed = event.clientX === 0 && event.clientY === 0;
  open(target, keyed ? keyboardPoint(target, event.target) : { x: event.clientX, y: event.clientY, up: event.clientY });
});

document.addEventListener('keydown', (event) => {
  const asked = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey);
  if (!asked || menu?.node.contains(event.target)) return;
  const target = targetOf(event.target);
  if (!target || !state) return;
  event.preventDefault();
  open(target, keyboardPoint(target, event.target));
});

document.addEventListener(
  'pointerdown',
  (event) => {
    if (!menu || menu.node.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('#panels button.acts') === actsOf(menu.target)) return;
    close({ refocus: false });
  },
  true,
);
document.addEventListener(
  'scroll',
  (event) => {
    if (menu && !menu.node.contains(event.target)) close({ refocus: false });
  },
  true,
);
window.addEventListener('resize', () => close({ refocus: false }));
window.addEventListener('blur', () => close({ refocus: false }));
for (const name of ['board:tab', 'board:ticket']) document.addEventListener(name, () => close({ refocus: false }));

document.addEventListener('board:rendered', (event) => {
  if (event.detail.tab !== 'plan') return;
  state = event.detail.state;
  if (menu) markOpener(true);
});
