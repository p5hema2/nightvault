// managed by the flow -- an update replaces this file
import { envOf } from '../lib/names.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import { laneFilePath, laneOfFile, readLaneFile, writeLaneFile } from '../lib/lane-files.mjs';
import { startingIn } from '../lib/lane-pids.mjs';
import { LOCAL_CONFIG_FILE, LOCAL_CONFIG_HEAD, localConfigFileOf, parseLocalConfig } from '../lib/local-config.mjs';
import { mainCheckoutOf } from '../lib/main-checkout.mjs';
import { SCRIPTS_FOLDER } from '../lib/flow-folder.mjs';
import { flowPath } from '../lib/roots.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { RUNNING_LANES_FILE, formatRunning, parseRunning, readCoordination, runningDecision } from './coordination.mjs';
import { paneAlive, paneOf } from './session.mjs';

export const ACCOUNT_TYPES = Object.freeze(['Pro', 'Max 5x', 'Max 20x']);
export const BEAT_REFRESH_MS = 15 * 60e3;
export const BEAT_EVERY_MS = 20 * 60e3;
export const BEAT_STALE_MS = 60 * 60e3;
export const BEAT_DROP_MS = 24 * 60 * 60e3;

const WORKER = `${SCRIPTS_FOLDER}/lanes/worker.mjs`;

export function readWeekStop(root, account, fallback) {
  const read = loadLimits(root);
  const type = accountType(account);
  if (read.source === 'defaults') return { line: fallback, from: 'default' };
  if (read.problem) return { line: fallback, from: 'default', problem: read.problem };
  const key = type ? keyOfType(type) : null;
  const line = key ? read.merged.weekStop?.[key] : undefined;
  return line === undefined ? { line: fallback, from: 'default' } : { line, from: 'local' };
}

// The limits are read from the project's local config alone; a value from it names that file.
export const lineFromOf = ({ from } = {}) => (from === 'local' ? LOCAL_CONFIG_FILE : 'default');

export const weekStopWords = ({ line, from, problem }) => `${line} % (${lineFromOf({ from })}${problem ? ` -- ${problem}` : ''})`;

export const WARNING_FIELDS = Object.freeze({ memoryGb: 'GB', cpuPercent: '% CPU' });

export const LANE_TICKETS_DEFAULT = 3;

export function laneTicketLimit(root, laneId = null) {
  const read = loadLimits(root);
  if (read.source === 'defaults') return { limit: LANE_TICKETS_DEFAULT, from: 'default', source: 'defaults' };
  if (read.problem) return { limit: LANE_TICKETS_DEFAULT, from: 'fallback', source: 'local', problem: `${read.problem}; a lane holds ${LANE_TICKETS_DEFAULT} tickets` };
  const tickets = read.merged.tickets;
  const own = laneId ? tickets?.lanes?.[laneId] : undefined;
  if (own !== undefined) return { limit: own, from: 'line', source: 'local' };
  if (tickets?.default !== undefined) return { limit: tickets.default, from: 'default', source: 'local' };
  return { limit: LANE_TICKETS_DEFAULT, from: 'default', source: 'defaults' };
}

export const limitSource = ({ from, problem, source }) => {
  if (from === 'fallback') return `the fallback -- ${problem}`;
  if (source === 'defaults') return "the flow's default";
  return from === 'line' ? `its entry in ${LOCAL_CONFIG_FILE}` : `tickets_per_lane in ${LOCAL_CONFIG_FILE}`;
};

export const limitWords = (limit) => `${limit.limit} (${limitSource(limit)})`;

export const needsPerson = (one) => Boolean(one.held);

export const heldWords = (held) =>
  held
    .map((one) => `${one.id} (${one.state}${one.held ? `, held: ${one.held}` : ''}${needsPerson(one) ? ' -- needs a person' : ''})`)
    .join(', ');

export function heldState({ id, session, landing, parked = [], reopen = null }) {
  if (session?.ticket === id && session.alive) {
    return session.resting ? 'resting' : session.paused ? 'paused' : session.queue === 1 ? 'gate' : 'working';
  }
  if (landing?.ticket === id && landing.alive) return landing.paused ? 'paused' : 'landing';
  if ([...parked].includes(id)) return 'parked';
  if (reopen === id) return 'stopped';
  return 'claimed';
}

