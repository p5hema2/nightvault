// managed by the flow -- an update replaces this file

import {
  COMMAND_PHASES,
  DONE_TEXT,
  NO_REPLY_WORDS,
  STEP_WORDS,
  cancelledWords,
  clockSpan,
  commandId,
  doneWords,
  el,
  failedWords,
  flash,
  folderName,
  laneLabel,
  lapsedWords,
  PAGE_ID,
  pollNow,
  reasonWords,
  refusalLine,
  request,
  reveal,
  runningWords,
  sessionState,
  span,
  useIcon,
  waitsWords,
} from './shared.js';
import { CANCELLED_WORDS as CANCELLED, FROM_ANOTHER_TAB, FROM_ELSEWHERE, NO_TRACE_WORDS, PANEL_FOOT, cancelRefusedWords, confirmWords, kindWords, reasonCodeWords } from './words.mjs';
import { laneState, startSteps } from './pools.mjs';
import * as rules from './commands.mjs';
import { VERBS, commandTitle, isVerb, judge, offerShort, sectionOfTicket, targetKey, tipCommand, verbLabel } from './verbs.mjs';

const PIN_KEY = 'board-commands-pin';
const DRAFTS_KEY = 'board-command-drafts';
const TOOK_SHOW_MS = 2500;
const RING_MS = 1000;
const GONE_NOTE_MS = 4000;
const HIDDEN_CARD_MS = 1500;
const OUTPUT_LINES = 12;
const OUTPUT_RENDER_MS = 200;
const KEEP_ENTRIES = 120;
const EXPLAIN = 'Every command given on the board shows here until it ends; those on one lane, ticket or block run in turn.';

const entries = [];
const byId = new Map();
const seen = new Set();
const observed = new Set();
const pending = new Set();
let state = null;
let sequence = 0;
let tab = 'now';
let open = false;
let pinned = readPin();
let flashNote = null;
let goneNote = null;
let renderQueued = false;
let earlier = false;
let popState = null;
let streamMode = null;
let outputTimer = null;

const $ = (id) => document.getElementById(id);
const chip = $('cmd-chip');
const panel = $('cmdp');
const layout = $('layout') ?? document.querySelector('.layout');
const nowRoot = $('action');
const finRoot = $('cmdp-fin');
const topRoot = $('cmdp-top');
const footRoot = $('cmdp-foot');
const popHost = $('cmd-pop');
export const liveEl = $('cmd-polite');
export function feedState(next) {
  state = next;
}
const alertEl = $('cmd-assertive');
const wide = window.matchMedia('(min-width: 1600px)');
const narrow = window.matchMedia('(max-width: 720px)');

const mountedEl = el('div', { class: 'cp-mounted' });
const groupsEl = el('div', { class: 'cp-groups' });
nowRoot.append(mountedEl, groupsEl);

function readPin() {
  try {
    return localStorage.getItem(PIN_KEY) === '1';
  } catch {
    return false;
  }
}
function writePin(value) {
  try {
    localStorage.setItem(PIN_KEY, value ? '1' : '0');
  } catch {}
}

const msOf = (value) => (typeof value === 'number' ? value : Date.parse(value) || 0);
const secondsOf = (from, to = Date.now()) => Math.max(0, Math.round((msOf(to) - msOf(from)) / 1000));
const isOpen = (entry) => rules.isLive(entry) || (entry.foreign === true && entry.phase === 'choose' && entry.chosen !== true);
const lastLine = (text) => String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? '';
const laneIdOf = (lane) => String(lane ?? '').slice(String(lane ?? '').lastIndexOf('/') + 1);

function say(text, assertive = false) {
  const node = assertive ? alertEl : liveEl;
  if (!node || !text) return;
  node.textContent = '';
  queueMicrotask(() => {
    node.textContent = text;
  });
}

const spokenOf = (entry) => entry.spoken ?? (entry.object ? `${entry.label} of ${entry.object}` : entry.label);

function announce(entry) {
  if (entry.foreign) return;
  const mark = `${entry.phase}:${entry.place ?? ''}:${entry.taking ? 'taking' : ''}:${entry.tookAt ? 'took' : ''}`;
  if (entry.said === mark) return;
  entry.said = mark;
  const who = spokenOf(entry);
  switch (entry.phase) {
    case 'waits':
      say(`${who} waits, ${waitsWords(entry.place ?? 1).replace('waits · ', '')}.`);
      break;
    case 'running':
      say(`${who} runs.`);
      break;
    case 'done':
      if (entry.tookAt) say(`${who} ${entry.sawTaking ? 'took effect' : 'is done'}.`);
      else if (!entry.taking) say(`${who} is done.`);
      break;
    case 'cancelled':
      say(`${who} is cancelled.`);
      break;
    case 'refused':
      say(`${who} refused: ${reasonText(entry)}.`, true);
      break;
    case 'failed':
      say(`${who} failed: ${reasonText(entry)}.`, true);
      break;
    case 'choose':
      say(`${who} asks you to choose.`, true);
      break;
    case 'noreply':
      if (entry.lost) say(`${who} has no reply yet.`, true);
      break;
    default:
  }
}

const reasonText = (entry) => reasonWords(entry.reason, { state, label: verbLabel }).replace(/[.\s]+$/, '');

function phaseText(entry, at = Date.now()) {
  switch (entry.phase) {
    case 'accepted':
      return COMMAND_PHASES.accepted;
    case 'waits':
      return waitsWords(entry.place ?? 1);
    case 'running':
      return rules.checkingText(entry, at) ?? runningWords(secondsOf(entry.started ?? entry.given, at));
    case 'done': {
      if (entry.tookAt && entry.sawTaking) return COMMAND_PHASES.took;
      const base = doneWords(secondsOf(entry.started ?? entry.given, entry.ended));
      return entry.taking ? `${base} · ${COMMAND_PHASES.taking}` : base;
    }
    case 'refused':
      return COMMAND_PHASES.refused;
    case 'failed':
      return failedWords(secondsOf(entry.started ?? entry.given, entry.ended));
    case 'noreply':
      return `${COMMAND_PHASES.noreply} · ${clockSpan(secondsOf(entry.sentAt ?? entry.given, at))}`;
    case 'choose':
      return COMMAND_PHASES.choose;
    case 'cancelled':
      return COMMAND_PHASES.cancelled;
    default:
      return entry.phase;
  }
}

const phaseClass = (entry) => (entry.phase === 'cancelled' ? 'waits' : entry.phase);

function lineLabel(entry) {
  return `${entry.title}: ${phaseText(entry)}`;
}

function laneOfEntry(entry) {
  if (!entry.key.startsWith('lane:')) return null;
  const id = laneIdOf(entry.key.slice('lane:'.length));
  return (state?.lanes ?? []).find((lane) => lane.id === id) ?? null;
}

function stepsOf(entry) {
  const own = rules.recordSteps(entry);
  if (own) return own;
  if (entry.phase !== 'running' || !/-start$/.test(entry.verb)) return null;
  const ticket = entry.target?.ticket;
  const lanes = state?.lanes ?? [];
  const lane = lanes.find((one) => one.start && ((ticket && one.start.ticket === ticket) || (entry.target?.lane && laneIdOf(entry.target.lane) === one.id)));
  if (!lane) return null;
  return startSteps(lane.start).map((step) => ({ ...step, word: STEP_WORDS[step.word] ?? step.word }));
}

function stepsNode(steps) {
  const at = steps.findIndex((step) => step.current);
  const parts = [];
  steps.forEach((step, index) => {
    if (index) parts.push(' → ');
    if (index < at) parts.push(step.word, ' ', useIcon('check', { size: 12 }));
    else if (index === at) parts.push(el('span', { class: 'cur' }, `${step.word} ${step.length ?? ''}`.trim()));
    else parts.push(step.word);
  });
  return parts;
}

function whyOf(entry) {
  return rules.whyWaits(entry, rules.aheadOf(entry, (id) => byId.get(id)));
}

function detailOf(entry) {
  if (entry.cancelNote && isOpen(entry)) return { text: entry.cancelNote, bad: true };
  switch (entry.phase) {
    case 'waits':
      return { text: whyOf(entry) };
    case 'accepted':
      return { text: null };
    case 'running': {
      const steps = stepsOf(entry);
      if (steps) return { steps };
      if (entry.step === 'checking') return { text: null };
      const line = lastLine(entry.out?.stderr) || lastLine(entry.out?.stdout);
      if (line) return { text: reasonWords(line, { state }), out: true };
      return { text: entry.runningText ?? null };
    }
    case 'done':
      return { text: entry.result ?? entry.doneText ?? DONE_TEXT[entry.verb] ?? null };
    case 'refused':
    case 'failed':
      return { text: refusalLine(entry.verb, entry.reason, { state, label: verbLabel, target: entry.target }), bad: true };
    case 'noreply':
      return { text: entry.found === false ? noTraceText(entry) : NO_REPLY_WORDS, bad: true };
    case 'choose':
      return { text: entry.offers?.length ? null : null, choose: true };
    case 'cancelled':
      return { text: entry.reason };
    default:
      return { text: null };
  }
}

function noTraceText(entry) {
  const lane = laneOfEntry(entry);
  const shows = lane ? `${entry.object} still shows ${(laneState(lane, state)?.word ?? sessionState(lane)?.word ?? 'its old state').toLowerCase()}` : 'the board shows no trace of it';
  return NO_TRACE_WORDS(Math.round(rules.RESOLVE_MS / 1000), shows);
}

