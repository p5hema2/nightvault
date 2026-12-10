// managed by the flow -- an update replaces this file
import { workOf } from './workstate.mjs';
import {
  STATUS_ORDER,
  areaHead,
  cnt,
  drawingHeld,
  el,
  jump,
  nowItems,
  onJump,
  partsNode,
  plural,
  refreshBarTip,
  remember,
  reveal,
  seg,
  segs,
  stackedBar,
  statusWord,
  stored,
  toneClass,
  toneIcon,
  useIcon,
} from './shared.js';

export const ANSWER_IDS = ['plan', 'lanes', 'account', 'machine'];

const DEFS = {
  plan: {
    subject: 'Plan',
    question: 'How far is the plan?',
    explain: 'Every ticket of the plan’s blocks, by its status; press a part of the legend to see those tickets in the plan.',
  },
  lanes: {
    subject: 'Lanes',
    question: 'Are the lanes working?',
    explain: 'Lanes carry tickets one after another; the lane limit caps how many tickets are active at once on this machine.',
  },
  account: {
    subject: 'Account',
    question: 'Can the lanes take new tickets?',
    explain: 'The Claude account the lanes share: once its week or its five hours reach the reserve line, lanes stop claiming new tickets.',
  },
  machine: {
    subject: 'Machine',
    question: 'Does this machine have room?',
    explain: 'What this machine has left for its lanes and their sandboxes; each value says when it warns.',
  },
};

const OPEN_KEY = 'board-overview-open';
const FOLD_KEY = 'board-overview-fold';
const FOLD_WORDS = { open: 'Fold the answers into one row', folded: 'Unfold the answers' };
const NOW_CAP = 3;

const stripEl = document.getElementById('overview');
const foldEl = document.getElementById('ov-fold');
const nowEl = document.getElementById('ov-now');
const cardsEl = document.getElementById('ov-cards');
const flowEl = document.getElementById('flow');
const usageEl = document.getElementById('usage');
const detailsEl = document.getElementById('ov-details');

const TAB_IDS = ['plan', 'live', 'needs-input', 'uat'];
const hashTab = location.hash.slice(1);
let tab = TAB_IDS.includes(hashTab) ? hashTab : 'plan';
export const activeTab = () => tab;

export const fmt = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en') : String(value ?? '–'));

const held = new Map();
export function whenFree(key, draw) {
  if (drawingHeld()) {
    held.set(key, draw);
    return;
  }
  held.delete(key);
  draw();
}
document.addEventListener('board:release', () => {
  const owed = [...held.values()];
  held.clear();
  for (const draw of owed) draw();
});

function fill(node, parts) {
  const list = [partsNode(parts)].flat(Infinity).filter((one) => one !== null && one !== undefined && one !== false && one !== '');
  node.replaceChildren(...list.map((one) => (one instanceof Node ? one : String(one))));
}

export function redraw(root, draw) {
  const opened = new Set([...root.querySelectorAll('details[data-ov-key]')].filter((one) => one.open).map((one) => one.dataset.ovKey));
  const at = document.activeElement;
  const key = at && root.contains(at) ? (at.closest('[data-ov-key]')?.dataset.ovKey ?? null) : null;
  draw();
  for (const one of root.querySelectorAll('details[data-ov-key]')) if (opened.has(one.dataset.ovKey)) one.open = true;
  const now = document.activeElement;
  if (!key || (now && now !== document.body && root.contains(now))) return;
  const found = [...root.querySelectorAll('[data-ov-key]')].find((one) => one.dataset.ovKey === key);
  const target = found?.matches('details') ? found.querySelector('summary') : found;
  target?.focus({ preventScroll: true });
}

