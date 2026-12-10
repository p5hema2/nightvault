// managed by the flow -- an update replaces this file
/**
 * The rules of the board page's commands, with no DOM: how a click is keyed and matched to an open command, when a
 * command has no reply or took effect, what needs the operator, what the Finished list keeps, how a server record
 * becomes an entry and an answer, and how a command's output is kept. `commands.js` draws them.
 *
 * Times
 * - NO_REPLY_MS (10 s): a sent command still `accepted` with no answer is 'quiet' (`replyDue`) and turns `noreply`.
 * - RESOLVE_MS (15 s): a `noreply` command is looked up by its id ('look') until this long after it was sent and one
 *   lookup was answered; then it is 'gone' (`resolveDue`).
 * - TAKING_EFFECT_MS (8 s): the longest a `done` command waits for `tookEffect` before it counts as took effect.
 * - FLASH_MS (6 s): how long the button shows the end of a command that ended out of view.
 * - SEEN_MS (1 s): how long a line stays in view before it counts as seen.
 * - FINISHED_MS (30 min), FINISHED_COUNT (20): the Finished list keeps the last 20 or the last 30 minutes, whichever
 *   is more.
 * - OFFER_MS (15 min): how long a `done` or `failed` record with offers asks you to choose; after it, 'lapsed'.
 * - STARTED_WITHIN_MS (150 s): the timeout of the request that sends a command.
 * - HIDDEN_POLL_MS (30 s): `pollEvery` polls a live command every second in view or with its output open, every 5 s
 *   otherwise, every 30 s while the page is hidden.
 * - MAX_RUNNING (4): the cap `whyWaits` names for a `busy-cap` wait that gives none.
 * - OUTPUT_KEEP (64 Ki): the characters kept per stream.
 *
 * Matching
 * - keyOf(verb, target): the key a command queues under: tell, plan, pools, limits, board-branch, the verb's object
 *   key, or `repair:<verb>`. serverKey(entry): the server's target key of a verb, else null.
 * - targetIdentity(verb, target): what makes two commands on one key the same. POOL_VERBS: the pool verbs.
 * - findOpen(entries, verb, key, target?): the live command of that verb and key, and of that target when given.
 * - findSame(entries, verb, key, target, sig): the last live command a new click joins; one that is no verb also needs
 *   the same target and sig.
 *
 * Phases
 * - isLive(entry): accepted, waits, running, or noreply not yet lost.
 * - tookEffect(entry, state): whether the board state shows the command's effect, per verb.
 * - phaseOfRecord(record, now): the record's phase, or 'choose' / 'lapsed' with its end for a record with offers.
 * - isNewer(have, record): whether a record updates the entry: a later phase, or the same live phase again.
 * - isOwn(record, pageId): whether this page sent it. recordFields(record): the fields an entry takes from it.
 * - answerOfRecord(record): its answer. Done or cancelled is 200. Otherwise the record's own status, else 422 for
 *   `invalid` with findings, 400 `invalid`, 503 `coordination`, 500 `failed`, 409 the rest.
 *
 * Needs you and Finished
 * - needsYouList(entries, seen, now): this page's undismissed commands that ask to choose (not chosen, offer open),
 *   refused or failed (not seen), or got no reply and were lost (not seen); choose first, no reply last.
 *   needsYou(entries, seen, now): their count.
 * - finishedAll(entries): ended, undismissed commands, newest first, but no `done` still taking effect.
 *   finishedKept(entries, now): what the list keeps. earlierCount(entries, now): what it leaves out.
 *
 * Words and layout
 * - answerSentence(counts): the panel's sentence. buttonForm(counts, flash): the button's label, its l/m/s forms and
 *   the flash of a command that took effect, refused, failed, asks to choose or got no reply.
 * - whyWaits(entry, ahead): why a command waits. aheadOf(entry, find): the command it waits for.
 * - lineGroup(entries): holding first, then waiting, then the rest, each in its order.
 * - recordSteps(entry, now): a running command's steps, the current one timed. checkingText(entry, now): its check's
 *   words. listingLines(listing, words): the first 6 lines `words` keeps, in one line.
 * - objectGone(state, target): the ticket is no longer claimed, or the lane or section is gone.
 * - viewTracker(): which ids have a node in view.
 *
 * Output
 * - appendOutput(out, {stream, from, text}): adds a chunk at its byte offset, drops what it overlaps, marks a gap.
 * - outputFromRead(stdout, stderr, sizes): the output a read gives. outputAfterRead(read, chunks): with the chunks that
 *   came during it.
 * - wantsTail(out, live): whether the output needs a read: not live, none yet, a gap or empty.
 */