function snapshot() {
  const edits = state?.edits ?? {};
  return { stamp: state?.planStamp ?? null, revision: state?.poolsRevision ?? null, commits: edits.commits ?? null, tickets: Object.keys(edits.tickets ?? {}), runs: (state?.actions?.running ?? []).map((run) => run.id) };
}

function normOrigin(origin, entry) {
  const given = typeof origin === 'string' ? { key: origin } : (origin ?? {});
  const verbKey = isVerb(entry.verb) ? `${entry.verb} ${targetKey(entry.verb, entry.target)}` : null;
  const key = [given.key, verbKey].flat().filter(Boolean);
  return { ...given, key: [...new Set(key)], cmds: given.cmds ?? entry.key, where: given.where ?? 'from its row' };
}

function titleOfCommand(verb, target, opts) {
  if (opts.title) return opts.title;
  if (isVerb(verb)) return commandTitle(verb, target, state);
  return opts.label ?? verbLabel(verb);
}

export function give(kind, target = {}, origin = null, send = null, opts = {}) {
  const verb = opts.verb ?? kind;
  const key = opts.key ?? rules.keyOf(verb, target);
  const sig = opts.sig ?? null;
  const same = rules.findSame(entries, verb, key, target, sig);
  if (same) {
    ring(same);
    say(`${same.object ? `${same.label} of ${same.object}` : same.label} is already given.`);
    return same;
  }
  const label = opts.label ?? verbLabel(verb);
  const title = titleOfCommand(verb, target, opts);
  const entry = {
    id: opts.id ?? commandId(),
    seq: (sequence += 1),
    key,
    kind,
    verb,
    target,
    sig,
    label,
    title,
    object: opts.object ?? (title.startsWith(label) ? title.slice(label.length).trim() : ''),
    spoken: opts.spoken ?? null,
    origin: null,
    phase: 'accepted',
    place: null,
    waitsFor: null,
    steps: [],
    step: null,
    stepAt: null,
    srv: null,
    given: Date.now(),
    started: null,
    sentAt: null,
    ended: null,
    sent: false,
    quick: opts.quick ?? isVerb(verb),
    send: send ?? sendAction,
    opts,
    runningText: opts.runningText ?? null,
    doneText: opts.doneText ?? null,
    result: null,
    reason: null,
    offers: null,
    run: null,
    runId: null,
    out: null,
    foreign: Boolean(opts.foreign),
    lines: 0,
  };
  entry.origin = normOrigin(origin, entry);
  entries.push(entry);
  byId.set(entry.id, entry);
  if (opts.draft) keepDraft(opts.draft.id, opts.draft.data);
  begin(entry);
  renderNow([entry]);
  announce(entry);
  trim();
  return entry;
}

function trim() {
  const closed = entries.filter((entry) => !isOpen(entry));
  const over = closed.length - KEEP_ENTRIES;
  for (const gone of closed.slice(0, Math.max(0, over))) {
    entries.splice(entries.indexOf(gone), 1);
    byId.delete(gone.id);
    seen.delete(gone.id);
  }
}

export const entriesOf = (key) => entries.filter((entry) => entry.key === key && isOpen(entry));
export const openEntries = () => entries.filter(isOpen);
export const entryOf = (id) => byId.get(id) ?? null;

export function judgeVerb(verb, target = {}) {
  return judge(state, verb, target, openEntries());
}

export function sendAction(entry) {
  return request('/api/action', { method: 'POST', body: { verb: entry.verb, ...entry.target }, timeout: rules.STARTED_WITHIN_MS, command: entry.id });
}

async function begin(entry) {
  entry.sent = true;
  entry.sentAt = Date.now();
  entry.phase = 'accepted';
  entry.before = snapshot();
  announce(entry);
  let answer;
  try {
    answer = await entry.send(entry);
  } catch (error) {
    answer = { ok: false, status: 0, json: { error: `The request failed: ${error?.message ?? error}` } };
  }
  settle(entry, answer);
}

const refusalText = (got) => got.json?.error ?? `The board server answered ${got.status}.`;

function settle(entry, answer) {
  if (entry.ended && entry.phase !== 'choose') return;
  const got = answer && typeof answer === 'object' ? answer : { ok: true, status: 200, json: {} };
  const json = got.json ?? {};
  if (got.status === 0) {
    if (!entry.answered) lost(entry, json.error);
    return;
  }
  entry.answered = true;
  if (got.ok && json.command?.id) {
    applyRecord(entry, json.command);
    return;
  }
  const outcome = entry.opts.outcome ? entry.opts.outcome(got, entry) : got;
  if (!outcome.ok) {
    entry.reasonCode = outcome.json?.reason ?? null;
    refuse(entry, entry.opts.refuse?.(outcome) ?? refusalText(outcome));
    return;
  }
  finishWith(entry, outcome);
}

function finishWith(entry, got, { ended = null, quiet = false } = {}) {
  const json = got.json ?? {};
  entry.answerStamp ??= json.stamp ?? json.planStamp;
  entry.revision ??= json.revision;
  const after = entry.opts.after?.(entry, got);
  if (after?.result) entry.result = after.result;
  if (!quiet) pollNow();
  finish(entry, { ended, quiet });
}

function lost(entry, text) {
  Object.assign(entry, { phase: 'noreply', lost: true, lookups: 0, reason: text ?? 'the board did not reply' });
  queueRender([entry]);
  announce(entry);
}

function finish(entry, { ended = null, quiet = false } = {}) {
  if (entry.ended) return;
  const at = ended ?? Date.now();
  Object.assign(entry, { phase: 'done', ended: at, taking: !quiet, doneAt: Date.now() });
  entry.opts.onDone?.(entry);
  if (entry.opts.draft) dropDraft(entry.opts.draft.id);
  dropOwnRun(entry);
  if (quiet) Object.assign(entry, { tookAt: at, shown: false });
  else {
    pollNow();
    if (rules.tookEffect(entry, state)) took(entry, true);
    else entry.sawTaking = true;
  }
  announce(entry);
  queueRender([entry]);
}

function took(entry, atOnce = false) {
  if (entry.tookAt) return;
  Object.assign(entry, { taking: false, tookAt: Date.now() });
  if (!atOnce) entry.sawTaking = true;
  signalEnd(entry, 'took');
  announce(entry);
}

function refuse(entry, text, { phase = 'refused', ended = null } = {}) {
  if (entry.ended) return;
  Object.assign(entry, { phase, ended: ended ?? Date.now(), reason: text, taking: false });
  entry.opts.onRefused?.(entry);
  dropOwnRun(entry);
  for (const next of entries.filter((one) => one.key === entry.key && one.opts.follows && one.phase === 'waits' && one.srv && one.seq > entry.seq)) {
    next.followed = next.opts.followText ?? 'it followed a command that was refused';
    cancel(next.id);
  }
  signalEnd(entry, phase);
  announce(entry);
  if (!entry.foreign) pollNow();
  queueRender([entry]);
}

function dropOwnRun(entry) {
  const running = state?.actions?.running;
  if (!entry.runId || !Array.isArray(running)) return;
  const run = entry.run ?? running.find((one) => one.id === entry.runId);
  state.actions.running = running.filter((one) => one.id !== entry.runId);
  if (run) state.actions.recent = [{ ...run, ended: run.ended ?? new Date().toISOString() }, ...(state.actions.recent ?? []).filter((one) => one.id !== run.id)];
}

function cancelledNow(entry, rec) {
  if (entry.ended) return;
  if (entry.followed) {
    refuse(entry, entry.followed, { ended: Date.parse(rec.ended) || null });
    return;
  }
  const ahead = rules.aheadOf(entry, (id) => byId.get(id));
  const ran = entry.phase === 'running';
  const reason = ran ? (entry.step === 'checking' ? CANCELLED.checking : CANCELLED.running) : cancelledWords(ahead ? (ahead.label ?? verbLabel(ahead.verb)) : null);
  Object.assign(entry, { phase: 'cancelled', ended: Date.parse(rec.ended) || Date.now(), reason, taking: false });
  entry.opts.onCancel?.(entry);
  dropOwnRun(entry);
  signalEnd(entry, 'cancelled');
  announce(entry);
  queueRender([entry]);
}