// The rest's phase; a mark that cannot be read still rests, waiting.
export function restPhase(state, lane) {
  if (!existsSync(restPath(state, lane))) return null;
  return readLaneFile(state, lane, 'rest')?.phase ?? 'waiting';
}

export const TYPE_KEYS = Object.freeze({ pro: 'Pro', max5x: 'Max 5x', max20x: 'Max 20x' });
export const MACHINE_LANES_DEFAULT = 2;
export const ACCOUNT_LANES_DEFAULT = Object.freeze({ pro: 1, max5x: 3, max20x: 4 });

export const keyOfType = (type) => Object.keys(TYPE_KEYS).find((key) => TYPE_KEYS[key] === type) ?? null;

// The section as the schema typed it (.claude-flow/schemas/config.local.schema.json), in the names the code reads.
function sectionValues(section = {}) {
  const values = {};
  if (section.machine_lanes !== undefined) values.machineLanes = section.machine_lanes;
  if (section.load_gb !== undefined) values.loadGb = section.load_gb;
  if (section.load_cpu !== undefined) values.loadCpu = section.load_cpu;
  if (section.account_lanes !== undefined) values.accountLanes = { ...section.account_lanes };
  if (section.week_stop !== undefined) values.weekStop = { ...section.week_stop };
  const tickets = section.tickets_per_lane;
  if (typeof tickets === 'number') values.tickets = { default: tickets, lanes: {} };
  else if (tickets !== undefined) {
    const { default: base, ...lanes } = tickets;
    values.tickets = { ...(base === undefined ? {} : { default: base }), lanes };
  }
  return values;
}

function sectionOfFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { path, text: null, section: undefined };
    return { path, text: null, section: undefined, error: `${path}: cannot be read (${error.code ?? error.message})` };
  }
  try {
    return { path, text, section: parseLocalConfig(text, path).limits };
  } catch (error) {
    return { path, text, section: undefined, error: String(error.message ?? error) };
  }
}

// The limits of the project's local config in the main checkout; no other file is read.
function loadLimits(root) {
  const main = mainCheckoutOf(root);
  const project = sectionOfFile(localConfigFileOf(main));
  const problem = project.error ?? null;
  if (project.section === undefined && !problem) return { source: 'defaults', files: [], main, project, problem, merged: {} };
  const read = project.section !== undefined;
  return { source: 'local', files: read ? [project.path] : [], main, project, problem, merged: read ? sectionValues(project.section) : {} };
}

export function readLimits(root, { env = process.env, host } = {}) {
  const read = loadLimits(root);
  const at = host ?? (envOf('TICKET_HOST', env) || hostname());
  const base = { source: read.source, files: read.files };
  if (read.problem) return { accounts: [], machines: [], problem: read.problem, ...base };
  const { merged } = read;
  const lanes = Object.keys(merged.accountLanes ?? {}).length ? merged.accountLanes : ACCOUNT_LANES_DEFAULT;
  const accounts = Object.keys(TYPE_KEYS)
    .filter((key) => lanes[key] !== undefined)
    .map((key) => ({ name: TYPE_KEYS[key], lanes: lanes[key], weekStop: merged.weekStop?.[key] ?? null }));
  const machineLanes = merged.machineLanes ?? MACHINE_LANES_DEFAULT;
  const machines = [{ name: 'default', lanes: machineLanes, memoryGb: null, cpuPercent: null }];
  if (merged.machineLanes !== undefined || merged.loadGb !== undefined || merged.loadCpu !== undefined) {
    machines.push({ name: at, lanes: machineLanes, memoryGb: merged.loadGb ?? null, cpuPercent: merged.loadCpu ?? null });
  }
  return { accounts, machines, ...base };
}

const SECTION_HEAD = "# limits: this machine's lane limits for this project; unset keys take the flow's defaults (4-lanes/03-limits.md).";

