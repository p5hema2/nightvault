// managed by the flow -- an update replaces this file
import { verbButton } from './actions.js';
import { confirm, give, openEntries, originSlot, sendAction } from './commands.js';
import { keyOf } from './commands.mjs';
import { lineRead, parkedNote, placeRead, slotMark } from './line-state.mjs';
import { REPAIR_DONE, isRepair, recordHold, repairRefusal } from './overlay-rules.mjs';
import { loadCell } from './load.js';
import { laneOfPools } from './pools.js';
import { byLaneNumber, laneHeading, listOf } from './pools.mjs';
import {
  baseName,
  loadKey,
  loadKeySample,
  MARK_MEANING,
  SESSION_STATES,
  TONES,
  WARNING_TIERS,
  ago,
  alarm,
  answers,
  areaHead,
  choice,
  cnt,
  el,
  elsewhereCount,
  firstLine,
  folderName,
  folderTitle,
  gbText,
  heldState,
  isOtherMachine,
  jump,
  landingLaneOf,
  lanesOf,
  machineName,
  nowCount,
  nowItems,
  onJump,
  partsNode,
  partsText,
  phaseBar,
  plural,
  reveal,
  sessionState,
  setChoice,
  shortName,
  soonChips,
  spanTime,
  stuckSlot,
  toneIcon,
  useIcon,
  warningItems,
  withoutRuntime,
  workerOf,
} from './shared.js';
import { INBOX_GROUP, STALE_WORDS, inboxDates, inboxRows, inboxSummary } from './inboxes.mjs';
import { ticketSessions } from './ticket-sessions.mjs';
import { VERBS, asksFirst, sectionOfTicket, targetKey } from './verbs.mjs';
import { COMPLETE, NO_SANDBOX, WORK_GROUPS, workRows } from './work.mjs';
import { laneEndNote } from './words.mjs';

export const id = 'live';

const EXPLAIN = {
  live: 'What runs on this machine right now, what needs a person, and what can be cleaned up.',
  lanes: 'Each lane on this machine, the tickets it holds, and what each ticket’s Claude session is doing now.',
  queue: 'Tickets waiting to land on the base branch, in order; the first line holds the merge slot.',
  warnings: 'Problems the board found in the merge queue, the claims and this machine’s records, and their repair where one exists.',
  worktrees: 'Every worktree, sandbox and folder on this machine, who owns it, and what nothing owns any more.',
  others: 'Every open claim on every machine, grouped by the person who holds it and the machine it runs on; a session of another machine runs there and is told only there.',
};

const AREAS = [
  { key: 'lanes', answer: 'lanes', name: 'Lanes and sessions', question: 'Is every lane working, or does one wait for a person?', fold: 'the lanes and sessions', read: 'lanes' },
  { key: 'queue', answer: 'queue', name: 'Merge queue', question: 'Which ticket lands next?', fold: 'the merge queue', read: 'coordination' },
  { key: 'warnings', answer: 'warnings', name: 'Warnings', question: 'Is anything broken?', fold: 'the warnings', read: null },
  { key: 'worktrees', answer: 'work', name: 'Worktrees and sandboxes', question: 'What is on this machine, and what can be cleaned up?', fold: 'the worktrees and sandboxes', read: 'worktrees' },
  { key: 'others', answer: 'others', name: 'Who works on what', question: 'Who is working on which ticket?', fold: 'who works on what', read: 'coordination' },
];

const TIERS = {
  stop: { name: 'Stops landing', hint: 'Fix these first: no ticket lands while they hold.', tone: 'bad', badge: 'tone-bad' },
  repair: { name: 'Needs a repair', hint: 'Records out of step with what runs; each names its repair.', tone: 'attn', badge: 'tone-attn' },
  read: { name: 'Could not be read', hint: 'The board skipped these at its last read.', tone: 'attn', badge: 'tone-unknown' },
};

const SHOWN_NOW = 6;
const VERB_ICONS = { 'work-remove': 'delete', 'folder-remove': 'delete', 'instance-remove': 'delete', 'instance-stop': 'stop' };
const HEAD_PLACES = { t: 'Lanes and sessions', w: 'Warnings', q: 'the merge queue', limits: 'the lane limits' };
const BAD_MARKS = new Set(['orphaned']);

const slug = (value) => String(value ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
const capital = (words) => (words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : '');
const sentence = (words) => (words ? `${capital(words).replace(/[.\s]+$/, '')}.` : '');
const joined = (parts, by = ' · ') => parts.filter(Boolean).flatMap((part, index) => (index ? [by, part] : [part]));
const muted = (...children) => el('span', { class: 'muted' }, ...children);
const chevron = () => el('span', { class: 'lv-chev', 'aria-hidden': 'true' }, useIcon('chevr'));

export const label = (state) => {
  const count = state ? nowCount(state) : 0;
  if (!count) return 'Live';
  return ['Live', cnt(count, { kind: 'fill', tone: 'bad', icon: 'bad' })];
};

export const labelText = (state) => (state ? (alarm(state)?.aria ?? null) : null);

export const warnings = (state) => warningItems(state);

function warningId(state, item) {
  const [kind, ...rest] = String(item.key).split(':');
  const tail = rest.join(':');
  if (kind === 'lock' || kind === 'prune') return `${kind}-${slug(folderName(state, tail))}`;
  return slug(item.key);
}

function targetNode(target) {
  const [kind, ...rest] = String(target ?? '').split(':');
  const key = rest.join(':');
  const panel = document.getElementById('panel-live');
  const byId = (name) => document.getElementById(name);
  switch (kind) {
    case 't':
      return byId(`live-t-${key}`) ?? panel?.querySelector(`[data-ticket-id="${CSS.escape(key)}"]`) ?? null;
    case 'q':
      return byId(`live-q-${key}`);
    case 'w':
      return byId(`live-w-${key}`) ?? byId(`live-w-${slug(key)}`);
    case 'now':
      return panel?.querySelector(`.now-item[data-now-kind="${CSS.escape(key)}"]`) ?? null;
    case 'tier':
      return byId(`live-tier-${key}`);
    case 'group':
      return byId(`live-g-${key}`);
    case 'area':
      return byId(`live-${key}`);
    default:
      return null;
  }
}

function jumpTo(target) {
  const node = targetNode(target);
  if (!node) return false;
  const kind = String(target).split(':')[0];
  if (kind === 'area') {
    node.querySelector(':scope > .ah > .ah-fold[aria-expanded="false"]')?.click();
    const shown = reveal(node, { focus: false, block: 'start' });
    shown?.querySelector('.ah-title')?.focus({ preventScroll: true });
    return true;
  }
  reveal(node, { block: kind === 'tier' || kind === 'group' ? 'start' : 'center' });
  return true;
}

for (const kind of ['t', 'q', 'w', 'now', 'tier', 'group', 'area']) onJump(kind, (target) => jumpTo(target), { tab: 'live' });
for (const name of ['queue', 'warnings']) onJump(name, () => jumpTo(`area:${name}`), { tab: 'live' });

function jumpButton({ target, tab = 'live', cls, title = null, focus = null }, ...children) {
  const live = tab === 'live';
  return el(
    'button',
    {
      type: 'button',
      class: cls,
      title,
      'data-jump': live ? target : null,
      'data-focus': focus ?? `jump:${target}`,
      onclick: live
        ? null
        : (event) => {
            event.preventDefault();
            event.stopPropagation();
            jump(tab, target);
          },
    },
    ...children,
  );
}

function onPanelClick(event) {
  const node = event.target instanceof Element ? event.target.closest('[data-jump]') : null;
  if (!node || !event.currentTarget.contains(node) || node.closest('[aria-disabled="true"]')) return;
  event.preventDefault();
  event.stopPropagation();
  jump('live', node.dataset.jump);
}

function openButton(act, { now = false } = {}) {
  if (!act || (act.do !== 'open' && act.do !== 'tell')) return null;
  return el(
    'button',
    {
      type: 'button',
      class: ['btn', act.primary ? 'primary' : null, now ? 'now-act' : null].filter(Boolean).join(' '),
      'data-open-ticket': act.ticket,
      'data-part': act.part,
      'data-focus': act.focus ?? `open:${now ? 'now' : 'row'}:${act.ticket}`,
    },
    act.icon ? useIcon(act.icon) : null,
    act.label,
  );
}

function giveRepair(button, state, verb, target) {
  button.addEventListener(
    'click',
    (event) => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      event.stopImmediatePropagation();
      event.stopPropagation();
      const key = `${verb} ${targetKey(verb, target)}`;
      const from = { key, where: 'from its row' };
      const go = () =>
        give(verb, target, from, sendAction, {
          doneText: REPAIR_DONE,
          refuse: (got) => repairRefusal(got.json?.error ?? `the board server answered ${got.status}`),
        });
      if (asksFirst(state, verb, target)) confirm({ verb, target, origin: key, originEl: button, onGo: go });
      else go();
    },
    true,
  );
}

