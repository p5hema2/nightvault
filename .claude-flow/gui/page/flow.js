// managed by the flow -- an update replaces this file
import { call } from './actions.js';
import { give, originSlot } from './commands.js';
import { LIMIT_WORDS, conflictReason, expectAtSend, fieldLook, holding, isConflict, limitKind, limitTarget, limitWord, validLimit, valueOfText } from './limit-field.mjs';
import { actionButton, activeTab, answer, openAnswer, panel, redraw, whenFree } from './overview.js';
import * as poolHelpers from './pools.mjs';
import { HOLDS, laneShows } from './verbs.mjs';
import { DONE_LINES, LIMITS_FILE_WORDS, namesLimitsFile } from './words.mjs';
import {
  LANE_STATES,
  PILLS,
  el,
  heldState,
  laneItems,
  limitsReason,
  nowCount,
  onJump,
  partsNode,
  plural,
  reasonWords,
  reveal,
  sessionLanes,
  sessionState,
  useIcon,
} from './shared.js';

const MOST_CELLS = 40;

const FIELDS = {
  account: { lane: true, label: 'Account', aria: 'Lane limit of the account', lead: 'Account: ' },
  machine: { lane: true, label: 'This machine', aria: 'Lane limit of this machine', lead: 'This machine: ' },
  memoryGb: { lane: false, unit: 'GB', aria: 'Load warning of this machine, in GB', lead: 'Load warning: ' },
  cpuPercent: { lane: false, unit: '% CPU', aria: 'Load warning of this machine, in % CPU', lead: 'Load warning: ' },
};

const ITEM_LONG = {
  slot: ' is stuck in the merge slot',
  gone: ' lost its session',
  quiet: '’s session has gone quiet',
  resume: ' did not get its resume',
};
const ITEM_SHORT = {
  slot: 'stuck in the merge slot',
  gone: 'lost its session',
  quiet: 'session gone quiet',
  resume: 'did not get its resume',
};

let state = null;
const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
const ticketsActive = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'} active`;
const needWords = (n) => `${n} more need${n === 1 ? 's' : ''} a person`;

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function activeBad(current, items) {
  const holding = new Map(sessionLanes(current).map((lane) => [lane.id, lane.session?.ticket ?? null]));
  return items.filter((item) => item.ticket && holding.get(item.lane) === item.ticket).length;
}

function slots(m, e, bad, extra) {
  const cells = Math.min(MOST_CELLS, Math.max(e, m, extra, 1));
  const list = Array.from({ length: cells }, (_, index) => {
    if (index < Math.min(bad, m)) return 'bad';
    if (index < m) return index >= e ? 'over' : 'on';
    return '';
  });
  const label = `${m} of ${e} active tickets${bad ? `; ${bad} need${bad === 1 ? 's' : ''} a person` : ''}`;
  return {
    key: JSON.stringify(list),
    node: () => el('span', { class: 'ovw-slots', role: 'img', 'aria-label': label }, list.map((name) => el('i', { class: name || null }))),
  };
}

