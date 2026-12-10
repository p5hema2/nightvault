// managed by the flow -- an update replaces this file
let seenBase = null;
export const noteBase = (state) => {
  seenBase = state?.base?.name ?? null;
};
export const baseName = () => seenBase ?? 'the base branch';

export const STATUS_WORDS = {
  todo: { word: 'to do', meaning: 'waits for a lane to claim it', class: 'st-todo' },
  reopened: { word: 'reopened', meaning: 'its UAT found it not delivered; lanes take it again first', class: 'st-reopened' },
  wip: { word: 'in work', meaning: 'claimed, a lane builds it', class: 'st-wip' },
  'needs-input': { word: 'needs input', meaning: 'stopped on what only a person can answer, supply or do', class: 'st-needs-input' },
  uat: { word: 'at UAT', meaning: 'landed on the base branch, waits for its acceptance walk', class: 'st-uat' },
  done: { word: 'done', meaning: 'accepted in its UAT walk', class: 'st-done' },
  dropped: { word: 'dropped', meaning: 'given up; left out of bars and counts', class: 'st-dropped' },
  deferred: { word: 'deferred', meaning: 'postponed; no lane takes it until it is open again', class: 'st-deferred' },
  pending: { word: 'not landed', meaning: 'in the plan, not on the base branch yet', class: 'st-pending' },
};

export const STATUS_ORDER = ['pending', 'todo', 'reopened', 'needs-input', 'wip', 'uat', 'done', 'deferred', 'dropped'];

export const statusWord = (status) => STATUS_WORDS[status]?.word ?? String(status ?? '–');
export const statusMeaning = (status) => STATUS_WORDS[status]?.meaning ?? null;
export const statusTip = (status) => (STATUS_WORDS[status] ? `${STATUS_WORDS[status].word}: ${STATUS_WORDS[status].meaning}` : statusWord(status));

export const TONES = {
  bad: { class: 'tone-bad', icon: 'i-bad', word: 'needs a person' },
  attn: { class: 'tone-attn', icon: 'i-attn', word: 'look soon' },
  ok: { class: 'tone-ok', icon: 'i-ok', word: 'all well' },
  idle: { class: 'tone-idle', icon: 'i-idle', word: 'nothing to do' },
  unknown: { class: 'tone-unknown', icon: 'i-unknown', word: 'not read yet' },
  run: { class: 'tone-run', icon: 'i-sync', word: 'in progress' },
};

export const LANE_STATES = {
  removing: { word: 'Being removed', tone: 'idle', class: 'tone-idle', icon: 'i-delete', edge: '--border', meaning: 'it lands what it holds, then the lane goes' },
  starting: { word: 'Starting', tone: 'run', class: 'tone-run', icon: 'dot', edge: '--lane-state', meaning: 'it opens the session of its next ticket' },
  dialog: {
    word: 'Dialog open',
    tone: 'bad',
    class: 'tone-bad',
    icon: 'i-dialog',
    edge: '--bad',
    meaning: 'a dialog is open in its session; the lane goes on once someone answers it there',
  },
  pausing: { word: 'Pausing', tone: 'attn', class: 'tone-attn', icon: 'i-pause', edge: '--warn-line', meaning: 'its commands are being frozen; Resume carries it on' },
  paused: { word: 'Paused', tone: 'attn', class: 'tone-attn', icon: 'i-pause', edge: '--warn-line', meaning: 'its commands are frozen; Resume carries it on' },
  stopping: { word: 'Stopping', tone: 'idle', class: 'tone-idle', icon: 'i-stop', edge: '--border', meaning: 'its sessions commit once and end' },
  stopped: { word: 'Stopped', tone: 'idle', class: 'tone-idle', icon: 'i-stop', edge: '--border', meaning: 'it committed once and ended; Resume reopens it' },
  gone: {
    word: 'Session gone',
    tone: 'bad',
    class: 'tone-bad',
    icon: 'i-bad',
    edge: '--bad',
    meaning: 'its session’s terminal closed, so nothing reaches the session any more',
  },
  finishing: { word: 'Finishing', tone: 'uat', class: 'st st-uat', icon: 'i-flag', edge: '--status-uat', meaning: 'it lands what it holds, then ends' },
  landing: { word: 'Landing', tone: 'run', class: 'tone-run', icon: 'i-working', edge: '--lane-state', meaning: 'a landing session takes a parked ticket to the base branch' },
  working: { word: 'Working', tone: 'run', class: 'tone-run', icon: 'i-working', edge: '--lane-state', meaning: 'its session works' },
  waits: { word: 'Waits for a ticket', tone: 'idle', class: 'tone-idle', icon: 'hollow', edge: '--border', meaning: 'it runs and holds nothing' },
  idle: { word: 'Not running', tone: 'idle', class: 'tone-idle', icon: 'hollow', edge: '--border', meaning: 'its runner does not run' },
  leftover: { word: 'Leftover', tone: 'attn', class: 'tone-attn', icon: 'i-attn', edge: '--warn-line', meaning: 'no lane here any more, but its records stayed' },
};
export const LANE_STATE_ORDER = ['working', 'landing', 'finishing', 'starting', 'pausing', 'paused', 'stopping', 'stopped', 'removing', 'waits', 'idle'];