import { HOLDS, PENDING, isVerb, laneShows, objectKey, targetKey, verbLabel } from './verbs.mjs';
import { CHECKING_WORDS, RECORD_STEP_WORDS, WAITS_WORDS, clockSpan, plural, reasonCodeWords } from './words.mjs';


export const MAX_RUNNING = 4;
export const OFFER_MS = 15 * 60e3;
export const STARTED_WITHIN_MS = 150e3;
export const NO_REPLY_MS = 10e3;
export const RESOLVE_MS = 15e3;
export const OUTPUT_KEEP = 64 * 1024;
export const TAKING_EFFECT_MS = 8e3;
export const FLASH_MS = 6e3;
export const SEEN_MS = 1e3;
export const FINISHED_MS = 30 * 60e3;
export const FINISHED_COUNT = 20;
export const HIDDEN_POLL_MS = 30e3;

const BOARD_BRANCH = new Set(['ticket-save', 'land', 'discard']);
const PLAN_KINDS = new Set(['plan-move', 'plan-add', 'plan-remove']);

export function keyOf(verb, target = {}) {
  if (verb === 'tell' || verb === 'ticket-tell') return 'tell';
  if (PLAN_KINDS.has(verb) || String(verb).startsWith('plan-')) return 'plan';
  if (isPoolVerb(verb) || String(verb).startsWith('pool-')) return 'pools';
  if (verb === 'limit-save' || verb === 'limits-save') return 'limits';
  if (BOARD_BRANCH.has(verb)) return 'board-branch';
  return isVerb(verb) ? objectKey(verb, target) : `repair:${verb}`;
}

export const serverKey = (entry) => (isVerb(entry?.verb ?? entry?.kind) ? targetKey(entry.verb ?? entry.kind, entry.target ?? {}) : null);

const verbOf = (entry) => entry?.verb ?? entry?.kind;
const keyOfEntry = (entry) => entry.key ?? keyOf(verbOf(entry), entry.target);
const msOf = (value) => (typeof value === 'number' ? value : Date.parse(value) || 0);

const LIVE_PHASES = new Set(['accepted', 'waits', 'running']);
export const isLive = (entry) => !entry.ended && (LIVE_PHASES.has(entry.phase) || (entry.phase === 'noreply' && entry.found !== false));
const isHolding = (entry) => isLive(entry) && entry.phase !== 'waits';
const isWaiting = (entry) => isLive(entry) && entry.phase === 'waits';

export const POOL_VERBS = ['pool-edit', 'change-entry', 'remove-pool', 'change-list', 'rename-lane', 'add-lane', 'create-pool'];
const isPoolVerb = (verb) => POOL_VERBS.includes(verb);

const POOL_IDENTITY = {
  place: (t) => `entry:${t.pool}:${t.entry}`,
  remove: (t) => `entry:${t.pool}:${t.entry}`,
  delete: (t) => `pool:${t.pool}`,
  list: (t) => `lane:${t.lane}`,
  name: (t) => `lane:${t.lane}`,
  add: () => 'lane-add',
  create: (t) => `pool:${t.name}`,
};

export function targetIdentity(verb, target = {}) {
  if (verb === 'tell' || verb === 'ticket-tell') return target.ticket ?? target.id ?? null;
  if (verb === 'ticket-save') return target.id ?? target.ticket ?? null;
  if (verb === 'limit-save') return target.which ?? null;
  if (verb === 'plan-move') return `${target.kind === 'section' ? 'section' : 'ticket'}:${target.id ?? ''}`;
  if (verb === 'plan-add') return `add:${target.title ?? ''}`;
  if (verb === 'plan-remove') return `remove:${target.id ?? ''}`;
  if (isPoolVerb(verb)) return (POOL_IDENTITY[target.op] ?? (() => null))(target);
  return null;
}

