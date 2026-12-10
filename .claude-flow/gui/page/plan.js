// managed by the flow -- an update replaces this file
import { nextStep, sectionWalks } from './actions.js';
import { hcsSlot, originSlot } from './commands.js';
import { SORTS, blockSortOf, hideFinishedOf, sortBy, sortOf, toggleSection, viewOf } from './filter.js';
import { planChips, planFoldLine } from './heads.mjs';
import { lineRead } from './line-state.mjs';
import { loadCell } from './load.js';
import { newSectionButton, planMoves, planViewOf, sectionGrip, ticketGrip } from './moves.js';
import { realSections } from './moves.mjs';
import {
  FINISHED,
  LEGEND_ORDER,
  OTHER_MACHINE,
  PHRASE_ORDER,
  backlogRows,
  blockPercent,
  countOf,
  decisions,
  finishedCount,
  hiddenBlocks,
  laneOfTicket,
  laneWords,
  leadingFinished,
  noPoolOpen,
  planSummary,
  sectionKind,
  sectionStatuses,
  statusOf,
} from './plan-view.mjs';
import { orderBlocks, sortRows, timeOf } from './plan-sort.mjs';
import { noPoolOf, poolCell } from './pools.mjs';
import { poolPanel } from './pools.js';
import { columnSwitch, showColumn, splitHandle } from './split.js';
import { RELEASE_SEPARATOR } from './row-picks.mjs';
import { NOT_IN_WORK, workOf } from './workstate.mjs';
import {
  loadKey,
  NO_MILESTONE,
  NO_RELEASE,
  NO_SCOPE,
  NO_VERSION,
  TONES,
  areaHead,
  choice,
  claimChip,
  cnt,
  domId,
  editMark,
  el,
  flash,
  onJump,
  phaseBar,
  remember,
  seg,
  segs,
  setChoice,
  spanText,
  stackedBar,
  stampText,
  statusMeaning,
  statusPill,
  statusWord,
  stored,
  text,
  useIcon,
} from './shared.js';

export { statusOf };

export const id = 'plan';
export const label = () => 'Plan';

const EXPLAIN = 'Every block and its tickets, in the order lanes take them; drag to reorder, click a ticket to open it.';
const BACKLOG_EXPLAIN = 'Tickets in no block, which no lane takes; drop a ticket here to take it out of its block.';
const FOLD_HINT = 'they stand first; below, the open ones in the order lanes take them';
const SORTED_GRIP = 'Drag works in plan order only; the Actions menu still moves it.';
const SORTED_BLOCK_GRIP = 'Blocks drag in plan order only; the Actions menu still moves it.';
const FLAT_GRIP = 'One list moves no ticket in the plan; drag it onto a pool, or use its Actions menu.';

const fmt = (n) => Number(n).toLocaleString('en');
const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

const COUNT_WORDS = {
  pending: () => 'not landed',
  todo: () => 'to do',
  reopened: () => 'reopened',
  'needs-input': (n) => (n === 1 ? 'needs input' : 'need input'),
  wip: () => 'in work',
  uat: () => 'at UAT',
  done: () => 'done',
  deferred: () => 'deferred',
  dropped: () => 'dropped',
};
const countWord = (status, n) => (COUNT_WORDS[status] ? COUNT_WORDS[status](n) : String(status));

const SHOW_ONLY = {
  pending: 'Show only tickets not landed.',
  todo: 'Show only tickets to do.',
  reopened: 'Show only reopened tickets.',
  'needs-input': 'Show only tickets that need input.',
  wip: 'Show only tickets in work.',
  uat: 'Show only tickets at UAT.',
  done: 'Show only done tickets.',
  deferred: 'Show only deferred tickets.',
  dropped: 'Show only dropped tickets.',
};

const quick = (key) => document.dispatchEvent(new CustomEvent('board:quick', { detail: { key } }));

const digits = (n) => ({ '--nd': fmt(n).length });

function phrase(status, n) {
  return el('span', { class: `ph st-${status} c-${status}`, style: digits(n) }, el('span', { class: 'dot', 'aria-hidden': 'true' }), `${fmt(n)} ${countWord(status, n)}`);
}

function phrases(parts) {
  const out = [];
  for (const part of parts.filter(Boolean)) {
    if (out.length) out.push(el('span', { class: 'sep', 'aria-hidden': 'true' }, '·'));
    out.push(part);
  }
  return out;
}

function workAnswer(summary) {
  const { wip, wipCount } = summary;
  if (!wipCount) return 'Nothing in work now.';
  const link = (one, words) =>
    el('button', { type: 'button', class: 'btn lk jl', dataset: { jump: `section:${one.id}`, focus: `jl:${one.id}` } }, words);
  if (wip.length === 1) {
    const [one] = wip;
    return link(one, `${fmt(one.n)} in work now, ${one.n === 1 ? 'in' : 'all in'} ${one.id} ↓`);
  }
  const shown = wip.slice(0, 3);
  const rest = wip.length - shown.length;
  const parts = [`${fmt(wipCount)} in work now: `];
  shown.forEach((one, index) => {
    if (index) parts.push(', ');
    parts.push(link(one, `${one.id} (${fmt(one.n)})`));
  });
  if (rest) parts.push(` and ${fmt(rest)} more`);
  return parts;
}