const session = (word, tone, icon, meaning) => ({ word, tone, class: `tone-${tone}`, icon, meaning });
export const SESSION_STATES = {
  'dialog open': session('dialog open', 'bad', 'i-dialog', 'a dialog is open in its session; the lane goes on once someone answers it there'),
  working: session('working', 'run', 'i-working', 'its session wrote in the last minutes'),
  'in the gate': session('in the gate', 'run', 'i-working', 'its session runs the gate'),
  landing: session('landing', 'run', 'i-working', 'a landing session takes a parked ticket to the base branch'),
  'fixes its branch': session('fixes its branch', 'attn', 'i-attn', 'the lane woke its session because its merge-slot take was refused; it fixes the branch and ends parked'),
  'session gone': session('session gone', 'bad', 'i-bad', 'its terminal closed; nothing reaches the session any more'),
  quiet: session('quiet', 'bad', 'i-bad', 'its session wrote nothing for a long while'),
  paused: session('paused', 'attn', 'i-pause', 'its commands are frozen until Resume'),
  resting: session('resting', 'idle', null, 'it waits while a parked ticket of its lane lands'),
  'waits out the usage limit': session('waits out the usage limit', 'idle', null, 'the account waits for its usage limit to reset'),
  ended: session('ended', 'idle', null, 'its session finished; the lane closes it'),
  'claimed, no session': session('claimed, no session', 'idle', null, 'the lane holds it; its session has not started'),
  parked: session('parked', 'idle', null, 'finished; its merge-queue line waits while the lane goes on'),
};

const stateOf = (word, extra = {}) => ({ ...SESSION_STATES[word], ...extra });

export function sessionState(lane) {
  const live = lane?.session;
  if (!live) return null;
  const markOfPaused = Boolean(lane.marks?.paused || lane.marks?.pause);
  if (live.paneAlive === false) {
    if (lane.runs === false && markOfPaused) return stateOf('paused', { why: 'its lane is paused; Resume reopens its session' });
    if (lane.runs === false) return stateOf('ended', { why: 'its session ended; the lane does not run' });
    return stateOf('session gone', { urgent: true, gone: true, why: 'its terminal closed, so nothing reaches the session any more' });
  }
  if (lane.marks?.end) return stateOf('ended', { why: 'the session wrote its end mark; the lane closes it' });
  if (live.asks && !live.limit) return stateOf('dialog open', { urgent: true, ask: true, why: SESSION_STATES['dialog open'].meaning });
  if (live.resting) return stateOf('resting', { why: 'it rests while a parked ticket of its lane lands; the lane brings it back when the landing ends' });
  if (live.paused) return stateOf('paused', { why: 'its commands are frozen; Resume carries it on' });
  if (live.limit) return stateOf('waits out the usage limit', { why: 'the account waits for its usage limit to reset; the session carries on after the reset' });
  const activity = live.activity ?? null;
  const word = String(activity?.word ?? '');
  if (activity?.urgent && /^quiet/.test(word)) {
    return stateOf('quiet', { urgent: true, quiet: true, holdsSlot: /holds the slot/.test(word), why: activity.why ?? SESSION_STATES.quiet.meaning });
  }
  if (activity?.urgent) return stateOf('dialog open', { urgent: true, ask: true, why: SESSION_STATES['dialog open'].meaning });
  if (live.fix === true) return stateOf('fixes its branch');
  if (lane.landing === true) return stateOf('landing', { why: activity?.why ?? SESSION_STATES.landing.meaning });
  if (word === 'gates') return stateOf('in the gate', { why: activity?.why ?? SESSION_STATES['in the gate'].meaning });
  return stateOf('working', { why: activity?.why ?? 'the board read no activity for this session' });
}

const HELD = { claimed: 'claimed, no session', working: 'claimed, no session', resting: 'resting', parked: 'parked', landing: 'landing' };
export function heldState(held) {
  const word = HELD[held?.state];
  return word ? stateOf(word) : { word: String(held?.state ?? '–'), tone: 'idle', class: 'tone-idle', icon: null, meaning: null };
}

export const PHASE_WORDS = {
  claimed: 'claimed',
  working: 'working',
  analysis: 'analysis',
  design: 'design',
  implement: 'implement',
  docs: 'docs',
  review: 'review',
  fix: 'fix',
  'uat written': 'UAT written',
  queued: 'queued',
  'slot and gate': 'merge slot and gate',
  'pull request': 'pull request',
  merged: 'merged',
  cleaned: 'cleaned up',
};

export function phaseWord(progress) {
  const label = String(progress?.label ?? progress?.phase ?? '').trim();
  const queued = /^queued (\d+)$/.exec(label);
  if (queued) return `queued, number ${queued[1]} in the merge queue`;
  return PHASE_WORDS[label] ?? label;
}

export function phaseText(progress) {
  const word = phaseWord(progress);
  if (!progress?.place) return word;
  const of = progress.of ?? 13;
  return `${word} · step ${progress.place} of ${of}`;
}

export const COMMAND_PHASES = {
  accepted: 'accepted',
  waits: 'waits',
  running: 'running',
  done: 'done',
  refused: 'refused',
  failed: 'failed',
  noreply: 'no reply yet',
  choose: 'asks you to choose',
  cancelled: 'cancelled',
  taking: 'taking effect',
  took: 'took effect',
};