export function lanesAnswer(current, { planTab = true, now = Date.now() } = {}) {
  const limits = current?.limits;
  if (!current || !limits) {
    return { tone: 'unknown', answer: 'Not read yet', summary: 'The lane limits are read with the board’s state.', short: 'Read with the state.', chip: 'not read' };
  }
  const m = isNum(limits.running?.machine) ? limits.running.machine : 0;
  const e = isNum(limits.effective) ? limits.effective : 0;
  const items = safe(() => laneItems(current, now), []);
  const live = safe(() => nowCount(current, now), items.length);
  const bad = activeBad(current, items);
  const bar = slots(m, e, bad, 0);
  const visual = { visual: bar.node, visualKey: bar.key };
  const active = [' · ', { b: m }, ` of ${e} active`];
  if (limits.problem) {
    const line = /line (\d+)/.exec(String(limits.problem))?.[1];
    return {
      tone: 'bad',
      answer: 'No new lane starts',
      summary: `${LIMITS_FILE_WORDS} is refused${line ? ` (line ${line})` : ''}, so Start all starts nothing`,
      short: 'lane limits refused',
      chip: 'refused',
      ...visual,
    };
  }
  const asks = items.filter((item) => item.kind === 'ask');
  if (asks.length) {
    const others = Math.max(0, Math.min(items.length - asks.length, live - asks.length));
    const first = asks[0];
    const text = asks.length === 1 ? '1 dialog open' : `${asks.length} dialogs open`;
    const more = others ? ` · ${needWords(others)}` : '';
    return {
      tone: 'bad',
      answer: text,
      summary: [{ b: first.ticket }, ` on ${first.lane}`, asks.length > 1 ? ` and ${asks.length - 1} more` : '', more, ...active],
      short: [`on ${first.lane}`, asks.length > 1 ? ` and ${asks.length - 1} more` : '', more],
      chip: text,
      ...visual,
    };
  }
  if (items.length) {
    const first = items[0];
    const text = `${items.length} need${items.length === 1 ? 's' : ''} a person`;
    return {
      tone: 'bad',
      answer: text,
      summary: [{ b: first.ticket }, ITEM_LONG[first.kind] ?? ` ${PILLS[first.kind] ?? ''}`, ...active],
      short: ITEM_SHORT[first.kind] ?? PILLS[first.kind] ?? '',
      chip: text,
      ...visual,
    };
  }
  const others = (limits.running?.others ?? []).length;
  if (m > e) {
    const inForce = limits.account?.inForce;
    return {
      tone: 'attn',
      answer: `${m} active, lane limit ${e}`,
      summary: ['No new lane starts until one ends', others && isNum(inForce) ? [' · ', { b: limits.running.account }, ` of ${inForce} on the account`] : ''],
      short: 'no new lane starts',
      chip: `${m} active, limit ${e}`,
      ...visual,
    };
  }
  if (m > 0 && m === e) {
    return {
      tone: 'ok',
      answer: ticketsActive(m),
      summary: ['The lane limit of ', { b: e }, ' is reached: no new lane starts'],
      short: `lane limit ${e} reached`,
      chip: `${m} active`,
      ...visual,
    };
  }
  if (m > 0) {
    return {
      tone: 'ok',
      answer: ticketsActive(m),
      summary: ['Room for ', { b: e - m }, ` more under the lane limit of ${e}`],
      short: `room for ${e - m} more`,
      chip: `${m} active`,
      ...visual,
    };
  }
  return {
    tone: 'idle',
    answer: 'No lane works',
    summary: ['Lane limit ', { b: e }, ` · start lanes in the Lanes block${planTab ? '' : ' of the Plan tab'}`],
    short: `lane limit ${e}`,
    chip: 'none active',
    ...visual,
  };
}

function stateKeyFromHelper(current, lane) {
  if (typeof poolHelpers.laneState !== 'function') return null;
  const got = safe(() => poolHelpers.laneState(lane, current), null);
  if (typeof got === 'string' && LANE_STATES[got]) return got;
  if (got && typeof got === 'object') {
    if (LANE_STATES[got.key]) return got.key;
    const found = Object.entries(LANE_STATES).find(([, one]) => one.word === got.word);
    if (found) return found[0];
  }
  return null;
}

export function laneStateKey(current, lane) {
  const helped = stateKeyFromHelper(current, lane);
  if (helped) return helped;
  const target = { lane: `${current?.machine ?? ''}/${lane.id}` };
  if (lane.removing) return 'removing';
  if (lane.start) return 'starting';
  if (lane.session?.asks || lane.session?.activity?.urgent) return 'dialog';
  const pause = safe(() => laneShows(current, 'lane-pause', target), null);
  if (pause) return pause.state === HOLDS ? 'paused' : 'pausing';
  const stop = safe(() => laneShows(current, 'lane-stop', target), null);
  if (stop) return stop.state === HOLDS ? 'stopped' : 'stopping';
  if (lane.runs && (lane.session?.paneAlive === false || lane.landing?.paneAlive === false)) return 'gone';
  if (lane.runs && lane.marks?.finish) return 'finishing';
  if (lane.runs && lane.landing) return 'landing';
  if (lane.runs && lane.session) return 'working';
  if (lane.runs) return 'waits';
  return 'idle';
}

