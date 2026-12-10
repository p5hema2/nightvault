// managed by the flow -- an update replaces this file
import { walkButton } from './actions.js';
import { originSlot } from './commands.js';
import {
  WALKS_OFF,
  ago,
  areaHead,
  choice,
  clockText,
  cnt,
  domId,
  el,
  onJump,
  reasonWords,
  reveal,
  setChoice,
  text,
  useIcon,
} from './shared.js';
import {
  NO_SECTION,
  ORDERS,
  SHOWN_ROWS,
  STRIP_LINES,
  TAB_HEADS,
  ageTitle,
  byNewest,
  dated,
  departures,
  editWords,
  isLoud,
  listed,
  markKey,
  marksOf,
  offers,
  openWalks,
  openWalksWords,
  readable,
  readouts,
  rivalOff,
  sectionMap,
  sectionWords,
  tabPart,
  uatGroups,
  waitLists,
} from './waiting-view.mjs';

const NEEDS_TAB = 'needs-input';
const UAT_TAB = 'uat';
const NAMES = { [NEEDS_TAB]: 'Needs input', [UAT_TAB]: 'UAT' };

const NEEDS_EXPLAIN = 'A session stopped each of these on a question; its work goes on once it is answered.';
const UAT_EXPLAIN = 'Landed on the base branch and waiting for its user acceptance test (UAT); a walk signs it off or reopens it.';
const ORDER_WORDS = { section: 'By block', oldest: 'Oldest first', newest: 'Newest first' };
const LOOKS = {
  'ticket-needs-input': 'btn fill w-wb st-needs-input',
  'ticket-uat': 'btn w-wb st-uat w-small',
  'section-uat': 'btn w-wb st-uat',
  'section-needs-input': 'btn ghost w-wb st-needs-input',
};

const memory = {
  how: false,
  shown: new Map(),
  seen: null,
  prev: null,
  since: null,
  gone: new Map(),
  state: null,
};

function labelTextOf(which) {
  return (state) => tabPart(state, which).aria;
}

function labelOf(which) {
  return (state) => {
    const part = tabPart(state, which);
    if (!part.read) return [NAMES[which], cnt('–', { kind: 'unknown' })];
    if (which === UAT_TAB) return [NAMES[which], cnt(part.n, { kind: 'out' })];
    return [NAMES[which], part.n ? cnt(part.n, { kind: 'fill', st: 'needs-input' }) : cnt(0, { kind: 'zero' })];
  };
}

function noteDepartures(state) {
  if (state === memory.seen) return;
  memory.seen = state;
  if (!readable(state) || state?.refreshed?.local?.errors?.tickets) return;
  const now = Date.now();
  if (memory.prev) {
    for (const line of departures(memory.prev, state)) {
      const at = Date.parse(line.at ?? '');
      memory.gone.set(line.id, { ...line, at: Number.isNaN(at) || at < memory.since ? new Date(now).toISOString() : line.at });
    }
    for (const gone of [...memory.gone.keys()]) if (listed(state, gone)) memory.gone.delete(gone);
  } else {
    memory.since = now;
  }
  memory.prev = state;
}

function redraw(which, focus = null) {
  const view = views.get(which);
  const panel = document.getElementById(`panel-${which}`);
  if (!view || !panel || !memory.state) return;
  draw(view, which, memory.state);
  document.dispatchEvent(new CustomEvent('board:rendered', { detail: { state: memory.state, tab: which } }));
  if (!focus) return;
  const target = typeof focus === 'function' ? focus(panel) : [...panel.querySelectorAll('[data-focus]')].find((node) => node.dataset.focus === focus);
  target?.focus({ preventScroll: true });
}

function walk(state, verb, target, count = 1) {
  const why = rivalOff(state, verb, target);
  return walkButton(state, verb, target, { where: 'row', look: LOOKS[verb], count, why });
}

function readout(tab, { n, main, key }) {
  const hot = tab === NEEDS_TAB;
  return el(
    'div',
    { class: ['w-ro', hot ? 'st-needs-input hot' : 'st-uat'].join(' ') },
    useIcon(hot ? 'help' : 'uat', { size: 18 }),
    el('span', { class: 'w-ro-main' }, el('span', { class: 'ah-big' }, n.toLocaleString('en')), ` ${main}`),
    el('span', { class: 'w-ro-key' }, key),
  );
}