const ORDINALS = ['1st', '2nd', '3rd'];
export const ordinal = (n) => ORDINALS[n - 1] ?? `${n}th`;
export const clockSpan = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const durationText = (seconds) => (Math.round(seconds) < 60 ? `${Math.max(0, Math.round(seconds))} s` : clockSpan(seconds));
export const waitsWords = (place) => `waits · ${ordinal(place)}`;
export const runningWords = (seconds) => `running ${clockSpan(seconds)}`;
export const doneWords = (seconds) => `done in ${durationText(seconds)}`;
export const failedWords = (seconds) => `failed after ${durationText(seconds)}`;

export const STEP_WORDS = { claim: 'claim', worktree: 'worktree', 'project setup': 'sandbox', setup: 'sandbox', session: 'session' };
export const stepWord = (word) => STEP_WORDS[word] ?? String(word ?? '');

export const LANDING_STEP_WORDS = {
  take: 'the merge slot',
  rebase: 'the rebase',
  gate: 'the gate',
  push: 'the push',
  pr: 'the pull request',
  check: 'the merge check',
  merge: 'the merge',
  release: 'releasing the merge slot',
  clean: 'the clean-up',
  tell: 'telling the lanes',
  place: 'the finished tickets',
};
export const landingStepWord = (id) => LANDING_STEP_WORDS[id] ?? String(id ?? '');