function applyRecord(entry, rec) {
  if (!rec?.id || !rules.isNewer(entry.srv, rec)) return;
  const stepWas = entry.step;
  const fields = rules.recordFields(rec);
  Object.assign(entry, fields, { answered: true, lost: false, lookups: 0 });
  if (fields.step !== stepWas) entry.stepAt = Date.now();
  if (rec.started) entry.started = Date.parse(rec.started) || entry.started;
  if (isVerb(rec.kind)) entry.runId ??= rec.id;
  const next = rules.phaseOfRecord(rec);
  const ended = Date.parse(rec.ended) || null;
  const quiet = Boolean(entry.foreign) || entry.adopted === true;
  switch (next.phase) {
    case 'waits':
    case 'running': {
      const changed = entry.phase !== next.phase;
      entry.phase = next.phase;
      entry.cancelNote = null;
      if (changed) announce(entry);
      queueRender([entry]);
      break;
    }
    case 'done':
      finishWith(entry, gotOf(entry, rec), { ended, quiet });
      break;
    case 'cancelled':
      cancelledNow(entry, rec);
      break;
    case 'choose':
      Object.assign(entry, { phase: 'choose', offers: rec.offers, offersUntil: next.until, ended: null, listing: entry.out?.stdout ?? '' });
      dropOwnRun(entry);
      signalEnd(entry, 'choose');
      announce(entry);
      queueRender([entry]);
      readOutput(entry);
      break;
    case 'lapsed': {
      const clock = new Date(next.until);
      const at = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
      refuse(entry, lapsedWords(at, entry.label), { ended });
      entry.lapsed = true;
      break;
    }
    case 'failed': {
      const got = gotOf(entry, rec);
      const run = isVerb(rec.kind);
      refuse(entry, run ? got.json.error : (entry.opts.refuse?.(got) ?? got.json.error), { phase: 'failed', ended });
      if (run) readOutput(entry);
      break;
    }
    default: {
      const got = gotOf(entry, rec);
      refuse(entry, entry.opts.refuse?.(got) ?? got.json.error, { ended });
    }
  }
}

const gotOf = (entry, rec) => {
  const answer = rules.answerOfRecord(rec);
  return entry.opts.outcome ? entry.opts.outcome(answer, entry) : answer;
};

function entryFromRecord(rec) {
  const kind = rec.kind;
  const target = rec.target ?? {};
  const verbed = isVerb(kind);
  const words = kindWords(kind, target);
  const label = verbed ? verbLabel(kind) : words.label;
  const title = verbed ? commandTitle(kind, target, state) : [words.label, words.object].filter(Boolean).join(' ');
  const entry = {
    id: rec.id,
    seq: (sequence += 1),
    key: rec.key ?? rules.keyOf(kind, target),
    kind,
    verb: kind,
    target,
    sig: null,
    label,
    title,
    object: verbed ? (title.startsWith(label) ? title.slice(label.length).trim() : '') : words.object,
    spoken: null,
    origin: null,
    phase: 'accepted',
    place: null,
    waitsFor: null,
    given: msOf(rec.given) || Date.now(),
    started: null,
    sentAt: null,
    ended: null,
    sent: true,
    answered: true,
    quick: true,
    send: null,
    opts: {},
    result: null,
    reason: null,
    offers: null,
    run: null,
    runId: verbed ? rec.id : null,
    out: null,
    foreign: !rules.isOwn(rec, PAGE_ID),
    adopted: true,
    lines: 0,
    srv: null,
    steps: [],
    step: null,
    stepAt: null,
  };
  entry.origin = normOrigin({ where: rec.page ? FROM_ANOTHER_TAB : FROM_ELSEWHERE, cmds: entry.key }, entry);
  entries.push(entry);
  byId.set(entry.id, entry);
  return entry;
}

function takeRecord(rec) {
  if (!rec?.id) return;
  const entry = byId.get(rec.id) ?? entryFromRecord(rec);
  applyRecord(entry, rec);
}

function syncRecords() {
  const list = state?.commands;
  if (!list) return;
  for (const rec of [...(list.recent ?? [])].reverse()) takeRecord(rec);
  for (const rec of list.open ?? []) takeRecord(rec);
  trim();
}

async function lookup(entry) {
  if (entry.looking) return;
  entry.looking = true;
  const answer = await request(`/api/command?id=${encodeURIComponent(entry.id)}`);
  entry.looking = false;
  if (entry.ended && entry.phase !== 'choose') return;
  if (answer.ok && answer.json?.command) applyRecord(entry, answer.json.command);
  else if (answer.status === 404) entry.lookups = (entry.lookups ?? 0) + 1;
}

function checkTaking() {
  for (const entry of entries) {
    if (entry.phase !== 'done' || !entry.taking) continue;
    if (rules.tookEffect(entry, state) || Date.now() - entry.doneAt >= rules.TAKING_EFFECT_MS) took(entry);
  }
}

function lapseOffers() {
  for (const entry of entries) {
    if (entry.phase !== 'choose' || entry.chosen || !entry.offersUntil || Date.now() < entry.offersUntil) continue;
    const clock = new Date(entry.offersUntil);
    const at = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;
    Object.assign(entry, { phase: 'refused', ended: Date.now(), reason: lapsedWords(at, entry.label), lapsed: true });
    announce(entry);
    queueRender([entry]);
  }
}

export async function cancel(id) {
  const entry = byId.get(id);
  if (!entry || entry.ended || entry.cancelling || !entry.srv || !['waits', 'running'].includes(entry.phase)) return;
  entry.cancelling = true;
  entry.cancelNote = null;
  const answer = await request('/api/command/cancel', { method: 'POST', body: { id } });
  entry.cancelling = false;
  if (answer.ok && answer.json?.command) {
    applyRecord(entry, answer.json.command);
    return;
  }
  const json = answer.json ?? {};
  entry.cancelNote = cancelRefusedWords(reasonCodeWords(json.reason, json, json.error));
  say(entry.cancelNote, true);
  queueRender([entry]);
}

export function dismiss(id, { focus = true } = {}) {
  const entry = byId.get(id);
  if (!entry || isOpen(entry)) return;
  const inside = document.activeElement?.closest?.(`[data-cmd="${id}"], [data-ce="${id}"]`);
  entry.dismissed = true;
  seen.add(id);
  queueRender([entry]);
  if (inside && focus) {
    queueMicrotask(() => {
      const at = originEls(entry)[0];
      if (at?.isConnected) at.focus({ preventScroll: true });
    });
  }
}

export function again(id) {
  const entry = byId.get(id);
  if (!entry?.send || isOpen(entry)) return null;
  dismiss(id, { focus: false });
  return give(entry.kind, entry.target, entry.origin, entry.send, { ...entry.opts, verb: entry.verb, key: entry.key });
}

function markSeen(entry) {
  if (seen.has(entry.id)) return;
  seen.add(entry.id);
  queueRender([entry]);
}

export function ring(target) {
  const entry = typeof target === 'string' ? (byId.get(target) ?? entries.find((one) => one.key === target && isOpen(one))) : target;
  if (!entry) return;
  const line = document.querySelector(`.cmdl[data-cmd="${entry.id}"]`);
  if (!line) return;
  line.scrollIntoView({ block: 'nearest' });
  line.classList.add('flash');
  setTimeout(() => line.classList.remove('flash'), RING_MS);
}

async function readOutput(entry) {
  if (!entry.runId || entry.reading) return;
  entry.reading = true;
  entry.during = [];
  const answer = await request(`/api/action?id=${encodeURIComponent(entry.runId)}`);
  entry.reading = false;
  const during = entry.during;
  entry.during = null;
  if (!answer.ok || !answer.json?.run) return;
  if (rules.wantsTail(entry.out, streamMode === 'live')) entry.out = rules.outputAfterRead(rules.outputFromRead(answer.json.stdout, answer.json.stderr, answer.json.sizes), during);
  if (entry.phase === 'choose') entry.listing = entry.out?.stdout ?? '';
  if (entry.phase === 'failed' && entry.srv === 'failed' && isVerb(entry.verb)) {
    entry.reason = lastLine(entry.out?.stderr) || lastLine(entry.out?.stdout) || entry.reason;
  }
  queueRender([entry]);
}

function outputOf(entry) {
  const text = `${entry.out?.stdout ?? ''}${entry.out?.stderr ?? ''}`;
  return text
    .split('\n')
    .filter(Boolean)
    .slice(-OUTPUT_LINES)
    .map((line) => reasonWords(line, { state }) || line)
    .join('\n');
}

function toggleOutput(entry) {
  entry.outputOpen = !entry.outputOpen;
  markSeen(entry);
  if (entry.outputOpen && entry.runId) readOutput(entry);
  queueRender([entry]);
}

function readDrafts() {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
function writeDrafts(value) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(value));
  } catch {}
}
export function keepDraft(id, data) {
  const all = readDrafts();
  all[id] = { data, at: Date.now() };
  writeDrafts(all);
}
export function dropDraft(id) {
  const all = readDrafts();
  if (!(id in all)) return;
  delete all[id];
  writeDrafts(all);
}
export const drafts = () => Object.entries(readDrafts()).map(([id, one]) => ({ id, data: one.data, at: one.at }));

const hasLine = (entry) => Boolean(document.querySelector(`.cmdl[data-cmd="${entry.id}"]`));
const inView = (entry) => entry.inView === true || (open && panelVisible());

function signalEnd(entry, phase) {
  if (entry.foreign || phase === 'cancelled' || (hasLine(entry) && entry.inView)) return;
  if (open && panelVisible() && entry.phase !== 'refused' && entry.phase !== 'failed') return;
  flashNote = { verb: entry.label, object: entry.object || entry.key, phase: phase === 'took' ? 'took' : phase, until: Date.now() + rules.FLASH_MS };
  setTimeout(() => queueRender([]), rules.FLASH_MS + 50);
}

function panelVisible() {
  return !panel.hidden;
}

const wantedKeys = (entry) => [entry.origin.key].flat().filter(Boolean);
const visibleNode = (node) => node.getClientRects().length > 0;