export function actionButton(act, { cls = 'btn', key = null } = {}) {
  if (!act) return null;
  const arrow = act.do === 'jump';
  const data = { ovKey: key };
  if (act.do === 'open' || act.do === 'tell') {
    data.openTicket = act.ticket;
    data.part = act.part ?? 'text';
    if (act.focus) data.focus = act.focus;
  } else if (arrow) {
    data.jump = act.tab ? `tab:${act.tab}${act.target ? `:${act.target}` : ''}` : act.target;
  }
  const icon = act.icon ? useIcon(act.icon) : null;
  return el('button', { type: 'button', class: cls, dataset: data }, arrow ? null : icon, act.label, arrow ? useIcon('arrow') : null);
}

const cards = {};
const panels = {};
let openId = null;

function hostOf(id) {
  if (id === 'lanes') return flowEl;
  const node = el('div', {});
  if (id === 'plan') cardsEl.insertBefore(node, flowEl);
  else usageEl.append(node);
  return node;
}

function buildCard(id) {
  const def = DEFS[id];
  const root = hostOf(id);
  root.className = 'ovw-card tone-unknown';
  root.dataset.answer = id;
  const icon = toneIcon('unknown', { cls: 'ovw-ti' });
  const main = el('span', { class: 'ovw-a' });
  const long = el('span', { class: 'ovw-sl' });
  const short = el('span', { class: 'ovw-sh' });
  const chip = el('span', { class: 'ovw-ct' });
  const button = el(
    'button',
    { type: 'button', class: 'ovw-ans', 'aria-expanded': 'false', 'aria-controls': 'ov-details', dataset: { ovKey: `card:${id}` } },
    icon,
    el('span', { class: 'ovw-q' }, el('b', {}, def.subject), def.question),
    useIcon('chev', { cls: 'ovw-chev' }),
    el('span', { class: 'ovw-as' }, main, el('span', { class: 'ovw-s' }, long, short)),
    chip,
  );
  button.addEventListener('click', () => toggle(id));
  const vis = el('div', { class: 'ovw-vis', id: id === 'plan' ? 'project' : null, hidden: true });
  root.replaceChildren(button, vis);
  cards[id] = { root, button, icon, main, long, short, chip, vis, key: null };
}

function buildPanel(id) {
  const def = DEFS[id];
  const close = el(
    'button',
    { type: 'button', class: 'btn', 'aria-label': 'Close the details', title: 'Close the details', onclick: () => setOpen(null, { focus: true }) },
    useIcon('close'),
    'Close',
  );
  const head = areaHead({ level: 2, name: def.subject, question: def.question, tools: close, explain: def.explain, headingId: `ov-dp-${id}-h` });
  const body = el('div', { class: 'ovw-dp-body' });
  const root = el('div', { class: 'ovw-dp-one', dataset: { panel: id }, hidden: true }, head, body);
  detailsEl.append(root);
  panels[id] = { root, body, explain: head.querySelector('.ah-explain > span') };
}

export function panel(id, nodes = null) {
  const body = panels[id].body;
  if (nodes) body.replaceChildren(...[nodes].flat().filter(Boolean));
  return body;
}

export function explainPanel(id, words) {
  const node = panels[id].explain;
  if (node && node.textContent !== words) node.textContent = words;
}

function drawAnswer(id, { tone = 'unknown', answer: text = '', summary = null, short = null, chip = '', visual = null, visualKey = null }) {
  const card = cards[id];
  const key = JSON.stringify([tone, text, summary, short, chip, visualKey, Boolean(visual)]);
  if (key === card.key) return;
  card.key = key;
  card.root.className = ['ovw-card', toneClass(tone), openId === id ? 'is-open' : null].filter(Boolean).join(' ');
  const icon = toneIcon(tone, { cls: 'ovw-ti' });
  card.icon.replaceWith(icon);
  card.icon = icon;
  card.main.textContent = text;
  fill(card.long, summary);
  fill(card.short, short ?? summary);
  card.chip.replaceChildren(el('span', { class: 'ovw-subj' }, DEFS[id].subject), chip);
  card.vis.replaceChildren(...(visual ? [visual()] : []));
  card.vis.hidden = !visual;
  refreshBarTip();
}

