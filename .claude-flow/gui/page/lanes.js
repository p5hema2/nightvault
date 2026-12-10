// managed by the flow -- an update replaces this file
import { flowBar, refreshFlowBar, verbBar, verbIcon } from './actions.js';
import { originSlot } from './commands.js';
import { NAME_HINT, laneNamer } from './lane-name.mjs';
import { openTicketAt } from './panel.js';
import { NO_POOL_LIST, chipsTouched, laneFacts, laneHeld, laneProblems, laneRecords, laneRows, laneState, laneSummary, leftoverText, laneNaming, startSteps } from './pools.mjs';
import { addLane, addingLane, editLaneList, focusNext, holdPools, nameLane, poolOpsOpen, redraw, showPool } from './pools.js';
import {
  areaHead,
  el,
  holdDrawing,
  jump,
  laneBox,
  laneSegments,
  onJump,
  partsNode,
  reasonWords,
  remember,
  reveal,
  seg,
  segs,
  startOff,
  stepWord,
  stored,
  toneIcon,
  useIcon,
} from './shared.js';
import { availability } from './verbs.mjs';

const START_PX = 4;
const FOLD_KEY = 'board-lanes-fold';
const WIDE = '(min-width: 1100px) and (min-height: 860px)';

const namer = laneNamer((lane, name) => nameLane(lane, name));
let press = null;
let lanesOpen = null;
let keyOpen = false;

const wide = () => (typeof matchMedia === 'function' ? matchMedia(WIDE).matches : true);

function foldAtLoad(state) {
  if (lanesOpen !== null) return lanesOpen;
  const kept = stored(FOLD_KEY);
  const shown = kept ? kept === 'open' : wide();
  if (!Array.isArray(state?.lanes)) return shown;
  lanesOpen = shown;
  return lanesOpen;
}

function setLanesOpen(open) {
  lanesOpen = open;
  remember(FOLD_KEY, open ? 'open' : 'folded');
}

function show(step) {
  if (!step.redraw) return;
  if (step.focus) focusNext(step.focus);
  redraw();
}

function startNaming(row) {
  show(namer.start(row.id, row.name));
}

let pointerDown = false;
const primary = (event, down) => {
  if (event.isPrimary) pointerDown = down && event.button === 0;
};
document.addEventListener('pointerdown', (event) => primary(event, true), true);
for (const kind of ['pointerup', 'pointercancel']) document.addEventListener(kind, (event) => primary(event, false), true);

function leaveNaming(lane, current, where) {
  hold(true);
  if (namer.leave(lane, current, where).redraw) redraw();
  const release = () => setTimeout(() => hold(false));
  if (!pointerDown) return release();
  const once = (event) => {
    if (event?.isPrimary === false) return;
    document.removeEventListener('pointerup', once, true);
    document.removeEventListener('pointercancel', once, true);
    window.removeEventListener('blur', once);
    release();
  };
  document.addEventListener('pointerup', once, true);
  document.addEventListener('pointercancel', once, true);
  window.addEventListener('blur', once);
}

function nameInput(row) {
  const { value, caret } = namer.naming;
  const input = el('input', {
    type: 'text',
    class: 'lane-name-input',
    'aria-label': `Display name of ${row.id}`,
    placeholder: 'display name',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '40',
    dataset: { focus: `lane-name:${row.id}`, caret: String(caret) },
    value,
  });
  input.addEventListener('input', () => namer.type(row.id, input.value, input.selectionStart));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      show(namer.escape(row.id, row.name));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      show(namer.enter(row.id, row.name));
    }
  });
  input.addEventListener('focusout', (event) => {
    if (namer.naming?.lane !== row.id) return;
    const to = event.relatedTarget;
    queueMicrotask(() => {
      const where = { connected: input.isConnected, focused: !to && document.activeElement === input };
      if (where.connected && !where.focused) leaveNaming(row.id, row.name, where);
    });
  });
  return input;
}