function legend(summary) {
  const chips = LEGEND_ORDER.filter((status) => summary.counts[status]).map((status) => {
    const n = summary.counts[status];
    return seg({
      n,
      word: countWord(status, n),
      st: status,
      pressed: false,
      title: `${SHOW_ONLY[status]} ${statusWord(status)}: ${statusMeaning(status)}`,
      focus: `quick:status:${status}`,
      dataset: { quick: `status:${status}` },
      onclick: () => quick(`status:${status}`),
    });
  });
  if (summary.dropped) {
    chips.push(
      seg({
        n: summary.dropped,
        word: 'dropped, not counted',
        st: 'dropped',
        hollow: true,
        pressed: false,
        cls: 'uncounted',
        title: `${SHOW_ONLY.dropped} dropped: ${statusMeaning('dropped')}`,
        focus: 'quick:status:dropped',
        dataset: { quick: 'status:dropped' },
        onclick: () => quick('status:dropped'),
      }),
    );
  }
  return segs([el('span', { class: 'pl-cap', 'aria-hidden': 'true' }, 'In blocks:'), chips], {
    cls: 'pl-legend',
    label: 'Key of the bar: the tickets in the plan’s blocks; each one shows only tickets with that status',
  });
}

function decideItem({ cls, icon, n, words, why, go, focus, ...rest }) {
  return el(
    'li',
    {},
    el(
      'button',
      { type: 'button', class: `dl ${cls}`, dataset: { focus, ...(rest.dataset ?? {}) }, 'aria-label': rest.label ?? null, 'aria-pressed': rest.pressed ?? null, onclick: rest.onclick ?? null },
      useIcon(icon),
      el('span', { class: 'dl-t' }, el('b', {}, fmt(n)), ` ${words} `, el('span', { class: 'why' }, why)),
      el('span', { class: 'go' }, go),
    ),
  );
}

function decisionGroup(state) {
  const { needsInput, uat, noPool } = decisions(state);
  const items = [];
  if (needsInput.n) {
    items.push(
      decideItem({
        cls: 'd-ni',
        icon: 'help',
        n: needsInput.n,
        words: needsInput.n === 1 ? 'needs input' : 'need input',
        why: `— stopped on a question${needsInput.backlog ? ` (${fmt(needsInput.backlog)} in the backlog)` : ''}`,
        go: 'Needs input tab',
        focus: 'decide:needs-input',
        dataset: { jump: 'tab:needs-input' },
        label: `Open the Needs input tab: ${plural(needsInput.n, 'ticket')} ${needsInput.n === 1 ? 'needs' : 'need'} input`,
      }),
    );
  }
  if (uat.n) {
    items.push(
      decideItem({
        cls: 'd-uat',
        icon: 'uat',
        n: uat.n,
        words: 'at UAT',
        why: `— ${uat.n === 1 ? 'landed, waits for its acceptance walk' : 'landed, wait for their acceptance walk'}${uat.outside ? ` (${fmt(uat.outside)} in no block)` : ''}`,
        go: 'UAT list',
        focus: 'decide:uat',
        dataset: { jump: 'tab:uat' },
        label: `Open the UAT list: ${plural(uat.n, 'ticket')} at UAT`,
      }),
    );
  }
  if (noPool.tickets) {
    const one = noPool.tickets === 1;
    items.push(
      decideItem({
        cls: 'd-np',
        icon: 'attn',
        n: noPool.tickets,
        words: `${one ? 'ticket' : 'tickets'} in no pool`,
        why: `— no lane takes ${one ? 'it' : 'them'}`,
        go: 'Show them',
        focus: 'decide:no-pool',
        pressed: 'false',
        dataset: { quick: 'no-pool' },
        onclick: () => quick('no-pool'),
      }),
    );
  }
  if (!items.length) {
    return el(
      'div',
      { class: 'pl-decide none', role: 'group', 'aria-label': 'Waits for a decision' },
      el('p', { class: 'dn-h' }, useIcon('ok'), 'Nothing waits for a decision.'),
      el('p', { class: 'dn-w' }, 'No question to answer, nothing at UAT, every open ticket in a pool.'),
    );
  }
  return el(
    'div',
    { class: 'pl-decide', role: 'group', 'aria-label': 'Waits for a decision' },
    el('p', { class: 'dc-h' }, 'Waits for a decision'),
    el('ul', {}, items),
  );
}

const KIND_WORDS = [
  ['open', 'with work to build'],
  ['empty', 'empty'],
  ['built', 'with nothing left to build'],
  ['done', 'all done'],
];

function kindsLine(state, summary) {
  const kinds = KIND_WORDS.filter(([kind]) => summary.kinds[kind]).map(([kind, words]) => `${fmt(summary.kinds[kind])} ${words}`);
  const backlog = backlogRows(state).length;
  return [
    el('span', { class: 'pl-sum' }, el('b', {}, `${plural(summary.sections, 'block')}:`), ` ${kinds.join(' · ')}`),
    el('span', { class: 'pl-count', role: 'status', hidden: true }),
    el(
      'button',
      { type: 'button', class: 'btn lk pl-backlog', dataset: { jump: 'backlog', focus: 'kinds:backlog' } },
      useIcon('down'),
      `Backlog: ${plural(backlog, 'ticket')}`,
    ),
  ];
}