function lanePill(key) {
  const one = LANE_STATES[key] ?? LANE_STATES.idle;
  const mark =
    one.icon === 'dot'
      ? el('span', { class: 'dot', 'aria-hidden': 'true' })
      : one.icon === 'hollow'
        ? el('span', { class: 'dot hollow', 'aria-hidden': 'true' })
        : useIcon(one.icon, { size: 14 });
  return el('span', { class: `pill lane ${one.class}`, title: `${one.word}: ${one.meaning}` }, mark, one.word);
}

function itemWords(current, item) {
  if (item.kind === 'ask') return [{ b: item.ticket }, ' has a dialog open in its session'];
  if (item.kind === 'slot') return [{ b: item.ticket }, ' is stuck in the merge slot'];
  return [{ b: item.ticket }, ITEM_LONG[item.kind] ?? ''];
}

function heldList(items, lane) {
  const held = (lane.tickets ?? []).filter((one) => one?.id);
  const parts = [];
  held.forEach((one, index) => {
    if (index) parts.push(index === held.length - 1 ? ' and ' : ', ');
    const item = items.find((entry) => entry.ticket === one.id);
    parts.push({ b: one.id }, ` (${item ? (PILLS[item.kind] ?? item.kind) : heldState(one).word})`);
  });
  return parts;
}

function laneRow(current, lane, items) {
  const key = laneStateKey(current, lane);
  const own = items.filter((item) => item.lane === lane.id);
  const live = lane.session?.ticket ?? null;
  const main = own.find((item) => item.ticket === live) ?? null;
  let words;
  let act = null;
  if (main) {
    words = itemWords(current, main);
    act = main.act;
  } else if (lane.waits?.room) {
    words = ['Waits until the lane limit has room', ...((lane.tickets ?? []).length ? [' · holds ', ...heldList(own, lane)] : [])];
  } else if (live) {
    words = [{ b: live }, ` · ${sessionState(lane)?.word ?? 'working'}`];
  } else if ((lane.tickets ?? []).length) {
    words = ['Holds ', ...heldList(own, lane)];
  } else {
    words = [LANE_STATES[key]?.meaning ? `${LANE_STATES[key].word}: ${LANE_STATES[key].meaning}` : 'Holds nothing'];
  }
  return { id: lane.id, key, pools: Array.isArray(lane.pools) ? lane.pools : [], words, act, first: Boolean(main) };
}

const byNumber = (a, b) => Number(/\d+$/.exec(a.id)?.[0] ?? 0) - Number(/\d+$/.exec(b.id)?.[0] ?? 0) || a.id.localeCompare(b.id);

function laneRows(current, now = Date.now()) {
  const lanes = (Array.isArray(current?.lanes) ? current.lanes : []).filter(
    (lane) => lane.session || lane.landing || (lane.tickets ?? []).length || lane.waits,
  );
  const items = safe(() => laneItems(current, now), []);
  const rows = lanes.map((lane) => laneRow(current, lane, items));
  const weight = (row) => items.find((item) => item.lane === row.id && row.first)?.weight ?? 99;
  return rows.sort((a, b) => (a.first === b.first ? (a.first ? weight(a) - weight(b) : 0) || byNumber(a, b) : a.first ? -1 : 1));
}

const timeless = (parts) => JSON.stringify(parts, (key, value) => (value && typeof value === 'object' && ('span' in value || 'ago' in value) ? '·' : value));