export const findOpen = (entries, verb, key, target = undefined) =>
  entries.find(
    (entry) =>
      isLive(entry) &&
      verbOf(entry) === verb &&
      keyOfEntry(entry) === key &&
      (target === undefined || targetIdentity(verb, entry.target) === targetIdentity(verb, target)),
  ) ?? null;

export function findSame(entries, verb, key, target, sig = null) {
  const last = entries
    .filter((entry) => isLive(entry) && verbOf(entry) === verb && keyOfEntry(entry) === key && targetIdentity(verb, entry.target) === targetIdentity(verb, target))
    .at(-1);
  if (!last) return null;
  return isVerb(verb) || (JSON.stringify(last.target ?? {}) === JSON.stringify(target ?? {}) && (last.sig ?? null) === (sig ?? null)) ? last : null;
}

export function objectGone(state, target = {}) {
  if (!state) return false;
  const idOf = (value) => String(value ?? '').slice(String(value ?? '').lastIndexOf('/') + 1);
  if (target.ticket) return !claimed(state, target.ticket);
  if (target.lane) return !(state.lanes ?? []).some((lane) => lane.id === idOf(target.lane));
  if (target.section) return !(state.plan ?? []).some((one) => one.id === target.section);
  return false;
}

export function replyDue(entry, now = Date.now()) {
  if (!entry.sent || entry.answered || entry.ended || !entry.sentAt) return null;
  return entry.phase === 'accepted' && now - msOf(entry.sentAt) >= NO_REPLY_MS ? 'quiet' : null;
}

export function resolveDue(entry, now = Date.now()) {
  if (entry.phase !== 'noreply' || entry.ended || entry.found === false) return null;
  return now - msOf(entry.sentAt ?? entry.given) >= RESOLVE_MS && (entry.lookups ?? 0) >= 1 ? 'gone' : 'look';
}

export const pollEvery = ({ inView = false, outputOpen = false } = {}, hidden = false) => (hidden ? HIDDEN_POLL_MS : inView || outputOpen ? 1000 : 5000);

export function viewTracker() {
  const sets = new Map();
  const tracker = {
    set(id, node, on) {
      if (!sets.has(id)) sets.set(id, new Set());
      const nodes = sets.get(id);
      if (on) nodes.add(node);
      else nodes.delete(node);
      return nodes.size > 0;
    },
    drop: (id, node) => tracker.set(id, node, false),
    any: (id) => (sets.get(id)?.size ?? 0) > 0,
  };
  return tracker;
}

export function aheadOf(entry, find) {
  const id = entry?.waitsFor?.id;
  return id ? (find(id) ?? null) : null;
}

const PHASES_NEEDING = new Set(['refused', 'failed', 'choose', 'noreply']);

export function needsYouList(entries, seen = [], now = Date.now()) {
  const was = seen instanceof Set ? seen : new Set(seen);
  const rank = (entry) => (entry.phase === 'choose' ? 0 : entry.phase === 'noreply' ? 2 : 1);
  return entries
    .filter((entry) => {
      if (entry.foreign || entry.dismissed || !PHASES_NEEDING.has(entry.phase)) return false;
      if (entry.phase === 'choose') return entry.chosen !== true && (entry.offersUntil == null || msOf(entry.offersUntil) > now);
      if (entry.phase === 'noreply') return entry.found === false && !was.has(entry.id);
      return !was.has(entry.id);
    })
    .sort((a, b) => rank(a) - rank(b));
}

export const needsYou = (entries, seen = [], now = Date.now()) => needsYouList(entries, seen, now).length;

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