const PLAN_FOLD_KEY = 'board-plan-fold';
let planOpen = null;

function planFoldAtLoad() {
  if (planOpen === null) {
    const kept = stored(PLAN_FOLD_KEY);
    planOpen = kept ? kept !== 'folded' : typeof matchMedia !== 'function' || matchMedia('(min-height: 860px)').matches;
  }
  return planOpen;
}

function foldedChip(chip) {
  return el(
    'button',
    {
      type: 'button',
      class: `seg ah-chip tone-${chip.tone}`,
      'aria-label': chip.label,
      title: chip.label,
      dataset: chip.jump ? { focus: `chip:${chip.key}`, jump: chip.jump } : { focus: `chip:${chip.key}` },
      onclick: chip.quick ? () => quick(chip.quick) : null,
    },
    useIcon(chip.icon, { size: 14 }),
    el('span', { class: 'n' }, fmt(chip.n)),
    el('span', { class: 'w' }, chip.words),
  );
}

function foldedLine(state) {
  const line = planFoldLine(state);
  if (!line) return el('span', { class: 'ah-sum' }, 'The plan is not read yet.');
  return [
    el('span', { class: 'ah-sum tone-ok', title: `${line.pct} % done · ${line.work}` }, useIcon('ok', { size: 14 }), el('b', {}, `${line.pct} %`), ` done · ${line.work}`),
    el('div', { class: 'ah-chips' }, planChips(state).map(foldedChip)),
  ];
}

function planHead(state) {
  const read = Array.isArray(state?.plan);
  const summary = read ? planSummary(state) : null;
  const statuses = read ? state.plan.flatMap((section) => sectionStatuses(state, section)) : [];
  const bar = stackedBar(statuses, { name: 'Plan', kind: 'plan' });
  bar.classList.add('big');
  const head = areaHead({
    level: 1,
    name: 'Plan',
    question: 'What is planned, and how far is it?',
    tools: newSectionButton(),
    tone: read ? 'ok' : 'unknown',
    answer: read
      ? el(
          'span',
          {},
          el('span', { class: 'ah-big' }, `${summary.pct} %`),
          ` done — ${fmt(summary.done)} of the ${fmt(summary.counted)} tickets in the plan’s blocks are accepted. `,
          workAnswer(summary),
        )
      : 'The plan is not read yet.',
    more: el('div', { class: 'ah-more pl-more' }, bar, read ? legend(summary) : null, read ? decisionGroup(state) : null),
    facts: read ? kindsLine(state, summary) : null,
    explain: EXPLAIN,
    headingId: 'plan-q',
    cls: 'plan-head',
    folded: foldedLine(state),
    fold: {
      head: true,
      open: planFoldAtLoad(),
      labels: ['Fold the plan’s summary into one line', 'Unfold the plan’s summary'],
      focus: 'fold-plan',
      onToggle: (open) => {
        planOpen = open;
        remember(PLAN_FOLD_KEY, open ? 'open' : 'folded');
      },
    },
  });
  head.querySelector(':scope > .ah-facts')?.classList.add('pl-kinds');
  return head;
}

const planOrder = (sort) => sort.key === 'standard';

const HEAD_CELLS = [
  { sort: 'id', head: 'ID' },
  { sort: 'title', head: 'Title' },
  { sort: 'status', head: 'Status' },
  { sort: 'prio', head: 'Prio', title: 'Priority' },
  { sort: 'effort', head: 'Size' },
  { sort: 'statusdate', head: 'Since', title: 'Since the ticket reached its status' },
];

function columnHead(scope, sort) {
  const cells = HEAD_CELLS.map((cell) => {
    const one = SORTS.find((entry) => entry.key === cell.sort);
    const on = sort.key === cell.sort;
    const next = on ? (sort.dir === 'ascending' ? 'descending' : 'ascending') : (one?.first ?? 'ascending');
    return el(
      'span',
      { class: 'th', role: 'columnheader', 'aria-sort': on ? sort.dir : null },
      el(
        'button',
        {
          type: 'button',
          class: `th-sort${on ? ' on' : ''}`,
          dataset: { sort: cell.sort, scope },
          title: `${cell.title ?? cell.head}: sort by ${String(one?.name ?? cell.head).toLowerCase()}, ${next}`,
          onclick: () => sortBy(cell.sort, { scope }),
        },
        el('span', { class: 'th-name' }, cell.head),
        el('span', { class: 'th-dir', 'aria-hidden': 'true' }, on ? (sort.dir === 'ascending' ? '▲' : '▼') : ''),
      ),
    );
  });
  return el(
    'li',
    { class: 'thead no-ticket' },
    el(
      'span',
      { class: 'th-table', role: 'table', 'aria-label': `Columns of ${scope}` },
      el(
        'span',
        { class: 'th-row', role: 'row' },
        el('span', { class: 'th-gap', 'aria-hidden': 'true' }),
        cells,
        el('span', { class: 'th th-plain', role: 'columnheader' }, 'Pool'),
        el('span', { class: 'th th-plain', role: 'columnheader' }, 'Next'),
        el('span', { class: 'th sr', role: 'columnheader' }, 'Actions'),
      ),
    ),
  );
}