function verbBtn(state, verb, target, labelText = null) {
  const button = verbButton(state, verb, target, { label: labelText ?? VERBS[verb]?.label });
  button.classList.remove('plain');
  button.classList.add('btn');
  if (VERB_ICONS[verb]) button.prepend(useIcon(VERB_ICONS[verb]));
  if (isRepair(verb)) giveRepair(button, state, verb, target);
  return button;
}

const slotsOf = (verbs) => [...new Set(verbs.map(({ verb, target }) => keyOf(verb, target)))].map((key) => originSlot(key));

function detailsLine(key, words, ...body) {
  const node = el(
    'details',
    { class: 'lv-more', open: choice(key) === true },
    el('summary', { 'data-focus': key }, useIcon('chevr', { size: 14 }), el('span', {}, words)),
    ...body,
  );
  node.addEventListener('toggle', () => setChoice(key, node.open));
  return node;
}

function subject(state, id, { section = true, title = null } = {}) {
  const ticket = state.tickets?.[id] ?? null;
  const words = ticket?.title ?? title;
  const part = section ? sectionOfTicket(state, id) : null;
  return el(
    'span',
    { class: 'lv-subj' },
    el(
      'span',
      { class: 'lv-l1', title: words ? `${id} · ${words}` : id },
      el('b', { class: 'lv-tid' }, id),
      ticket?.type === 'bug' ? [' ', el('span', { class: 'chip lv-type' }, 'bug')] : null,
      words ? ` ${words}` : null,
    ),
    part ? el('span', { class: 'lv-l2', title: part.title ? `${part.id} · ${part.title}` : part.id }, part.id) : null,
  );
}

function progressCell(state, ticket) {
  const progress = ticket ? state.progress?.[ticket] : null;
  if (!progress) return el('span', { class: 'lv-noprog' }, '—');
  const bar = phaseBar(progress, state.phases, { since: 'ago' });
  bar.classList.add('lv-prog');
  return bar;
}

function sessionChip(read) {
  return el('span', { class: `pill ${read.class ?? 'tone-idle'}`, title: read.meaning ?? read.why ?? null }, read.icon ? useIcon(read.icon) : null, read.word);
}

function factsNode(facts) {
  const list = (facts ?? []).filter(Boolean);
  return list.length ? joined(list.map((fact) => partsNode(fact))) : null;
}

const isShortFact = (fact) => Array.isArray(fact) && typeof fact[0] === 'string' && fact[0].startsWith('this machine is short of');

function refillSpan(name, parts) {
  return el('span', { 'data-refill': name, 'data-shown': partsText(parts) }, partsNode(parts));
}

function lanesFacts(facts) {
  const steady = (facts ?? []).filter((fact) => !isShortFact(fact));
  const short = (facts ?? []).find(isShortFact) ?? null;
  return [factsNode(steady), refillSpan('lanes-short', short ? [' · ', short] : [])];
}

function readError(state, part) {
  const error = part ? state?.refreshed?.local?.errors?.[part] : null;
  if (!error) return null;
  const words = withoutRuntime(firstLine(error)).replace(/(?:\/[^\s/:]+){2,}\/?/g, '');
  return detailsLine(`live:details:read-${part}`, 'What the board read', el('p', {}, words));
}

function area(state, spec, answer, body, { more = null, facts = null } = {}) {
  const headingId = `live-${spec.key}-h`;
  const bodyNode = body ? el('div', { class: 'lv-body', id: `live-${spec.key}-b` }, body) : null;
  const open = choice(`live:fold:${spec.key}`) === 'open';
  if (bodyNode) bodyNode.hidden = !open;
  const factNodes = facts ?? factsNode(answer.facts);
  return el(
    'section',
    { class: 'lv-area', id: `live-${spec.key}`, 'aria-labelledby': headingId },
    areaHead({
      level: 2,
      name: spec.name,
      question: spec.question,
      count: answer.countWords ? cnt(answer.countWords, { tone: 'idle' }) : null,
      tone: answer.tone,
      answer: el('span', {}, partsNode(answer.answer)),
      facts: more ? null : factNodes,
      more: more ? el('div', { class: 'ah-more' }, factNodes ? el('p', { class: 'ah-facts' }, factNodes) : null, more) : null,
      explain: EXPLAIN[spec.key],
      after: answer.tone === 'unknown' ? readError(state, spec.read) : null,
      headingId,
      fold: {
        head: true,
        open,
        controls: bodyNode ? bodyNode.id : null,
        name: spec.fold,
        focus: `fold:live-${spec.key}`,
        onToggle: (next) => {
          if (bodyNode) bodyNode.hidden = !next;
          setChoice(`live:fold:${spec.key}`, next ? 'open' : 'folded');
        },
      },
    }),
    bodyNode,
  );
}

function keyBlock(heading, entries) {
  if (!entries.length) return null;
  return el(
    'div',
    { class: 'key' },
    el('p', { class: 'key-h' }, heading),
    el(
      'dl',
      {},
      entries.map(([term, meaning]) => el('div', {}, el('dt', {}, term), el('dd', {}, meaning))),
    ),
  );
}

function nowItem(item) {
  const kind = String(item.jump ?? '').split(':')[0];
  const tab = kind === 'limits' ? null : 'live';
  const place = HEAD_PLACES[kind] ?? null;
  const head = jumpButton(
    { target: item.jump, tab, cls: 'now-head', title: place ? `Show it in ${place}` : null, focus: `now:${item.key}` },
    item.head,
    ' ',
    useIcon(tab === 'live' ? 'down' : 'arrow', { size: 14 }),
  );
  const facts = (item.facts ?? []).filter(Boolean);
  const action = item.clears
    ? el('p', { class: 'now-act lv-clears' }, item.clears)
    : (openButton(item.act, { now: true }) ??
      (item.act?.do === 'jump' && item.act.tab !== 'live'
        ? jumpButton({ target: item.act.target, tab: item.act.tab, cls: 'btn now-act', focus: `now-act:${item.key}` }, item.act.label, useIcon('arrow'))
        : null));
  return el(
    'li',
    { class: 'now-item', 'data-now-kind': item.kind },
    useIcon('bad'),
    head,
    facts.length ? el('div', { class: 'now-facts' }, facts.map((fact) => el('span', { class: 'chip' }, partsNode(fact)))) : el('p', { class: 'now-say' }, partsNode(item.say)),
    action,
  );
}