function nameCell(row) {
  if (namer.naming?.lane === row.id) return el('span', { class: 'lr-rename' }, nameInput(row), el('small', {}, NAME_HINT));
  const named = Boolean(row.name);
  const writing = laneNaming(poolOpsOpen(), row.id);
  return el(
    'button',
    {
      type: 'button',
      class: [named ? 'lane-name' : 'lane-name lr-noname', writing ? 'ln-pending' : null].filter(Boolean).join(' '),
      dataset: { focus: `lane-rename:${row.id}`, key: `lane-rename:${row.id}` },
      'aria-label': named ? `Rename ${row.id}, now ${row.name}` : `Name ${row.id}, it has no name`,
      title: 'Rename: Enter or a click away saves, Escape leaves it; an empty name removes the name',
      onclick: () => startNaming(row),
    },
    el('span', {}, named ? row.name : 'no name'),
    useIcon('edit', { size: 14 }),
  );
}

function moveTo(lane, pools, pool, at) {
  const rest = pools.filter((one) => one !== pool);
  const to = Math.max(0, Math.min(at, rest.length));
  const next = [...rest.slice(0, to), pool, ...rest.slice(to)];
  if (next.join('\n') === pools.join('\n')) return;
  focusNext(`lane-pool:${lane}:${pool}`);
  editLaneList(lane, 'replace', next, pool);
}

function poolChip(row, pool, known, touched) {
  const gone = Boolean(known) && !known.has(pool);
  const handle = el(
    'button',
    {
      type: 'button',
      class: 'lane-pool-name',
      dataset: { lanePool: pool, lane: row.id, focus: `lane-pool:${row.id}:${pool}` },
      'aria-label': `${pool}, place ${row.pools.indexOf(pool) + 1} of ${row.pools.length} in the list of ${row.id}${gone ? ', no such pool' : ''}`,
      title: gone ? 'No pool of this name; the lane skips it' : 'Drag to change the order; arrow left or right moves it one place; a click shows the pool',
    },
    useIcon('list', { size: 14 }),
    el('span', {}, pool),
    gone ? el('small', {}, 'no such pool') : null,
  );
  return el(
    'li',
    { class: 'lane-pool', dataset: { pool } },
    el(
      'span',
      { class: [gone ? 'ptok ptok-gone' : 'ptok', touched.has(pool) ? 'ptok-pending' : null].filter(Boolean).join(' ') },
      handle,
      el(
        'button',
        {
          type: 'button',
          class: 'pool-x',
          dataset: { focus: `lane-x:${row.id}:${pool}` },
          'aria-label': `${row.id} stops taking from ${pool}`,
          title: `${row.id} stops taking from ${pool} at its next claim; a ticket in work stays`,
          onclick: () => {
            const at = row.pools.indexOf(pool);
            const neighbour = row.pools[at + 1] ?? row.pools[at - 1];
            focusNext(neighbour ? `lane-pool:${row.id}:${neighbour}` : `lane-add-pool:${row.id}`);
            editLaneList(row.id, 'remove', [pool]);
          },
        },
        useIcon('close', { size: 14 }),
      ),
    ),
  );
}

function takesFrom(row, known) {
  const touched = chipsTouched(poolOpsOpen(), row.id);
  return el(
    'div',
    { class: 'lr-from', dataset: { key: `ll:${row.id}` } },
    el('span', { class: 'lr-lbl' }, 'Takes from'),
    row.pools.length
      ? el('ol', { class: 'lane-pools', 'aria-label': `Pools ${row.id} takes from, first to last` }, row.pools.map((pool) => poolChip(row, pool, known, touched)))
      : el('span', { class: 'ptok ptok-none', title: 'Its list holds no pool, so it takes no ticket' }, NO_POOL_LIST),
    el(
      'button',
      {
        type: 'button',
        class: 'lane-add-pool',
        dataset: { laneMenu: row.id, focus: `lane-add-pool:${row.id}` },
        'aria-label': `Add a pool to the list of ${row.id}`,
        title: 'Add a pool at the end of the list',
      },
      'Add…',
    ),
  );
}