const rowsBlock = el('div', { class: 'ovw-blk' });
let rowsKey = null;

function drawRows() {
  const current = state;
  const rows = current && Array.isArray(current.lanes) ? laneRows(current) : null;
  const limits = current?.limits;
  const planTab = activeTab() === 'plan';
  const key = JSON.stringify([rows && rows.map((row) => [row.id, row.key, row.pools, timeless(row.words), row.act]), limits?.running?.machine, limits?.effective, planTab]);
  if (key === rowsKey) return;
  rowsKey = key;
  redraw(rowsBlock, () => {
    const count = isNum(limits?.running?.machine) && isNum(limits?.effective) ? ` · ${limits.running.machine} of ${limits.effective}` : '';
    const list = !rows
      ? el('p', { class: 'ovw-note' }, 'The lanes are not read yet.')
      : !rows.length
        ? el('p', { class: 'ovw-note' }, 'No lane on this machine holds a ticket or waits.')
        : el(
            'ul',
            { class: 'ovw-lrows' },
            rows.map((row) =>
              el(
                'li',
                { class: 'ovw-lrow', dataset: { lane: row.id } },
                el('span', { class: 'ovw-who' }, row.id, row.pools.map((name) => el('span', { class: 'chip pool' }, name))),
                el('span', { class: 'ovw-what' }, lanePill(row.key), partsNode(row.words)),
                actionButton(row.act, { key: `lane:${row.id}` }),
              ),
            ),
          );
    rowsBlock.replaceChildren(
      el('h4', {}, el('b', {}, 'Active on this machine'), count),
      list,
      el(
        'button',
        { type: 'button', class: 'btn lk ovw-jump', dataset: { jump: 'tab:plan:lanes', ovKey: 'lanes:jump' } },
        `Start, pause or stop lanes in the Lanes block${planTab ? '' : ' of the Plan tab'}`,
        useIcon('arrow'),
      ),
    );
  });
}

function limitError(which, text) {
  const line = String(text ?? '').split('\n')[0];
  if (/^the line is .* now, not .*: read the header again/.test(line)) return 'its line changed on another board meanwhile; the field shows the new one at the next read';
  if (/^the account type is not read/.test(line)) return 'the account type is not read yet';
  if (/does not know its machine name/.test(line)) return 'the board does not know this machine yet';
  if (namesLimitsFile(line)) return limitsReason(line);
  return reasonWords(line, { state });
}

function makeField(which) {
  const spec = FIELDS[which];
  const id = `limit-${which}`;
  const extra = el('span', {});
  const label = spec.lane
    ? el(
        'label',
        { for: id, title: which === 'machine' ? `This machine’s limit, saved in ${LIMITS_FILE_WORDS}` : null },
        spec.label,
        which === 'machine' ? null : ' ',
        which === 'machine' ? null : extra,
      )
    : null;
  const input = el('input', {
    type: 'text',
    id,
    inputmode: 'numeric',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '6',
    'aria-label': spec.aria,
    'aria-describedby': `${id}-msg`,
  });
  const save = el('button', { type: 'button', class: 'btn', hidden: true }, 'Save');
  const wrap = el('span', { class: 'ovw-lf', dataset: { which, key: `limit:${which}` } }, label, input, spec.unit ? el('span', {}, spec.unit) : null, save);
  const msg = el('p', { class: 'ovw-msg', id: `${id}-msg`, role: 'status', hidden: true });
  const field = { which, spec, id, wrap, label, extra, input, save, msg, name: null, shown: null, base: null, baseName: null, held: false, typed: false, bad: false, entry: null, gave: [], enabled: false };

  input.addEventListener('input', () => onInput(field));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit(field);
    } else if (event.key === 'Escape' && (field.typed || field.bad)) {
      event.preventDefault();
      event.stopPropagation();
      revert(field);
    }
  });
  save.addEventListener('click', () => {
    if (save.getAttribute('aria-disabled') === 'true') {
      input.focus();
      return;
    }
    commit(field);
  });
  return field;
}