function toggleHow() {
  memory.how = !memory.how;
  for (const tab of [NEEDS_TAB, UAT_TAB]) {
    const panel = document.getElementById(`w-how-${tab}`);
    if (panel) panel.hidden = !memory.how;
    document.getElementById(`panel-${tab}`)?.querySelector('[data-focus="how"]')?.setAttribute('aria-expanded', String(memory.how));
  }
}

function howPanel(tab) {
  return el(
    'div',
    { class: 'w-how', id: `w-how-${tab}`, hidden: !memory.how },
    el(
      'ol',
      {},
      el('li', {}, el('b', {}, TAB_HEADS[tab].walk), ' opens a walk: a session in a worktree of its own.'),
      TAB_HEADS[tab].steps.map((step) => el('li', {}, step)),
      el('li', {}, 'The button here turns to ', el('b', {}, 'Walk open'), ' and opens that session, so you can follow it on another device too.'),
    ),
    el('p', { class: 'muted' }, 'A ticket’s walk and its block’s walk never run at once.'),
  );
}

function hint(state, tab) {
  const open = openWalks(state);
  return [
    el('b', {}, TAB_HEADS[tab].walk),
    TAB_HEADS[tab].hint,
    open ? [' ', el('b', { class: 'w-openn' }, openWalksWords(open))] : null,
    ' ',
    el(
      'button',
      { type: 'button', class: 'btn lk', 'aria-expanded': String(memory.how), 'aria-controls': `w-how-${tab}`, 'data-focus': 'how', onclick: toggleHow },
      'How a walk works',
    ),
  ];
}

function notReadWords(state) {
  const error = state?.refreshed?.local?.errors?.tickets;
  return error ? `The tickets are not read yet (${reasonWords(error, { state })}).` : 'The tickets are not read yet.';
}

function head(state, lists, tab) {
  const words = TAB_HEADS[tab];
  const own = lists ? readouts(state)[tab === UAT_TAB ? 'uat' : 'needs'] : null;
  const node = areaHead({
    level: 1,
    name: NAMES[tab],
    question: words.question,
    tone: !lists ? 'unknown' : own.n ? null : 'ok',
    answer: !lists ? notReadWords(state) : own.n ? readout(tab, own) : words.none,
    answerClass: own?.n ? 'w-ros' : null,
    facts: lists ? hint(state, tab) : null,
    explain: words.explain,
    headingId: `w-head-h-${tab}`,
    cls: 'w-head',
  });
  if (lists) node.querySelector('.ah-facts')?.after(howPanel(tab));
  return node;
}

function walksOff(state) {
  if (!state?.board || state.board.tmux?.session) return null;
  return el(
    'div',
    { class: 'w-off tone-attn', role: 'status' },
    useIcon('attn', { size: 18 }),
    el('p', {}, el('b', {}, 'Walks are off on this board:'), ' ', WALKS_OFF),
  );
}

function dismissStrip(tab) {
  memory.gone.clear();
  memory.since = Date.now();
  redraw(tab === NEEDS_TAB ? UAT_TAB : NEEDS_TAB);
  redraw(tab, (panel) => panel.querySelector(`#w-head-h-${tab}`));
}