function originEls(entry) {
  const keys = new Set(wantedKeys(entry));
  const all = [...document.querySelectorAll('[data-key]')].filter((node) => keys.has(node.dataset.key) && !node.closest('#cmdp'));
  return [...all.filter(visibleNode), ...all.filter((node) => !visibleNode(node))];
}

const TABS = { worktree: 'live', folder: 'live', sandbox: 'live', repair: 'live' };

function tabOfEntry(entry) {
  if (entry.origin.tab) return entry.origin.tab;
  const first = originEls(entry)[0] ?? document.querySelector(`.cmds[data-cmds="${CSS.escape(entry.origin.cmds)}"]`);
  const id = first?.closest('[role="tabpanel"]')?.id;
  if (id) return id.replace(/^panel-/, '');
  return TABS[entry.key.split(':')[0]] ?? 'plan';
}

function sectionOfEntry(entry) {
  if (entry.origin.section) return entry.origin.section;
  const [kind, ...rest] = entry.key.split(':');
  const id = rest.join(':');
  if (kind === 'section') return id;
  if (kind === 'ticket') return sectionOfTicket(state, id)?.id ?? null;
  if (entry.target?.id && entry.key === 'plan') return sectionOfTicket(state, entry.target.id)?.id ?? (entry.target.section ?? null);
  return null;
}

export function show(id) {
  const entry = typeof id === 'string' ? byId.get(id) : id;
  if (!entry) return;
  markSeen(entry);
  const tabId = tabOfEntry(entry);
  const tabButton = $(`tab-${tabId}`);
  if (tabButton && tabButton.getAttribute('aria-selected') !== 'true') document.dispatchEvent(new CustomEvent('board:select-tab', { detail: { tab: tabId, keepHash: true } }));
  const overlay = entry.origin.overlay;
  if (overlay?.ticket) {
    closePanel();
    if ($('ticket-overlay')?.hidden) document.querySelector(`#panels [data-ticket-id="${CSS.escape(overlay.ticket)}"]`)?.click();
    if (overlay.part) document.dispatchEvent(new CustomEvent('board:ticket-part', { detail: { part: overlay.part } }));
  }
  const find = () => document.querySelector(`.cmdl[data-cmd="${entry.id}"]`) ?? originEls(entry)[0] ?? document.querySelector(`.cmds[data-cmds="${CSS.escape(entry.origin.cmds)}"]`);
  const found = reveal(find, { focus: false });
  const line = document.querySelector(`.cmdl[data-cmd="${entry.id}"]`);
  if (line) flash(line);
  else if (found) flash(found);
}

const PRIORITY = ['choose', 'failed', 'refused', 'noreply', 'running', 'accepted', 'waits', 'done'];
const rank = (entry) => {
  const at = PRIORITY.indexOf(entry.phase);
  return at < 0 ? PRIORITY.length : at;
};

const onOrigin = (entry) =>
  !entry.dismissed &&
  !(entry.foreign && !rules.isLive(entry)) &&
  entry.phase !== 'cancelled' &&
  !(entry.phase === 'done' && !entry.taking && Date.now() - (entry.tookAt ?? entry.ended ?? 0) > TOOK_SHOW_MS) &&
  !entry.chosen;

function markNode(entry, { inline = false } = {}) {
  const phase = phaseClass(entry);
  let glyph = null;
  if (phase === 'waits' && entry.phase !== 'cancelled') glyph = String(entry.place ?? 1);
  else if (phase === 'running') glyph = useIcon('sync', { size: 12, cls: 'spin' });
  else if (phase === 'done') glyph = useIcon('check', { size: 12 });
  else if (phase === 'refused' || phase === 'failed') glyph = '!';
  else if (phase === 'noreply') glyph = '…';
  else if (phase === 'choose') glyph = '?';
  return el('span', { class: `mk${inline ? ' inl' : ''} ph-${phase}`, 'aria-hidden': 'true' }, glyph);
}

function patchMarks() {
  const strongest = new Map();
  for (const entry of entries) {
    if (!onOrigin(entry)) continue;
    for (const key of wantedKeys(entry)) {
      const have = strongest.get(key);
      if (!have || rank(entry) < rank(have)) strongest.set(key, entry);
    }
  }
  const wanted = new Map();
  if (strongest.size) {
    for (const node of document.querySelectorAll('[data-key]')) {
      if (node.closest('#cmdp') || !strongest.has(node.dataset.key)) continue;
      wanted.set(node, strongest.get(node.dataset.key));
    }
  }
  for (const node of document.querySelectorAll('[data-cmd-phase]')) if (!wanted.has(node)) unmark(node);
  for (const [node, entry] of wanted) applyMark(node, entry);
}

function unmark(node) {
  node.classList.remove('has-mk');
  delete node.dataset.cmdPhase;
  delete node.dataset.cmdSig;
  node.querySelector(':scope > .mk')?.remove();
  if (node.dataset.cmdBase !== undefined) {
    if (node.getAttribute('aria-label') === node.dataset.cmdLabel) {
      if (node.dataset.cmdBase) node.setAttribute('aria-label', node.dataset.cmdBase);
      else node.removeAttribute('aria-label');
    }
    delete node.dataset.cmdBase;
    delete node.dataset.cmdLabel;
  }
}

function applyMark(node, entry) {
  const phase = phaseClass(entry);
  const sig = `${phase}:${phase === 'waits' ? (entry.place ?? 1) : ''}`;
  node.classList.add('has-mk');
  node.dataset.cmdPhase = entry.phase;
  if (node.dataset.cmdSig !== sig || !node.querySelector(':scope > .mk')) {
    node.querySelector(':scope > .mk')?.remove();
    node.append(markNode(entry));
    node.dataset.cmdSig = sig;
  }
  const current = node.getAttribute('aria-label');
  if (node.dataset.cmdBase === undefined || current !== node.dataset.cmdLabel) node.dataset.cmdBase = current ?? '';
  const base = node.dataset.cmdBase || node.textContent.replace(/\s+/g, ' ').trim();
  const label = `${base} (${phaseText(entry)})`;
  node.setAttribute('aria-label', label);
  node.dataset.cmdLabel = label;
}

function actionsOf(entry) {
  const acts = [];
  const add = (id, label, run, extra = {}) => acts.push({ id, label, run, ...extra });
  const ended = !isOpen(entry);
  if (entry.srv && (entry.phase === 'waits' || entry.phase === 'running')) add('cancel', 'Cancel', () => cancel(entry.id), { aria: `Cancel ${entry.label} of ${entry.object || entry.key}` });
  if (entry.phase === 'choose') add('choices', 'Show the choices', () => showChoices(entry));
  for (const own of entry.opts.actions?.(entry) ?? []) add(own.id, own.label, () => own.run(entry), { primary: own.primary, aria: own.aria });
  if ((entry.phase === 'failed' || entry.phase === 'noreply') && entry.out) add('output', entry.outputOpen ? 'Hide output' : 'Output', () => toggleOutput(entry));
  if (entry.phase === 'running' && entry.runId && !entry.opts.noOutput) add('output', entry.outputOpen ? 'Hide output' : 'Output', () => toggleOutput(entry));
  if ((entry.phase === 'failed' || entry.phase === 'noreply' || (entry.phase === 'refused' && !entry.lapsed && entry.opts.again)) && entry.opts.again !== false && entry.send) {
    add('again', 'Send again', () => again(entry.id));
  }
  if (ended || (entry.phase === 'noreply' && entry.found === false)) add('dismiss', entry.opts.dismissLabel ?? 'Dismiss', () => dismiss(entry.id), { lk: true });
  return acts;
}

function actButton(entry, act) {
  return el(
    'button',
    {
      type: 'button',
      class: act.primary ? 'btn' : 'btn lk',
      'aria-label': act.aria ?? `${act.label} · ${entry.title}`,
      dataset: { focus: `cmd:${entry.id}:${act.id}` },
      onclick: (event) => {
        event.stopPropagation();
        markSeen(entry);
        act.run();
      },
    },
    act.label,
  );
}

function outputNode(entry) {
  if (!entry.outputOpen) return null;
  return el(
    'pre',
    { class: 'cmd-output ce-list', tabindex: '0', 'aria-label': `Output of ${entry.title}`, style: { 'max-height': '13em', overflow: 'auto', 'white-space': 'pre-wrap' } },
    outputOf(entry) || 'It printed nothing.',
  );
}

function lineNode(entry) {
  const detail = detailOf(entry);
  const phase = phaseClass(entry);
  const text = detail.steps ? el('span', { class: 'cl-detail cl-steps' }, stepsNode(detail.steps)) : detail.text ? el('span', { class: `cl-detail${detail.out ? ' cl-out' : ''}`, style: detail.bad ? { color: 'var(--fg)' } : null }, detail.text) : null;
  const acts = actionsOf(entry);
  return el(
    'div',
    { class: `cmdl ph-${phase}`, role: 'group', 'aria-label': lineLabel(entry), dataset: { cmd: entry.id, verb: entry.verb } },
    markNode(entry, { inline: true }),
    el('span', { class: 'cl-verb' }, entry.opts.verbWord ?? entry.label),
    el('span', { class: 'cl-ph', dataset: { phOf: entry.id } }, phaseText(entry)),
    text,
    acts.length ? el('span', { class: 'cl-acts' }, acts.map((act) => actButton(entry, act))) : null,
    outputNode(entry),
  );
}