export function answerSentence({ needs = 0, running = 0, waiting = 0 } = {}) {
  const runs = (n) => (n === 1 ? '1 runs' : `${n} run`);
  const waits = (n) => (n === 1 ? '1 waits' : `${n} wait`);
  let rest;
  if (running && waiting) rest = `${runs(running)} and ${waits(waiting)}.`;
  else if (running) rest = `${runs(running)}; none waits.`;
  else if (waiting) rest = `None runs; ${waits(waiting)}.`;
  else rest = 'No command runs or waits.';
  if (!needs) return rest;
  return `${needs === 1 ? '1 of your commands needs you' : `${needs} of your commands need you`}; ${lowerFirst(rest)}`;
}

const NEED_WORDS = (n) => (n === 1 ? '1 needs you' : `${n} need you`);
const FLASH_WORDS = { took: 'took effect', refused: 'refused', failed: 'failed', choose: 'asks you to choose', noreply: 'no reply yet' };
const FLASH_TONES = { took: 'ok', refused: 'bad', failed: 'bad', choose: 'choose', noreply: 'attn' };

export function buttonForm({ running = 0, waiting = 0, needs = 0 } = {}, flash = null) {
  const open = running + waiting;
  const pills = [];
  if (running) pills.push({ text: `${running} running`, tone: 'run' });
  if (waiting) pills.push({ text: `${waiting} waiting`, tone: 'idle' });
  const total = { text: plural(open, 'command'), tone: 'idle' };
  const need = { text: NEED_WORDS(needs), tone: 'bad', fill: true };
  const l = open || needs ? [...pills, ...(needs ? [need] : [])] : [{ text: 'none open', tone: 'none' }];
  const m = [...(open ? [total] : []), ...(needs ? [need] : [])];
  const s = needs ? [need] : open ? [total] : [];
  const text = (head, parts, glue) => [head, ...parts.map((one) => one.text)].filter(Boolean).join(glue);
  const label = open || needs ? `Commands: ${[...pills.map((one) => one.text), ...(needs ? [need.text] : [])].join(', ')}` : 'Commands: none open';
  const out = {
    label,
    l: { head: 'Commands', parts: l, text: text('Commands', l, ' · ') },
    m: { head: m.length ? '' : 'Commands', parts: m, text: m.length ? text('', m, ' · ') : 'Commands' },
    s: { head: s.length ? '' : 'Commands', parts: s, text: s.length ? text('', s, ' · ') : 'Commands' },
    flash: null,
  };
  if (flash && FLASH_WORDS[flash.phase]) {
    const word = FLASH_WORDS[flash.phase];
    out.flash = { tone: FLASH_TONES[flash.phase], bang: flash.phase === 'refused' || flash.phase === 'failed', l: `${flash.verb} ${flash.object} · ${word}`, m: `${flash.verb} ${flash.object} · ${word}`, s: word };
  }
  return out;
}

const FINISHED_PHASES = new Set(['done', 'refused', 'failed', 'cancelled', 'took']);

export function finishedKept(entries, now = Date.now()) {
  const done = finishedAll(entries);
  return done.filter((entry, at) => at < FINISHED_COUNT || now - msOf(entry.ended) <= FINISHED_MS);
}

export function finishedAll(entries) {
  return entries
    .filter((entry) => entry.ended && !entry.dismissed && FINISHED_PHASES.has(entry.phase) && !(entry.phase === 'done' && entry.taking))
    .sort((a, b) => msOf(b.ended) - msOf(a.ended));
}

export const earlierCount = (entries, now = Date.now()) => finishedAll(entries).length - finishedKept(entries, now).length;

const labelOf = (entry) => entry?.label ?? verbLabel(verbOf(entry));

export function whyWaits(entry, ahead) {
  const wait = entry?.waitsFor ?? {};
  const verb = verbOf(entry);
  const aheadVerb = verbOf(ahead);
  switch (wait.reason) {
    case 'busy-cap':
      return WAITS_WORDS.cap(wait.max ?? MAX_RUNNING);
    case 'landing':
      return `${WAITS_WORDS.landing}${verb === 'ticket-save' ? WAITS_WORDS.kept : ''}`;
    case 'busy-plan':
      return ahead?.target?.id ? WAITS_WORDS.move(ahead.target.id) : WAITS_WORDS.plan;
    case 'busy-tell':
      return ahead?.target?.ticket ? WAITS_WORDS.tell(ahead.target.ticket) : WAITS_WORDS.tellBusy;
    default:
  }
  if (!ahead) return WAITS_WORDS.object;
  if (ahead.phase === 'noreply') return WAITS_WORDS.unsettled(labelOf(ahead));
  if (keyOfEntry(entry) === 'board-branch' && verb === 'ticket-save' && aheadVerb !== 'land') return `${WAITS_WORDS.behind(labelOf(ahead))}${WAITS_WORDS.kept}`;
  return WAITS_WORDS.behind(labelOf(ahead));
}