function strip(tab) {
  if (!memory.gone.size) return null;
  const lines = [...memory.gone.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  const shown = lines.slice(0, STRIP_LINES);
  const more = lines.length - shown.length;
  return el(
    'div',
    { class: 'w-since', role: 'status' },
    useIcon('history', { size: 18 }),
    el(
      'div',
      {},
      el('b', {}, `Since ${clockText(new Date(memory.since).toISOString())} these left the lists:`),
      el(
        'ul',
        {},
        shown.map((line) =>
          el(
            'li',
            {},
            el(
              'button',
              { type: 'button', class: 'btn lk', 'data-open-ticket': line.id, 'data-part': 'text', 'data-focus': `since ${line.id}` },
              line.id,
            ),
            ` ${line.words} · `,
            ago(line.at),
          ),
        ),
        more ? el('li', { class: 'muted' }, `and ${more} more`) : null,
      ),
    ),
    el('button', { type: 'button', class: 'btn', 'data-focus': 'since dismiss', onclick: () => dismissStrip(tab) }, 'Dismiss'),
  );
}

function marksCell(ticket) {
  return el(
    'span',
    { class: 'w-marks' },
    marksOf(ticket).map((mark) => el('span', { class: mark.kind === 'bug' ? 'w-bug' : 'w-p1', title: mark.title }, mark.text)),
  );
}

function titleCell(state, ticket, flat) {
  const edits = Number(state?.edits?.tickets?.[ticket.id]) || 0;
  return el(
    'span',
    { class: 'w-ttl', title: flat && ticket.title ? ticket.title : null },
    el('span', { class: 'w-tt' }, text(ticket.title)),
    edits > 0 ? el('span', { class: 'w-edited', title: editWords(edits) }, 'edited') : null,
  );
}

function sectionCell(section) {
  if (!section) return el('span', { class: 'w-sec' }, el('i', {}, 'in no block'));
  return el('span', { class: 'w-sec', title: sectionWords(section) }, el('b', {}, section.id), section.title ? ` · ${section.title}` : null);
}

function ageCell(ticket, now) {
  const key = el('span', { class: 'w-age-k' }, 'waiting ');
  if (!dated(ticket)) return el('span', { class: 'w-age' }, key, el('i', { class: 'muted' }, 'no date'));
  const time = ago(ticket.statusdate, { short: true });
  time.title = ageTitle(ticket);
  return el('span', { class: isLoud(ticket, now) ? 'w-age loud' : 'w-age' }, key, time);
}

function noteLine(ticket) {
  if (!ticket.statusnote) return null;
  return el('p', { class: 'w-note' }, el('span', { class: 'w-nk' }, 'Note'), String(ticket.statusnote));
}

function row(state, ticket, { section = undefined, flat = false, now }) {
  const verb = ticket.status === 'needs-input' ? 'ticket-needs-input' : 'ticket-uat';
  return el(
    'li',
    { class: 'waititem', tabindex: '0', dataset: { ticketId: ticket.id, focus: `row ${ticket.id}` } },
    el('span', { class: 'tid' }, ticket.id),
    marksCell(ticket),
    titleCell(state, ticket, flat),
    section === undefined ? null : sectionCell(section),
    ageCell(ticket, now),
    el('span', { class: 'w-walk' }, walk(state, verb, { ticket: ticket.id })),
    el('div', { class: 'w-more' }, noteLine(ticket), originSlot(`ticket:${ticket.id}`)),
  );
}

function colHead(grouped) {
  return el(
    'div',
    { class: 'w-colh', 'aria-hidden': 'true' },
    el('span', {}, grouped ? 'Block · ticket' : 'Ticket'),
    el('span', {}, 'Marks'),
    el('span', {}, 'Title'),
    grouped ? null : el('span', { class: 'c-sec' }, 'Block'),
    el('span', { class: 'r' }, 'Waiting'),
    el('span', { class: 'c-walk' }),
  );
}

function listHead(name, count, explain, headingId, jumpId, tools = null) {
  const node = areaHead({ level: 2, name, count, explain, headingId, tools });
  const title = node.querySelector('.ah-title');
  if (title) title.dataset.jumpId = jumpId;
  return node;
}

function offerBar(state, offer) {
  return el(
    'div',
    { class: 'w-offer', dataset: { section: offer.section } },
    useIcon('help'),
    el('span', {}, el('b', {}, offer.section), ` ${offer.sentence}`),
    el('span', { class: 'w-walk' }, walk(state, 'section-needs-input', { section: offer.section }, offer.count)),
    originSlot(`section:${offer.section}`),
  );
}

function keyBlock(state, now) {
  const entries = markKey(state, now);
  if (!entries.length) return null;
  return el(
    'div',
    { class: 'key w-key' },
    el('p', { class: 'key-h' }, 'What the marks mean'),
    el(
      'dl',
      {},
      entries.map((entry) =>
        el(
          'div',
          {},
          el('dt', {}, entry.mark === 'loud' ? el('span', { class: 'w-age loud' }, el('span', { class: 'w-lt' }, entry.text)) : el('span', { class: 'w-p1' }, entry.text)),
          el('dd', {}, entry.meaning),
        ),
      ),
    ),
  );
}

function needsList(state, lists, now) {
  const n = lists?.needs.length ?? 0;
  const count = !lists ? cnt('–', { kind: 'unknown' }) : n ? cnt(n, { kind: 'fill', st: 'needs-input' }) : cnt(0, { kind: 'zero' });
  const sections = sectionMap(state);
  const body = !lists
    ? null
    : n
      ? el(
          'div',
          { class: 'w-box hot' },
          colHead(false),
          el(
            'ul',
            { class: 'waitlist' },
            lists.needs.map((ticket) => row(state, ticket, { section: sections.get(ticket.id) ?? null, now })),
          ),
          offers(state).map((offer) => offerBar(state, offer)),
        )
      : el('div', { class: 'w-box' }, el('p', { class: 'w-empty' }, 'No ticket is stopped on a question.'));
  return {
    cls: 'w-list w-ni',
    labelledby: 'w-ni-h',
    head: listHead('Needs input', count, NEEDS_EXPLAIN, 'w-ni-h', 'waiting:needs-input'),
    body: [body, lists ? keyBlock(state, now) : null],
  };
}

const orderNow = () => (ORDERS.includes(choice('waiting:uat-order')) ? choice('waiting:uat-order') : 'section');

const groupOpen = (group) => {
  const kept = choice(`waiting:open:${group}`);
  return kept === undefined || kept === null ? group === NO_SECTION : Boolean(kept);
};

function setOrder(order) {
  setChoice('waiting:uat-order', order);
  redraw(UAT_TAB, `order ${order}`);
}

function orderGroup(order) {
  return el(
    'div',
    { class: 'w-order', role: 'group', 'aria-label': 'Order of the UAT list' },
    ORDERS.map((one) =>
      el(
        'button',
        { type: 'button', 'aria-pressed': String(one === order), 'data-focus': `order ${one}`, onclick: () => setOrder(one) },
        ORDER_WORDS[one],
      ),
    ),
  );
}

function openAll(groups) {
  const all = groups.every((group) => groupOpen(group.id));
  return el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-focus': 'open all',
      onclick: () => {
        for (const group of groups) setChoice(`waiting:open:${group.id}`, !all);
        redraw(UAT_TAB, 'open all');
      },
    },
    all ? 'Close all' : 'Open all',
  );
}