function pillIcon(look) {
  if (look.icon === 'dot') return el('span', { class: 'dot lr-pulse', 'aria-hidden': 'true' });
  if (look.icon === 'hollow') return el('span', { class: 'dot hollow', 'aria-hidden': 'true' });
  return useIcon(look.icon, { size: 14 });
}

export const lanePill = (look) => el('span', { class: `pill lane ${look.class}`, title: look.meaning }, pillIcon(look), look.word);

const STRIPES = { run: 'lr-run', bad: 'lr-bad', attn: 'lr-attn', uat: 'lr-uat' };

function ticketLines(state, lane) {
  const held = laneHeld(lane, state.lines);
  if (!held.length) return el('p', { class: 'lane-work lr-nothing' }, 'holds no ticket');
  return el(
    'ul',
    { class: 'lr-tickets', 'aria-label': `Every ticket ${lane.id} holds` },
    held.map((one, index) => {
      const title = state.tickets?.[one.id]?.title ?? '';
      return el(
        'li',
        { class: 'lane-work' },
        el(
          'button',
          {
            type: 'button',
            class: 'lane-work-open',
            dataset: { ticketId: one.id, focus: index ? `work:${lane.id}:${one.id}` : `work:${lane.id}` },
            title: `Open ${one.id}`,
          },
          el('b', {}, one.id),
          el('span', { class: 'lr-stw' }, one.word),
          title ? el('span', { class: 'lr-tt' }, title) : null,
        ),
      );
    }),
  );
}

function startBar(lane, now) {
  const steps = startSteps(lane.start, now);
  const at = steps.findIndex((step) => step.current);
  const label =
    at < 0
      ? `Start of ${lane.start.ticket}`
      : `Start of ${lane.start.ticket}: step ${at + 1} of ${steps.length}, ${stepWord(steps[at].word)}, for ${steps[at].length}`;
  return el(
    'div',
    { class: 'lr-steps', role: 'img', 'aria-label': label },
    steps.map((step, index) => el('span', { class: index < at ? 'lr-done' : index === at ? 'lr-now' : null }, stepWord(step.word))),
  );
}

function joined(parts) {
  return parts.flatMap((part, index) => [index ? ' · ' : '', partsNode(part)]);
}

function fixButton({ label, icon, focus, title = null, onclick }) {
  return el('button', { type: 'button', class: 'btn', dataset: { focus }, title, onclick }, icon ? useIcon(icon, { size: 14 }) : null, label);
}

function verbFix(state, verb, target, label, focus) {
  const button = verbIcon(state, verb, target, 'fix', { word: label, slot: false, look: 'btn', label });
  button.dataset.focus = focus;
  return button;
}

function openSession(id, part, focus = null) {
  return (event) => openTicketAt(id, part, { from: event.currentTarget, focus });
}

function fixesOf(state, row, item) {
  const focus = `fix:${row.id}:${item.kind}`;
  if (item.kind === 'ask' || item.kind === 'gone' || item.kind === 'quiet') {
    return [fixButton({ label: 'Open the session', icon: 'terminal', focus, onclick: openSession(item.ticket, 'session') })];
  }
  if (item.kind === 'resume') {
    const why = row.lane?.resumePending?.why ?? null;
    return [fixButton({ label: 'Tell the session', icon: 'send', focus, title: why ? `The resume did not reach it: ${reasonWords(why, { state })}` : null, onclick: openSession(item.ticket, 'session', 'tell') })];
  }
  if (item.kind === 'slot') {
    return [fixButton({ label: 'Show the merge queue', icon: 'arrow', focus, onclick: () => jump('live', 'queue') })];
  }
  return [];
}

function problemBox(state, row, item) {
  const box = laneBox(item);
  const note = item.kind === 'slot' ? (state.progress?.[item.ticket]?.note ?? null) : null;
  const facts = [note, ...(box.facts ?? [])].filter(Boolean);
  return el(
    'div',
    { class: 'prob tone-bad' },
    toneIcon('bad', { size: 16 }),
    el('p', {}, el('b', {}, box.lead), ' ', partsNode(box.say)),
    facts.length ? el('p', { class: 'prob-facts' }, joined(facts)) : null,
    el('div', { class: 'prob-acts' }, fixesOf(state, row, item)),
  );
}