export function answer(id, data) {
  whenFree(`answer:${id}`, () => drawAnswer(id, data));
}

function setOpen(id, { focus = false } = {}) {
  const was = openId;
  openId = ANSWER_IDS.includes(id) ? id : null;
  remember(OPEN_KEY, openId);
  for (const one of ANSWER_IDS) {
    const on = one === openId;
    cards[one].button.setAttribute('aria-expanded', String(on));
    cards[one].root.classList.toggle('is-open', on);
    panels[one].root.hidden = !on;
  }
  detailsEl.hidden = !openId;
  if (openId) detailsEl.setAttribute('aria-labelledby', `ov-dp-${openId}-h`);
  else detailsEl.removeAttribute('aria-labelledby');
  if (!openId && focus && was) cards[was].button.focus();
}

function toggle(id) {
  if (openId === id) setOpen(null, { focus: true });
  else setOpen(id);
}

export const openAnswer = (id) => {
  if (openId !== id) setOpen(id);
};

function onEscape(event) {
  if (event.key !== 'Escape' || event.defaultPrevented || !openId) return;
  if (event.currentTarget === cardsEl && !(event.target instanceof Element && event.target.closest('.ovw-ans'))) return;
  event.preventDefault();
  setOpen(null, { focus: true });
}

const narrow = matchMedia('(max-width: 720px), (max-height: 699px)');
let fold = ['open', 'folded'].includes(stored(FOLD_KEY)) ? stored(FOLD_KEY) : 'auto';

function applyFold() {
  const open = fold === 'open' || (fold === 'auto' && !narrow.matches);
  stripEl.dataset.fold = open ? 'open' : 'folded';
  stripEl.dataset.foldChoice = fold;
  const words = FOLD_WORDS[open ? 'open' : 'folded'];
  foldEl.setAttribute('aria-expanded', String(open));
  foldEl.setAttribute('aria-label', words);
  foldEl.title = words;
}

foldEl.addEventListener('click', () => {
  fold = foldEl.getAttribute('aria-expanded') === 'true' ? 'folded' : 'open';
  remember(FOLD_KEY, fold);
  applyFold();
});
narrow.addEventListener('change', applyFold);

const timeless = (parts) => JSON.stringify(parts ?? null, (key, value) => (value && typeof value === 'object' && ('span' in value || 'ago' in value) ? '·' : value));
const needWords = (count) => `${count} more need${count === 1 ? 's' : ''} a person`;

let nowKey = null;
let lastState = null;

function nowItem(item, index) {
  return el(
    'li',
    { class: 'now-item', dataset: { nowKind: item.kind } },
    useIcon('bad', { size: 18 }),
    el('span', { class: 'now-head' }, item.head),
    el('p', { class: 'now-say' }, partsNode(item.say)),
    actionButton(item.act, { cls: 'btn now-act', key: `now:${index}:${item.key}` }),
  );
}

function drawNow(state) {
  let items = [];
  if (state && tab !== 'live') {
    try {
      items = nowItems(state, Date.now());
    } catch {
      items = [];
    }
  }
  const key = JSON.stringify(items.map((item) => [item.kind, item.key, item.head, timeless(item.say), item.act ?? null]));
  if (key === nowKey) return;
  nowKey = key;
  if (!items.length) {
    nowEl.hidden = true;
    nowEl.removeAttribute('aria-labelledby');
    nowEl.replaceChildren();
    return;
  }
  redraw(nowEl, () => {
    const total = items.length;
    const more =
      total > 1
        ? el(
            'p',
            { class: total > NOW_CAP ? 'now-more' : 'now-more narrow-only' },
            total > NOW_CAP ? el('span', { class: 'm-wide' }, needWords(total - NOW_CAP)) : null,
            el('span', { class: 'm-narrow' }, needWords(total - 1)),
            el('button', { type: 'button', class: 'btn lk', dataset: { jump: 'tab:live', ovKey: 'now:all' } }, 'See all on Live', useIcon('arrow')),
          )
        : null;
    nowEl.replaceChildren(
      ...[
        el('h3', { class: 'now-h', id: 'ov-now-h' }, useIcon('bad'), 'Needs a person now', cnt(total, { kind: 'fill', tone: 'bad' })),
        el('ol', { class: 'now-list' }, items.slice(0, NOW_CAP).map(nowItem)),
        more,
      ].filter(Boolean),
    );
  });
  nowEl.setAttribute('aria-labelledby', 'ov-now-h');
  nowEl.hidden = false;
}