function toggleGroup(group) {
  setChoice(`waiting:open:${group}`, !groupOpen(group));
  redraw(UAT_TAB, `group ${group}`);
}

function showMore(group, at) {
  memory.shown.set(group, Infinity);
  redraw(UAT_TAB, (panel) => panel.querySelector(`#w-g-${CSS.escape(domId(group))} > li.waititem:nth-child(${at + 1})`));
}

function groupFacts(group) {
  const parts = [];
  if (group.oldest) parts.push(el('span', { class: 'fo' }, 'oldest ', ago(group.oldest, { short: true })));
  if (group.count > 1 && group.newest) parts.push(el('span', {}, 'newest ', ago(group.newest, { short: true })));
  if (!group.none) {
    parts.push(
      group.complete
        ? el('span', { class: 'ug-done' }, useIcon('check', { size: 14 }), 'signing off completes the block')
        : el('span', {}, `${group.stillOpen} still open in the block`),
    );
  }
  return el('span', { class: 'ug-f' }, parts);
}

function groupItem(state, group, now) {
  const open = groupOpen(group.id);
  const listId = `w-g-${domId(group.id)}`;
  const titleId = `w-gt-${domId(group.id)}`;
  const limit = memory.shown.get(group.id) ?? SHOWN_ROWS;
  const shown = open ? group.tickets.slice(0, limit) : [];
  const rest = open ? group.tickets.length - shown.length : 0;
  const headNode = el(
    'div',
    {
      class: 'ug-head',
      dataset: group.none ? null : { section: group.id },
      onclick: (event) => {
        if (event.target instanceof Element && event.target.closest('button, a, .cmds')) return;
        toggleGroup(group.id);
      },
    },
    el(
      'button',
      {
        type: 'button',
        class: 'ug-tog',
        'aria-expanded': String(open),
        'aria-controls': open ? listId : null,
        'aria-describedby': titleId,
        'data-focus': `group ${group.id}`,
        onclick: () => toggleGroup(group.id),
      },
      useIcon('chev'),
      group.none ? 'In no block' : group.id,
      cnt(group.count, { kind: 'out' }),
    ),
    el(
      'span',
      { class: 'ug-main' },
      el(
        'span',
        { class: 'ug-t', id: titleId, title: group.none ? null : (group.title ?? null) },
        group.none ? 'No block walk reaches these: walk each one on its own.' : text(group.title),
      ),
      groupFacts(group),
    ),
    el('span', { class: 'ug-old' }, group.oldest ? ['oldest ', ago(group.oldest, { short: true })] : null),
    el('span', { class: 'w-walk' }, group.none ? null : walk(state, 'section-uat', { section: group.id }, group.count)),
    group.none ? null : originSlot(`section:${group.id}`),
  );
  return el(
    'li',
    { class: ['ug', open ? 'open' : null, group.none ? 'ug-none' : null].filter(Boolean).join(' '), dataset: { group: group.id } },
    headNode,
    open
      ? el(
          'ul',
          { class: 'waitlist', id: listId },
          shown.map((ticket) => row(state, ticket, { flat: true, now })),
          rest > 0
            ? el(
                'li',
                { class: 'w-morerow' },
                el(
                  'button',
                  { type: 'button', class: 'btn', 'data-focus': `more ${group.id}`, onclick: () => showMore(group.id, shown.length) },
                  `Show the other ${rest} ${group.none ? 'in no block' : `of ${group.id}`}`,
                ),
              )
            : null,
        )
      : null,
  );
}