const lineSig = (entry) => {
  const detail = detailOf(entry);
  return JSON.stringify([
    entry.id,
    entry.phase,
    entry.place,
    entry.taking,
    entry.tookAt ? 1 : 0,
    detail.text,
    detail.steps?.map((step) => [step.word, step.current]),
    actionsOf(entry).map((act) => act.label),
    entry.outputOpen ? outputOf(entry) : null,
  ]);
};

function fillSlot(slot) {
  const key = slot.dataset.cmds;
  const list = rules.lineGroup(entries.filter((entry) => entry.origin.cmds === key && onOrigin(entry)));
  const sig = list.map(lineSig).join('|');
  if (slot.dataset.cmdSig === sig) return;
  const at = document.activeElement;
  const focus = slot.contains(at) ? at.closest('[data-focus]')?.dataset.focus : null;
  slot.replaceChildren(...list.map(lineNode));
  slot.dataset.cmdSig = sig;
  if (focus) slot.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  for (const line of slot.querySelectorAll('.cmdl[data-cmd]')) {
    if (!observed.has(line)) {
      observed.add(line);
      watcher?.observe(line);
    }
  }
}

function patchLines() {
  for (const slot of document.querySelectorAll('.cmds[data-cmds]')) fillSlot(slot);
  for (const line of observed) {
    if (line.isConnected) continue;
    watcher?.unobserve(line);
    observed.delete(line);
    const gone = byId.get(line.dataset.cmd);
    if (gone) gone.inView = viewing.drop(gone.id, line);
  }
}

export function originSlot(key) {
  const slot = el('div', { class: 'cmds', dataset: { cmds: key } });
  const list = rules.lineGroup(entries.filter((entry) => entry.origin.cmds === key && onOrigin(entry)));
  if (list.length) {
    slot.replaceChildren(...list.map(lineNode));
    slot.dataset.cmdSig = list.map(lineSig).join('|');
    queueMicrotask(() => {
      for (const line of slot.querySelectorAll('.cmdl[data-cmd]')) {
        if (!observed.has(line)) {
          observed.add(line);
          watcher?.observe(line);
        }
      }
    });
  }
  return slot;
}

export function hcsSlot(key) {
  return el('div', { class: 'hcs', dataset: { hcs: key } });
}

function chipKinds(list) {
  const kinds = [];
  const moving = list.filter((entry) => entry.key === 'plan' && !['refused', 'failed'].includes(entry.phase));
  const rest = list.filter((entry) => !moving.includes(entry));
  const notMoved = list.filter((entry) => entry.key === 'plan' && ['refused', 'failed'].includes(entry.phase));
  const needs = new Set(rules.needsYouList(rest, seen).map((entry) => entry.id));
  const running = rest.filter((entry) => ['running', 'accepted'].includes(entry.phase));
  const waiting = rest.filter((entry) => entry.phase === 'waits');
  if (moving.length) kinds.push({ word: `${moving.length} moving`, tone: 'run', first: moving[0], icon: 'sync' });
  if (running.length) kinds.push({ word: `${running.length} running`, tone: 'run', first: running[0] });
  if (waiting.length) kinds.push({ word: `${waiting.length} waiting`, tone: 'idle', first: waiting[0] });
  if (needs.size) kinds.push({ word: needs.size === 1 ? '1 needs you' : `${needs.size} need you`, tone: 'bad', fill: true, first: rest.find((entry) => needs.has(entry.id)) });
  if (notMoved.length) kinds.push({ word: `${notMoved.length} not moved`, tone: 'bad', first: notMoved[0], bang: true });
  return kinds;
}

function patchChips() {
  for (const slot of document.querySelectorAll('.hcs[data-hcs]')) {
    const section = slot.dataset.hcs.replace(/^section:/, '');
    const block = slot.closest('.plan-section');
    const folded = block ? block.dataset.open === 'false' : true;
    const list = folded ? entries.filter((entry) => !entry.dismissed && (isOpen(entry) || ['refused', 'failed', 'choose'].includes(entry.phase)) && onOrigin(entry) && sectionOfEntry(entry) === section) : [];
    const kinds = chipKinds(list);
    const sig = JSON.stringify(kinds.map((one) => [one.word, one.first?.id]));
    if (slot.dataset.cmdSig === sig) continue;
    slot.dataset.cmdSig = sig;
    slot.replaceChildren(
      ...kinds.map((one) =>
        el(
          'button',
          {
            type: 'button',
            class: `cnt tap tone-${one.tone}${one.fill ? ' fill' : ''}`,
            'aria-label': `${one.word}: show where`,
            dataset: { focus: `hcs:${section}:${one.word}` },
            onclick: (event) => {
              event.stopPropagation();
              show(one.first);
            },
          },
          one.icon ? el('span', { class: 'mk inl ph-running', 'aria-hidden': 'true' }, useIcon('sync', { size: 12, cls: 'spin' })) : null,
          one.bang ? el('span', { class: 'mk inl ph-refused', 'aria-hidden': 'true' }, '!') : null,
          one.word,
        ),
      ),
    );
  }
}

const buttonParts = (form) =>
  form.parts.map((part) =>
    part.tone === 'none'
      ? el('span', { class: 'none' }, part.text)
      : el('span', { class: `cnt tone-${part.tone}${part.fill ? ' fill' : ''}` }, part.text),
  );

function countsNow() {
  const live = entries.filter(isOpen);
  return {
    running: live.filter((entry) => entry.phase === 'running' || entry.phase === 'accepted' || entry.phase === 'noreply').length,
    waiting: live.filter((entry) => entry.phase === 'waits').length,
    needs: rules.needsYou(entries, seen),
  };
}

function patchButton() {
  if (flashNote && Date.now() > flashNote.until) flashNote = null;
  if (goneNote && Date.now() > goneNote.until) goneNote = null;
  const counts = countsNow();
  const form = rules.buttonForm(counts, flashNote);
  const note = goneNote ? goneNote.text : null;
  const sig = JSON.stringify([form, note, open]);
  if (chip.dataset.cmdSig === sig) return;
  chip.dataset.cmdSig = sig;
  const flashed = form.flash;
  const forms = ['l', 'm', 's'].map((size) => {
    if (note) return el('span', { class: `cc cc-${size}` }, el('span', { class: 'cnt tone-attn' }, note));
    if (flashed) {
      const tone = flashed.tone === 'choose' ? 'run' : flashed.tone;
      const pill = el('span', { class: `cnt tone-${tone}` }, flashed.bang ? el('span', { class: 'mk inl ph-refused', 'aria-hidden': 'true' }, '!') : null, flashed[size]);
      return el('span', { class: `cc cc-${size}` }, size === 'l' ? 'Commands ' : null, pill);
    }
    const part = form[size];
    return el('span', { class: `cc cc-${size}` }, part.head ? `${part.head} ` : null, buttonParts(part));
  });
  chip.replaceChildren(useIcon('list', { size: 14 }), ...forms);
  chip.setAttribute('aria-label', note ?? (flashed ? `Commands: ${flashed.l}. ${form.label}` : form.label));
  chip.setAttribute('aria-expanded', String(open));
}

const TONE_OF = { bad: ['bad', 'bad'], run: ['sync', 'run'], idle: ['idle', 'idle'] };
let panelBuilt = false;
let answerEl = null;
let tabNow = null;
let tabFin = null;
let pinBtn = null;
let titleEl = null;

function buildPanel() {
  if (panelBuilt) return;
  panelBuilt = true;
  pinBtn = el('button', { type: 'button', class: 'btn icon', onclick: () => setPin(!pinned) }, useIcon('pin'));
  const closeBtn = el('button', { type: 'button', class: 'btn icon', 'aria-label': 'Close the commands', title: 'Close the commands', onclick: () => closePanel({ focus: true }) }, useIcon('close'));
  answerEl = el('p', { class: 'ah-answer tone-idle' });
  titleEl = el('h2', { class: 'ah-title', id: 'cmdp-title' }, el('span', {}, 'Commands'), el('span', { class: 'ah-q' }, 'What runs, what waits, and what needs you?'));
  const mk = (cls, glyph) => el('span', { class: `mk inl ph-${cls}`, 'aria-hidden': 'true' }, glyph);
  const key = el(
    'div',
    { class: 'key' },
    el('p', { class: 'key-h' }, 'What the marks mean'),
    el(
      'dl',
      {},
      [
        [mk('accepted'), 'accepted'],
        [mk('waits', '2'), 'waits'],
        [mk('running', useIcon('sync', { size: 12 })), 'running'],
        [mk('done', useIcon('check', { size: 12 })), 'done'],
        [mk('refused', '!'), 'refused or failed'],
        [mk('noreply', '…'), 'no reply yet'],
        [mk('choose', '?'), 'asks you to choose'],
      ].map(([glyph, word]) => el('div', {}, el('dt', {}, glyph), el('dd', {}, word))),
    ),
  );
  tabNow = el('button', { type: 'button', class: 'cp-tab', role: 'tab', id: 'cmdp-tab-now', 'aria-controls': 'action', onclick: () => setTab('now'), onkeydown: tabKey });
  tabFin = el('button', { type: 'button', class: 'cp-tab', role: 'tab', id: 'cmdp-tab-fin', 'aria-controls': 'cmdp-fin', onclick: () => setTab('fin'), onkeydown: tabKey });
  topRoot.replaceChildren(
    el(
      'div',
      { class: 'cp-head' },
      el(
        'header',
        { class: 'ah', dataset: { level: '1' } },
        el('div', { class: 'ah-row' }, titleEl, el('div', { class: 'ah-tools' }, pinBtn, closeBtn)),
        answerEl,
        el('p', { class: 'ah-explain' }, useIcon('info'), el('span', {}, EXPLAIN)),
      ),
      key,
    ),
    el('div', { class: 'cp-tabs', role: 'tablist', 'aria-label': 'Commands lists' }, tabNow, tabFin),
  );
  panel.setAttribute('aria-labelledby', 'cmdp-title');
  nowRoot.setAttribute('aria-labelledby', 'cmdp-tab-now');
  finRoot.setAttribute('aria-labelledby', 'cmdp-tab-fin');
  footRoot.replaceChildren(el('p', {}, PANEL_FOOT.now));
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (popState && popHost.contains(event.target)) return;
    event.preventDefault();
    closePanel({ focus: true });
  });
  placement();
}