function releaseWords(ticket) {
  const names = ticket?.releasedIn ?? [];
  return names.length ? `came in with ${names.join(', ')}` : null;
}

function finishedWords(ticket) {
  if (!ticket?.finishedAt) return null;
  return `${ticket.status === 'dropped' ? 'dropped' : 'reached UAT'} ${stampText(ticket.finishedAt)}`;
}

function sinceCell(ticket) {
  const iso = ticket?.statusdate;
  const at = iso ? Date.parse(iso) : NaN;
  const title = [
    iso ? `Status since ${stampText(iso)}` : null,
    ticket?.created ? `created ${stampText(ticket.created)}` : null,
    ticket?.touched ? `last change ${stampText(ticket.touched)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return el(
    'span',
    { class: 'since', title: title || null },
    el('span', { class: 'since-w' }, 'since '),
    Number.isNaN(at) ? '–' : el('time', { datetime: iso, 'data-span': iso }, spanText((Date.now() - at) / 1000)),
  );
}

function lanePill(key) {
  const words = laneWords(key);
  const mark = String(words.icon ?? '').startsWith('i-')
    ? useIcon(words.icon, { size: 14 })
    : el('span', { class: words.icon === 'hollow' ? 'dot hollow' : 'dot', 'aria-hidden': 'true' });
  const meaning = words.meaning ? `${words.meaning.charAt(0).toUpperCase()}${words.meaning.slice(1)}` : null;
  return el('span', { class: `pill lane ${words.class}`, title: meaning }, mark, words.word);
}

function laneLine(state, rowId, work) {
  const holder = laneOfTicket(state, rowId);
  const pill = lineRead(state, rowId)?.refused ? null : lanePill(holder.key ?? 'idle');
  return { holder, node: el('span', { class: 'work' }, el('b', {}, work?.label ?? holder.id ?? '–'), pill) };
}

function statusCell(state, row, status) {
  const line = lineRead(state, row.id);
  if (!line?.refused) return statusPill(status ?? 'unknown');
  const tone = TONES[line.tone] ?? TONES.attn;
  return el('span', { class: `pill ${tone.class}`, title: line.words }, useIcon(tone.icon, { size: 14 }), 'take refused');
}

function lineTwo(state, row, status, work) {
  const ticket = state.tickets?.[row.id];
  const progress = state.progress?.[row.id];
  if (progress && work?.state !== OTHER_MACHINE) {
    return el('div', { class: 'tline2 run' }, laneLine(state, row.id, work).node, phaseBar(progress, state.phases), loadCell(state, 'ticket', row.id, 'tload'));
  }
  if (work && work.state !== OTHER_MACHINE) {
    const { holder, node } = laneLine(state, row.id, work);
    const runs = holder.lane?.session?.paneAlive === true && holder.lane.session.ticket === row.id;
    return el(
      'div',
      { class: 'tline2 held' },
      node,
      runs ? null : el('span', { class: 'held-w' }, 'it still holds the claim while no session runs; Live says why'),
    );
  }
  const note = ticket?.statusnote;
  if (note && status === 'deferred') {
    return el(
      'div',
      { class: 'tline2 note', title: note },
      el('b', {}, 'Deferred:'),
      ' ',
      el('span', { class: 'nt' }, note),
    );
  }
  return null;
}

function actsButton(rowId) {
  return el(
    'span',
    { class: 'tact' },
    el(
      'button',
      {
        type: 'button',
        class: 'acts icon',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': `Actions of ${rowId}`,
        dataset: { focus: `acts:${rowId}`, key: `menu:ticket:${rowId}` },
      },
      useIcon('more'),
    ),
  );
}

function versionChip(ticket) {
  const version = ticket?.targetVersion;
  if (!version) return null;
  return el('span', { class: 'vchip', title: `Version ${version} (target_version)` }, version);
}

function milestoneChip(ticket) {
  const milestone = ticket?.milestone;
  if (!milestone) return null;
  return el('span', { class: 'mchip', title: `Milestone ${milestone} (milestone)` }, milestone);
}

function sectionChip(chip) {
  if (!chip) return null;
  if (!chip.section) return el('span', { class: 'schip unplaced', title: 'Backlog: in no block' }, 'Backlog');
  return el('span', { class: 'schip', title: [chip.section.id, chip.section.title].filter(Boolean).join(' · ') }, chip.section.id);
}

export function ticketRow(state, row, { section = null, movable = false, off = null, chip = null, fold = null } = {}) {
  const ghost = Boolean(row.ghost);
  const ticket = state.tickets?.[row.id];
  const status = statusOf(state, row);
  const work = workOf(state, row.id);
  const pool = poolCell(state, row.id);
  const titleTip = [ticket?.title, releaseWords(ticket), finishedWords(ticket)].filter(Boolean).join('\n');
  return el(
    'li',
    {
      class: ghost ? 'ticket ghost' : 'ticket',
      hidden: fold === 'hidden',
      dataset: {
        ticketId: row.id,
        ...(section ? { inSection: section } : {}),
        status: status ?? 'unknown',
        type: ticket?.type ?? 'unknown',
        scope: ticket?.scope?.length ? ticket.scope.join(' ') : NO_SCOPE,
        version: ticket?.targetVersion ?? NO_VERSION,
        milestone: ticket?.milestone ?? NO_MILESTONE,
        release: ticket?.releasedIn?.length ? ticket.releasedIn.join(RELEASE_SEPARATOR) : NO_RELEASE,
        workState: work?.state ?? NOT_IN_WORK,
        workMachine: work?.machine ?? '',
        ...(pool.warn ? { noPool: 'true' } : {}),
        focus: `row:${row.id}`,
        ...(chip?.section ? { sectionFind: `${chip.section.id} ${chip.section.title ?? ''}`.toLowerCase() } : {}),
        ...(fold ? { folded: 'true' } : {}),
      },
    },
    movable ? ticketGrip(state, row.id, { section, off }) : el('span', { class: 'grip-gap', 'aria-hidden': 'true' }),
    el(
      'span',
      { class: 'tidc' },
      el('span', { class: 'tid' }, row.id),
      ticket?.type === 'bug' ? el('span', { class: 'bug' }, 'bug') : null,
      editMark(state, row.id),
    ),
    el('span', { class: 'tt' }, sectionChip(chip), claimChip(state, row.id), versionChip(ticket), milestoneChip(ticket), el('span', { class: 'ttitle', title: titleTip || null }, text(ticket?.title))),
    el('span', { class: 'tstatus' }, statusCell(state, row, status)),
    el(
      'span',
      { class: 'meta' },
      el('span', { class: 'prio' }, text(ticket?.prio)),
      el('span', { class: 'size' }, el('span', { class: 'size-w' }, 'size '), text(ticket?.effort)),
      sinceCell(ticket),
    ),
    el('span', { class: pool.warn ? 'tpool tn-warn' : 'tpool', title: pool.title || null }, pool.text),
    el('span', { class: 'tnext vbar', role: 'group', 'aria-label': `Next step of ${row.id}` }, nextStep(state, row.id, { where: 'ticket' })),
    actsButton(row.id),
    lineTwo(state, row, status, work),
    originSlot(`ticket:${row.id}`),
  );
}

const wasLine = (id) => el('li', { class: 'was', dataset: { was: id } }, `${id} was here: it leaves once the plan is written.`);

function hasRunningTicket(state, section) {
  const running = new Set(Object.keys(state.progress ?? {}));
  for (const lane of state.lanes ?? []) if (lane.session?.ticket) running.add(lane.session.ticket);
  return (section.tickets ?? []).some((row) => running.has(row.id));
}

function foldLine(key, statuses, { held = 0, label, hint = FOLD_HINT, open }) {
  const counts = countOf(statuses);
  const button = el(
    'button',
    { type: 'button', 'aria-expanded': String(open), dataset: { focus: `fold:${key}` } },
    useIcon('chev', { cls: 'caret' }),
    el('b', {}, label),
  );
  const line = el(
    'li',
    { class: 'no-ticket fin-fold' },
    button,
    el('span', { class: 'fin-sum' }, phrases(['uat', 'done', 'dropped'].filter((status) => counts[status]).map((status) => phrase(status, counts[status])))),
    el('span', { class: 'fin-hint' }, held ? `${fmt(held)} of them shown below: a lane still holds them` : hint),
  );
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const next = button.getAttribute('aria-expanded') !== 'true';
    setChoice(key, next);
    button.setAttribute('aria-expanded', String(next));
    for (const row of line.parentElement?.querySelectorAll(':scope > li[data-folded]') ?? []) row.hidden = !next;
  });
  return line;
}

function loadKeyLine(state) {
  return el('li', { class: 'no-ticket pl-key' }, el('b', {}, 'load'), loadKey(state).slice('load'.length));
}

function sectionRows(state, section, sort) {
  const all = section.tickets ?? [];
  if (!all.length) return [];
  const rows = all.filter((row) => !row.was);
  const ordered = planOrder(sort);
  const lead = ordered ? leadingFinished(state, { ...section, tickets: rows }) : { rows: [], held: [] };
  const fold = lead.rows.length > 0 && lead.rows.length < rows.length;
  const key = `plan:${section.id}:finished`;
  const open = Boolean(choice(key));
  const inFold = new Set(fold ? lead.rows : []);
  const held = new Set(lead.held);
  const shown = ordered ? all : sortRows(state, rows, sort);
  const off = ordered ? null : SORTED_GRIP;
  const items = [columnHead(section.id, sort)];
  if (fold) {
    items.push(
      foldLine(key, lead.rows.map((one) => statusOf(state, { id: one })), {
        held: lead.held.length,
        label: plural(lead.rows.length, 'finished ticket'),
        open,
      }),
    );
  }
  for (const row of shown) {
    if (row.was) {
      items.push(wasLine(row.id));
      continue;
    }
    const fold = inFold.has(row.id) && !held.has(row.id) ? (open ? 'shown' : 'hidden') : null;
    items.push(ticketRow(state, row, { section: section.id, movable: true, off, fold }));
  }
  if (rows.some((row) => state.progress?.[row.id])) items.push(loadKeyLine(state));
  return items;
}

function inWorkFlag(state, section, statuses) {
  const here = [];
  section.tickets.forEach((row, at) => {
    if (statuses[at] !== 'wip') return;
    if (workOf(state, row.id)?.state === OTHER_MACHINE) return;
    const lane = String(state.progress?.[row.id]?.lane ?? laneOfTicket(state, row.id).id ?? '').split('/').pop();
    here.push(lane || null);
  });
  if (!here.length) return { flag: null, here: 0 };
  const lanes = [...new Set(here.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const words = `${fmt(here.length)} in work`;
  return {
    here: here.length,
    flag: el(
      'span',
      { class: 'pill tone-run wflag', title: `${fmt(here.length)} of its tickets in work on this machine${lanes.length ? `: ${lanes.join(', ')}` : ''}` },
      el('span', { class: 'dot', 'aria-hidden': 'true' }),
      words,
      lanes.length ? el('span', { class: 'lanes' }, ` · ${lanes.join(', ')}`) : null,
    ),
  };
}

function sectionAnswer(statuses, here) {
  const counts = countOf(statuses);
  const elsewhere = (counts.wip ?? 0) - here;
  const counted = statuses.length - (counts.dropped ?? 0);
  const parts = PHRASE_ORDER.map((status) => {
    if (status === 'elsewhere') return elsewhere > 0 ? el('span', { class: 'ph st-wip c-elsewhere', style: digits(elsewhere) }, el('span', { class: 'dot', 'aria-hidden': 'true' }), `${fmt(elsewhere)} in work on another machine`) : null;
    return counts[status] ? phrase(status, counts[status]) : null;
  });
  parts.push(el('span', { class: 'ph strong c-done' }, `${fmt(counts.done ?? 0)} of ${fmt(counted)} done`));
  return el('span', { class: 'sanswer' }, phrases(parts));
}

function sectionActs(sectionId) {
  return el(
    'button',
    {
      type: 'button',
      class: 'acts icon',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': `Actions of ${sectionId}: moves and pools`,
      dataset: { focus: `acts:${sectionId}`, key: `menu:section:${sectionId}` },
    },
    useIcon('more'),
  );
}

function sectionProgress(section, statuses) {
  const bar = stackedBar(statuses, { name: section.id });
  bar.classList.add('sbar');
  return el('span', { class: 'sprog' }, bar, el('span', { class: 'pct' }, `${blockPercent(statuses)} %`));
}

function sectionHead(state, section, statuses, kind, open, bodyId) {
  const noPool = noPoolOf(state, section);
  const { flag, here } = kind === 'open' ? inWorkFlag(state, section, statuses) : { flag: null, here: 0 };
  const expandable = kind !== 'empty';
  const button = el(
    'button',
    {
      type: 'button',
      class: 'sectionhead',
      'aria-expanded': expandable ? String(open) : null,
      'aria-controls': expandable ? bodyId : null,
      dataset: { focus: `sec:${section.id}` },
    },
    useIcon('chev', { cls: 'caret' }),
    el('span', { class: 'sid' }, section.id),
    el('span', { class: 'stitle' }, text(section.title)),
  );
  const flags = el(
    'span',
    { class: 'sflags' },
    flag,
    noPool ? el('span', { class: 'pill tone-attn snopool', title: noPool.title }, useIcon('attn', { size: 14 }), noPool.word) : null,
  );
  const walks = sectionWalks(state, section.id, { where: 'section', short: true });
  const counts = countOf(statuses);
  let body;
  if (kind === 'built') {
    const built = phrases([...['deferred', 'uat'].filter((status) => counts[status]).map((status) => phrase(status, counts[status])), el('span', { class: 'ph nl' }, 'nothing left to build')]);
    body = [el('span', { class: 'sline2' }, el('span', { class: 'sanswer' }, built), el('span', { class: 'sright' }, sectionProgress(section, statuses), walks, sectionActs(section.id)))];
  } else if (kind === 'done') {
    const done = counts.done ?? 0;
    const all = el('span', { class: 'ph fin-ok c-done' }, useIcon('check'), done ? `all ${fmt(done)} done` : `all ${fmt(counts.dropped ?? 0)} dropped`);
    body = [el('span', { class: 'sline2' }, el('span', { class: 'sanswer' }, all), el('span', { class: 'sright' }, sectionProgress(section, statuses), walks, sectionActs(section.id)))];
  } else if (kind === 'empty') {
    body = [el('span', { class: 'sline2' }, el('span', { class: 'sanswer' }, el('span', { class: 'ph sempty' }, 'Empty: drop a ticket here.')), el('span', { class: 'sright' }, sectionActs(section.id)))];
  } else {
    body = [
      el('span', { class: 'sline2' }, sectionAnswer(statuses, here), el('span', { class: 'sright' }, sectionProgress(section, statuses), walks, sectionActs(section.id))),
    ];
  }
  return {
    button,
    head: el(
      'h3',
      { class: 'shead' },
      section.archive ? el('span', { class: 'grip-gap', 'aria-hidden': 'true' }) : sectionGrip(section.id, { off: blockSortOf() === 'standard' ? null : SORTED_BLOCK_GRIP }),
      button,
      flags,
      body,
      hcsSlot(`section:${section.id}`),
    ),
  };
}

function sectionBlock(state, whole) {
  const section = { ...whole, tickets: (whole.tickets ?? []).filter((row) => !row.was) };
  const placeholders = (whole.tickets ?? []).some((row) => row.was);
  const statuses = sectionStatuses(state, section);
  const kind = sectionKind(statuses);
  const open = choice(`plan:${section.id}`) ?? hasRunningTicket(state, section);
  const bodyId = `section-${domId(section.id)}`;
  const sort = sortOf();
  const { button, head } = sectionHead(state, section, statuses, kind, open, bodyId);
  const block = el(
    'section',
    {
      class: `plan-section k-${kind}${whole.ghost ? ' ghost' : ''}${whole.archive ? ' archive' : ''}`,
      id: `plan-${domId(section.id)}`,
      dataset: {
        sectionId: section.id,
        open: String(open),
        kind,
        ...(noPoolOpen(state, section) ? { noPool: 'open' } : {}),
      },
    },
    head,
    originSlot(`section:${section.id}`),
    kind === 'empty' && !placeholders
      ? null
      : el('div', { class: 'section-body', id: bodyId, hidden: !open }, el('ul', { class: 'tickets', 'aria-label': `Tickets of ${section.id}` }, sectionRows(state, whole, sort))),
  );
  button.addEventListener('click', () => toggleSection(block));
  return block;
}

function addingSection(section) {
  return el(
    'section',
    { class: 'plan-section k-empty ghost adding', 'aria-label': `New block ${section.title}` },
    el(
      'h3',
      { class: 'shead one' },
      el('span', { class: 'grip-gap', 'aria-hidden': 'true' }),
      el('span', { class: 'sectionhead' }, el('span', { class: 'stitle' }, section.title)),
      el('span', { class: 'ssum' }, el('span', { class: 'ph nl' }, 'being added: it stands here once the plan is written')),
    ),
    originSlot(`plan:add:${section.title}`),
  );
}

function sectionList(state, view) {
  const real = { ...state, plan: realSections(view).map((section) => ({ ...section, tickets: (section.tickets ?? []).filter((row) => !row.was) })) };
  const hide = hideFinishedOf();
  const blockSort = blockSortOf();
  planList.dataset.finished = String(finishedCount(real));
  const hidden = hiddenBlocks(real, hide);
  const out = [];
  for (const section of orderBlocks(real, view, blockSort)) {
    if (section.was) {
      out.push(el('div', { class: 'was plan-was', dataset: { was: section.id } }, `${section.id} was here: it leaves once the plan is written.`));
      continue;
    }
    if (section.adding) {
      out.push(addingSection(section));
      continue;
    }
    if (section.archive || hidden.has(section.id)) continue;
    out.push(sectionBlock(state, section));
  }
  return out;
}

function archiveBlock(state, view) {
  const archive = realSections(view).find((section) => section.archive);
  return archive ? [sectionBlock(state, archive)] : [];
}

function backlogAnswer(rows) {
  const counts = countOf(rows.map((row) => row.status));
  const parts = LEGEND_ORDER.filter((status) => counts[status]).map((status) =>
    el('span', { class: `seg st-${status}` }, el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', { class: 'n' }, fmt(counts[status])), el('span', { class: 'w' }, countWord(status, counts[status]))),
  );
  return segs(parts, { tail: 'in no block' });
}

function backlogMoves(state) {
  const last = new Map();
  for (const move of planMoves()) if (move.kind === 'ticket') last.set(move.id, move.block ?? null);
  const placed = new Set(backlogRows(state).map((row) => row.id));
  const away = new Set([...last].filter(([id, block]) => block !== null && placed.has(id)).map(([id]) => id));
  const coming = [...last].filter(([id, block]) => block === null && !placed.has(id) && state.tickets?.[id]).map(([id]) => ({ id, status: state.tickets[id].status, ghost: true }));
  return { away, coming };
}

function backlog(state) {
  const { away, coming } = backlogMoves(state);
  const rows = [...backlogRows(state), ...coming];
  const sort = sortOf();
  const open = Boolean(choice('plan:backlog'));
  const off = planOrder(sort) ? null : SORTED_GRIP;
  const head = areaHead({
    level: 2,
    name: 'Backlog',
    question: 'What waits outside the plan?',
    count: cnt(plural(rows.length, 'ticket'), { tone: 'idle' }),
    tone: 'idle',
    answer: rows.length ? backlogAnswer(rows) : 'The backlog is empty.',
    explain: BACKLOG_EXPLAIN,
    fold: {
      open,
      controls: 'backlog-body',
      labels: ['Fold the backlog', 'Unfold the backlog'],
      focus: 'fold:backlog',
      onToggle: (next) => setChoice('plan:backlog', next),
    },
  });
  return el(
    'section',
    { class: 'plan-section backlog', id: 'backlog' },
    head,
    el(
      'div',
      { class: 'section-body', id: 'backlog-body', hidden: !open },
      rows.length
        ? el(
            'ul',
            { class: 'tickets', 'aria-label': 'Tickets in no block' },
            columnHead('the backlog', sort),
            sortRows(state, rows, sort).map((row) => (away.has(row.id) ? wasLine(row.id) : ticketRow(state, row, { movable: true, off }))),
          )
        : null,
    ),
  );
}

export function flatRows(state, view = state.plan) {
  const seen = new Set();
  const placed = [];
  for (const section of view ?? []) {
    for (const row of section.tickets ?? []) {
      if (row.was || seen.has(row.id)) continue;
      seen.add(row.id);
      placed.push({ id: row.id, status: row.status, chip: { section }, ...(row.ghost ? { ghost: true } : {}) });
    }
  }
  const leaving = [];
  for (const section of view ?? []) {
    for (const row of section.tickets ?? []) {
      if (row.was && !seen.has(row.id)) {
        seen.add(row.id);
        leaving.push({ id: row.id, status: state.tickets?.[row.id]?.status, chip: { section: null }, ghost: true });
      }
    }
  }
  const finished = placed
    .map((one, at) => ({ one, at, time: timeOf(state.tickets?.[one.id]?.finishedAt) }))
    .filter(({ one }) => FINISHED.includes(statusOf(state, one)))
    .sort((a, b) => a.time - b.time || a.at - b.at)
    .map(({ one }) => one);
  const first = new Set(finished.map((one) => one.id));
  const open = placed.filter((one) => !first.has(one.id));
  const rest = [...leaving, ...backlogRows(state).map((row) => ({ ...row, chip: { section: null } }))];
  return { finished, rows: [...finished, ...open, ...rest] };
}

function flatList(state, view = state.plan) {
  const sort = sortOf();
  const { finished, rows } = flatRows(state, view);
  const ordered = planOrder(sort);
  const key = 'plan:flat:finished';
  const open = Boolean(choice(key));
  const inFold = new Set(ordered ? finished.map((one) => one.id) : []);
  const items = [columnHead('the plan', sort)];
  if (ordered && finished.length) {
    items.push(
      foldLine(key, finished.map((one) => statusOf(state, one)), {
        label: plural(finished.length, 'finished ticket'),
        hint: 'oldest first',
        open,
      }),
    );
  }
  for (const row of ordered ? rows : sortRows(state, rows, sort)) {
    const fold = inFold.has(row.id) && !workOf(state, row.id) ? (open ? 'shown' : 'hidden') : null;
    items.push(ticketRow(state, row, { section: row.chip.section?.id ?? null, chip: row.chip, movable: true, off: FLAT_GRIP, fold }));
  }
  return el(
    'section',
    { class: 'plan-flat', 'aria-label': 'Every ticket, in one list' },
    rows.length ? el('ul', { class: 'tickets', 'aria-label': 'Every ticket' }, items) : el('p', { class: 'empty' }, 'No ticket in the plan or the backlog.'),
  );
}

const panelPlan = () => document.getElementById('panel-plan');

function revealSection(sectionId) {
  const node = [...(panelPlan()?.querySelectorAll('.plan-section[data-section-id]') ?? [])].find((one) => one.dataset.sectionId === sectionId);
  if (!node) return false;
  showColumn('plan', { keep: true });
  const head = node.querySelector(':scope > h3');
  head?.scrollIntoView({ block: 'center', behavior: 'auto' });
  node.querySelector('.sectionhead')?.focus({ preventScroll: true });
  flash(head ?? node);
  return true;
}

onJump(
  'section',
  (target) => {
    const sectionId = String(target).slice('section:'.length);
    setChoice(`plan:${sectionId}`, true);
    document.dispatchEvent(new CustomEvent('board:redraw'));
    return revealSection(sectionId);
  },
  { tab: 'plan' },
);

const planList = el('div', { class: 'scroller plan-list' });
let planColumn = null;
let planHeadNode = null;

function planColumnOf(head, { flat }) {
  planList.classList.toggle('flat', flat);
  if (!planColumn) {
    planColumn = el('section', { class: 'plan plan-col', 'aria-label': 'Plan' }, head, planList);
    const filter = document.getElementById('plan-filter');
    if (filter) head.after(filter);
  } else {
    planHeadNode.replaceWith(head);
  }
  planColumn.classList.toggle('flat', flat);
  planHeadNode = head;
  return planColumn;
}

export function render(state) {
  const read = Array.isArray(state.plan);
  const view = read ? planViewOf(state.plan) : null;
  const flat = read && viewOf() === 'flat';
  const plan = planColumnOf(planHead(state), { flat });
  if (!read || flat) delete planList.dataset.finished;
  planList.replaceChildren(...(!read ? [] : flat ? [flatList(state, view)] : [...sectionList(state, view), backlog(state), ...archiveBlock(state, view)]));
  if (!layout) {
    layout = el('div', { class: 'plan-layout' }, columnSwitch(), plan, splitHandle(), poolPanel(state));
  } else {
    splitHandle();
    poolPanel(state);
  }
  return layout;
}

let layout = null;