export const MARK_MEANING = {
  orphaned: 'nobody waits for this line: its take and its session are gone and no runner holds it; the next take clears it',
};

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const listWords = (parts) => {
  const list = parts.filter(Boolean);
  if (list.length < 2) return list[0] ?? '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')}, and ${list.at(-1)}`;
};

export function spanText(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}
const msOf = (iso) => Date.parse(iso ?? '');
export const span = (iso, now = Date.now()) => (Number.isNaN(msOf(iso)) ? '–' : spanText((now - msOf(iso)) / 1000));
export const ago = (iso, now = Date.now()) => (Number.isNaN(msOf(iso)) ? '–' : `${span(iso, now)} ago`);
export const clockText = (iso) => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return String(iso ?? '–');
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
};
export const stampClock = (stamp) => {
  const tail = /(\d{2}:\d{2})(?::\d{2})?$/.exec(String(stamp ?? ''));
  return tail ? tail[1] : clockText(stamp);
};

export function partsText(parts, now = Date.now()) {
  if (parts === null || parts === undefined) return '';
  if (!Array.isArray(parts)) return typeof parts === 'object' ? partsText([parts], now) : String(parts);
  return parts
    .map((part) => {
      if (part === null || part === undefined || part === false) return '';
      if (typeof part !== 'object') return String(part);
      if (Array.isArray(part)) return partsText(part, now);
      if ('span' in part) return span(part.span, now);
      if ('ago' in part) return ago(part.ago, now);
      if ('b' in part) return String(part.b);
      if ('ticket' in part) return String(part.ticket);
      if ('folder' in part) return String(part.folder?.name ?? part.folder);
      return '';
    })
    .join('');
}

const baseOf = (path) => String(path ?? '').replace(/\/+$/, '').split('/').pop() ?? '';
const rootName = (state) => baseOf(state?.board?.root);

export function folderName(state, path) {
  const name = baseOf(path);
  const root = rootName(state);
  if (!name) return '–';
  if (root && name === root) return 'main checkout';
  if (root && name.startsWith(`${root}-`)) return name.slice(root.length + 1);
  return name;
}

export function folderTitle(state, path) {
  const name = baseOf(path);
  const root = rootName(state);
  if (root && name === root) return 'the main checkout, the folder the board runs from';
  if (root && name.startsWith(`${root}-`)) return `folder <main checkout>-${name.slice(root.length + 1)}, beside the main checkout`;
  return `folder ${name}, beside the main checkout`;
}

export const folderPart = (state, path) => ({ folder: { name: folderName(state, path), title: folderTitle(state, path) } });

export function shortName(state, name) {
  const value = String(name ?? '');
  const root = rootName(state);
  if (!root) return value;
  for (const joint of ['-', ' ', ': ']) {
    if (value.startsWith(`${root}${joint}`)) return value.slice(root.length + joint.length);
  }
  return value === root ? 'main checkout' : value;
}

export const transcriptName = (path) => baseOf(path) || '–';

const hostOf = (lane) => (typeof lane === 'string' && lane.includes('/') ? lane.slice(0, lane.lastIndexOf('/')) : null);
const laneIdOf = (lane) => (typeof lane === 'string' ? lane.slice(lane.lastIndexOf('/') + 1) : null);

export const isOtherMachine = (state, lane) => {
  const host = hostOf(lane);
  return Boolean(host && state?.machine && host !== state.machine);
};

export function laneLabel(state, lane) {
  const id = laneIdOf(lane) ?? '–';
  return isOtherMachine(state, lane) ? `${id} of another machine` : id;
}

export function otherMachines(state) {
  const hosts = new Map();
  const note = (lane) => {
    if (!isOtherMachine(state, lane)) return;
    const host = hostOf(lane);
    if (!hosts.has(host)) hosts.set(host, new Set());
    hosts.get(host).add(laneIdOf(lane));
  };
  for (const claim of state?.coordination?.claims ?? []) note(claim.lane);
  for (const line of state?.coordination?.queue ?? []) note(line.lane);
  const list = [...hosts.keys()].sort((a, b) => a.localeCompare(b));
  return list.map((host, index) => ({
    host,
    lanes: [...hosts.get(host)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    name: list.length > 1 ? `Another machine (${index + 1} of ${list.length})` : 'Another machine',
    place: index + 1,
  }));
}

export function machineName(state, lane) {
  const host = hostOf(lane);
  if (!isOtherMachine(state, lane)) return 'this machine';
  const found = otherMachines(state).find((one) => one.host === host);
  return found ? found.name.replace(/^Another/, 'another') : 'another machine';
}

const GIB = 1024 ** 3;
export const gbText = (bytes) => (Number.isFinite(bytes) ? `${(bytes / GIB).toFixed(1)} GB` : '–');
export const loadText = (load) =>
  load ? `load ${Number.isFinite(load.cpu) ? Math.round(load.cpu) : '–'} % · ${gbText(load.memory)}` : '';
export const LOAD_KEY =
  'load: the CPU and memory of the ticket’s work now; while this machine runs short of memory or CPU, the ticket that uses the most of it is marked';
export const LOAD_TIP_NOTE = 'Marked only while this machine runs short of memory or CPU.';

const isSet = (value) => typeof value === 'number' && Number.isFinite(value);

export function loadWarningOf(state) {
  const warning = state?.loads?.warning;
  return warning && (isSet(warning.memoryGb) || isSet(warning.cpuPercent)) ? warning : null;
}

export function warningWords(warning) {
  if (!warning) return null;
  const parts = [isSet(warning.memoryGb) ? `${warning.memoryGb} GB` : null, isSet(warning.cpuPercent) ? `${warning.cpuPercent} % CPU` : null].filter(Boolean);
  return parts.length ? parts.join(' or ') : null;
}

export function overWords(over) {
  if (!over) return null;
  const parts = [isSet(over.memoryGb) ? `${over.memoryGb} GB` : null, isSet(over.cpuPercent) ? `${over.cpuPercent} % CPU` : null].filter(Boolean);
  return parts.length ? `over ${parts.join(' and ')}` : null;
}

export function loadKey(state) {
  const set = warningWords(loadWarningOf(state));
  return set ? `load: the CPU and memory of the ticket’s work now; a ticket over ${set}, this machine’s load warning, is marked` : LOAD_KEY;
}

export function loadTipNote(state) {
  const set = warningWords(loadWarningOf(state));
  return set ? `Marked over ${set}, this machine’s load warning.` : LOAD_TIP_NOTE;
}

export function loadKeySample(state) {
  const warning = loadWarningOf(state);
  return warning ? overWords(isSet(warning.memoryGb) ? { memoryGb: warning.memoryGb } : { cpuPercent: warning.cpuPercent }) : 'uses the most memory';
}

export function runsShort(resources) {
  if (!resources) return { memory: false, cpu: false, short: false, read: false };
  const warn = resources.warn ?? {};
  const memory = Boolean(warn.memory || warn.swap || warn.tmp);
  const five = Number(resources.load?.five);
  const cores = Number(resources.load?.cores);
  const cpu = Number.isFinite(five) && Number.isFinite(cores) && cores > 0 && five >= cores;
  return { memory, cpu, short: memory || cpu, read: true };
}

export function loadMarkWords({ memory, cpu }) {
  if (memory && cpu) return 'uses the most memory and CPU';
  if (memory) return 'uses the most memory';
  if (cpu) return 'uses the most CPU';
  return null;
}

// The flow's places as the page names them. A page script cannot import the server's lib modules, so each is written
// here once: RUNTIME_FOLDER (lib/runtime.mjs) and LOCAL_CONFIG_FILE (lib/local-config.mjs).
export const RUNTIME_WORDS = '.claude-flow/runtime';
export const LIMITS_FILE_WORDS = '.claude-flow/config.local.yaml';

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const RUNTIME_PATHS = new RegExp(`\\S*${escaped(RUNTIME_WORDS)}/`, 'g');

// A shown path names a runtime file by its place in the runtime: each path up to and with the runtime folder goes.
export const withoutRuntime = (text) => String(text ?? '').replace(RUNTIME_PATHS, '');

const LIMITS_PATH = escaped(LIMITS_FILE_WORDS);
const LIMITS_NAMED = new RegExp(LIMITS_PATH);
const LIMITS_HEAD = new RegExp(`^\\S*${LIMITS_PATH}:\\s*`);
const LIMITS_LEADS = new RegExp(`^\\S*${LIMITS_PATH}`);

export const namesLimitsFile = (text) => LIMITS_NAMED.test(String(text ?? ''));

// A problem of the limits without the path of the local config that leads it.
export function limitsReason(problem) {
  const line = String(problem ?? '').split('\n')[0];
  const reason = LIMITS_LEADS.test(line) ? line.replace(LIMITS_HEAD, '').replace(LIMITS_LEADS, LIMITS_FILE_WORDS) : line;
  return reason.replace(/\.$/, '').replace(/"([^"]*)"/g, '“$1”');
}

// A lane whose runner ended with an error code (no-mark, failed, an abort by a signal): its reason, the code and the first line of its
// message, which names the ticket a session gone without its end mark left; null while it runs or after a clean end.
export function laneEndNote(lane) {
  const ended = lane?.marks?.ended;
  if (lane?.runs || !ended?.code) return null;
  const message = ended.message ? `: ${String(ended.message).split('\n')[0]}` : '';
  return `Ended (${ended.reason}, exit ${ended.code})${message}`;
}

export const DONE_WORDS = {
  start: 'started',
  pause: 'paused',
  resume: 'resumed',
  stop: 'stopped',
  finish: 'finished',
  abort: 'aborted',
  remove: 'removed',
  takeover: 'taken over',
  release: 'handed back',
  tell: 'told',
  walk: 'opened',
  move: 'moved',
  save: 'saved',
  land: 'landed',
  discard: 'discarded',
  add: 'added',
  change: 'changed',
  rename: 'renamed',
  create: 'created',
  clear: 'cleared',
  free: 'released',
  claims: 'brought in line',
  sweep: 'swept',
  prune: 'forgotten',
  lock: 'removed',
  adopt: 'adopted',
};

const VERB_DONE = {
  'repair-pids': 'clear',
  'reserved-drop': 'drop',
  'repair-claims': 'claims',
  'inbox-sweep': 'sweep',
  'repair-prune': 'prune',
  'repair-lock': 'lock',
  'work-remove': 'remove',
  'folder-remove': 'remove',
  'instance-stop': 'stop',
  'instance-remove': 'remove',
  'ticket-needs-input': 'walk',
  'ticket-uat': 'walk',
  'section-needs-input': 'walk',
  'section-uat': 'walk',
  'ticket-takeover': 'takeover',
  'ticket-takeover-adopt': 'adopt',
  'ticket-takeover-discard': 'discard',
  'ticket-release': 'release',
  'ticket-tell': 'tell',
  'plan-move': 'move',
  'plan-add': 'add',
  'plan-remove': 'remove',
  'pool-edit': 'change',
  'limit-save': 'save',
};

export function doneWordOf(verb) {
  const key = VERB_DONE[verb] ?? String(verb ?? '').replace(/^(?:flow|lane|section|ticket)-/, '').replace(/-.*$/, '');
  return DONE_WORDS[key] ?? 'done';
}

export const DONE_TEXT = {
  'reserved-drop': 'The reservation is out of RESERVED.',
  'repair-pids': 'The record is cleared; the row leaves at the next read.',
  'repair-claims': 'The claims match their branches again.',
  'inbox-sweep': `The inboxes no lane reads and the lines of landed tickets are removed.`,
  'repair-prune': 'Git no longer lists the gone worktrees.',
  'repair-lock': 'The git lock is removed.',
  'work-remove': 'The worktree, its sandbox and that sandbox’s data are removed.',
  'instance-stop': 'The sandbox is stopped; its data is kept.',
  'instance-remove': 'The sandbox and its data are removed.',
  'folder-remove': 'The folder is removed.',
  'ticket-start': 'A lane of its own builds it.',
  'ticket-needs-input': 'The walk is open.',
  'ticket-uat': 'The walk is open.',
  'section-needs-input': 'The walk is open.',
  'section-uat': 'The walk is open.',
};

const stripPids = (text) =>
  String(text)
    .replace(/\s*\((?:pid|process) \d+\)/g, '')
    .replace(/\s*--\s*pid \d+:.*$/g, '')
    .replace(/\s*\bpid \d+\b:?/g, '')
    .replace(/\s+in the pane %\d+/g, '')
    .replace(/\s+%\d+\b/g, '')
    .replace(/\b(?:the|its) (?:tmux )?pane\b/g, 'its session');

const pathWords = (state, text) =>
  String(text).replace(/[^\s/:,;'"()]*(?:\/[^\s/:,;'"()]+){2,}\/?/g, (path) => (state ? folderName(state, path) : baseOf(path)));

const RAW_REASONS = [
  [/^the window (.+?) (needs-input|uat) is open already/, () => 'this walk is open already; go on in its session'],
  [
    /^the window (.+?) (needs-input|uat) walks the same tickets/,
    (match) => `the ${match[2] === 'uat' ? 'UAT' : 'needs-input'} walk of ${match[1]} is open and walks the same tickets; end it there first`,
  ],
  [/^the worktree \S+ of an earlier walk is still there/, () => 'an earlier walk left its worktree behind; end that walk first'],
  [/^tmux list-windows failed/, () => 'the board could not tell whether this walk is open already. Try it again'],
  [/^(\d+) actions run already$/, (match) => `${match[1]} commands run already; give it again when one ends`],
  [/runs only as the answer the board offered/, () => 'it runs only as an answer the board offered after the run before it, and that answer is used or gone'],
  [/^its worker runs already/, () => 'its lane runs already'],
  [/^its runner runs/, () => 'its lane still runs'],
  [/^its session lives in the pane/, () => 'its session is still open'],
  [/^the pid file of (\S+) names process \d+, which runs no lane/, (match) => `${match[1]}’s record names a process that is gone`],
  [/^it has no container to take down/, () => 'its sandbox is not running'],
  [/^The board server did not answer/, () => 'the board did not reply'],
];

export function reasonWords(text, { state = null, label = null } = {}) {
  const line = String(text ?? '').split('\n')[0].trim();
  if (!line) return 'the board gave no reason';
  for (const [pattern, words] of RAW_REASONS) {
    const match = pattern.exec(line);
    if (match) return words(match);
  }
  const busy = /^([a-z]+(?:-[a-z]+)+) runs for it now$/.exec(line);
  if (busy) return `${label ? label(busy[1]) : busy[1]} runs for it now`;
  return pathWords(state, stripPids(line)).replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
}

export function refusalWords(verb, text, options = {}) {
  return `Not ${doneWordOf(verb)}: ${reasonWords(text, options)}.`;
}

export const NO_REPLY_WORDS = 'The board may still run it; nothing is sent twice.';

export const WAITS_WORDS = {
  cap: (max = 4) => `${max} commands are running; it starts when one ends.`,
  behind: (label) => `Runs once ${label} is through, checked again then.`,
  unsettled: (label) => `Goes once ${label} is settled, checked again then.`,
  move: (id) => `Goes after the move of ${id}; placed here already.`,
  landing: 'Edits wait while a landing runs; this one goes right after it.',
  kept: ' The text is kept in this browser until then.',
  tell: (id) => `Goes once the tell to ${id} is through.`,
  plan: 'Goes once the plan write ahead of it is through, checked again then.',
  tellBusy: 'Goes once the tell ahead of it is through.',
  object: 'Runs once the command ahead of it is through, checked again then.',
};

export const CANCELLED_WORDS = {
  running: 'Cancelled while it ran.',
  checking: 'Cancelled while the board checked it; nothing ran.',
};

export const CHECKING_WORDS = (seconds) => `accepted · checking ${clockSpan(seconds)}`;

export const RECORD_STEP_WORDS = {
  worktree: 'worktree',
  sandbox: 'sandbox',
  session: 'session',
  'board worktree': 'board worktree',
  rebase: 'rebase',
  check: 'check',
  commit: 'commit',
};

export const PANEL_FOOT = {
  now: 'Kept by the board: a reload or a second tab shows the same list.',
  finished: 'The board keeps the last 50.',
};

export const INBOX_WORDS = 'Leave it in the inbox';
export const FROM_ANOTHER_TAB = 'from another tab';
export const FROM_ELSEWHERE = 'given elsewhere';

const walkWords = (walk) => (walk === 'uat' ? 'UAT' : 'needs-input');

const FIXED_REASONS = {
  'busy-object': () => 'another command runs on it',
  'busy-cap': (params) => `${params.max ?? 4} commands run already; give it again when one ends`,
  'busy-plan': () => 'the plan is being written',
  'busy-tell': () => 'another text is being told',
  landing: () => 'a landing runs',
  'walk-open': () => 'this walk is open already; go on in its session',
  'walk-rival': (params) => `the ${walkWords(params.walk)} walk of ${params.subject ?? 'it'} is open and walks the same tickets; end it there first`,
  'walk-leftover': () => 'an earlier walk left its worktree behind; end that walk first',
};

const DEFAULT_REASONS = {
  stale: 'it changed meanwhile; the board shows it as it stands now',
  locked: 'its place is fixed',
  unavailable: 'it does not fit now',
  'offer-lapsed': 'it runs only as an answer the board offered, and that answer is used or gone',
  guard: 'its session cannot take it now',
  invalid: 'the board could not use the request',
  coordination: 'the coordination branch could not be written',
  failed: 'it did not finish',
};

export function reasonCodeWords(code, params = {}, error = '', options = {}) {
  const fixed = FIXED_REASONS[code];
  if (fixed) return fixed(params ?? {});
  const said = String(error ?? '').trim();
  if (said) return reasonWords(said, options);
  return DEFAULT_REASONS[code] ?? 'the board gave no reason';
}

export const cancelRefusedWords = (reason) => `Not cancelled: ${String(reason ?? 'the board gave no reason').replace(/[.\s]+$/, '')}.`;
export const NO_TRACE_WORDS = (seconds, shows) =>
  `No reply in ${seconds} s, and the board holds no record of it: ${shows}, so it most likely did not run.`;

const KIND_WORDS = {
  'ticket-save': (t) => ['Save', t?.id ?? t?.ticket ?? ''],
  'limits-save': () => ['Save', 'the lane limit'],
  'limit-save': () => ['Save', 'the lane limit'],
  land: () => ['Land', ''],
  discard: () => ['Discard', ''],
  tell: (t) => ['Tell', t?.ticket ?? t?.id ?? ''],
  'ticket-tell': (t) => ['Tell', t?.ticket ?? t?.id ?? ''],
  'move-ticket': (t) => ['Move', t?.id ?? ''],
  'move-block': (t) => ['Move', t?.id ?? ''],
  'plan-move': (t) => ['Move', t?.id ?? ''],
  'add-block': (t) => ['New block', t?.title ?? ''],
  'plan-add': (t) => ['New block', t?.title ?? ''],
  'remove-block': (t) => ['Remove block', t?.id ?? ''],
  'plan-remove': (t) => ['Remove block', t?.id ?? ''],
};

export function kindWords(kind, target = {}) {
  const known = KIND_WORDS[kind]?.(target ?? {});
  if (known) return { label: known[0], object: String(known[1] ?? '').trim() };
  const plain = String(kind ?? 'Command').replace(/[-_]+/g, ' ').trim();
  return { label: plain.charAt(0).toUpperCase() + plain.slice(1), object: '' };
}

export const cancelledWords = (label) =>
  label ? `Cancelled while it waited behind ${label}; nothing ran.` : 'Cancelled while it waited for a free run; nothing ran.';

export const lapsedWords = (clock, label) => `The choices ran out at ${clock}. ${label} again to be asked once more.`;

export const KEPT_WORDS = {
  tell: 'Your text is kept.',
  'ticket-tell': 'Your text is kept.',
  'plan-move': (target) => (target?.followed ? '' : `${target?.id ?? 'It'} is back at its place.`),
  'plan-add': 'The title is kept in the row.',
  'plan-remove': '',
  'pool-edit': 'The entry is back as it was.',
  'ticket-save': 'Your text is kept here.',
  'limit-save': (target) => (target?.now === undefined ? 'The field shows the limit again.' : target.now === null ? 'The field is empty again.' : `The field shows ${target.now} again.`),
  discard: (target) => (target?.count ? `The ${target.count} edits are kept.` : 'The edits are kept.'),
};

export function keptWords(verb, target = {}) {
  const kept = KEPT_WORDS[verb];
  return typeof kept === 'function' ? kept(target) : (kept ?? '');
}

export function refusalLine(verb, text, options = {}) {
  const head = refusalWords(verb, text, options);
  const kept = keptWords(verb, options.target ?? {});
  return kept ? `${head} ${kept}` : head;
}

export const DONE_LINES = {
  save: 'Saved on the board branch · counts once landed.',
  limit: `Saved in ${LIMITS_FILE_WORDS} · counts from the next start.`,
  land: 'Landed on the base branch',
  repair: 'The warning goes with the next read of the board.',
  tellTyped: 'Typed into the session.',
  tellInbox: 'Left in the inbox.',
};

export function walkWord(verb, count = 1, { short = false } = {}) {
  if (verb === 'ticket-needs-input') return 'Answer';
  if (verb === 'ticket-uat') return 'Walk UAT';
  if (verb === 'section-uat') return count > 1 && !short ? `Walk UAT of all ${count}` : 'Walk UAT';
  if (verb === 'section-needs-input') return short || count < 2 ? 'Answer' : count === 2 ? 'Answer both in one walk' : `Answer all ${count} in one walk`;
  return null;
}

export function walkLabel(verb, subject, count = 1) {
  if (verb === 'ticket-needs-input') return `Answer the questions of ${subject} in a walk`;
  if (verb === 'ticket-uat') return `Walk the UAT of ${subject}`;
  if (verb === 'section-uat') {
    return count > 1 ? `Walk the UAT of all ${count} tickets of ${subject} in one walk` : `Walk the UAT of ${subject}: its one ticket at UAT`;
  }
  if (verb === 'section-needs-input') {
    return count > 1 ? `Answer the questions of the ${count} tickets of ${subject} in one walk` : `Answer the questions of ${subject}: its one ticket at needs input`;
  }
  return null;
}

export const WALKS_OFF =
  'it runs outside tmux, and walks open their windows in the board’s tmux session. Start the board from a tmux session to walk here. The lists still show what waits.';
export const START_OFF = {
  outside: 'Start is off on this board: it runs outside tmux, where the lanes run. Start the board from the lanes’ tmux session to start lanes here.',
  other: 'Start is off on this board: it runs in another tmux session than the lanes. Start the board from the lanes’ tmux session to start lanes here.',
};
export function startOff(state) {
  const tmux = state?.board?.tmux;
  if (!tmux?.session) return START_OFF.outside;
  if ((tmux.workers ?? []).some((name) => name !== tmux.session)) return START_OFF.other;
  return null;
}

const SAFE = { keep: 'Keep it', hint: 'Escape keeps it. The rest of the board stays usable.' };

function ticketOfFolder(state, path) {
  const tree = (state?.worktrees ?? []).find((one) => one.path === path);
  if (tree?.marker?.ticket) return tree.marker.ticket;
  const branch = tree?.branch;
  const claim = branch ? (state?.coordination?.claims ?? []).find((one) => String(one.branch ?? '').replace(/^origin\//, '') === branch) : null;
  return claim?.id ?? null;
}

function heldBy(state, laneId) {
  const lane = (Array.isArray(state?.lanes) ? state.lanes : []).find((one) => one.id === laneId);
  if (!lane) return [];
  const ids = [...(lane.tickets ?? []).map((one) => one.id), ...(lane.parked ?? []).map((one) => one.ticket), lane.start?.ticket];
  return [...new Set(ids.filter(Boolean))];
}

export const removeBlockWords = (name) => ({
  kicker: 'Remove asks first',
  title: `Remove the block “${name}”?`,
  text: `It holds no ticket. Removed, it leaves the plan and every pool that names it. Nothing happens until you press Remove ${name}.`,
  keep: 'Keep it',
  go: `Remove ${name}`,
  hint: 'Escape keeps it. If the plan changes meanwhile, nothing is removed.',
  danger: true,
});

export function confirmWords(state, verb, target = {}) {
  const lane = laneIdOf(target.lane ?? '');
  switch (verb) {
    case 'ticket-abort':
      return {
        kicker: 'Abort asks first',
        title: `Abort ${target.ticket}?`,
        text: `It first lists what would be lost and changes nothing; only “Abort: throw it away” then removes the work. Nothing happens until you press Abort ${target.ticket}.`,
        keep: SAFE.keep,
        go: `Abort ${target.ticket}`,
        hint: SAFE.hint,
      };
    case 'section-abort':
      return {
        kicker: 'Abort asks first',
        title: `Abort the open tickets of ${target.section}?`,
        text: `It first lists what would be lost and changes nothing. Nothing happens until you press Abort ${target.section}.`,
        keep: 'Keep them',
        go: `Abort ${target.section}`,
        hint: 'Escape keeps them. The rest of the board stays usable.',
      };
    case 'ticket-takeover': {
      const claim = (state?.coordination?.claims ?? []).find((one) => one.id === target.ticket && isOtherMachine(state, one.lane)) ??
        (state?.coordination?.claims ?? []).find((one) => one.id === target.ticket);
      const holder = claim ? laneLabel(state, claim.lane) : 'another lane';
      return {
        kicker: 'Take over asks first',
        title: `Take over ${target.ticket}?`,
        text: `Its claim belongs to ${holder}; it first says what it would adopt. Nothing happens until you press Take over ${target.ticket}.`,
        keep: SAFE.keep,
        go: `Take over ${target.ticket}`,
        hint: SAFE.hint,
      };
    }
    case 'work-remove': {
      const ticket = ticketOfFolder(state, target.worktree);
      return {
        kicker: 'Remove asks first',
        title: ticket ? `Remove the worktree of ${ticket}?` : `Remove the worktree ${folderName(state, target.worktree)}?`,
        text: 'Its changed files and commits not pushed are lost; its sandbox goes too.',
        keep: SAFE.keep,
        go: 'Remove worktree',
        hint: SAFE.hint,
      };
    }
    case 'folder-remove':
      return {
        kicker: 'Remove asks first',
        title: `Remove the folder ${folderName(state, target.folder)}?`,
        text: 'It is not a worktree; its files are lost.',
        keep: SAFE.keep,
        go: 'Remove folder',
        hint: SAFE.hint,
      };
    case 'instance-remove': {
      const one = (state?.resources?.instances?.list ?? []).find((entry) => entry.project === target.project);
      const ticket = one?.root ? ticketOfFolder(state, one.root) : null;
      const named = ticket ?? (one?.root ? folderName(state, one.root) : shortName(state, target.project));
      return {
        kicker: 'Remove asks first',
        title: `Remove the sandbox of ${named}?`,
        text: 'Its data is lost.',
        keep: SAFE.keep,
        go: 'Remove sandbox',
        hint: SAFE.hint,
      };
    }
    case 'discard': {
      const count = Number(state?.edits?.commits) || 0;
      const names = Object.keys(state?.edits?.tickets ?? {});
      const parts = names;
      const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'the saved edits');
      const noun = plural(count, 'edit');
      return {
        kicker: 'Discard asks first',
        title: `Discard ${count} board ${count === 1 ? 'edit' : 'edits'}?`,
        text: `The saved texts of ${what} go from the board branch. ${baseName()} is not touched. Nothing happens until you press Discard ${noun}.`,
        keep: 'Keep them',
        go: `Discard ${noun}`,
        hint: 'Escape keeps them. Discard stays off until the board shows the edits gone.',
      };
    }
    case 'lane-remove': {
      const held = heldBy(state, lane);
      return {
        kicker: 'Remove asks first',
        title: `Remove ${lane} once its tickets have landed?`,
        text: `${lane} holds ${held.length ? listWords(held) : 'tickets'}. It finishes ${held.length > 1 ? 'them' : 'it'}, takes nothing new, shows Being removed and goes after its last landing.`,
        keep: 'Keep the lane',
        go: 'Remove after its landing',
        hint: 'Escape keeps the lane. The rest of the board stays usable.',
      };
    }
    default:
      return null;
  }
}

export const OFFER_WORDS = {
  'ticket-abort-yes': 'Everything listed above goes.',
  'section-abort-yes': 'Everything listed above goes.',
  'ticket-finish': 'It lands through its lane, then its session ends.',
  'ticket-stop': 'Its session commits once and ends; the ticket stays in work.',
  'ticket-pause': 'Its lane freezes now; session, worktree, branch and claim stay.',
  'ticket-takeover-adopt': 'It goes on in its worktree on this machine.',
  'ticket-takeover-discard': 'Its work goes; the ticket starts fresh.',
  'lane-remove-resume': 'The lane works its tickets to their end, then goes.',
  'lane-remove-abort-yes': 'Their worktrees, sandboxes, branches and claims go; work not on the base branch is lost.',
};

export const domId = (id) => String(id).toLowerCase().replace(/[^a-z0-9.]+/g, '-');