function recordBox(state, row, entry) {
  const target = { lane: `${state.machine}/${row.id}` };
  const start = availability(state, 'lane-start', target).ok ? verbFix(state, 'lane-start', target, `Start ${row.id} again`, `record:${row.id}:start`) : null;
  return el(
    'div',
    { class: 'prob tone-attn', title: `${entry.why ?? 'its process has ended'} (process ${entry.pid ?? '–'})` },
    toneIcon('attn', { size: 16 }),
    el('p', {}, el('b', {}, 'Leftover record:'), ` a record names a run of ${row.id} that has ended${row.runs ? '' : '; the lane does not run'}.`),
    el('div', { class: 'prob-acts' }, verbFix(state, 'repair-pids', {}, 'Clear the record', `record:${row.id}:pids`), start),
  );
}

function factLine(state, row, look, now) {
  const facts = laneFacts(row.lane, state, { pools: row.pools, now });
  if (!facts) return null;
  return el(
    'p',
    { class: 'lr-fact', title: look.key === 'removing' ? `${row.id} is being removed: it lands what it holds, then ends and its files go` : null },
    partsNode(facts),
  );
}

function wayBack(bar, look) {
  if (look.key !== 'paused' && look.key !== 'stopped') return bar;
  const resume = bar.querySelector('button.vb-resume');
  if (resume && resume.getAttribute('aria-disabled') !== 'true') resume.classList.add('vb-way');
  return bar;
}

function addingRow(row) {
  return el(
    'li',
    { class: 'lane-row lr-adding', dataset: { lane: row.id, adding: 'true' }, 'aria-busy': 'true' },
    el('div', { class: 'lr-a' }, el('b', { class: 'lane-id' }, row.id), el('span', { class: 'lr-ph' }, ` · being added · ${row.pools.length ? `takes from ${row.pools.join(' → ')}` : 'no pool yet'}`)),
  );
}

function laneRow(state, row, ctx) {
  if (row.adding) return addingRow(row);
  const look = laneState(row.lane, state);
  const items = laneProblems(state, row.id, ctx.now);
  const record = ctx.records.pids.get(row.id) ?? null;
  return el(
    'li',
    { class: ['lane-row', STRIPES[look.tone] ?? null].filter(Boolean).join(' '), dataset: { lane: row.id } },
    el('div', { class: 'lr-a' }, lanePill(look), el('b', { class: 'lane-id' }, row.id), nameCell(row)),
    wayBack(verbBar(state, 'lane', `${state.machine}/${row.id}`, { where: 'lane' }), look),
    originSlot(`lane:${state.machine}/${row.id}`),
    takesFrom(row, ctx.known),
    originSlot(`lane-edit:${row.id}`),
    ticketLines(state, row.lane),
    look.key === 'starting' ? startBar(row.lane, ctx.now) : null,
    items.map((item) => problemBox(state, row, item)),
    record ? recordBox(state, row, record) : null,
    factLine(state, row, look, ctx.now),
  );
}

const LEFTOVER = { word: 'Leftover', class: 'tone-attn', icon: 'i-attn', meaning: 'no lane here any more, but its records stayed' };

function leftoverRow(record) {
  const ticket = record.claims[0] ?? record.session?.ticket ?? null;
  return el(
    'li',
    { class: 'lane-row lp-leftover lr-attn', dataset: { recordLane: record.lane } },
    el('div', { class: 'lr-a' }, lanePill(LEFTOVER), el('b', { class: 'lane-id' }, record.lane)),
    el('p', { class: 'lr-text' }, leftoverText(record)),
    el(
      'div',
      { class: 'prob-acts' },
      ticket ? fixButton({ label: 'Open the ticket', icon: 'article', focus: `record:${record.lane}:ticket`, onclick: openSession(ticket, 'text') }) : null,
      fixButton({ label: 'Show on Live', icon: 'arrow', focus: `record:${record.lane}:live`, onclick: () => jump('live', 'warnings') }),
    ),
  );
}