export function formatLimitsSection(values) {
  const lines = [SECTION_HEAD, 'limits:'];
  const key = (comment, ...body) => lines.push(`  # ${comment}`, ...body.map((line) => `  ${line}`));
  if (values.machineLanes !== undefined) key('active tickets (working or in their gate) on this machine for this project; unset: 2', `machine_lanes: ${values.machineLanes}`);
  const types = (map) => Object.keys(TYPE_KEYS).filter((type) => map?.[type] !== undefined);
  if (types(values.accountLanes).length) {
    key(
      'lanes an account of each type may run in this project, across its machines; unset: pro 1, max5x 3, max20x 4; a type without an entry: the lowest entry',
      'account_lanes:',
      ...types(values.accountLanes).map((type) => `  ${type}: ${values.accountLanes[type]}`),
    );
  }
  if (types(values.weekStop).length) {
    key(
      "the week's usage in % from which no new ticket is claimed, by account type; unset: 96 for max20x, 90 for every other",
      'week_stop:',
      ...types(values.weekStop).map((type) => `  ${type}: ${values.weekStop[type]}`),
    );
  }
  const tickets = values.tickets;
  if (tickets) {
    const own = Object.entries(tickets.lanes ?? {});
    const comment = 'tickets a lane holds in any state: a number, or `default:` and lane ids (lane-1: 2) under it; unset: 3';
    if (!own.length && tickets.default !== undefined) key(comment, `tickets_per_lane: ${tickets.default}`);
    else if (own.length || tickets.default !== undefined) {
      key(comment, 'tickets_per_lane:', ...(tickets.default === undefined ? [] : [`  default: ${tickets.default}`]), ...own.map(([lane, count]) => `  ${lane}: ${count}`));
    }
  }
  if (values.loadGb !== undefined) key("this machine's load warning for one ticket, in GB of memory; unset: none", `load_gb: ${values.loadGb}`);
  if (values.loadCpu !== undefined) key("this machine's load warning for one ticket, in % CPU of one core (400 fills four); unset: none", `load_cpu: ${values.loadCpu}`);
  return `${lines.join('\n')}\n`;
}