const startOf = (field) => (field.held ? field.base : field.shown);

const lead = (field) => el('b', {}, field.spec.lead);

function say(field, kind, words) {
  if (!kind) {
    field.msg.hidden = true;
    field.msg.className = 'ovw-msg';
    field.msg.replaceChildren();
    return;
  }
  field.msg.className = `ovw-msg ${kind}`;
  field.msg.replaceChildren(lead(field), words);
  field.msg.hidden = false;
}

const waitsNow = (field) => fieldLook({ typed: field.typed, bad: field.bad, entry: field.entry, which: field.which }).border === 'waits' || (Boolean(field.pending) && !field.typed && !field.bad);

function look(field) {
  const shown = fieldLook({ typed: field.typed, bad: field.bad, entry: field.entry, which: field.which });
  field.input.classList.toggle('typed', shown.border === 'typed');
  field.input.classList.toggle('waits', waitsNow(field));
  if (field.bad) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
  field.save.hidden = !shown.save;
  if (shown.saveOff) field.save.setAttribute('aria-disabled', 'true');
  else field.save.removeAttribute('aria-disabled');
  if (shown.message) say(field, shown.message === 'typed' ? 'typed' : 'bad', LIMIT_WORDS[shown.message]);
  else say(field, null);
}

function onInput(field) {
  const text = field.input.value.trim();
  if (!field.typed && !field.bad) {
    field.base = field.shown;
    field.baseName = field.name;
    field.held = true;
  }
  if (text === String(startOf(field) ?? '')) {
    field.typed = false;
    field.bad = false;
    look(field);
    return;
  }
  field.typed = true;
  field.bad = !validLimit(text, field.which);
  look(field);
}

function revert(field) {
  field.typed = false;
  field.bad = false;
  field.base = null;
  field.baseName = null;
  field.held = false;
  field.input.value = field.shown === null ? '' : String(field.shown);
  look(field);
}

function setAgain(field, value) {
  field.input.value = String(value);
  onInput(field);
  commit(field);
}

function commit(field) {
  if (!field.enabled) return;
  const text = field.input.value.trim();
  const from = startOf(field);
  if (text === String(from ?? '')) {
    revert(field);
    return;
  }
  if (!validLimit(text, field.which)) {
    field.typed = true;
    field.bad = true;
    look(field);
    return;
  }
  const value = valueOfText(text);
  const name = field.baseName ?? field.name;
  let became;
  const target = limitTarget({ which: field.which, name, value, now: from });
  const entry = give(
    'limit-save',
    target,
    field.spec.lane ? { key: `limit:${field.which}`, cmds: 'limits', where: 'from the lane limits' } : { key: `limit:${field.which}`, cmds: 'load-warning', where: 'from the load warning' },
    (own) => {
      const expect = expectAtSend(own, field.gave, from ?? null);
      return call(
        '/api/limits/save',
        field.spec.lane ? { which: field.which, name, lanes: text, expect } : { which: 'warning', field: field.which, name, value: text, expect },
        own.id,
      );
    },
    {
      label: limitKind(field.which),
      title: limitWord(value, field.which),
      verbWord: limitWord(value, field.which),
      object: value === null ? 'empty' : String(value),
      spoken: limitWord(value, field.which),
      again: false,
      doneText: DONE_LINES.limit,
      refuse: (answer) => {
        const current = answer.json?.current;
        if (isConflict(answer.status, current, field.which)) {
          became = current === '' ? null : Number(current);
          return conflictReason(field.which, current);
        }
        return limitError(field.which, answer.json?.error ?? `the board answered ${answer.status}`);
      },
      actions: (own) =>
        own.phase === 'refused'
          ? [{ id: 'again', label: own.target.value === null ? 'Empty it again' : `Set ${own.target.value} again`, run: () => setAgain(field, own.target.value ?? '') }]
          : [],
      onDone: (own) => {
        field.shown = own.target.value;
        if (field.input.value.trim() === String(own.target.value ?? '')) {
          field.typed = false;
          field.bad = false;
          field.base = null;
          field.baseName = null;
          field.held = false;
        } else if (field.typed) {
          field.base = own.target.value;
          field.baseName = own.target.name;
        }
        look(field);
      },
      onRefused: (own) => {
        if (became !== undefined) field.shown = became;
        own.target.now = field.shown ?? (field.spec.lane ? own.target.now : null);
        field.typed = false;
        field.bad = false;
        field.base = null;
        field.baseName = null;
        field.held = false;
        field.input.value = field.shown === null ? '' : String(field.shown);
        look(field);
      },
    },
  );
  field.entry = entry;
  if (!field.gave.includes(entry)) field.gave = [...field.gave.slice(-19), entry];
  field.typed = false;
  field.bad = false;
  field.base = null;
  field.baseName = null;
  field.held = false;
  look(field);
}