const SAMPLES = [
  { verb: 'pause', icon: 'pause', word: 'Pause', look: '', lead: 'Can run now.', text: 'One click runs it.' },
  { verb: 'pause', icon: 'pause', word: 'Pause', look: 'off', lead: 'Not now.', text: 'A click or focus shows why.' },
  { verb: 'finish', icon: 'flag', word: 'Finish', look: 'vb-pending', lead: 'Asked, taking effect.', text: 'The bar pulses.' },
  { verb: 'pause', icon: 'pause', word: 'Pause', look: 'vb-holds', lead: 'The lane is in that state.', text: 'The bar holds.' },
  { verb: 'resume', icon: 'resume', word: 'Resume', look: 'vb-way', lead: 'The way back', text: 'from paused or stopped.' },
  { verb: 'remove', icon: 'delete', word: 'Remove', look: '', lead: 'Removes the lane.', text: 'It asks first while a working lane holds tickets.' },
];

function verbKey() {
  return el(
    'details',
    {
      class: 'lr-key',
      open: keyOpen,
      ontoggle: (event) => {
        keyOpen = event.currentTarget.open;
      },
    },
    el('summary', {}, 'What the verb looks mean'),
    el(
      'div',
      { class: 'key' },
      el(
        'dl',
        {},
        SAMPLES.map((one) =>
          el(
            'div',
            {},
            el('dt', {}, el('span', { class: ['lr-sample', `vb-${one.verb}`, one.look].filter(Boolean).join(' '), 'aria-hidden': 'true' }, useIcon(one.icon, { size: 18 }), el('span', { class: 'vb-word' }, one.word))),
            el('dd', {}, el('b', {}, one.lead), ` ${one.text}`),
          ),
        ),
      ),
    ),
  );
}

function band(state) {
  const bar = flowBar();
  refreshFlowBar(bar, state);
  const off = state?.board ? startOff(state) : null;
  if (off) bar.append(el('div', { class: 'fb-note tone-attn' }, toneIcon('attn', { size: 16 }), el('p', {}, off)));
  bar.append(originSlot('flow'));
  return bar;
}

const tailNode = (tail) =>
  tail ? [el('b', {}, String(tail.active)), ` of ${tail.limit} active tickets: `, el('span', { class: 'lr-lim', title: tail.title }, tail.words)] : null;

function stateSegs(summary, rows, state) {
  return summary.segments.map((one) =>
    seg({
      n: one.count,
      word: one.word,
      tone: one.tone,
      st: one.st,
      hollow: one.hollow,
      focus: `seg:lanes:${one.key}`,
      onclick: () => {
        const row = rows.find((candidate) => laneState(candidate.lane, state).key === one.key);
        if (row) showLane(row.id);
      },
    }),
  );
}

function problemSegs(found, state, now) {
  return found.now.map((one) =>
    seg({
      n: one.count,
      word: one.words,
      tone: 'bad',
      focus: `seg:lanes:${one.kind}`,
      onclick: () => {
        const item = laneProblems(state, null, now).find((candidate) => candidate.kind === one.kind);
        if (item) showLane(item.lane, { fix: one.kind });
      },
    }),
  );
}

function leftoverSeg(found) {
  if (!found.soon.length) return null;
  const one = found.soon[0];
  return el(
    'span',
    { class: 'segs-grp' },
    el('span', { class: 'segs-lead attn' }, 'Look soon:'),
    seg({ n: one.count, word: one.words, tone: 'attn', focus: 'seg:lanes:leftovers', onclick: showRecord }),
  );
}

function lanesAnswer(state, rows, now) {
  if (!Array.isArray(state?.lanes)) return { tone: 'unknown', answer: 'The lanes are not read yet.' };
  const found = laneSegments(state, now);
  if (!rows.length) {
    const soon = leftoverSeg(found);
    return { tone: 'idle', answer: 'This machine has no lane yet.', more: soon ? el('div', { class: 'ah-more segs' }, soon) : null };
  }
  const summary = laneSummary(state, rows);
  const line = stateSegs(summary, rows, state);
  const tail = tailNode(summary.tail);
  const more = line.length || tail ? el('div', { class: 'ah-more segs', title: summary.title }, line, tail ? el('span', { class: 'seg-tail' }, tail) : null) : null;
  if (found.now.length) return { tone: 'bad', answer: segs([problemSegs(found, state, now), leftoverSeg(found)], { lead: 'Needs a person:' }), more };
  if (found.soon.length) return { tone: 'attn', answer: segs([leftoverSeg(found)]), more };
  const answer = segs(line, { tail });
  answer.title = summary.title;
  return { tone: summary.runs ? 'ok' : 'idle', answer };
}