export function setLimitsSection(text, section) {
  const block = section.replace(/\n+$/, '').split('\n');
  if (text === null || text === undefined || text === '') return `${LOCAL_CONFIG_HEAD}\n\n${block.join('\n')}\n`;
  const lines = text.split('\n');
  const at = lines.findIndex((line) => /^limits:/.test(line));
  if (at === -1) return `${text.endsWith('\n') ? text : `${text}\n`}\n${block.join('\n')}\n`;
  const from = at > 0 && lines[at - 1].startsWith('# limits:') ? at - 1 : at;
  let to = at + 1;
  while (to < lines.length && !/^[^\s#]/.test(lines[to])) to++;
  while (to > at + 1 && (lines[to - 1] === '' || /^#/.test(lines[to - 1]))) to--;
  return [...lines.slice(0, from), ...block, ...lines.slice(to)].join('\n');
}

// The temporary file lies in the runtime of the main checkout, on the same file system as the saved file.
function atomicWrite(main, path, text) {
  const folder = runtimeOf(main);
  mkdirSync(folder, { recursive: true });
  mkdirSync(dirname(path), { recursive: true });
  const own = join(folder, `${basename(path)}.${process.pid}.tmp`);
  writeFileSync(own, text);
  renameSync(own, path);
}

const gitAnswer = (root, args) => {
  const run = spawnSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', ...args], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  return run.status === 0 ? run.stdout.trim() : null;
};

// A save goes only into the project whose root it was given (or that root's own main checkout): a folder inside a
// git work tree, or inside a git dir, is no project of its own, and mainCheckoutOf would answer with the repository
// above it -- a real checkout's .claude-flow/config.local.yaml.
export function ownProjectRefusal(root) {
  if (!existsSync(root)) return null;
  const own = realpathSync(root);
  const top = gitAnswer(own, ['--show-toplevel']);
  const above = top ?? gitAnswer(own, ['--git-dir']);
  if (above === null || (top !== null && realpathSync(top) === own)) return null;
  return `${root} is no top level of a git work tree; the git it lies in is at ${above}. A limits save goes only into the project it was given; nothing was written.`;
}

export function writeLocalLimits(root, change, { env = process.env, host } = {}) {
  const refusal = ownProjectRefusal(root);
  if (refusal) throw new Error(refusal);
  const main = mainCheckoutOf(root);
  const read = loadLimits(main);
  if (read.problem) throw new Error(`${read.problem} Fix the file first; a save would drop what it cannot read.`);
  const values = sectionValues(read.project.section);
  if (change.account) {
    const key = keyOfType(change.account.type);
    if (!key) throw new Error(`${change.account.type} is no account type the flow knows (${ACCOUNT_TYPES.join(', ')})`);
    const set = Object.keys(values.accountLanes ?? {}).length > 0;
    values.accountLanes = { ...(set ? {} : ACCOUNT_LANES_DEFAULT), ...values.accountLanes, [key]: change.account.lanes };
  }
  if (change.machine) values.machineLanes = change.machine.lanes;
  if (change.warning) {
    const field = { memoryGb: 'loadGb', cpuPercent: 'loadCpu' }[change.warning.field];
    if (!field) throw new Error(`${change.warning.field} is no load warning field (${Object.keys(WARNING_FIELDS).join(', ')})`);
    if (change.warning.value === null || change.warning.value === undefined) delete values[field];
    else values[field] = change.warning.value;
  }
  const section = formatLimitsSection(values);
  const text = setLimitsSection(read.project.text, section);
  parseLocalConfig(text, read.project.path);
  atomicWrite(main, read.project.path, text);
  return readLimits(main, { env, host });
}

const TIER_TYPES = [
  [/max_20x/, 'Max 20x'],
  [/max_5x/, 'Max 5x'],
  [/pro/, 'Pro'],
];

export const tierType = (tier) => TIER_TYPES.find(([pattern]) => pattern.test(tier))?.[1] ?? null;

export function accountType(account) {
  return tierType(String(account?.tier ?? ''));
}

const whyUnread = (account, type) => {
  if (account?.unreadable) return '~/.claude.json could not be read';
  if (!account) return 'no claude.ai account is logged in on this machine';
  return type ? null : `its tier "${account.tier}" matches no account type`;
};

export function limitsFor({ limits, account, host, others = [] }) {
  const type = accountType(account);
  const line = type ? limits.accounts.find((one) => one.name === type) : null;
  const lowest = Math.min(...limits.accounts.map((one) => one.lanes));
  const own = limits.machines.find((one) => one.name === host);
  const machine = own ?? limits.machines.find((one) => one.name === 'default');
  const ownLanes = line ? line.lanes : lowest;
  const held = others
    .filter((other) => Number.isInteger(other.accountLanes) && other.accountLanes < ownLanes)
    .reduce((least, other) => (!least || other.accountLanes < least.lanes ? { host: other.host, lanes: other.accountLanes } : least), null);
  const result = {
    type,
    typeRead: Boolean(type),
    why: whyUnread(account, type),
    account: held
      ? { lanes: held.lanes, from: 'other', heldBy: held, own: ownLanes }
      : { lanes: ownLanes, from: line ? 'line' : 'lowest' },
    machine: { lanes: machine.lanes, from: own ? 'line' : 'default' },
    warning: { memoryGb: own?.memoryGb ?? null, cpuPercent: own?.cpuPercent ?? null },
  };
  return { ...result, effective: Math.min(result.account.lanes, result.machine.lanes) };
}

export function accountLanesOf({ limits, account }) {
  const type = accountType(account);
  const line = type ? limits.accounts.find((one) => one.name === type) : null;
  if (!type || limits.problem || !limits.accounts.length) return null;
  const lanes = line ? line.lanes : Math.min(...limits.accounts.map((one) => one.lanes));
  return { type: keyOfType(type), lanes };
}

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
const sameAccountLanes = (a, b) => (a?.type ?? null) === (b?.type ?? null) && (a?.lanes ?? null) === (b?.lanes ?? null);

export function beatDecision({ host, accountId, lanes, accountLanes = null }) {
  const ids = [...lanes].sort();
  return runningDecision((entries, now) => {
    const young = (entry) => now - Date.parse(entry.at) < BEAT_REFRESH_MS;
    const own = entries.find((entry) => entry.host === host);
    const holds = own && own.account === accountId && sameIds(own.lanes, ids) && sameAccountLanes(own.accountLanes, accountLanes) && young(own);
    const line = { host, account: accountId, at: new Date(now).toISOString(), lanes: ids, ...(accountLanes ? { accountLanes } : {}) };
    const next = entries
      .filter((entry) => entry.host === host || now - Date.parse(entry.at) < BEAT_DROP_MS)
      .flatMap((entry) => (entry.host !== host ? [entry] : ids.length ? [holds ? entry : line] : []));
    if (!own && ids.length) next.push(line);
    if (formatRunning(next) === formatRunning(entries)) return null;
    const waiting = ids.length - countedIds(ids).length;
    return { entries: next, message: `coordination: ${host} runs ${countedIds(ids).length} lane(s)${waiting ? `, ${waiting} waiting` : ''}` };
  });
}

export const WAITING_PREFIX = 'waits-';
export const ROOM_PREFIX = 'room-';
const FORMER_GATE_PREFIX = 'gate-';

const countedIds = (ids) => ids.filter((id) => !id.startsWith(WAITING_PREFIX) && !id.startsWith(FORMER_GATE_PREFIX));

export function otherMachines(entries, { host, accountId, now = Date.now() }) {
  if (!accountId || accountId === '-') return [];
  return entries
    .filter((entry) => entry.host !== host && entry.account === accountId && now - Date.parse(entry.at) < BEAT_STALE_MS)
    .map((entry) => ({
      host: entry.host,
      lanes: countedIds(entry.lanes).length,
      rooms: entry.lanes.filter((id) => id.startsWith(ROOM_PREFIX)).length,
      accountLanes: entry.accountLanes?.lanes ?? null,
      ageMs: now - Date.parse(entry.at),
    }));
}

export const RESERVE_EXIT = 4;

export const FIVE_HOURS_EXIT = 11;

export const LANE_LIMIT_EXIT = 12;

// A pool lane's claim whose estimate does not fit in the rest up to the week stop (ticket-start.mjs --pool-claim).
export const FIT_EXIT = 13;

export function attributeClaims({ claims, entries, host, accountId, now = Date.now(), local = true }) {
  const counted = [];
  const other = [];
  const unattributed = [];
  for (const claim of claims) {
    const claimHost = String(claim.lane ?? '').split('/')[0];
    if (claimHost === host && local) {
      counted.push(claim);
      continue;
    }
    const beat = entries?.find(
      (entry) => entry.host === claimHost && entry.account !== '-' && now - Date.parse(entry.at) < BEAT_STALE_MS,
    );
    if (!beat || !accountId) unattributed.push(claim);
    else if (beat.account === accountId) counted.push(claim);
    else other.push(claim);
  }
  return { counted, other, unattributed };
}

export function claimsOfAccount({ main, claims, accountId, host = envOf('TICKET_HOST') || hostname(), now = Date.now(), entries, local = true }) {
  let running = entries;
  if (running === undefined) {
    try {
      running = parseRunning(readCoordination(main, { strict: false }).files[RUNNING_LANES_FILE]);
    } catch {
      running = null;
    }
  }
  return attributeClaims({ claims, entries: running, host, accountId, now, local });
}

function spawnDetached(main, args) {
  try {
    spawn(process.execPath, [resolve(main, flowPath(WORKER)), ...args], {
      detached: true,
      stdio: 'ignore',
      cwd: main,
      env: process.env,
    }).unref();
  } catch {
    return false;
  }
  return true;
}

export const spawnBeat = (main) => spawnDetached(main, ['beat', '--log']);

export function laneEnded(lane, reason, { state, code = null, message = null }) {
  rmSync(laneFilePath(state, lane, 'starting'), { force: true });
  dropWaitMark(state, lane);
  try {
    const mark = { at: new Date().toISOString(), reason, ...(code === null ? {} : { code }), ...(message ? { message } : {}) };
    writeLaneFile(state, lane, 'lane-ended', mark);
  } catch (error) {
    process.stderr.write(`[lane] the end mark of ${lane} was not written: ${error.message}\n`);
  }
}

export const restPath = (state, lane) => laneFilePath(state, lane, 'rest');

export const waitMarkPath = (state, lane) => laneFilePath(state, lane, 'parked-wait');

export const readWaitMark = (state, lane) => readLaneFile(state, lane, 'parked-wait');

export function writeWaitMark(state, lane, tickets, { pid = process.pid, room = null } = {}) {
  const kept = readWaitMark(state, lane);
  const same = kept?.pid === pid && Boolean(kept.room) === Boolean(room);
  const mark = { at: same ? kept.at : new Date().toISOString(), pid, tickets, ...(room ? { room: same ? kept.room : room } : {}) };
  try {
    writeLaneFile(state, lane, 'parked-wait', mark);
    return true;
  } catch (error) {
    process.stderr.write(`[lane] the wait mark of ${lane} was not written: ${error.message}\n`);
    return false;
  }
}

export const dropWaitMark = (state, lane) => rmSync(waitMarkPath(state, lane), { force: true });

export function waitMarkOf(state, runner) {
  const mark = readWaitMark(state, runner.id);
  return mark?.pid === runner.pid ? mark : null;
}

export const waitsFor = (state, runner) => {
  const mark = waitMarkOf(state, runner);
  return Boolean(mark) && !mark.room;
};

export function beatLaneIds(state, runners) {
  return runners.map((runner) => {
    const mark = waitMarkOf(state, runner);
    return mark ? `${mark.room ? ROOM_PREFIX : WAITING_PREFIX}${runner.id}` : runner.id;
  });
}

export function laneWaits(lane, tickets, { state }) {
  return { written: writeWaitMark(state, lane, tickets) };
}

export { startingIn };

export const countWords = ({ machine }, limit = null) => (limit === null ? `${machine}` : `${machine} of ${limit}`);

const markedSince = (path, started) => {
  try {
    return statSync(path).mtimeMs >= started;
  } catch {
    return false;
  }
};

const sessionLive = (session) => Boolean(session?.ticket && paneAlive(paneOf(session), session.pid));

const pausedAt = (runtime, name, session) => markedSince(join(runtime, name), Date.parse(session.started) || 0);

export function activeTickets({
  runtime,
  runners,
  alive = sessionLive,
  now = Date.now(),
}) {
  const items = [];
  let waiting = 0;
  for (const runner of runners) {
    if (waitsFor(runtime, runner)) {
      waiting++;
      continue;
    }
    const session = readLaneFile(runtime, runner.id, 'session');
    const live = session && alive(session);
    const resting = Boolean(live) && existsSync(restPath(runtime, runner.id));
    const down = resting && restPhase(runtime, runner.id) === 'down';
    const paused = down || (live && pausedAt(runtime, `${runner.id}.paused`, session));
    items.push({ lane: runner.id, role: 'session', counts: !paused, paused: Boolean(paused), ...(resting ? { resting: true } : {}) });
  }
  const landings = existsSync(runtime) ? readdirSync(runtime).map((name) => laneOfFile(name, 'landing')).filter(Boolean) : [];
  for (const lane of landings) {
    const session = readLaneFile(runtime, lane, 'landing');
    if (!session?.ticket || !alive(session)) continue;
    const paused = pausedAt(runtime, `${lane}.landing-paused`, session);
    items.push({ lane, role: 'landing', ticket: session.ticket, counts: !paused, paused });
  }
  const live = runners.map((runner) => runner.id);
  const begun = startingIn(runtime, live, now);
  for (const id of begun) items.push({ lane: id, role: 'starting', counts: true, paused: false });
  const lanes = runners.length - waiting + begun.length;
  return { machine: items.filter((item) => item.counts).length, lanes, waiting, items, runnerIds: runners.map((runner) => runner.id) };
}

export const START_ASKS_EXIT = 5;

export function questionCounts({ active, others = 0, lane, adds = { machine: 1, account: 1 } }) {
  const counted = new Map();
  for (const item of active.items) if (item.counts) counted.set(item.lane, (counted.get(item.lane) ?? 0) + 1);
  const runners = new Set(active.runnerIds ?? []);
  let machine = 0;
  for (const id of new Set([...counted.keys(), ...runners])) {
    if (id !== lane) machine += Math.max(runners.has(id) ? 1 : 0, counted.get(id) ?? 0);
  }
  machine += Math.max(1, (counted.get(lane) ?? 0) + adds.machine);
  return { machine, account: active.lanes + others + adds.account };
}