const OPEN_STATUSES = new Set(['todo', 'reopened', 'pending', 'needs-input', 'wip']);

function rowStatus(state, row) {
  const status = state.tickets?.[row.id]?.status ?? row.status ?? null;
  const progress = state.progress?.[row.id];
  if (progress && (status === 'todo' || status === 'reopened')) return progress.stopped === 'needs-input' ? 'needs-input' : 'wip';
  if ((status === 'todo' || status === 'reopened') && workOf(state, row.id)?.state === "another machine's") return 'wip';
  return status;
}

export function planCounts(state) {
  const rows = new Map();
  for (const section of state.plan ?? []) for (const row of section.tickets ?? []) if (row?.id && !rows.has(row.id)) rows.set(row.id, row);
  const statuses = [...rows.values()].map((row) => rowStatus(state, row));
  const counts = new Map();
  for (const status of statuses) counts.set(status ?? 'unknown', (counts.get(status ?? 'unknown') ?? 0) + 1);
  const dropped = counts.get('dropped') ?? 0;
  const counted = statuses.length - dropped;
  const open = [...counts].filter(([status]) => OPEN_STATUSES.has(status)).reduce((sum, [, n]) => sum + n, 0);
  return { statuses, counts, dropped, counted, done: counts.get('done') ?? 0, uat: counts.get('uat') ?? 0, open };
}

function shareWords(count, total) {
  const percent = total ? (count / total) * 100 : 0;
  return percent > 0 && percent < 1 ? 'under 1 %' : `${Math.round(percent)} %`;
}

let planPanelKey = null;

function drawPlanPanel(state, counts) {
  const tickets = Object.values(state?.tickets ?? {});
  const all = { ni: tickets.filter((one) => one?.status === 'needs-input').length, uat: tickets.filter((one) => one?.status === 'uat').length };
  const sections = Array.isArray(state?.plan) ? state.plan.length : null;
  const key = JSON.stringify([counts ? [...counts.counts] : null, sections, all]);
  if (key === planPanelKey) return;
  planPanelKey = key;
  explainPanel(
    'plan',
    sections === null
      ? DEFS.plan.explain
      : `Every ticket of the plan’s ${plural(sections, 'block')}, by its status; press a part of the legend to see those tickets in the plan.`,
  );
  const body = panel('plan');
  redraw(body, () => {
    if (!counts) {
      body.replaceChildren(el('div', { class: 'ovw-blk full' }, el('p', { class: 'ovw-note' }, state ? 'The plan could not be read; Live names why.' : 'The plan is read with the board’s first state.')));
      return;
    }
    const bar = stackedBar(counts.statuses, { name: 'Plan by status', kind: 'project' });
    bar.classList.add('big');
    const order = STATUS_ORDER.filter((status) => status !== 'dropped' && counts.counts.get(status));
    const extra = [...counts.counts.keys()].filter((status) => status !== 'dropped' && !STATUS_ORDER.includes(status));
    const chips = [...order, ...extra].map((status) => {
      const n = counts.counts.get(status);
      const share = shareWords(n, counts.counted);
      const button = seg({
        n,
        word: statusWord(status),
        st: status,
        label: `${fmt(n)} ${statusWord(status)}, ${share}: show them in the plan`,
        dataset: { ovKey: `plan:${status}` },
        onclick: () => jump('plan', `plan-status:${status}`),
      });
      button.append(el('span', { class: 'seg-tail' }, share));
      return button;
    });
    const dropped = counts.dropped
      ? el('span', { class: 'ovw-dropped' }, el('span', { class: 'dot hollow st-dropped', 'aria-hidden': 'true' }), el('b', {}, fmt(counts.dropped)), ' dropped, not counted')
      : null;
    const planNi = counts.counts.get('needs-input') ?? 0;
    const planUat = counts.counts.get('uat') ?? 0;
    const differs = all.ni !== planNi || all.uat !== planUat;
    body.replaceChildren(
      el(
        'div',
        { class: 'ovw-blk full' },
        bar,
        segs([...chips, dropped], { cls: 'ovw-plan-legend', label: 'The plan’s tickets by status' }),
        el(
          'p',
          { class: 'ovw-note' },
          'Each ticket of the blocks counts once; the dropped ones are left out. The Needs input and UAT tabs count every ticket, also those outside the blocks',
          differs ? `, so it shows ${fmt(all.ni)} and ${fmt(all.uat)} where the plan shows ${fmt(planNi)} and ${fmt(planUat)}.` : '.',
        ),
      ),
    );
  });
  refreshBarTip();
}