function show(field, { value, enabled, waits = false }) {
  field.enabled = enabled;
  field.input.disabled = !enabled;
  field.pending = waits;
  field.input.classList.toggle('waits', waitsNow(field));
  if (field.typed || field.bad || holding(field.entry)) {
    if (!holding(field.entry) && (isNum(value) || !field.spec.lane)) field.shown = isNum(value) ? value : null;
    return;
  }
  field.shown = isNum(value) ? value : null;
  const text = field.shown === null ? '' : String(field.shown);
  if (field.input.value !== text) field.input.value = text;
}

const account = makeField('account');
const machine = makeField('machine');
const warnMemory = makeField('memoryGb');
const warnCpu = makeField('cpuPercent');
const warnNote = el('p', { class: 'ovw-msg', hidden: true }, `Load warning: saved in ${LIMITS_FILE_WORDS} · counts from the next start.`);
const warningGroup = el(
  'div',
  { class: 'ovw-lw', role: 'group', 'aria-labelledby': 'flow-warn-h' },
  el('h5', { id: 'flow-warn-h' }, el('b', {}, 'Load warning'), ' · this machine'),
  el('div', { class: 'ovw-lf-row' }, el('span', { class: 'ovw-lw-line' }, 'Warn when one ticket uses more than ', warnMemory.wrap, ' or ', warnCpu.wrap)),
  warnMemory.msg,
  warnCpu.msg,
  originSlot('load-warning'),
  warnNote,
  el('p', { class: 'ovw-note' }, 'Empty: warn only when this machine runs short of memory or CPU.'),
);
const inForce = el('b', {}, '–');
const notes = el('div', { class: 'ovw-lnotes' });
const others = el('p', {});
const limitsBlock = el(
  'div',
  { class: 'ovw-blk', id: 'flow-more', role: 'group', 'aria-labelledby': 'flow-more-h' },
  el('h4', { id: 'flow-more-h' }, el('b', {}, 'Lane limits'), ' · active tickets at once'),
  el('div', { class: 'ovw-lf-row' }, account.wrap, machine.wrap, el('span', { class: 'ovw-inforce' }, 'In force ', inForce, el('span', { class: 'muted' }, 'the smaller limit'))),
  account.msg,
  machine.msg,
  originSlot('limits'),
  notes,
  el('p', { class: 'ovw-note' }, `Each limit caps the active tickets; the smaller one is in force. A change is saved in ${LIMITS_FILE_WORDS} of this checkout and counts from the next start; no landing.`),
  warningGroup,
  el(
    'details',
    { class: 'ovw-more', dataset: { ovKey: 'limits:more' } },
    el('summary', {}, 'More about the limits'),
    el('p', {}, 'Counted as active: working, in the gate and landing. A Claude session that works a ticket outside the lanes counts too.'),
    others,
  ),
);

let notesKey = null;