function tabKey(event) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  setTab(tab === 'now' ? 'fin' : 'now', { focus: true });
}

function setTab(next, { focus = false } = {}) {
  tab = next;
  queueRender([]);
  if (focus) (next === 'now' ? tabNow : tabFin).focus();
}

function setPin(on) {
  pinned = on;
  writePin(on);
  placement();
  queueRender([]);
}

function placement() {
  const docked = pinned && wide.matches && open;
  layout?.classList.toggle('pinned', docked);
  panel.classList.toggle('docked', docked);
  if (narrow.matches) {
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
  } else {
    panel.removeAttribute('role');
    panel.removeAttribute('aria-modal');
  }
  if (!pinBtn) return;
  pinBtn.hidden = !wide.matches;
  const label = pinned ? 'Stop keeping it open' : 'Keep open beside the board';
  pinBtn.setAttribute('aria-label', label);
  pinBtn.title = label;
  pinBtn.setAttribute('aria-pressed', String(pinned));
}

export function openPanel({ tab: wanted = null, at = null } = {}) {
  buildPanel();
  open = true;
  if (wanted) tab = wanted;
  panel.hidden = false;
  panel.style.display = '';
  placement();
  patchPanel(true);
  patchButton();
  if (at === 'landing' && mountedEl.firstElementChild) {
    mountedEl.firstElementChild.scrollIntoView({ block: 'nearest' });
    flash(mountedEl.firstElementChild);
  }
}

export function closePanel({ focus = false } = {}) {
  if (!open) return;
  open = false;
  panel.hidden = true;
  panel.style.display = 'none';
  placement();
  patchButton();
  if (focus) chip.focus({ preventScroll: true });
}

chip.addEventListener('click', () => (open ? closePanel() : openPanel()));
chip.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && open && !(pinned && wide.matches)) {
    event.preventDefault();
    closePanel({ focus: true });
  }
});
document.addEventListener('pointerdown', (event) => {
  if (!open || (pinned && wide.matches) || !(event.target instanceof Node)) return;
  if (panel.contains(event.target) || chip.contains(event.target) || popHost.contains(event.target)) return;
  closePanel();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (popState && !popHost.hidden) {
    event.preventDefault();
    keepCard();
    return;
  }
  if (!open || (pinned && wide.matches) || !$('ticket-overlay')?.hidden || document.querySelector('dialog[open], .sheet-open')) return;
  event.preventDefault();
  closePanel({ focus: true });
});
document.addEventListener('board:ticket', (event) => {
  if (event.detail?.id && open) closePanel();
});
wide.addEventListener('change', () => {
  placement();
  queueRender([]);
});
narrow.addEventListener('change', () => placement());

export function mountCard(node) {
  if (node.parentNode !== mountedEl) mountedEl.append(node);
  queueRender([]);
}
export function unmountCard(node) {
  node.remove();
  queueRender([]);
}

const OBJECT_NAMES = {
  plan: ['The plan', 'one write at a time'],
  pools: ['The pools', 'one change at a time'],
  'board-branch': ['The board branch', 'saves and the landing'],
  limits: ['The lane limits', 'one save at a time'],
  tell: ['Tells', 'one at a time on this machine'],
  flow: ['All lanes', 'one at a time'],
};

function objectHeading(key, sample) {
  if (OBJECT_NAMES[key]) return OBJECT_NAMES[key];
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  if (kind === 'lane') {
    const lane = (state?.lanes ?? []).find((one) => one.id === laneIdOf(id));
    const row = (state?.poolAssignments ?? []).find((one) => one.lane === laneIdOf(id));
    const word = lane ? (laneState(lane, state)?.word ?? '').toLowerCase() : '';
    const held = lane?.session?.ticket ? ` · ${lane.session.ticket}` : '';
    return [laneLabel(state, id), [row?.name, `${word}${held}`.trim()].filter(Boolean).join(' · ')];
  }
  if (kind === 'ticket') return [id, sectionOfTicket(state, id)?.id ?? 'in no block'];
  if (kind === 'section') {
    const title = (state?.plan ?? []).find((one) => one.id === id)?.title ?? '';
    return [id, title.length > 44 ? `${title.slice(0, 43)}…` : title];
  }
  if (kind === 'worktree' || kind === 'folder' || kind === 'sandbox') return [folderName(state, id) || sample?.object || id, { worktree: 'worktree', folder: 'folder', sandbox: 'sandbox' }[kind]];
  if (kind === 'repair') return ['Repairs', 'from Live › Warnings'];
  return [sample?.object || key, ''];
}

function ceNode(entry, { finished = false, objectNamed = false } = {}) {
  const detail = detailOf(entry);
  const acts = actionsOf(entry);
  const phase = phaseClass(entry);
  const attention = ['refused', 'failed', 'noreply', 'choose'].includes(entry.phase) && !finished;
  const listing = entry.phase === 'choose' && entry.listing ? el('p', { class: 'ce-list' }, listingText(entry)) : null;
  const age = finished ? ` · ${span(entry.ended ?? entry.given)}` : '';
  return el(
    'div',
    { class: `ce ph-${phase}${attention ? ' tint' : ''}`, dataset: { ce: entry.id } },
    markNode(entry, { inline: true }),
    el('div', {}, el('span', { class: 'ce-v' }, objectNamed ? entry.label : entry.title), ' ', el('span', { class: 'ce-o' }, entry.origin.where)),
    el(
      'div',
      { class: 'ce-r' },
      el('span', { class: 'ce-ph', dataset: { phOf: entry.id, age: finished ? '1' : '' } }, `${phaseText(entry)}${age}`),
      !finished || entry.phase !== 'cancelled'
        ? el(
            'button',
            { type: 'button', class: 'btn lk', 'aria-label': `Show ${entry.label} of ${entry.object || entry.key} where it was given`, dataset: { focus: `cmd:${entry.id}:show` }, onclick: () => show(entry) },
            'Show',
          )
        : null,
    ),
    listing,
    detail.steps ? el('p', { class: 'ce-d cl-steps' }, stepsNode(detail.steps)) : null,
    detail.text && !detail.out ? el('p', { class: `ce-d${detail.bad ? '' : ' mu'}` }, detail.text) : null,
    detail.out ? el('span', { class: 'ce-out' }, detail.text) : null,
    entry.phase === 'choose' ? offersNode(entry, { where: 'panel' }) : null,
    acts.some((act) => act.id !== 'choices') ? el('div', { class: 'ce-acts' }, acts.filter((act) => act.id !== 'choices').map((act) => actButton(entry, act))) : null,
    outputNode(entry),
  );
}

function listingText(entry) {
  return rules.listingLines(entry.listing, (line) => reasonWords(line, { state }));
}

const panelSig = (list) =>
  JSON.stringify([tab, earlier, pinned, mountedEl.childElementCount, list.map((entry) => [lineSig(entry), seen.has(entry.id), entry.dismissed ? 1 : 0, entry.dismissed ? '' : entry.origin.where])]);