const groupOf = (entry) => (isHolding(entry) ? 0 : isWaiting(entry) ? 1 : 2);
export const lineGroup = (entries) => entries.map((entry, at) => ({ entry, at })).sort((a, b) => groupOf(a.entry) - groupOf(b.entry) || a.at - b.at).map((one) => one.entry);

const runsOf = (state) => [...(state?.actions?.running ?? []), ...(state?.actions?.recent ?? [])];

const claimed = (state, ticket) => (state?.coordination?.claims ?? []).some((claim) => claim.id === ticket && !claim.gone) || Boolean(state?.progress?.[ticket]);
const ownRunning = (state, entry) =>
  (state?.actions?.running ?? []).some((run) => run.id === entry.runId || (entry.runId == null && run.verb === verbOf(entry) && run.key === serverKey(entry)));

export function tookEffect(entry, state) {
  const verb = verbOf(entry);
  const target = entry.target ?? {};
  const before = entry.before ?? {};
  if (isVerb(verb) && ownRunning(state, entry)) return false;
  if (/^lane-(?:pause|resume|stop|finish|remove)$/.test(verb)) {
    const read = laneShows(state, verb, target);
    return read?.state === HOLDS || read?.state === PENDING;
  }
  if (verb === 'ticket-start') return claimed(state, target.ticket);
  if (/^ticket-abort(?:-yes)?$/.test(verb)) return !claimed(state, target.ticket);
  if (/^(?:ticket|section)-(?:needs-input|uat)$/.test(verb)) {
    const run = runsOf(state).find((one) => one.id === entry.runId);
    return Boolean(entry.walk?.remote || run?.walk?.remote);
  }
  switch (verb) {
    case 'plan-move':
    case 'plan-add':
    case 'plan-remove':
      return entry.answerStamp != null ? state?.planStamp === entry.answerStamp : state?.planStamp != null && state.planStamp !== before.stamp;
    case 'reserved-drop':
      return !(state?.coordination?.strays ?? []).some((stray) => stray.id === target.ticket);
    case 'pool-edit':
    case 'change-entry':
    case 'remove-pool':
    case 'change-list':
    case 'rename-lane':
    case 'add-lane':
    case 'create-pool':
      return entry.revision != null ? (state?.poolsRevision ?? 0) >= entry.revision : true;
    case 'ticket-save':
    case 'limit-save':
      return before.commits == null ? true : (state?.edits?.commits ?? 0) > before.commits;
    case 'land':
      return state?.edits?.landing?.result === 'landed';
    case 'discard':
      return before.commits == null ? true : (state?.edits?.commits ?? 0) < before.commits;
    default:
      return true;
  }
}

export const isOwn = (record, pageId) => Boolean(pageId) && record?.page === pageId;

const SERVER_RANK = { waits: 0, running: 1, done: 2, failed: 2, refused: 2, cancelled: 2 };

export function isNewer(have, record) {
  const next = SERVER_RANK[record?.phase];
  if (next == null) return false;
  const was = SERVER_RANK[have];
  return was == null || next > was || (next === was && next < 2);
}

export function phaseOfRecord(record, now = Date.now()) {
  if ((record?.phase === 'failed' || record?.phase === 'done') && record.offers?.length) {
    const until = msOf(record.ended) + OFFER_MS;
    return until > now ? { phase: 'choose', until } : { phase: 'lapsed', until };
  }
  return { phase: record?.phase ?? 'accepted', until: null };
}