function nowList(items) {
  const all = choice('live:now:all') === true;
  const shown = all ? items : items.slice(0, SHOWN_NOW);
  const rest = items.length - shown.length;
  return el(
    'div',
    { class: 'now' },
    el('ol', { class: 'now-list', 'aria-label': 'Needs a person now' }, shown.map(nowItem)),
    rest > 0
      ? el(
          'p',
          { class: 'now-more' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn lk',
              'data-focus': 'now:more',
              onclick: (event) => {
                event.stopPropagation();
                setChoice('live:now:all', true);
                document.dispatchEvent(new CustomEvent('board:redraw'));
              },
            },
            `Show ${rest} more`,
          ),
        )
      : null,
  );
}

function soonRow(chips) {
  if (!chips.length) return null;
  return el(
    'div',
    { class: 'lv-soon' },
    el('span', { class: 'lv-soon-l', id: 'live-soon' }, 'Look soon'),
    el(
      'ul',
      { class: 'lv-chips', 'aria-labelledby': 'live-soon' },
      chips.map((chip) =>
        el(
          'li',
          {},
          jumpButton(
            { target: chip.jump, cls: 'chip tone-attn', focus: `soon:${chip.key}` },
            toneIcon('attn', { size: 14, label: false }),
            el('span', {}, el('b', {}, String(chip.count)), ` ${String(chip.words).replace(/^\d+\s+/, '')}`),
          ),
        ),
      ),
    ),
  );
}

function elsewhereLine(state) {
  const count = elsewhereCount(state);
  if (!count) return null;
  return el(
    'p',
    { class: 'lv-else' },
    useIcon('help'),
    el(
      'span',
      {},
      'Elsewhere on the board: ',
      el('b', {}, plural(count, 'ticket')),
      ' stopped on a question.',
      el('button', { type: 'button', class: 'btn lk', 'data-tab': 'needs-input', 'data-focus': 'else:needs-input' }, 'Needs input tab ', useIcon('arrow', { size: 14 })),
    ),
  );
}

function headCard(state, all, now) {
  const verdict = all.live;
  const read = verdict.tone !== 'unknown';
  const items = read ? nowItems(state, now) : [];
  const answer = verdict.count
    ? el('span', {}, el('span', { class: 'ah-big' }, String(verdict.count)), verdict.count === 1 ? ' thing needs a person now' : ' things need a person now')
    : verdict.answer;
  return el(
    'div',
    { class: verdict.tone === 'ok' ? 'lv-card tone-ok' : 'lv-card' },
    areaHead({ level: 1, name: 'Live', question: 'Does anything here need a person?', tone: verdict.tone, answer, explain: EXPLAIN.live, headingId: 'live-h' }),
    items.length ? nowList(items) : null,
    read ? soonRow(soonChips(state, now)) : null,
    elsewhereLine(state),
  );
}

function roomMeter(lane) {
  const limit = Number(lane.limit?.limit);
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const held = (lane.tickets ?? []).length;
  const full = held >= limit;
  const words = `${held} of ${limit} tickets`;
  return el(
    'span',
    { class: full ? 'lv-room full' : 'lv-room', role: 'img', 'aria-label': full ? `${words}, full` : words },
    el(
      'span',
      { class: 'lv-cells', 'aria-hidden': 'true' },
      Array.from({ length: Math.min(limit, 12) }, (_, index) => el('i', { class: index < held ? 'on' : null })),
    ),
    el('span', { 'aria-hidden': 'true' }, full ? `${words} · full` : words),
  );
}

function waitChip(state, lane) {
  if (!lane.waits) return null;
  const paused = lane.marks?.paused ?? null;
  const running = state.limits?.running?.machine;
  const limit = state.limits?.effective;
  const room = Number.isFinite(running) && Number.isFinite(limit) ? ` (${running} of ${limit} active tickets)` : '';
  const tickets = Array.isArray(lane.waits.tickets) ? lane.waits.tickets.map((one) => one.ticket ?? one.id ?? one).filter(Boolean) : [];
  const words = lane.waits.room ? `waits for room under the lane limit${room}` : `waits for its parked tickets: ${tickets.join(', ') || '–'}`;
  return el(
    'span',
    { class: 'chip tone-attn lv-wait' },
    useIcon('pause', { size: 14, cls: 't-ic' }),
    el('span', {}, typeof paused === 'string' && !Number.isNaN(Date.parse(paused)) ? ['paused ', ago(paused), ' · '] : null, words),
  );
}

function poolButton(name) {
  return el(
    'button',
    {
      type: 'button',
      class: 'btn lk lv-pool',
      title: `Show the pool “${name}” beside the plan`,
      'data-focus': `pool:${name}`,
      onclick: (event) => {
        event.stopPropagation();
        jump('plan', `pool-${name}`);
      },
    },
    name,
  );
}

function takesFrom(lane) {
  if (!laneOfPools(lane)) return null;
  const names = listOf(lane);
  if (!names.length) return null;
  return el('span', { class: 'lv-takes' }, muted('takes from'), names.map(poolButton));
}