function lanesHead(state, rows, shown, now) {
  const { tone, answer, more = null } = lanesAnswer(state, rows, now);
  const adding = addingLane();
  return areaHead({
    level: 1,
    name: 'Lanes',
    question: 'What is each lane doing?',
    headingId: 'lanes-h',
    cls: 'pool-panel-head',
    tone,
    answer,
    more,
    explain: 'The workers on this machine and the tickets they hold; start, pause, finish or stop them here.',
    tools: el(
      'button',
      {
        type: 'button',
        class: 'btn',
        'aria-disabled': adding ? 'true' : null,
        dataset: { focus: 'lane-add', key: 'lane-add' },
        title: 'Adds a lane with the next free number and no pool. It does not start; give it a pool from its menu.',
        onclick: () => {
          if (addingLane()) return;
          focusNext('lane-add');
          addLane();
        },
      },
      adding ? `Adding ${adding}…` : '+ Lane',
    ),
    fold: { head: true, open: shown, labels: ['Fold the lanes’ summary into one line', 'Unfold the lanes’ summary'], focus: 'fold-lanes', onToggle: setLanesOpen },
  });
}

export function lanesBlock(state, view) {
  const all = laneRows(state, view.assignments);
  const rows = all.filter((row) => !row.adding);
  if (namer.naming && !rows.some((row) => row.id === namer.naming.lane)) namer.escape(namer.naming.lane);
  const now = Date.now();
  const shown = foldAtLoad(state);
  const read = Array.isArray(state?.lanes);
  const records = read ? laneRecords(state) : { pids: new Map(), rows: [] };
  const ctx = { now, records, known: Array.isArray(view.pools) ? new Set(view.pools.map((pool) => pool.name)) : null };
  const list = [...all.map((row) => laneRow(state, row, ctx)), ...records.rows.map(leftoverRow)];
  return {
    head: [lanesHead(state, rows, shown, now)],
    band: read && rows.length ? band(state) : null,
    body: [
      el(
        'div',
        { class: 'lane-body', id: 'lanes-body' },
        originSlot('lane-add'),
        read && !rows.length && !all.length ? el('p', { class: 'lr-empty' }, '+ Lane adds one; it waits until it is started.') : null,
        list.length ? el('ul', { class: 'lane-rows' }, list) : null,
        read && rows.length ? verbKey() : null,
      ),
    ],
  };
}

const panelRows = () => [...document.querySelectorAll('#panels .pool-panel .lane-row')];

export function showLane(id, { fix = null } = {}) {
  const find = () => panelRows().find((one) => one.dataset.lane === id) ?? null;
  const row = reveal(find, { focus: false, block: 'nearest' });
  if (!row) return false;
  const target = (fix ? row.querySelector(`[data-focus="fix:${id}:${fix}"]`) : null) ?? row.querySelector('.lane-name, .lr-rename input') ?? row;
  target.focus({ preventScroll: true });
  return true;
}

function showRecord() {
  const find = () => panelRows().find((one) => one.querySelector('[data-focus$=":pids"]') || one.dataset.recordLane) ?? null;
  const row = reveal(find, { focus: false, block: 'nearest' });
  row?.querySelector('[data-focus^="record:"]')?.focus({ preventScroll: true });
}

onJump(
  'lane',
  (target) => {
    const id = String(target).split(':').slice(1).join(':');
    return showLane(id);
  },
  { tab: 'plan' },
);