function drawLimits() {
  const limits = state?.limits ?? null;
  const acc = limits?.account ?? null;
  const mac = limits?.machine ?? null;
  const typeKnown = Boolean(acc?.type) && isNum(acc?.value);
  account.name = typeKnown ? acc.type : null;
  machine.name = mac?.name ?? null;
  account.extra.textContent = acc?.type ? `(${acc.type})` : '';
  show(account, { value: acc?.value, enabled: Boolean(limits) && typeKnown });
  show(machine, { value: mac?.value, enabled: Boolean(limits) && isNum(mac?.value) && Boolean(mac?.name) });
  const warning = limits?.warning ?? null;
  const warnEnabled = Boolean(limits) && !limits.problem && Boolean(mac?.name) && Boolean(warning);
  warnMemory.name = mac?.name ?? null;
  warnCpu.name = mac?.name ?? null;
  show(warnMemory, { value: warning?.memoryGb?.value ?? null, enabled: warnEnabled });
  show(warnCpu, { value: warning?.cpuPercent?.value ?? null, enabled: warnEnabled });
  warnNote.hidden = true;
  inForce.textContent = isNum(limits?.effective) ? String(limits.effective) : '–';
  const lines = [];
  if (!limits) lines.push(['', 'The lane limits are read with the board’s state.']);
  else {
    if (limits.problem) lines.push(['bad', `${LIMITS_FILE_WORDS} is refused, so Start all starts nothing: ${limitsReason(limits.problem)}.`]);
    if (!typeKnown) lines.push(['', 'Account type not read yet: no usage reading.']);
    else if (acc.from === 'lowest') lines.push(['', `No limit set for ${acc.type} accounts; showing the lowest. Saving sets one.`]);
    if (mac?.from === 'default') lines.push(['', 'No limit set for this machine; showing the default. Saving sets one.']);
    if (acc?.heldBy) lines.push(['', `${acc.heldBy.host} sets ${acc.heldBy.lanes}, this machine ${acc.value} -- the smaller holds.`]);
    if (limits.source === 'defaults') lines.push(['', `No limits are set: the flow’s defaults count. Saving writes them to ${LIMITS_FILE_WORDS}.`]);
  }
  const theirs = limits?.running?.others ?? [];
  const otherWords = theirs.length
    ? theirs.map((one, index) => {
        const name = theirs.length > 1 ? `Another machine (${index + 1} of ${theirs.length})` : 'Another machine';
        const read = isNum(one.ageMinutes) ? `, read ${one.ageMinutes} min ago` : '';
        return `${name}: ${plural(one.lanes ?? 0, 'lane')}${read}.`;
      })
    : ['No other machine counts lanes on this account now.'];
  const key = JSON.stringify([lines, otherWords]);
  if (key === notesKey) return;
  notesKey = key;
  notes.replaceChildren(...lines.map(([kind, words]) => el('p', { class: kind ? `ovw-msg ${kind}` : 'ovw-msg' }, words)));
  others.replaceChildren(...otherWords.flatMap((words, index) => [index ? el('br') : null, words]).filter(Boolean));
}

panel('lanes', [rowsBlock, limitsBlock]);

function drawCard() {
  answer('lanes', lanesAnswer(state, { planTab: activeTab() === 'plan' }));
}

function draw() {
  drawCard();
  whenFree('panel:lanes', drawRows);
  drawLimits();
}

onJump('limits', () => {
  openAnswer('lanes');
  reveal(limitsBlock, { block: 'center' });
  return true;
});

draw();
document.addEventListener('board:state', (event) => {
  state = event.detail?.state ?? null;
  draw();
});
document.addEventListener('board:tab', () => draw());

document.addEventListener('board:commands', () => {
  for (const field of [account, machine, warnMemory, warnCpu]) {
    const phase = field.entry?.phase ?? null;
    if (field.phaseSeen !== phase) {
      field.phaseSeen = phase;
      look(field);
    }
  }
});