function drawPlan(state) {
  if (!state) {
    answer('plan', { tone: 'unknown', answer: 'Reading…', summary: 'The plan is read with the board’s first state.', short: 'Read with the first state.', chip: 'reading…' });
    whenFree('panel:plan', () => drawPlanPanel(null, null));
    return;
  }
  if (!Array.isArray(state.plan)) {
    answer('plan', { tone: 'unknown', answer: 'Not read', summary: 'The plan could not be read; Live names why.', short: 'Live names why.', chip: 'not read' });
    whenFree('panel:plan', () => drawPlanPanel(state, null));
    return;
  }
  const counts = planCounts(state);
  const pct = counts.counted ? Math.round((counts.done / counts.counted) * 100) : 0;
  answer('plan', {
    tone: 'ok',
    answer: `${pct} % done`,
    summary: [{ b: fmt(counts.done) }, ` of ${fmt(counts.counted)} tickets · `, { b: fmt(counts.uat) }, ' at UAT · ', { b: fmt(counts.open) }, ' open'],
    short: [{ b: fmt(counts.uat) }, ' at UAT · ', { b: fmt(counts.open) }, ' open'],
    chip: `${pct} % done`,
    visual: () => stackedBar(counts.statuses, { name: 'Plan', kind: 'project' }),
    visualKey: JSON.stringify([...counts.counts]),
  });
  whenFree('panel:plan', () => drawPlanPanel(state, counts));
}

onJump(
  'plan-status',
  (target) => {
    const status = String(target).slice('plan-status:'.length);
    const find = () => document.querySelector(`#panel-plan [data-quick="status:${CSS.escape(status)}"]`);
    const chip = find();
    if (!chip) return false;
    if (chip.getAttribute('aria-pressed') !== 'true') chip.click();
    reveal(find, { block: 'center' });
    return true;
  },
  { tab: 'plan' },
);

for (const id of ANSWER_IDS) {
  buildCard(id);
  buildPanel(id);
}
detailsEl.addEventListener('keydown', onEscape);
cardsEl.addEventListener('keydown', onEscape);
applyFold();
setOpen(ANSWER_IDS.includes(stored(OPEN_KEY)) ? stored(OPEN_KEY) : null);
drawPlan(null);

document.addEventListener('board:state', (event) => {
  lastState = event.detail?.state ?? null;
  drawPlan(lastState);
  whenFree('now', () => drawNow(lastState));
});
document.addEventListener('board:tab', (event) => {
  tab = event.detail?.tab ?? tab;
  whenFree('now', () => drawNow(lastState));
});