function uatList(state, lists, now) {
  const order = orderNow();
  const n = lists?.uat.length ?? 0;
  const groups = lists && n && order === 'section' ? uatGroups(state) : [];
  const count = lists ? cnt(n, { kind: 'out' }) : cnt('–', { kind: 'unknown' });
  const tools = lists && n ? [orderGroup(order), order === 'section' ? openAll(groups) : null] : null;
  let body = null;
  if (lists && !n) body = el('div', { class: 'w-box' }, el('p', { class: 'w-empty' }, 'Nothing waits for sign-off.'));
  else if (lists && order === 'section') {
    body = el('div', { class: 'w-box' }, colHead(true), el('ul', { class: 'w-glist' }, groups.map((group) => groupItem(state, group, now))));
  } else if (lists) {
    const sections = sectionMap(state);
    const tickets = order === 'newest' ? [...lists.uat].sort(byNewest) : lists.uat;
    body = el(
      'div',
      { class: 'w-box' },
      colHead(false),
      el('ul', { class: 'waitlist' }, tickets.map((ticket) => row(state, ticket, { section: sections.get(ticket.id) ?? null, flat: true, now }))),
    );
  }
  return {
    cls: `w-list ${order === 'section' ? 'w-grp' : 'w-flat'}`,
    labelledby: 'w-uat-h',
    head: listHead('UAT', count, UAT_EXPLAIN, 'w-uat-h', 'waiting:uat', tools),
    body: [body],
  };
}

const views = new Map();

function viewOf(which) {
  let view = views.get(which);
  if (view) return view;
  const top = el('div', { class: 'w-top' });
  const slot = el('div', { class: 'w-hs' });
  const scroller = el('div', { class: 'scroller w-scroll' });
  const section = el('section', { class: 'w-list' }, slot, scroller);
  const root = el('div', { class: 'w-tab' }, top, section);
  view = { root, top, slot, scroller, section };
  views.set(which, view);
  return view;
}

function draw(view, which, state) {
  const lists = waitLists(state);
  const now = Date.now();
  const list = which === UAT_TAB ? uatList(state, lists, now) : needsList(state, lists, now);
  view.top.replaceChildren(...[head(state, lists, which), walksOff(state), strip(which)].filter(Boolean));
  view.section.className = list.cls;
  view.section.setAttribute('aria-labelledby', list.labelledby);
  view.slot.replaceChildren(list.head);
  view.scroller.replaceChildren(...list.body.filter(Boolean));
}

function renderOf(which) {
  return (state) => {
    memory.state = state;
    noteDepartures(state);
    const view = viewOf(which);
    draw(view, which, state);
    return view.root;
  };
}

export const needsInput = { id: NEEDS_TAB, label: labelOf(NEEDS_TAB), labelText: labelTextOf(NEEDS_TAB), render: renderOf(NEEDS_TAB) };
export const uat = { id: UAT_TAB, label: labelOf(UAT_TAB), labelText: labelTextOf(UAT_TAB), render: renderOf(UAT_TAB) };

const reveals = (tab) => (target) => {
  const node = [...document.querySelectorAll(`#panel-${tab} [data-jump-id]`)].find((one) => one.dataset.jumpId === target);
  if (!node) return false;
  reveal(node, { block: 'start' });
  return true;
};

onJump(
  'waiting',
  (target) => {
    const tab = target === 'waiting:uat' ? UAT_TAB : NEEDS_TAB;
    document.dispatchEvent(new CustomEvent('board:select-tab', { detail: { tab } }));
    return reveals(tab)(target);
  },
  { tab: NEEDS_TAB },
);