function laneRows(lane) {
  const rows = [];
  const seen = new Set();
  const read = sessionState(lane);
  const add = (row) => {
    if (!row.id || seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };
  for (const held of lane.tickets ?? []) {
    const [found] = ticketSessions([lane], held.id, { alive: false });
    const landing = found?.role === 'landing';
    const live = landing ? (sessionState(landingLaneOf(lane)) ?? SESSION_STATES.landing) : found && read;
    add({ id: held.id, held, session: live ? found.record : null, read: live || heldState(held), landing });
  }
  if (lane.session?.ticket && read) add({ id: lane.session.ticket, session: lane.session, read });
  if (lane.landing?.ticket) {
    const landing = landingLaneOf(lane);
    add({ id: lane.landing.ticket, session: lane.landing, read: sessionState(landing) ?? SESSION_STATES.landing, landing: true });
  }
  for (const parked of lane.parked ?? []) add({ id: parked.ticket, parked, read: SESSION_STATES.parked });
  return rows;
}

function rowNote(lane, row) {
  if (row.session) return null;
  if (lane.resumePending?.ticket === row.id) return el('p', { class: 'lv-tnote bad' }, 'The resume did not reach its session: tell the session by hand.');
  if (row.parked) return el('p', { class: 'lv-tnote' }, parkedNote(row.line));
  if (row.read.word === SESSION_STATES['claimed, no session'].word) return el('p', { class: 'lv-tnote' }, 'Its session has not started yet.');
  return el('p', { class: 'lv-tnote' }, sentence(row.read.meaning ?? row.read.word));
}

function activityCell(session) {
  const words = session.paneAlive === false
    ? 'not read'
    : session.lastWrite
      ? [ago(session.lastWrite), session.byAgent ? ', by an agent' : null]
      : 'none yet';
  return el('span', { class: 'lv-act' }, el('span', { class: 'lv-lab' }, 'last activity'), words);
}

function slotChip(line) {
  const mark = slotMark(line);
  if (!mark) return null;
  const tone = mark.tone === 'ok' ? null : TONES[mark.tone].class;
  return el('span', { class: ['lv-slot', tone].filter(Boolean).join(' '), title: mark.title }, mark.words);
}

function ticketRow(state, lane, row, context) {
  row.line = lineRead(state, row.id);
  const item = context.items.get(row.id) ?? null;
  const asks = item?.kind === 'ask';
  const edge = Boolean(item) && !asks;
  context.words.add(row.read.word);
  const rowId = context.ids.has(row.id) ? null : `live-t-${row.id}`;
  context.ids.add(row.id);
  const note = rowNote(lane, row);
  const action = openButton(item?.act);
  return el(
    'li',
    {
      class: ['lv-row', 'lv-trow', asks ? 'asks' : null, edge ? 'edge' : null].filter(Boolean).join(' '),
      id: rowId,
      'data-ticket-id': row.id,
      'data-focus': `row:t:${lane?.id ?? ''}:${row.id}`,
      tabindex: '0',
    },
    el('span', { class: 'lv-st' }, sessionChip(row.read), slotChip(row.line)),
    subject(state, row.id),
    note ?? [progressCell(state, row.id), activityCell(row.session), el('span', { class: 'lv-load' }, loadCell(state, 'ticket', row.id, 'lv-loadv'))],
    action ? el('span', { class: 'lv-go' }, action) : chevron(),
  );
}

function laneBlock(state, lane, context, { heading = null } = {}) {
  const rows = laneRows(lane);
  const end = heading ? null : laneEndNote(lane);
  return el(
    'li',
    { class: 'lv-lane', 'data-lane-id': lane.id },
    el(
      'div',
      { class: 'lv-lh' },
      el('b', {}, heading ?? laneHeading(lane.id, lane.displayName ?? null)),
      heading ? null : [takesFrom(lane), roomMeter(lane), waitChip(state, lane)],
    ),
    end ? el('p', { class: 'lv-none lv-ended', role: 'status' }, end) : null,
    rows.length
      ? el('ul', { class: 'lv-ul' }, rows.map((row) => ticketRow(state, lane, row, context)))
      : el('p', { class: 'lv-none' }, lane.runs ? 'No ticket yet.' : 'No ticket.'),
  );
}

function wordsKey(state, words) {
  const entries = Object.values(SESSION_STATES)
    .filter((one) => words.has(one.word))
    .map((one) => [sessionChip(one), one.meaning]);
  const steps = el('span', { class: 'lv-steps' }, el('i', { class: 'd' }), el('i', { class: 'c' }), el('i'));
  const mark = el('span', { class: 'lv-over' }, useIcon('attn'), loadKeySample(state));
  return keyBlock('What the words mean', [
    ...entries,
    [steps, 'progress: 13 steps from claimed to cleaned; the outlined step is the current one'],
    [mark, loadKey(state)],
  ]);
}

function lanesBody(state, now) {
  if (!Array.isArray(state.lanes)) return null;
  const shown = lanesOf(state).filter(
    (lane) => lane.session || (lane.tickets ?? []).length || lane.runs || lane.waits || (lane.parked ?? []).length || lane.landing,
  );
  if (!shown.length) return null;
  const context = {
    items: new Map(nowItems(state, now).filter((item) => item.ticket).map((item) => [item.ticket, item])),
    words: new Set(),
    ids: new Set(),
  };
  const lanes = shown.filter((lane) => lane.kind !== 'ended').sort(byLaneNumber);
  const ended = shown.filter((lane) => lane.kind === 'ended');
  const list = el(
    'ul',
    { class: 'lv-ul lv-lanes', 'aria-labelledby': 'live-lanes-h' },
    lanes.map((lane) => laneBlock(state, lane, context)),
    ended.length
      ? el(
          'li',
          { class: 'lv-lane lv-nolane' },
          el('div', { class: 'lv-lh' }, el('b', {}, 'Sessions without a lane')),
          el('ul', { class: 'lv-ul' }, ended.flatMap((lane) => laneRows(lane).map((row) => ticketRow(state, lane, row, context)))),
        )
      : null,
  );
  return [list, wordsKey(state, context.words)];
}

function walkOf(state, lane) {
  if (isOtherMachine(state, lane)) return null;
  const worker = workerOf(lane);
  const runs = [...(state.actions?.running ?? []), ...(state.actions?.recent ?? [])];
  return runs.find((run) => run.walk?.lane === worker)?.walk ?? null;
}

function sessionLink(walk) {
  return walk?.remote ? el('a', { href: walk.remote, target: '_blank', rel: 'noopener noreferrer' }, 'its session') : null;
}

function queueLane(state, line) {
  const lane = workerOf(line.lane);
  if (isOtherMachine(state, line.lane)) return `${lane} · ${machineName(state, line.lane)}`;
  const walk = line.ticketless ? walkOf(state, line.lane) : null;
  if (walk) return ['a walk', walk.remote ? [' · ', sessionLink(walk)] : null];
  if (line.ticketless && (lane === state.board?.lane || lane === state.edits?.lane)) return 'the board';
  const record = lanesOf(state).find((one) => one.id === lane);
  return laneHeading(lane, record?.displayName ?? null);
}

function markChip(name, words, marks) {
  marks.add(name);
  return el('span', { class: BAD_MARKS.has(name) ? 'chip tone-bad' : 'chip', title: `${name}: ${MARK_MEANING[name]}` }, words);
}

function markChips(line, marks) {
  return line.orphan ? el('span', { class: 'lv-marks' }, markChip('orphaned', 'orphaned', marks)) : null;
}

function ticketlessSubject(state, line) {
  const walk = walkOf(state, line.lane);
  const words = walk ? ` · a walk: ${shortName(state, walk.window ?? walk.session ?? '')}` : ' · the board’s edits';
  return el('span', { class: 'lv-subj' }, el('span', { class: 'lv-l1' }, muted('No ticket'), words));
}

function orphanBlock(line) {
  return line.orphan ? el('span', { class: 'lv-orphan' }, `${line.orphan.words}; the next take clears it`) : null;
}

function queueRow(state, line, index, stuck, marks) {
  const place = index + 1;
  const first = index === 0;
  const isStuck = first && Boolean(stuck);
  const other = isOtherMachine(state, line.lane);
  const read = placeRead(line.ticketless ? null : lineRead(state, line.ticket), place);
  const word = read.words;
  const tone = read.tone === 'ok' ? null : TONES[read.tone].class;
  return el(
    'li',
    {
      class: ['lv-row', 'lv-qrow', first ? 'holder' : null, isStuck ? 'stuck edge' : null].filter(Boolean).join(' '),
      id: `live-q-${place}`,
      'data-ticket-id': line.ticketless ? null : line.ticket,
      'data-focus': `row:q:${place}`,
      tabindex: line.ticketless ? '-1' : '0',
    },
    el(
      'span',
      { class: 'lv-place' },
      el('span', { class: 'lv-pnum' }, String(place)),
      el('span', { class: ['lv-pword', tone].filter(Boolean).join(' '), title: read.title }, word, isStuck ? el('span', { class: 'lv-pstuck' }, 'stuck') : null),
    ),
    el(
      'span',
      { class: 'lv-qsubj' },
      line.ticketless ? ticketlessSubject(state, line) : subject(state, line.ticket),
      markChips(line, marks),
      orphanBlock(line),
    ),
    line.ticketless ? el('span', { class: 'lv-noprog' }, '—') : other ? el('span', { class: 'lv-noprog' }, 'tracked on its machine') : progressCell(state, line.ticket),
    el('span', { class: 'lv-qlane' }, queueLane(state, line)),
    el('span', { class: 'lv-since' }, el('span', { class: 'lv-lab' }, 'joined'), line.since ? ago(line.since) : '–'),
    line.ticketless ? el('span') : chevron(),
  );
}

function marksKey(marks) {
  return keyBlock(
    'What the marks mean',
    Object.keys(MARK_MEANING)
      .filter((name) => marks.has(name))
      .map((name) => [el('span', { class: BAD_MARKS.has(name) ? 'chip tone-bad' : 'chip', title: `${name}: ${MARK_MEANING[name]}` }, name), MARK_MEANING[name]]),
  );
}

function queueBody(state, now) {
  if (!Array.isArray(state.coordination?.queue) || !state.coordination.queue.length) return null;
  const queue = state.coordination.queue;
  const stuck = stuckSlot(state, now);
  const marks = new Set();
  const list = el(
    'ol',
    { class: 'lv-ul', 'aria-labelledby': 'live-queue-h' },
    queue.map((line, index) => queueRow(state, line, index, stuck, marks)),
  );
  return [list, marksKey(marks)];
}

function serverWhy(state, item) {
  const [kind, lane] = String(item.key).split(':');
  if (kind === 'pid') return (state.leftovers?.pids ?? []).find((one) => one.lane === lane)?.why ?? null;
  if (kind === 'session') return (state.leftovers?.sessions ?? []).find((one) => one.lane === lane)?.why ?? null;
  return null;
}

function warningRow(state, item) {
  const key = warningId(state, item);
  const tier = TIERS[item.tier] ?? TIERS.repair;
  const buttons = (item.next ?? []).map((next) => verbBtn(state, next.verb, next.target, next.label));
  const told = serverWhy(state, item);
  return el(
    'li',
    { class: item.tier === 'stop' ? 'lv-row lv-wrow edge' : 'lv-row lv-wrow', id: `live-w-${key}`, tabindex: '-1' },
    el('span', { class: `chip lv-badge ${tier.badge}` }, item.badge),
    el(
      'div',
      { class: 'lv-reason' },
      el('p', {}, told ? sentence(told) : partsNode(item.say)),
      item.details ? detailsLine(`live:details:${key}`, 'Details', el('p', {}, item.details)) : null,
      buttons.length ? el('p', { class: 'lv-why why', 'aria-live': 'polite' }) : null,
      ...slotsOf(item.next ?? []),
    ),
    el('div', { class: 'lv-acts' }, buttons.length ? buttons : item.clears ? el('p', { class: 'lv-clears' }, item.clears) : null),
  );
}

function warningsBody(state, now) {
  const list = warningItems(state, now);
  if (!list.length) return null;
  return WARNING_TIERS.map((name) => {
    const rows = list.filter((item) => item.tier === name);
    if (!rows.length) return null;
    const tier = TIERS[name];
    return [
      el(
        'h4',
        { class: `lv-tier tone-${tier.tone}`, id: `live-tier-${name}`, tabindex: '-1' },
        useIcon(TONES[tier.tone].icon),
        el('b', {}, tier.name),
        cnt(rows.length, { tone: tier.tone }),
        muted(tier.hint),
      ),
      el('ul', { class: 'lv-ul', 'aria-labelledby': `live-tier-${name}` }, rows.map((item) => warningRow(state, item))),
    ];
  });
}

function aheadBehind(tree) {
  const ahead = Number(tree.ahead);
  const behind = Number(tree.behind);
  if (!Number.isFinite(ahead) || !Number.isFinite(behind)) return null;
  const base = baseName();
  if (!ahead && !behind) return `even with ${base}`;
  if (ahead && behind) return `${ahead} ahead, ${behind} behind ${base}`;
  return ahead ? `${ahead} ahead of ${base}` : `${behind} behind ${base}`;
}

function treeFacts(tree, { counts = true } = {}) {
  if (tree.missing) return [tree.branch ?? 'no branch', 'folder gone'];
  const lock = tree.indexLock && Number.isFinite(tree.indexLock.ageSeconds) ? `git locked for ${Math.round(tree.indexLock.ageSeconds / 60)} min` : null;
  return [
    tree.branch ?? 'no branch',
    aheadBehind(tree),
    counts && tree.changed ? plural(tree.changed, 'changed file') : null,
    counts && tree.unpushed ? `${plural(tree.unpushed, 'commit')} not pushed` : null,
    tree.lastCommit?.at ? ['last commit ', ago(tree.lastCommit.at)] : null,
    lock,
  ].filter(Boolean);
}

function memoryPart(project, memory) {
  return el('span', { 'data-refill': `mem:${project}`, 'data-shown': gbText(memory) }, gbText(memory));
}

function sandboxFacts(one) {
  if (!one) return ['no sandbox'];
  if (one.running > 0) {
    return [
      `running · ${one.running} of ${one.total} parts`,
      Number.isFinite(one.memory) ? ['uses ', memoryPart(one.project, one.memory), ' of memory'] : null,
      one.startedAt ? ['started ', ago(one.startedAt)] : null,
    ].filter(Boolean);
  }
  return [one.volumes > 0 ? 'stopped · keeps its data' : 'stopped'];
}

function folderFacts(folder) {
  const size = Number.isFinite(folder.bytes) ? `${gbText(folder.bytes)} on disk` : folder.sizing ? 'its size is being read' : 'its size is not known';
  return [size, folder.modified ? ['unchanged for ', spanTime(folder.modified)] : null].filter(Boolean);
}

const WHY_WORDS = {
  scratch: 'A lane’s scratch worktree, unused for 24 h',
  sandbox: 'A sandbox whose worktree folder is gone',
  folder: 'A folder git no longer knows as a worktree',
  'folder-claimed': 'A folder git no longer knows as a worktree, of a claimed ticket',
  unowned: 'No claim and no lane owns it',
  gone: 'Git still lists it, but its folder is gone',
  claim: 'A claim whose worktree is gone',
  second: 'A second sandbox of the same folder',
  'sandbox-of-folder': 'A sandbox of a folder that is no worktree here',
  filed: 'A worktree that filed a ticket, idle for 24 h',
};

function leftoverWhy(row) {
  const base = WHY_WORDS[row.reason] ?? capital(String(row.state ?? '').replace(/; it holds unsaved work$/, ''));
  return `${base}${row.unsaved && row.orphan ? `, and it holds unsaved work: ${row.unsaved}` : ''}.`;
}

function workTarget(row, verb) {
  if (verb === 'work-remove') return { worktree: row.tree.path };
  if (verb === 'folder-remove') return { folder: row.folder.path };
  return { project: row.instance.project };
}

function leftoverActs(state, row, pruneId) {
  if (row.actions.length) {
    return el(
      'div',
      { class: 'lv-acts' },
      row.actions.map((verb) => verbBtn(state, verb, workTarget(row, verb))),
      el('p', { class: 'lv-why why', 'aria-live': 'polite' }),
    );
  }
  if (row.unsaved && row.orphan) return el('div', { class: 'lv-acts' }, el('p', { class: 'lv-clears' }, 'Kept while it holds unsaved work.'));
  if (row.recordOnly && pruneId) {
    return el(
      'div',
      { class: 'lv-acts' },
      jumpButton({ target: `w:${pruneId}`, cls: 'btn lk', focus: `repair:${pruneId}` }, 'Repair under Warnings ', useIcon('down', { size: 14 })),
    );
  }
  if (row.keep) return el('div', { class: 'lv-acts' }, el('p', { class: 'lv-clears' }, 'Shown only: hand the claim back from its lane.'));
  if (row.orphan && row.why) return el('div', { class: 'lv-acts' }, el('p', { class: 'lv-clears' }, sentence(row.why)));
  return el('div', { class: 'lv-acts' });
}

function leftoverRow(state, row) {
  const { tree, folder, instance, claim } = row;
  const kind = folder ? ['folder', 'folder'] : tree ? ['tree', 'worktree'] : instance ? ['sandbox', 'sandbox'] : ['article', 'claim'];
  const path = folder?.path ?? tree?.path ?? instance?.root ?? null;
  const facts = folder ? folderFacts(folder) : tree ? treeFacts(tree, { counts: false }) : instance ? sandboxFacts(instance) : null;
  const name = claim && !tree && !folder
    ? [subject(state, claim.id, { section: false, title: claim.title }), muted(joined([workerOf(claim.lane), claim.since ? ['claimed ', ago(claim.since)] : null]))]
    : [el('b', { title: path ? folderTitle(state, path) : null }, path ? folderName(state, path) : '–'), facts?.length ? muted(joined(facts)) : null];
  const pruneId = row.recordOnly && tree ? `prune-${slug(folderName(state, tree.path))}` : null;
  return el(
    'li',
    {
      class: 'lv-row lv-lrow',
      'data-ticket-id': claim && !tree && !folder ? claim.id : null,
      'data-focus': claim && !tree && !folder ? `row:l:${claim.id}` : null,
      tabindex: claim && !tree && !folder ? '0' : null,
    },
    el('span', { class: 'lv-kind' }, useIcon(kind[0]), kind[1]),
    el('span', { class: 'lv-name' }, name),
    el('span', { class: 'lv-lwhy' }, leftoverWhy(row)),
    leftoverActs(state, row, pruneId),
    ...slotsOf(row.actions.map((verb) => ({ verb, target: workTarget(row, verb) }))),
  );
}

function ownerCell(state, row) {
  const { owner, claim } = row;
  if (claim) {
    const parked = lanesOf(state).some((lane) => (lane.parked ?? []).some((one) => one.ticket === claim.id));
    return el(
      'span',
      { class: 'lv-oc' },
      subject(state, claim.id, { section: false, title: claim.title }),
      muted(joined([workerOf(claim.lane), claim.state ? `claim ${String(claim.state).replace(/: branch is gone/, ': its branch is gone')}` : null])),
      parked ? el('span', { class: 'lv-flags' }, el('span', { class: 'chip' }, 'parked')) : null,
    );
  }
  if (row.filing && (!owner || owner.kind === 'board')) {
    const { ticket, position, landed } = row.filing;
    const where = position ? `number ${position} in the merge queue` : landed ? `on ${baseName()}, not in the merge queue` : 'not in the merge queue';
    if (owner) return el('span', { class: 'lv-oc' }, el('span', {}, owner.words), muted(joined([ticket, where])));
    return el('span', { class: 'lv-oc' }, ticket ? subject(state, ticket, { section: false }) : el('span', {}, 'ticket not named yet'), muted(where));
  }
  if (owner?.kind === 'master-run') {
    const run = state.masterRun ?? {};
    return el(
      'span',
      { class: 'lv-oc' },
      el('span', {}, owner.running ? 'master run · running' : 'master run · idle'),
      owner.since ? muted(owner.running ? 'runs since ' : 'last run ', ago(owner.since), !owner.running && run.lastResult ? `, ${run.lastResult}` : null) : null,
    );
  }
  if (owner?.kind === 'lane') return el('span', { class: 'lv-oc' }, el('span', {}, owner.words), owner.ticket ? subject(state, owner.ticket, { section: false }) : null);
  return el('span', { class: 'lv-oc' }, el('span', {}, owner?.words ?? 'nothing owns it'));
}

function worktreeCell(state, row) {
  const path = row.tree?.path ?? row.folder?.path ?? row.instance?.root ?? null;
  if (!path) return el('span', { class: 'lv-oc' }, muted('no worktree'));
  const facts = row.tree ? treeFacts(row.tree) : row.folder ? folderFacts(row.folder) : ['no worktree'];
  return el('span', { class: 'lv-oc' }, el('b', { title: folderTitle(state, path) }, folderName(state, path)), muted(joined(facts)));
}

function sandboxCell(row) {
  const one = row.instance;
  const running = one?.running > 0;
  const [head, ...rest] = sandboxFacts(one);
  return el(
    'span',
    { class: 'lv-oc' },
    el('span', { class: 'lv-sand' }, el('span', { class: running ? 'dot tone-ok' : 'dot hollow' }), head),
    rest.length ? muted(joined(rest)) : null,
  );
}

function stateCell(row) {
  if (row.broken) {
    return el('span', { class: 'lv-ostate' }, el('span', { class: 'pill tone-bad' }, useIcon('bad'), 'broken'), muted(row.state));
  }
  if (row.state === COMPLETE) return el('span', { class: 'lv-ostate' }, el('span', { class: 'pill tone-ok' }, useIcon('ok'), 'all in place'));
  if (row.owner?.kind === 'master-run' && !row.owner.running) return el('span', { class: 'lv-ostate' }, el('span', { class: 'pill tone-idle' }, 'idle between runs'));
  const extra = row.reason === 'filing' ? row.state : row.group === 'work' && row.state === NO_SANDBOX ? NO_SANDBOX : null;
  return el('span', { class: 'lv-ostate' }, el('span', { class: 'pill tone-idle' }, 'in order'), extra ? muted(extra) : null);
}

function ownedRow(state, row) {
  const ticket = row.claim?.id ?? null;
  return el(
    'li',
    { class: 'lv-row lv-orow', 'data-ticket-id': ticket, 'data-focus': ticket ? `row:o:${ticket}` : null, tabindex: ticket ? '0' : null },
    ownerCell(state, row),
    worktreeCell(state, row),
    sandboxCell(row),
    stateCell(row),
    ticket ? chevron() : el('span'),
  );
}

function freesParts(rows) {
  const removable = rows.filter((row) => row.actions.length);
  const disk = removable.filter((row) => row.actions.includes('folder-remove') && Number.isFinite(row.folder?.bytes)).reduce((sum, row) => sum + row.folder.bytes, 0);
  const memory = removable
    .filter((row) => row.actions.some((verb) => verb === 'instance-remove' || verb === 'instance-stop' || verb === 'work-remove') && row.instance?.running > 0 && Number.isFinite(row.instance.memory))
    .reduce((sum, row) => sum + row.instance.memory, 0);
  const frees = [disk ? `${gbText(disk)} of disk` : null, memory ? `${gbText(memory)} of memory` : null].filter(Boolean);
  return frees.length ? ` · ${removable.length === 1 ? 'it frees' : 'they free'} ${frees.join(' and ')}` : '';
}

function leftoverSummary(rows) {
  const removable = rows.filter((row) => row.actions.length).length;
  if (!rows.length) return { tone: 'ok', words: 'Nothing left over.' };
  if (!removable) return { tone: 'idle', words: 'none can be removed now' };
  return { tone: 'attn', words: `${removable} can be removed now${freesParts(rows)}` };
}

function workSummary(rows) {
  const broken = rows.filter((row) => row.broken).length;
  if (broken) return { tone: 'bad', words: `${plural(broken, 'ticket')} ${broken === 1 ? 'misses part of its chain' : 'miss part of their chain'}` };
  if (!rows.length) return { tone: 'idle', words: 'no ticket in work on this machine' };
  const bare = rows.filter((row) => row.state !== COMPLETE).length;
  if (!bare) return { tone: 'ok', words: 'each has its claim, worktree and running sandbox' };
  return { tone: 'idle', words: `${plural(bare, 'ticket')} without a running sandbox` };
}

function filingSummary(rows) {
  const board = rows.find((row) => row.owner?.kind === 'board');
  const edits = board?.filing
    ? board.filing.position
      ? `the board’s edits are number ${board.filing.position} in the merge queue`
      : board.filing.landed && board.filing.ticket
        ? `the board’s edits: ${board.filing.ticket} is on ${baseName()}`
        : 'the board’s edits are not in the merge queue'
    : null;
  const unpushed = rows.reduce((sum, row) => sum + (Number(row.tree?.unpushed) || 0), 0);
  const others = rows.filter((row) => row.owner?.kind !== 'board').length;
  const words = [
    edits,
    unpushed ? `${plural(unpushed, 'commit')} not pushed` : null,
    others ? `${plural(others, 'worktree')} ${others === 1 ? 'files a ticket' : 'file tickets'}` : null,
  ].filter(Boolean);
  return { tone: 'idle', words: words.length ? words.join(' · ') : 'no ticket is being filed' };
}

function sandboxSummary(one) {
  if (!one) return 'no sandbox';
  if (one.running > 0) return Number.isFinite(one.memory) ? `its sandbox is running · uses ${gbText(one.memory)} of memory` : 'its sandbox is running';
  return one.volumes > 0 ? 'its sandbox is stopped and keeps its data' : 'its sandbox is stopped';
}

function mainSummary(rows) {
  const row = rows[0];
  if (!row) return { tone: 'idle', words: 'not read' };
  const branch = row.tree?.branch;
  return { tone: row.broken ? 'bad' : 'idle', words: [branch ? `on ${branch}` : 'on no branch', sandboxSummary(row.instance)].join(' · ') };
}

function masterRunSummary(state, rows) {
  const run = state.masterRun ?? {};
  const row = rows[0];
  const words = run.running
    ? ['runs since ', ago(run.since)]
    : ['idle', run.lastAt ? [' · last run ', ago(run.lastAt), run.lastResult ? `, ${run.lastResult}` : null] : null];
  return { tone: 'idle', words: [words, ' · ', sandboxSummary(row?.instance).replace(/ and keeps its data$/, '')] };
}

function groupSummary(state, key, rows) {
  if (key === 'leftovers') return leftoverSummary(rows);
  if (key === 'work') return workSummary(rows);
  if (key === 'filing') return filingSummary(rows);
  if (key === 'main') return mainSummary(rows);
  return masterRunSummary(state, rows);
}

const SORT_LEFTOVERS = (row) => (row.actions.length ? 0 : row.unsaved ? 1 : 2);

function workGroup(state, group, rows) {
  const kept = choice(`live:fold:${group.key}`);
  const automatic = group.key === 'leftovers' ? rows.length > 0 : rows.some((row) => row.broken);
  const open = rows.length > 0 && (kept === 'open' || (kept !== 'folded' && automatic));
  const bodyId = `live-gb-${group.key}`;
  const summary = groupSummary(state, group.key, rows);
  const ordered = group.key === 'leftovers' ? [...rows].sort((a, b) => SORT_LEFTOVERS(a) - SORT_LEFTOVERS(b)) : rows;
  const disc = el(
    'button',
    {
      type: 'button',
      class: 'lv-disc',
      'aria-expanded': String(open),
      'aria-controls': rows.length ? bodyId : null,
      disabled: rows.length ? null : true,
      'data-focus': `disc:${group.key}`,
    },
    useIcon('chev'),
    el('span', {}, group.heading),
    rows.length ? cnt(rows.length, { tone: group.key === 'leftovers' ? 'attn' : 'idle' }) : cnt('none', { kind: 'zero' }),
  );
  disc.addEventListener('click', (event) => {
    event.stopPropagation();
    const next = disc.getAttribute('aria-expanded') !== 'true';
    disc.setAttribute('aria-expanded', String(next));
    const body = document.getElementById(bodyId);
    if (body) body.hidden = !next;
    setChoice(`live:fold:${group.key}`, next ? 'open' : 'folded');
  });
  const summaryWords = el('span', {}, partsNode(summary.words));
  return el(
    'div',
    { class: 'lv-wg', 'data-group': group.key, id: `live-g-${group.key}` },
    el(
      'div',
      { class: 'lv-wh' },
      disc,
      el(
        'span',
        {
          class: `lv-wsum tone-${summary.tone}`,
          'data-refill': group.key === 'leftovers' ? 'frees' : null,
          'data-shown': group.key === 'leftovers' ? partsText(summary.words) : null,
        },
        toneIcon(summary.tone, { size: 14 }),
        summaryWords,
      ),
      el('span', { class: 'lv-wexp' }, group.explanation),
    ),
    rows.length
      ? el(
          'ul',
          { class: 'lv-ul', id: bodyId, hidden: !open, 'aria-label': group.heading },
          ordered.map((row) => (group.key === 'leftovers' ? leftoverRow(state, row) : ownedRow(state, row))),
        )
      : null,
  );
}

function sandboxNote(state) {
  const error = state.resources?.instances?.error;
  if (!error) return null;
  const line = firstLine(error);
  const words = /\.sock\b|daemon|ENOENT|ECONNREFUSED/i.test(line)
    ? 'the sandbox service did not answer'
    : line.replace(/(?:\/[^\s/:]+){2,}\/?/g, 'a folder').replace(/docker|compose|containers?|volumes?/gi, 'sandbox');
  return el(
    'div',
    { class: 'lv-areanote tone-attn' },
    useIcon('attn'),
    el('span', {}, 'The sandboxes could not be read; the board tries again in 15 s.'),
    detailsLine('live:details:sandboxes', 'Details', el('p', {}, words)),
  );
}

function inboxRow(row) {
  const flags = [
    row.unread ? el('span', { class: 'pill tone-attn', title: row.why }, useIcon('attn'), 'no lane reads it') : null,
    row.stale ? el('span', { class: 'pill tone-attn', title: `Its oldest line is ${STALE_WORDS}` }, useIcon('attn'), STALE_WORDS) : null,
  ].filter(Boolean);
  const node = el(
    'details',
    { class: `lv-row lv-irow${row.unread || row.stale ? ' lv-iattn' : ''}`, 'data-inbox': row.name, open: choice(`live:inbox:${row.name}`) === true },
    el(
      'summary',
      { 'data-focus': `row:i:${row.name}` },
      el('b', { class: 'lv-iname' }, row.name),
      el('span', { class: 'lv-iwhy' }, sentence(row.why)),
      el('span', { class: 'lv-icount' }, plural(row.lines, 'line')),
      el('span', { class: 'lv-idates muted' }, inboxDates(row)),
      flags.length ? el('span', { class: 'lv-flags' }, flags) : null,
    ),
    el('pre', { class: 'lv-itext' }, row.text || '(empty)'),
  );
  node.addEventListener('toggle', () => setChoice(`live:inbox:${row.name}`, node.open));
  return node;
}

function inboxGroup(state, rows) {
  const kept = choice(`live:fold:${INBOX_GROUP.key}`);
  const summary = inboxSummary(rows);
  const open = rows.length > 0 && (kept === 'open' || (kept !== 'folded' && summary.tone === 'attn'));
  const bodyId = `live-gb-${INBOX_GROUP.key}`;
  const disc = el(
    'button',
    { type: 'button', class: 'lv-disc', 'aria-expanded': String(open), 'aria-controls': rows.length ? bodyId : null, disabled: rows.length ? null : true, 'data-focus': `disc:${INBOX_GROUP.key}` },
    useIcon('chev'),
    el('span', {}, INBOX_GROUP.heading),
    rows.length ? cnt(rows.length, { tone: summary.tone === 'attn' ? 'attn' : 'idle' }) : cnt('none', { kind: 'zero' }),
  );
  disc.addEventListener('click', (event) => {
    event.stopPropagation();
    const next = disc.getAttribute('aria-expanded') !== 'true';
    disc.setAttribute('aria-expanded', String(next));
    const body = document.getElementById(bodyId);
    if (body) body.hidden = !next;
    setChoice(`live:fold:${INBOX_GROUP.key}`, next ? 'open' : 'folded');
  });
  return el(
    'div',
    { class: 'lv-wg', 'data-group': INBOX_GROUP.key, id: `live-g-${INBOX_GROUP.key}` },
    el(
      'div',
      { class: 'lv-wh' },
      disc,
      el('span', { class: `lv-wsum tone-${summary.tone}` }, toneIcon(summary.tone, { size: 14 }), el('span', {}, summary.words)),
      el('span', { class: 'lv-wexp' }, INBOX_GROUP.explanation),
      rows.length ? el('span', { class: 'lv-iact' }, verbButton(state, 'inbox-sweep', {}), ...slotsOf([{ verb: 'inbox-sweep', target: {} }])) : null,
    ),
    rows.length ? el('div', { class: 'lv-ul', id: bodyId, hidden: !open, role: 'list', 'aria-label': INBOX_GROUP.heading }, rows.map(inboxRow)) : null,
  );
}

function workBody(state, now) {
  const rows = workRows(state, now);
  if (!rows) return null;
  const inboxes = inboxRows(state);
  return [
    sandboxNote(state),
    WORK_GROUPS.map((group) => workGroup(state, group, rows.filter((row) => row.group === group.key))),
    inboxes ? inboxGroup(state, inboxes) : null,
  ];
}

function claimRow(state, row) {
  const stale = String(row.state ?? '').startsWith('stale');
  const gone = stale && /branch is gone/.test(String(row.state));
  return el(
    'li',
    { class: 'lv-row lv-mrow', 'data-ticket-id': row.id, 'data-focus': `row:m:${row.id}`, tabindex: '0' },
    el(
      'span',
      { class: 'lv-mlane', title: `${row.person} · ${row.machine}/${row.lane}` },
      el('b', {}, row.person),
      el('span', { class: 'muted' }, `${row.machine} · ${row.lane}`),
    ),
    subject(state, row.id, { title: row.title }),
    el(
      'span',
      { class: 'lv-mstate' },
      claimPill({ state: row.state, status: row.status }),
      row.place ? muted(`number ${row.place} in the merge queue`) : null,
      row.heldText ? muted(row.heldText) : null,
      row.pr ? muted(/^\d+$/.test(row.pr) ? `pull request #${row.pr}` : `pull request ${row.pr}`) : null,
      row.mine ? el('span', { class: 'pill tone-idle' }, 'this machine') : null,
      row.mine ? jumpButton({ target: `t:${row.id}`, cls: 'btn lk', focus: `jump:lane:${row.id}`, title: 'Show its lane under Lanes and sessions' }, 'Lane ', useIcon('arrow', { size: 14 })) : null,
      gone
        ? jumpButton({ target: `w:claim-${slug(row.id)}`, cls: 'btn lk', focus: `repair:claim:${row.id}` }, 'Repair under Warnings ', useIcon('down', { size: 14 }))
        : null,
    ),
    el('span', { class: 'lv-since' }, el('span', { class: 'lv-lab' }, 'claimed'), row.since ? ago(row.since) : '–'),
    chevron(),
  );
}

function claimPill(claim) {
  const word = String(claim.state ?? '');
  if (word.startsWith('stale')) {
    return el('span', { class: 'pill tone-attn' }, useIcon('attn'), /branch is gone/.test(word) ? `${claim.status} · stale: its branch is gone` : `${claim.status} · stale`);
  }
  return el('span', { class: 'pill tone-idle', title: `The claim's status is ${claim.status}` }, claim.status || 'claimed');
}

function othersBody(state) {
  const who = state.coordination?.who;
  if (!who?.rows.length) return null;
  return who.people.map((person, index) => [
    el('div', { class: 'lv-mh', id: `live-who-${index}` }, el('b', {}, person.head)),
    person.machines.map((group) => [
      el(
        'div',
        { class: 'lv-mh lv-mh2' },
        el('span', { class: 'muted' }, group.machine),
        group.mine ? cnt('this machine', { tone: 'idle' }) : null,
        cnt(plural(group.count, 'claim'), { tone: 'idle' }),
      ),
      el('ul', { class: 'lv-ul', 'aria-label': `${person.head} on ${group.machine}` }, group.rows.map((row) => claimRow(state, row))),
    ]),
  ]);
}

let view = null;

function viewOfLive() {
  if (view) return view;
  const top = el('div', { class: 'lv-top' });
  const scroller = el('div', { class: 'scroller lv-scroll' });
  const root = el('div', { class: 'live' }, top, scroller);
  root.addEventListener('click', onPanelClick);
  view = { root, top, scroller };
  return view;
}

export function render(state) {
  const now = Date.now();
  const all = answers(state, now);
  const [lanes, queue, warned, work, others] = AREAS;
  const { root, top, scroller } = viewOfLive();
  top.replaceChildren(headCard(state, all, now));
  scroller.replaceChildren(
    area(state, lanes, all.lanes, lanesBody(state, now), { facts: all.lanes.tone === 'unknown' ? null : lanesFacts(all.lanes.facts) }),
    area(state, queue, all.queue, queueBody(state, now)),
    area(state, warned, all.warnings, warningsBody(state, now)),
    area(state, work, all.work, workBody(state, now), {
      facts: all.work.tone === 'unknown' ? null : refillSpan('work-facts', joined(all.work.facts ?? [])),
    }),
    area(state, others, all.others, othersBody(state)),
  );
  return root;
}

const REFILLS = {
  'lanes-short': (state, read) => {
    const short = (read().lanes.facts ?? []).find(isShortFact);
    return short ? [' · ', short] : [];
  },
  'work-facts': (state, read) => joined(read().work.facts ?? []),
};

function refillMemory(node, state, project) {
  const one = (state.resources?.instances?.list ?? []).find((entry) => entry.project === project);
  const words = gbText(one?.memory);
  if (!one || !Number.isFinite(one.memory) || node.dataset.shown === words) return;
  node.dataset.shown = words;
  node.textContent = words;
}

function refillFrees(node, state) {
  const summary = leftoverSummary((workRows(state) ?? []).filter((row) => row.group === 'leftovers'));
  const words = partsText(summary.words);
  if (node.dataset.shown === words) return;
  node.dataset.shown = words;
  node.className = `lv-wsum tone-${summary.tone}`;
  node.replaceChildren(toneIcon(summary.tone, { size: 14 }), el('span', {}, partsNode(summary.words)));
}

function refill(node, state, read) {
  const name = node.dataset.refill;
  if (name.startsWith('mem:')) return refillMemory(node, state, name.slice(4));
  if (name === 'frees') return refillFrees(node, state);
  const parts = REFILLS[name]?.(state, read);
  if (!parts) return;
  const words = partsText(parts);
  if (node.dataset.shown === words) return;
  node.dataset.shown = words;
  node.replaceChildren(...[partsNode(parts)].flat(Infinity).filter((one) => one !== null && one !== undefined));
}

document.addEventListener('board:state', (event) => {
  const state = event.detail?.state;
  const panel = document.getElementById('panel-live');
  if (!state || !panel) return;
  let all = null;
  const read = () => (all ??= answers(state));
  for (const node of panel.querySelectorAll('[data-refill]')) refill(node, state, read);
});


function syncRecords() {
  const panel = document.getElementById('panel-live');
  if (!panel) return;
  const open = openEntries().map((entry) => ({ label: entry.label, keys: [entry.origin?.key].flat().filter(Boolean) }));
  for (const row of panel.querySelectorAll('li.lv-row')) {
    const buttons = [...row.querySelectorAll('button.verb[data-key]')];
    if (buttons.length < 2 && !row.querySelector('[data-rec-off]')) continue;
    const hold = recordHold(buttons.map((button) => ({ key: button.dataset.key })), open);
    for (const button of buttons) {
      if (hold?.off.includes(button.dataset.key)) {
        if (button.dataset.recOff !== '1') {
          button.dataset.recOff = '1';
          button.dataset.recWas = button.getAttribute('aria-disabled') ?? '';
          button.dataset.recTitle = button.title ?? '';
        }
        button.setAttribute('aria-disabled', 'true');
        button.title = hold.why;
      } else if (button.dataset.recOff === '1') {
        if (button.dataset.recWas) button.setAttribute('aria-disabled', button.dataset.recWas);
        else button.removeAttribute('aria-disabled');
        button.title = button.dataset.recTitle;
        delete button.dataset.recOff;
        delete button.dataset.recWas;
        delete button.dataset.recTitle;
      }
    }
    const why = row.querySelector('.lv-why');
    if (!why) continue;
    if (hold?.off.length) {
      if (why.dataset.recText === undefined) why.dataset.recText = why.textContent;
      if (why.textContent !== hold.why) why.textContent = hold.why;
    } else if (why.dataset.recText !== undefined) {
      why.textContent = why.dataset.recText;
      delete why.dataset.recText;
    }
  }
}

document.addEventListener(
  'click',
  (event) => {
    const off = event.target instanceof Element ? event.target.closest('button.verb[data-rec-off="1"]') : null;
    if (!off) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  true,
);
document.addEventListener('board:commands', syncRecords);
document.addEventListener('board:rendered', syncRecords);
