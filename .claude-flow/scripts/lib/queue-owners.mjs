// managed by the flow -- an update replaces this file
/**
 * The owners of queue lines: which take of a line in QUEUE.json still runs on this machine, so that a line whose take
 * ended is reported as orphaned.
 *
 * The file is flow-queue-owners.json in the git common dir, written under a lock of its own
 * (flow-queue-owners.json.lock). Its key is `<lane> <ticket>`; its value is a list with one record per take: pid;
 * start (field 22 of /proc/<pid>/stat, so a reused pid is not taken for the owner); session (CLAUDE_CODE_SESSION_ID or
 * null); sessionPid and sessionStart (the nearest ancestor of the take that does not carry the id while its child
 * does, that is the claude process; null when none is found); parentPid and parentStart (the board's take only: the
 * board's server that started it, when its start can be read; else null); worktree; host
 * (FLOW_TICKET_HOST or the hostname, blanks made hyphens); at; seen.
 *
 * An owner lives while its take process lives (pid with start), or its session process lives (sessionPid with
 * sessionStart: between two tool calls no process carries the id), or the board's server that started the take lives
 * (parentPid with parentStart: the board lands after its take returned), or a process carries
 * CLAUDE_CODE_SESSION_ID=<id> (an environment that cannot be read is no evidence). A record with neither session nor sessionPid, whose worktree
 * is not the main checkout, also lives while a process works inside that worktree.
 *
 * Writes. They never throw.
 *   recordOwner(root, lane, ticket, { worktree, ... })  adds the caller's record (the other fields of ownerRecord,
 *     such as now and pid, replace its defaults), replacing an earlier one of the same process, and keeps the other
 *     records that still live (judged without the worktree test). Returns the record, or null on failure.
 *   touchOwner(root, lane, ticket, { now, force, pid })  refreshes seen on the record of pid (default: this process),
 *     at most once a minute unless force is set.
 *   forgetOwner(root, lane, ticket)  removes the line's records.
 *   sweepOwners(root, entries, { now, grace })  drops the records of lines missing from entries, except a line whose
 *     newest take is under 2 minutes old (grace), since the queue the writer read may be older than the line.
 *
 * Reads. Through the schema `flow-queue-owners`: a missing file, or one that is no JSON or does not match (said on
 * stderr with the file and the field), reads as empty.
 *   readOwners(root), ownersOf(root, lane, ticket), ownerOf(root, lane, ticket)  the whole file, a line's records,
 *     its newest record.
 *   judgeOwner(entry, records, { holds, ignore, ignoreCwd, main })  'lives' with its reason, 'orphaned', or 'unknown'
 *     when the entry has no lane or no record of this host; records of other hosts are not judged. ignore: pids that
 *     are no evidence; ignoreCwd: pids that are no evidence for the worktree test; main: the main checkout;
 *     holds(lane, ticket, record): a last test that keeps the line alive.
 *   laneHolds(root, lane, ticket, { worktree, skipDir })  true while a filing record (<lane id>.filing.<key>.json in
 *     the runtime folder) whose process lives names the ticket or the worktree, a filing record of skipDir not
 *     counting; or while the lane's runner lives and its .parked.json, .session.json or .landing.json names the ticket.
 *   callerIgnore()  the ignore lists of the asking process: its own ancestry; for the worktree test also its session
 *     process and every process under it, such as its MCP servers.
 *   orphanedLines(root, entries, { ignore, ignoreCwd })  the orphaned lines of entries, judged with laneHolds and the
 *     main checkout, each with its newest record, branch, whether the branch is pushed, whether the worktree is gone,
 *     and the line to print; none when the file cannot be read.
 *
 * The other exports are the parts these are built from. The process helpers read /proc and take a procRoot for tests.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

import { QUEUE_OWNERS_FILE, envOf } from './names.mjs';
import { readRecords } from './filing-records.mjs';
import { readLaneFile } from './lane-files.mjs';
import { sessionIdOf } from './lane-store.mjs';
import { isLaneProcess, readLanePid } from './lane-pids.mjs';
import { mainCheckoutOf } from './main-checkout.mjs';
import { laneIdOf, readParked } from './parked.mjs';
import { runtimeOf } from './runtime.mjs';
import { withFileLock } from './slots.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';

export const OWNERS_FILE = QUEUE_OWNERS_FILE;
export const TOUCH_EVERY_MS = 60 * 1000;

export const machineName = () => (envOf('TICKET_HOST') || hostname()).replace(/\s+/g, '-');

export const ownerKey = (lane, ticket) => `${lane} ${ticket}`;

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const gitCommonDirOf = (root) =>
  execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

const fileOf = (root) => join(gitCommonDirOf(root), OWNERS_FILE);

// The file through its schema 'flow-queue-owners'; empty when it is missing or does not match.
const readFile = (file) => readTypedOr(file, 'flow-queue-owners', {});

function change(root, edit) {
  const file = fileOf(root);
  return withFileLock(file, () => {
    const before = readFile(file);
    const after = edit({ ...before });
    if (JSON.stringify(after) === JSON.stringify(before)) return before;
    return writeTyped(file, 'flow-queue-owners', after);
  });
}

const listOf = (value) => (Array.isArray(value) ? value.filter(isRecord) : isRecord(value) ? [value] : []);

const newest = (list) => [...list].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)).at(-1) ?? null;

export function readOwners(root) {
  try {
    return readFile(fileOf(root));
  } catch {
    return {};
  }
}

export const ownersOf = (root, lane, ticket) => readOwners(root)[ownerKey(lane, ticket)] ?? [];

export const ownerOf = (root, lane, ticket) => newest(ownersOf(root, lane, ticket));


const statOf = (procRoot, pid) => {
  try {
    const text = readFileSync(join(procRoot, String(pid), 'stat'), 'utf8');
    const rest = text.slice(text.lastIndexOf(')') + 2).split(' ');
    return { ppid: Number(rest[1]), start: rest[19] ?? null };
  } catch {
    return null;
  }
};

export const startOf = (pid, procRoot = '/proc') => statOf(procRoot, pid)?.start ?? null;

const pidsOf = (procRoot) => {
  try {
    return readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
  } catch {
    return [];
  }
};

export function ancestorsOf(pid, procRoot = '/proc') {
  const found = [];
  let at = Number(pid);
  while (Number.isInteger(at) && at > 1 && !found.includes(at) && found.length < 64) {
    found.push(at);
    at = statOf(procRoot, at)?.ppid;
  }
  return found;
}

const carries = (procRoot, pid, id) => {
  try {
    return readFileSync(join(procRoot, String(pid), 'environ'), 'latin1').split('\0').includes(`CLAUDE_CODE_SESSION_ID=${id}`);
  } catch {
    return false;
  }
};

export function sessionProcessOf(pid, id, procRoot = '/proc') {
  if (!id) return { sessionPid: null, sessionStart: null };
  const chain = ancestorsOf(pid, procRoot);
  for (let at = 1; at < chain.length; at++) {
    if (carries(procRoot, chain[at - 1], id) && !carries(procRoot, chain[at], id) && statOf(procRoot, chain[at])) {
      return { sessionPid: chain[at], sessionStart: startOf(chain[at], procRoot) };
    }
  }
  return { sessionPid: null, sessionStart: null };
}

export function descendantsOf(pid, procRoot = '/proc') {
  return pidsOf(procRoot)
    .map(Number)
    .filter((at) => at !== Number(pid) && ancestorsOf(at, procRoot).includes(Number(pid)));
}

export function callerIgnore({ pid = process.pid, session = sessionIdOf(), procRoot = '/proc' } = {}) {
  const own = ancestorsOf(pid, procRoot);
  const { sessionPid } = sessionProcessOf(pid, session, procRoot);
  return { ignore: own, ignoreCwd: sessionPid ? [...new Set([sessionPid, ...descendantsOf(sessionPid, procRoot)])] : [] };
}

export function realProcesses(procRoot = '/proc') {
  return {
    pidLives(pid, start) {
      const read = statOf(procRoot, pid);
      return Boolean(read) && (start == null || read.start === String(start));
    },
    sessionLives(id, ignore = []) {
      const needle = `CLAUDE_CODE_SESSION_ID=${id}`;
      for (const name of pidsOf(procRoot)) {
        if (ignore.includes(Number(name))) continue;
        let environ;
        try {
          environ = readFileSync(join(procRoot, name, 'environ'), 'latin1');
        } catch {
          continue;
        }
        if (environ.split('\0').includes(needle)) return Number(name);
      }
      return null;
    },
    cwdInside(dir, ignore = []) {
      const prefix = dir.endsWith(sep) ? dir : `${dir}${sep}`;
      for (const name of pidsOf(procRoot)) {
        if (ignore.includes(Number(name))) continue;
        try {
          const cwd = readlinkSync(join(procRoot, name, 'cwd'));
          if (cwd === dir || cwd.startsWith(prefix)) return Number(name);
        } catch {
          continue;
        }
      }
      return null;
    },
  };
}

export function laneHolds(root, lane, ticket, { runnerLives = isLaneProcess, worktree = null, skipDir = null } = {}) {
  const id = laneIdOf(lane);
  try {
    const runtime = runtimeOf(mainCheckoutOf(root));
    const procs = realProcesses();
    for (const info of readRecords(runtime, id)) {
      if (!procs.pidLives(info.pid, info.start)) continue;
      if (skipDir && resolve(info.dir) === resolve(skipDir)) continue;
      if ((ticket !== '-' && [info.ticket, ...info.tickets].includes(ticket)) || (worktree && resolve(info.dir) === resolve(worktree))) return true;
    }
    const pid = readLanePid(id, runtime);
    if (!pid || !runnerLives(pid.pid, id)) return false;
    if (readParked(root, id).some((record) => record.ticket === ticket)) return true;
    for (const kind of ['session', 'landing']) if (readLaneFile(runtime, id, kind)?.ticket === ticket) return true;
  } catch {}
  return false;
}

export function ownerLives(record, { procs = realProcesses(), ignore = [], ignoreCwd = [], cwd = true, main = null } = {}) {
  if (Number.isInteger(record.pid) && !ignore.includes(record.pid) && procs.pidLives(record.pid, record.start)) {
    return `its take runs as process ${record.pid}`;
  }
  if (Number.isInteger(record.sessionPid) && !ignore.includes(record.sessionPid) && procs.pidLives(record.sessionPid, record.sessionStart)) {
    return `its session runs as process ${record.sessionPid}`;
  }
  if (Number.isInteger(record.parentPid) && !ignore.includes(record.parentPid) && procs.pidLives(record.parentPid, record.parentStart)) {
    return `the process that started its take runs as process ${record.parentPid}`;
  }
  if (record.session) {
    const carrier = procs.sessionLives(record.session, ignore);
    if (carrier) return `its session ${record.session} runs (process ${carrier})`;
  }
  const evidence = Boolean(record.session) || Number.isInteger(record.sessionPid);
  if (cwd && record.worktree && !evidence && !(main && resolve(record.worktree) === resolve(main))) {
    const worker = procs.cwdInside(record.worktree, [...ignore, ...ignoreCwd]);
    if (worker) return `a process (${worker}) works in its worktree ${record.worktree}`;
  }
  return null;
}

export function judgeOwner(entry, records, { host = machineName(), procs = realProcesses(), holds = () => false, ignore = [], ignoreCwd = [], main = null } = {}) {
  const list = listOf(records).filter((record) => record.host === host);
  if (!entry || entry.lane == null || !list.length) return { state: 'unknown' };
  for (const record of list) {
    const why = ownerLives(record, { procs, ignore, ignoreCwd, main });
    if (why) return { state: 'lives', why };
  }
  for (const record of list) {
    if (holds(entry.lane, entry.ticket, record)) return { state: 'lives', why: `the runner of ${entry.lane} holds ${entry.ticket}` };
  }
  return { state: 'orphaned' };
}

const pad = (n) => String(n).padStart(2, '0');
export const clock = (ms) => {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? 'an unknown time' : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const takeEndedAt = (record) => Math.max(Date.parse(record?.seen) || 0, Date.parse(record?.at) || 0) || NaN;

function branchState(worktree, root) {
  const git = (cwd, args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  try {
    if (!existsSync(worktree)) return { branch: null, pushed: null };
    const branch = git(worktree, ['symbolic-ref', '--short', 'HEAD']);
    const head = git(worktree, ['rev-parse', 'HEAD']);
    let pushed = false;
    try {
      pushed = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]) === head;
    } catch {}
    return { branch, pushed };
  } catch {
    return { branch: null, pushed: null };
  }
}

export function orphanWords(entry, record, { pushed = null, gone = false } = {}) {
  const tree = basename(record.worktree ?? '') || 'unknown';
  const place = gone ? `worktree ${tree} (gone)` : `worktree ${tree}`;
  const state = pushed === null ? '' : `, branch ${pushed ? 'pushed' : 'not pushed'}`;
  const name = entry.ticket === '-' ? '' : entry.ticket;
  return `orphaned: ${entry.lane} ${name || '-'} (take ended ${clock(takeEndedAt(record))}, ${place}${state})`;
}

export function orphanedLines(root, entries, { owners = null, branchOf = branchState, ...ctx } = {}) {
  let records;
  try {
    records = owners ?? readOwners(root);
  } catch {
    return [];
  }
  const found = [];
  const context = { holds: (lane, ticket, record) => laneHolds(root, lane, ticket, { worktree: record?.worktree ?? null }), main: mainCheckoutOf(root), ...ctx };
  for (const entry of entries) {
    if (entry.lane == null) continue;
    const list = listOf(records[ownerKey(entry.lane, entry.ticket)]);
    const record = newest(list);
    if (!record) continue;
    let verdict;
    try {
      verdict = judgeOwner(entry, list, context);
    } catch {
      continue;
    }
    if (verdict.state !== 'orphaned') continue;
    const gone = Boolean(record.worktree) && !existsSync(record.worktree);
    const { branch, pushed } = record.worktree ? branchOf(record.worktree, root) : { branch: null, pushed: null };
    found.push({ entry, record, branch, pushed, gone, words: orphanWords(entry, record, { pushed, gone }) });
  }
  return found;
}


export function ownerRecord({ now = Date.now(), pid = process.pid, session = sessionIdOf(), worktree = null, host = machineName(), procRoot = '/proc', board = false } = {}) {
  const at = new Date(now).toISOString();
  const parent = board ? (ancestorsOf(pid, procRoot)[1] ?? null) : null;
  const parentStart = parent ? startOf(parent, procRoot) : null;
  return {
    pid,
    start: startOf(pid, procRoot),
    session,
    ...sessionProcessOf(pid, session, procRoot),
    parentPid: parentStart ? parent : null,
    parentStart,
    worktree,
    host,
    at,
    seen: at,
  };
}

const sameOwner = (a, b) => a.pid === b.pid && a.start === b.start;

export function recordOwner(root, lane, ticket, fields) {
  try {
    const record = ownerRecord(fields);
    const procs = fields?.procs ?? realProcesses();
    change(root, (owners) => {
      const key = ownerKey(lane, ticket);
      const others = listOf(owners[key]).filter((one) => !sameOwner(one, record));
      const kept = others.filter((one) => ownerLives(one, { procs, cwd: false }));
      return { ...owners, [key]: [...kept, record] };
    });
    return record;
  } catch {
    return null;
  }
}

export function touchOwner(root, lane, ticket, { now = Date.now(), force = false, pid = process.pid } = {}) {
  try {
    change(root, (owners) => {
      const key = ownerKey(lane, ticket);
      const list = listOf(owners[key]);
      const at = list.findIndex((record) => record.pid === pid);
      if (at === -1) return owners;
      if (!force && now - (Date.parse(list[at].seen) || 0) < TOUCH_EVERY_MS) return owners;
      return { ...owners, [key]: list.map((record, i) => (i === at ? { ...record, seen: new Date(now).toISOString() } : record)) };
    });
  } catch {}
}

export function forgetOwner(root, lane, ticket) {
  try {
    change(root, (owners) => {
      const key = ownerKey(lane, ticket);
      if (!(key in owners)) return owners;
      const { [key]: _gone, ...rest } = owners;
      return rest;
    });
  } catch {}
}

export const SWEEP_GRACE_MS = 2 * 60 * 1000;

export function sweepOwners(root, entries, { now = Date.now(), grace = SWEEP_GRACE_MS } = {}) {
  try {
    const keys = new Set(entries.filter((entry) => entry.lane != null).map((entry) => ownerKey(entry.lane, entry.ticket)));
    change(root, (owners) => {
      const kept = Object.fromEntries(
        Object.entries(owners).filter(([key, record]) => keys.has(key) || now - (Date.parse(newest(listOf(record))?.at) || 0) < grace),
      );
      return Object.keys(kept).length === Object.keys(owners).length ? owners : kept;
    });
  } catch {}
}