export function recordFields(record) {
  return {
    srv: record.phase,
    place: record.place ?? null,
    waitsFor: record.waitsFor ?? null,
    steps: record.steps ?? [],
    step: record.step ?? null,
    params: record.params ?? null,
    reasonCode: record.reason ?? null,
    offers: record.offers ?? [],
    walk: record.walk ?? null,
    exit: record.exit ?? null,
  };
}

const STATUS_OF = { invalid: 400, coordination: 503, failed: 500 };

export function answerOfRecord(record) {
  if (record.phase === 'done' || record.phase === 'cancelled') return { ok: true, status: 200, json: { ...(record.result ?? {}) } };
  const { status: given, ...params } = record.params ?? {};
  const findings = record.reason === 'invalid' && Array.isArray(params.findings) && params.findings.length;
  const status = typeof given === 'number' ? given : findings ? 422 : (STATUS_OF[record.reason] ?? (record.phase === 'failed' ? 500 : 409));
  const error = reasonCodeWords(record.reason, params, record.error ?? '');
  return { ok: false, status, json: { ...(record.result ?? {}), ...params, reason: record.reason ?? null, error } };
}

export function recordSteps(entry, now = Date.now()) {
  const steps = entry.steps ?? [];
  if (entry.phase !== 'running' || steps.length < 2 || steps[0] === 'checking') return null;
  const at = Math.max(0, steps.indexOf(entry.step));
  return steps.map((name, index) => ({
    word: RECORD_STEP_WORDS[name] ?? name,
    current: index === at,
    length: index === at ? clockSpan(Math.max(0, Math.round((now - msOf(entry.stepAt ?? entry.started ?? entry.given)) / 1000))) : '',
  }));
}

export const checkingText = (entry, now = Date.now()) =>
  entry.phase === 'running' && entry.step === 'checking' ? CHECKING_WORDS(Math.max(0, Math.round((now - msOf(entry.given)) / 1000))) : null;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CUT_MARK = '[board] … the start is left out\n';

export function listingLines(listing, words) {
  const lines = String(listing ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(words)
    .filter(Boolean);
  return lines.slice(0, 6).join(' ');
}

export function appendOutput(out, { stream, from, text }) {
  const slot = stream === 'err' ? 'err' : 'out';
  const name = slot === 'err' ? 'stderr' : 'stdout';
  const base = out ?? { stdout: '', stderr: '', end: { out: null, err: null }, cut: { out: false, err: false }, gap: false };
  const have = base.end[slot];
  const bytes = encoder.encode(text);
  const reach = from + bytes.length;
  if (have == null && base.cut?.[slot]) {
    if (base[name].endsWith(text)) return { ...base, end: { ...base.end, [slot]: reach }, cut: { ...base.cut, [slot]: false } };
    return {
      ...base,
      [name]: `${base[name]}${text}`.slice(-OUTPUT_KEEP),
      end: { ...base.end, [slot]: reach },
      cut: { ...base.cut, [slot]: false },
    };
  }
  let add = text;
  if (have != null && from < have) {
    if (have - from >= bytes.length) return base;
    add = decoder.decode(bytes.slice(have - from));
  }
  return {
    ...base,
    [name]: `${base[name]}${add}`.slice(-OUTPUT_KEEP),
    end: { ...base.end, [slot]: have == null ? reach : Math.max(have, reach) },
    gap: base.gap || (have != null ? from > have : from > 0),
  };
}

export function outputFromRead(stdout, stderr, sizes = null) {
  const side = (value, size) => {
    const text = String(value ?? '');
    const cut = text.startsWith(CUT_MARK);
    const body = cut ? text.slice(CUT_MARK.length) : text;
    const known = Number.isSafeInteger(size) && size >= 0;
    return { body, end: known ? size : cut ? null : encoder.encode(body).length, cut };
  };
  const o = side(stdout, sizes?.out);
  const e = side(stderr, sizes?.err);
  return { stdout: o.body, stderr: e.body, end: { out: o.end, err: e.end }, cut: { out: o.cut, err: e.cut }, gap: false };
}

export const outputAfterRead = (read, chunks) => (chunks ?? []).reduce((out, chunk) => appendOutput(out, chunk), read);

export const wantsTail = (out, live) => !live || !out || out.gap || (out.stdout === '' && out.stderr === '');