onJump(
  'lanes',
  () => {
    if (!document.getElementById('lanes-h')) return false;
    return Boolean(reveal(() => document.getElementById('lanes-h'), { block: 'start' }));
  },
  { tab: 'plan' },
);

export function lanesLive(state, rows) {
  if (!Array.isArray(state?.lanes)) return 'Lanes: not read yet.';
  if (!rows.length) return 'Lanes: none on this machine.';
  const found = laneSegments(state);
  const summary = laneSummary(state, rows);
  const problems = found.now.map((one) => `${one.count} ${one.words}`);
  const states = summary.segments.map((one) => `${one.count} ${one.word}`);
  return `Lanes: ${[problems.join(', '), states.join(', ')].filter(Boolean).join('. ')}.`;
}

const chipsOf = (list) => [...list.querySelectorAll(':scope > .lane-pool')];

function dropIndex(list, x, y) {
  const chips = chipsOf(list).filter((chip) => !chip.classList.contains('dragging'));
  let best = { at: chips.length, distance: Infinity };
  chips.forEach((chip, index) => {
    const box = chip.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const distance = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
    if (distance < best.distance) best = { at: x < middle ? index : index + 1, distance, chip, after: x >= middle };
  });
  return best;
}

function markDrop(list, best) {
  for (const chip of chipsOf(list)) chip.classList.remove('drop-before', 'drop-after');
  best.chip?.classList.add(best.after ? 'drop-after' : 'drop-before');
}

function poolsOfList(list) {
  return chipsOf(list).map((chip) => chip.dataset.pool);
}

function hold(on) {
  holdDrawing(on);
  holdPools(on);
}

document.addEventListener('pointerdown', (event) => {
  const handle = event.target instanceof Element ? event.target.closest('.lane-pool-name[data-lane-pool]') : null;
  if (!handle || press || event.button !== 0) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  hold(true);
  press = { handle, list: handle.closest('.lane-pools'), pools: poolsOfList(handle.closest('.lane-pools')), pointer: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
});

document.addEventListener('pointermove', (event) => {
  if (!press || event.pointerId !== press.pointer) return;
  if (!press.dragging) {
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_PX) return;
    press.dragging = true;
    press.handle.closest('.lane-pool').classList.add('dragging');
  }
  markDrop(press.list, dropIndex(press.list, event.clientX, event.clientY));
});

function finish(event, drop) {
  if (!press || event.pointerId !== press.pointer) return;
  const { handle, list, pools, dragging } = press;
  press = null;
  if (!dragging) {
    setTimeout(() => hold(false));
    return;
  }
  const best = dropIndex(list, event.clientX, event.clientY);
  markDrop(list, {});
  handle.closest('.lane-pool').classList.remove('dragging');
  if (drop) {
    handle.dataset.dragged = 'true';
    moveTo(handle.dataset.lane, pools, handle.dataset.lanePool, best.at);
  }
  hold(false);
}

document.addEventListener('pointerup', (event) => finish(event, true));
document.addEventListener('pointercancel', (event) => finish(event, false));
document.addEventListener('lostpointercapture', (event) => finish(event, false), true);

document.addEventListener('click', (event) => {
  const handle = event.target instanceof Element ? event.target.closest('.lane-pool-name[data-lane-pool]') : null;
  if (!handle) return;
  if (handle.dataset.dragged) {
    delete handle.dataset.dragged;
    return;
  }
  showPool(handle.dataset.lanePool);
});

document.addEventListener('keydown', (event) => {
  const handle = event.target instanceof Element ? event.target.closest('.lane-pool-name[data-lane-pool]') : null;
  if (!handle || press || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
  event.preventDefault();
  const pools = poolsOfList(handle.closest('.lane-pools'));
  const at = pools.indexOf(handle.dataset.lanePool);
  const to = at + (event.key === 'ArrowLeft' ? -1 : 1);
  if (to < 0 || to >= pools.length) return;
  moveTo(handle.dataset.lane, pools, handle.dataset.lanePool, to);
});

document.addEventListener('board:state', (event) => {
  const bar = document.querySelector('.lane-block .flow-bar');
  if (bar) refreshFlowBar(bar, event.detail.state);
});