function patchPanel(force = false) {
  if (panel.hidden) return;
  buildPanel();
  const counts = countsNow();
  const live = entries.filter(isOpen);
  const needsList = rules.needsYouList(entries, seen);
  const needIds = new Set(needsList.map((entry) => entry.id));
  const now = Date.now();
  const kept = rules.finishedKept(entries, now);
  const allFinished = rules.finishedAll(entries);
  const shownFinished = earlier ? allFinished : kept;
  const tone = counts.needs ? 'bad' : counts.running || counts.waiting ? 'run' : 'idle';
  const [icon, cls] = TONE_OF[tone];
  answerEl.className = `ah-answer tone-${cls}`;
  answerEl.replaceChildren(useIcon(icon), el('span', {}, rules.answerSentence(counts)));
  const nowCount = live.length + needsList.filter((entry) => !live.includes(entry)).length;
  tabNow.replaceChildren('Now ', el('span', { class: `cnt${nowCount ? '' : ' zero'}` }, String(nowCount)));
  tabFin.replaceChildren('Finished ', el('span', { class: `cnt${allFinished.length ? '' : ' zero'}` }, String(allFinished.length)));
  for (const [button, on] of [[tabNow, tab === 'now'], [tabFin, tab === 'fin']]) {
    button.setAttribute('aria-selected', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  nowRoot.hidden = tab !== 'now';
  finRoot.hidden = tab !== 'fin';
  const stable = [...needsList, ...live.filter((entry) => !needIds.has(entry.id)), ...shownFinished];
  const sig = panelSig(stable);
  if (!force && sig === panelRenderedSig) return;
  panelRenderedSig = sig;
  const at = document.activeElement;
  const focus = panel.contains(at) ? at.closest('[data-focus]')?.dataset.focus : null;
  if (tab === 'now') groupsEl.replaceChildren(...nowGroups(needsList, live.filter((entry) => !needIds.has(entry.id))));
  else finRoot.replaceChildren(...finishedGroups(shownFinished, allFinished.length - kept.length));
  footRoot.replaceChildren(el('p', {}, tab === 'now' ? PANEL_FOOT.now : PANEL_FOOT.finished));
  if (focus) panel.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  for (const node of panel.querySelectorAll('.ce')) {
    const entry = byId.get(node.dataset.ce);
    if (entry && needIds.has(entry.id) && !node.dataset.watched) {
      node.dataset.watched = '1';
    }
  }
}
let panelRenderedSig = null;

function nowGroups(needs, running) {
  const out = [];
  if (needs.length) {
    out.push(el('p', { class: 'cp-gh bad' }, `Needs you · ${needs.length}`));
    for (const entry of needs) out.push(ceNode(entry));
  }
  if (running.length) {
    out.push(el('p', { class: 'cp-gh' }, `Running and waiting · ${running.length} `, el('span', { class: 'cp-note' }, `at most ${rules.MAX_RUNNING} run at once`)));
    const groups = new Map();
    for (const entry of running) groups.set(entry.key, [...(groups.get(entry.key) ?? []), entry]);
    const ordered = [...groups.entries()].sort(([, a], [, b]) => Number(b.some((e) => e.phase === 'running')) - Number(a.some((e) => e.phase === 'running')) || a[0].given - b[0].given);
    for (const [key, list] of ordered) {
      const [name, context] = objectHeading(key, list[0]);
      out.push(
        el(
          'div',
          { class: 'cp-obj' },
          el('b', {}, name),
          context ? el('span', { class: 'cp-note' }, context) : null,
          el('button', { type: 'button', class: 'btn lk', 'aria-label': `Show ${name} where it was given`, dataset: { focus: `cmd:${key}:objshow` }, onclick: () => show(list[0]) }, 'Show'),
        ),
        ...rules.lineGroup(list).map((entry) => ceNode(entry, { objectNamed: true })),
      );
    }
  }
  if (!out.length && !mountedEl.childElementCount) {
    out.push(el('p', { class: 'cp-empty' }, el('b', {}, 'Nothing is open.'), ' A command you give shows here and where you gave it, from the click to its result.'));
  }
  return out;
}

function finishedGroups(list, hidden) {
  const out = [el('p', { class: 'cp-gh' }, 'The last 30 min, newest first')];
  if (!list.length) out.push(el('p', { class: 'cp-empty' }, 'Nothing finished in the last 30 min.'));
  for (const entry of list) out.push(ceNode(entry, { finished: true }));
  if (hidden > 0 && !earlier) {
    out.push(el('p', { class: 'cp-more' }, el('button', { type: 'button', class: 'btn lk', dataset: { focus: 'cmd:earlier' }, onclick: () => ((earlier = true), queueRender([])) }, `Show the ${hidden} earlier`)));
  }
  return out;
}

const safeOf = (entry) => {
  const first = entry.offers?.[0]?.verb ?? '';
  if (/-anyway$/.test(first)) return { label: 'Cancel', why: 'Nothing is resumed.', cancels: true };
  if (/^lane-remove/.test(first)) return { label: 'Keep the lane', why: 'Nothing happens.' };
  return { label: 'Keep it as it is', why: 'Nothing happens.' };
};

function minutesLeft(entry) {
  const minutes = Math.max(1, Math.ceil(((entry.offersUntil ?? Date.now()) - Date.now()) / 60e3));
  return minutes >= 15 ? '15 min' : `${minutes} more min`;
}

export function offersNode(entry, { where = 'card', onPick = null } = {}) {
  const offers = entry.offers ?? [];
  const safe = safeOf(entry);
  const stack = where === 'card' ? offers.some((offer) => String(offer.label).length > 22) || /^lane-remove/.test(offers[0]?.verb ?? '') : offers.some((offer) => String(offer.label).length > 22);
  const pick = (offer) => {
    markSeen(entry);
    if (onPick) onPick(offer);
    else pickOffer(entry, offer);
  };
  const row = (button, why) => el('li', {}, button, el('span', { class: 'why' }, why ?? ''));
  const items = offers.map((offer) => {
    const entryDef = VERBS[offer.verb];
    const text = offer.target?.ticket && offer.target.ticket !== entry.target?.ticket ? `${offer.label} ${offer.target.ticket}` : offer.label;
    return row(
      el('button', { type: 'button', class: entryDef?.danger ? 'btn danger' : 'btn', dataset: { focus: `cmd:${entry.id}:offer:${offer.verb}` }, onclick: () => pick(offer) }, text),
      offerShort(offer.verb) ?? tipCommand(offer.verb, offer.target ?? {}, state) ?? '',
    );
  });
  items.push(
    row(
      el('button', { type: 'button', class: 'btn safe', dataset: { focus: `cmd:${entry.id}:offer:keep` }, onclick: () => pick(null) }, safe.label),
      safe.why,
    ),
  );
  return el('div', { class: 'offers-wrap' }, el('ul', { class: `offers${stack ? ' stack' : ''}` }, items), el('p', { class: 'ce-d mu' }, `The choices stand ${minutesLeft(entry)}. Each one is used once.`));
}

function pickOffer(entry, offer) {
  if (!offer) {
    Object.assign(entry, { chosen: true, phase: 'cancelled', ended: Date.now(), reason: 'Nothing was changed.' });
    closeCard();
    announce(entry);
    queueRender([entry]);
    return;
  }
  Object.assign(entry, { chosen: true, phase: 'done', ended: Date.now(), taking: false, tookAt: Date.now(), result: `Answered: ${offer.label}.` });
  closeCard();
  const next = give(offer.verb, offer.target ?? {}, entry.origin, sendAction, { label: offer.label, quick: true, from: entry.id });
  queueRender([entry, next]);
}

const CHOICE_TITLES = [
  [/^ticket-abort/, (entry) => `What should happen to ${entry.target?.ticket ?? entry.object}?`],
  [/^lane-remove/, (entry) => `${entry.object || 'The lane'} holds tickets.`],
  [/^ticket-takeover/, (entry) => `${entry.target?.ticket ?? entry.object} can be adopted.`],
];

export function showChoices(entry) {
  if (entry.phase !== 'choose') return;
  markSeen(entry);
  const find = () => originEls(entry)[0] ?? null;
  const first = entry.offers?.[0]?.verb ?? '';
  const title = (CHOICE_TITLES.find(([pattern]) => pattern.test(entry.verb))?.[1] ?? ((one) => `What should happen to ${one.object || one.key}?`))(entry);
  openCard({
    tone: 'choose',
    kicker: `${entry.label} asks you to choose`,
    title,
    text: entry.listing ? [listingText(entry)] : [],
    body: offersNode(entry, { where: 'card' }),
    command: tipCommand(entry.verb, entry.target ?? {}, state),
    hint: null,
    find,
    safe: () => closeCard({ focusOrigin: true }),
    focusSafe: false,
    entry,
    object: entry.object,
    anyway: /-anyway$/.test(first),
  });
}

export function confirm({ verb, target = {}, origin = null, originEl = null, words = null, command = null, onGo, onKeep = null } = {}) {
  const w = words ?? confirmWords(state, verb, target) ?? { kicker: `${verbLabel(verb)} asks first`, title: `${commandTitle(verb, target, state)}?`, text: '', keep: 'Keep it', go: verbLabel(verb), hint: 'Escape keeps it. The rest of the board stays usable.' };
  const key = origin ?? (isVerb(verb) ? `${verb} ${targetKey(verb, target)}` : null);
  const find = () => {
    if (originEl?.isConnected) return originEl;
    const all = [...document.querySelectorAll('[data-key]')].filter((node) => node.dataset.key === key && !node.closest('#cmdp'));
    return all.find(visibleNode) ?? all[0] ?? null;
  };
  openCard({
    tone: 'ask',
    kicker: w.kicker,
    title: w.title,
    text: [w.text],
    nothing: w.text?.includes('Nothing happens until you press') ? null : w.go,
    keep: w.keep,
    go: w.go,
    danger: Boolean(w.danger || VERBS[verb]?.danger || verb === 'discard'),
    command: command ?? tipCommand(verb, target, state),
    hint: w.hint,
    find,
    onGo,
    onKeep,
    verb,
    target,
    key,
    object: commandTitle(verb, target, state),
  });
}

function openCard(cfg) {
  closeCard({ quiet: true });
  popState = cfg;
  const id = 'cmd-pop-title';
  const acts = el('div', { class: 'pop-acts' });
  const safeButton = el('button', { type: 'button', class: 'btn safe', onclick: () => keepCard() }, cfg.keep ?? 'Keep it');
  if (cfg.tone === 'ask') {
    acts.append(
      safeButton,
      el(
        'button',
        {
          type: 'button',
          class: cfg.danger ? 'btn danger' : 'btn primary',
          onclick: () => {
            const go = cfg.onGo;
            closeCard();
            go?.();
          },
        },
        cfg.go,
      ),
    );
  }
  const pop = el(
    'div',
    { class: `pop${cfg.tone === 'choose' ? ' choose' : ''}`, role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': id },
    el('p', { class: 'pop-kicker' }, cfg.kicker),
    el('p', { class: 'pop-title', id }, cfg.title),
    ...(cfg.text ?? []).filter(Boolean).map((line) => el('p', { class: 'pop-text' }, line)),
    cfg.nothing ? el('p', { class: 'pop-text' }, 'Nothing happens until you press ', el('b', {}, cfg.nothing), '.') : null,
    cfg.body ?? null,
    cfg.tone === 'ask' ? acts : null,
    cfg.command ? el('details', {}, el('summary', {}, 'The command'), el('code', {}, cfg.command)) : null,
    cfg.hint ? el('p', { class: 'pop-hint' }, cfg.hint) : null,
  );
  popHost.replaceChildren(pop);
  popHost.hidden = false;
  cfg.node = pop;
  placeCard();
  const target = cfg.tone === 'ask' ? safeButton : (pop.querySelector('.btn.safe') ?? pop);
  target.focus({ preventScroll: true });
}

function placeCard() {
  if (!popState) return;
  const anchor = popState.find();
  if (!anchor || !anchor.isConnected || !visibleNode(anchor)) return;
  const rect = anchor.getBoundingClientRect();
  const pop = popState.node;
  const small = narrow.matches;
  popHost.style.position = 'fixed';
  popHost.style.zIndex = '9';
  pop.classList.remove('above');
  if (small) {
    Object.assign(popHost.style, { left: '0', right: '0', bottom: '0', top: 'auto' });
    pop.style.width = '100%';
    return;
  }
  popHost.style.right = 'auto';
  popHost.style.bottom = 'auto';
  pop.style.width = '';
  const width = Math.min(360, window.innerWidth - 32);
  const left = Math.max(16, Math.min(rect.left + rect.width / 2 - 52, window.innerWidth - width - 16));
  let top = rect.bottom + 10;
  const height = pop.offsetHeight;
  if (top + height > window.innerHeight - 8 && rect.top - height - 10 >= 8) {
    top = rect.top - height - 10;
    pop.classList.add('above');
  }
  popHost.style.left = `${left}px`;
  popHost.style.top = `${Math.max(8, top)}px`;
  pop.style.setProperty('--notch', `${Math.max(12, Math.min(width - 24, rect.left + rect.width / 2 - left - 6))}px`);
}

function keepCard() {
  const cfg = popState;
  closeCard({ focusOrigin: true });
  cfg?.onKeep?.();
}

function rescueFocus(cfg) {
  const now = document.activeElement;
  if (now && now !== document.body) return;
  const at = cfg?.find?.();
  if (at?.isConnected && visibleNode(at)) at.focus({ preventScroll: true });
  else document.querySelector('#panels [role="tabpanel"]:not([hidden])')?.focus({ preventScroll: true });
}

function closeCard({ quiet = false, focusOrigin = false } = {}) {
  const cfg = popState;
  const had = popHost.contains(document.activeElement);
  popState = null;
  popHost.hidden = true;
  popHost.replaceChildren();
  if (!cfg || quiet) return;
  if (focusOrigin) {
    const at = cfg.find?.();
    if (at?.isConnected) at.focus({ preventScroll: true });
  }
  if (had) rescueFocus(cfg);
}

function goneReason(cfg) {
  const ticket = cfg.target?.ticket ?? cfg.entry?.target?.ticket;
  if (ticket) return `${ticket} is no longer in work`;
  const lane = cfg.target?.lane ?? cfg.entry?.target?.lane;
  if (lane) return `${laneIdOf(lane)} is gone`;
  if (cfg.target?.section) return `${cfg.target.section} is gone`;
  return 'what it asked about is gone';
}

function recheckCard() {
  if (!popState) return;
  const anchor = popState.find();
  if (anchor?.isConnected) {
    if (visibleNode(anchor)) {
      popState.hiddenAt = null;
      if (popHost.hidden) popHost.hidden = false;
      placeCard();
      return;
    }
    popState.hiddenAt ??= Date.now();
    if (!popHost.contains(document.activeElement)) popHost.hidden = true;
    if (Date.now() - popState.hiddenAt <= HIDDEN_CARD_MS || !rules.objectGone(state, popState.target ?? popState.entry?.target ?? {})) return;
  }
  const cfg = popState;
  const had = popHost.contains(document.activeElement);
  closeCard({ quiet: true });
  if (had) rescueFocus(cfg);
  const text = `This no longer applies: ${goneReason(cfg)}.`;
  goneNote = { text, until: Date.now() + GONE_NOTE_MS };
  say(text, true);
  setTimeout(() => queueRender([]), GONE_NOTE_MS + 50);
}

window.addEventListener('resize', () => {
  placeCard();
  placement();
});
document.addEventListener('scroll', () => placeCard(), true);

const seenTimers = new Map();
const viewing = rules.viewTracker();
const watcher =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(
        (records) => {
          for (const record of records) {
            const id = record.target.dataset.cmd;
            const entry = byId.get(id);
            if (!entry) continue;
            entry.inView = viewing.set(id, record.target, record.isIntersecting);
            const half = record.intersectionRatio >= 0.5 || (record.isIntersecting && record.intersectionRect.height >= window.innerHeight * 0.5);
            clearTimeout(seenTimers.get(id));
            seenTimers.delete(id);
            if (half && ['refused', 'failed', 'noreply'].includes(entry.phase) && !seen.has(id)) {
              seenTimers.set(
                id,
                setTimeout(() => {
                  seenTimers.delete(id);
                  if (entry.inView) markSeen(entry);
                }, rules.SEEN_MS),
              );
            }
          }
        },
        { threshold: [0, 0.5] },
      )
    : null;

function patchAll() {
  patchMarks();
  patchLines();
  patchChips();
  patchButton();
  patchPanel();
  recheckCard();
}

function queueRender(changed = []) {
  for (const entry of changed) pending.add(entry);
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    renderQueued = false;
    flush();
  });
}

function renderNow(changed = []) {
  for (const entry of changed) pending.add(entry);
  renderQueued = false;
  flush();
}

function flush() {
  const list = [...pending];
  pending.clear();
  patchAll();
  document.dispatchEvent(new CustomEvent('board:commands', { detail: { entries: list } }));
}

function tick() {
  const now = Date.now();
  for (const entry of entries) {
    const due = rules.replyDue(entry, now);
    if (due === 'quiet') {
      entry.phase = 'noreply';
      announce(entry);
      queueRender([entry]);
    }
    const resolving = rules.resolveDue(entry, now);
    if (resolving === 'gone') {
      Object.assign(entry, { found: false, lost: true });
      announce(entry);
      queueRender([entry]);
    } else if (resolving === 'look' && (!entry.nextLook || now >= entry.nextLook)) {
      entry.nextLook = now + 1000;
      lookup(entry);
    } else if (streamMode !== 'live' && entry.srv && rules.isLive(entry) && (!entry.nextPoll || now >= entry.nextPoll)) {
      entry.nextPoll = now + rules.pollEvery({ inView: inView(entry), outputOpen: entry.outputOpen }, document.hidden);
      lookup(entry);
      if (entry.outputOpen) readOutput(entry);
    }
    if (entry.phase === 'done' && entry.tookAt && now - entry.tookAt > TOOK_SHOW_MS && entry.shown !== false) {
      entry.shown = false;
      queueRender([entry]);
    }
  }
  lapseOffers();
  checkTaking();
  for (const node of document.querySelectorAll('[data-ph-of]')) {
    const entry = byId.get(node.dataset.phOf);
    if (!entry) continue;
    const text = `${phaseText(entry, now)}${node.dataset.age ? ` · ${span(entry.ended ?? entry.given)}` : ''}`;
    if (node.textContent !== text) node.textContent = text;
  }
  if (popState) recheckCard();
  if (flashNote || goneNote) patchButton();
}
setInterval(tick, 1000);

document.addEventListener('board:state', (event) => {
  state = event.detail.state;
  syncRecords();
  checkTaking();
  renderNow([]);
});
document.addEventListener('board:command', (event) => {
  takeRecord(event.detail);
  trim();
});
document.addEventListener('board:output', (event) => {
  const chunk = event.detail;
  const entry = chunk?.id ? byId.get(chunk.id) : null;
  if (!entry) return;
  entry.during?.push(chunk);
  entry.out = rules.appendOutput(entry.out, chunk);
  if (entry.out.gap && entry.runId) readOutput(entry);
  if (!entry.outputOpen && !(entry.phase === 'running' && inView(entry))) return;
  if (outputTimer) return;
  outputTimer = setTimeout(() => {
    outputTimer = null;
    queueRender([]);
  }, OUTPUT_RENDER_MS);
});
document.addEventListener('board:stream', (event) => {
  streamMode = event.detail?.mode ?? null;
});
document.addEventListener('board:rendered', () => {
  patchAll();
});
document.addEventListener('visibilitychange', () => queueRender([]));

patchButton();
placement();
if (pinned && wide.matches) openPanel();
