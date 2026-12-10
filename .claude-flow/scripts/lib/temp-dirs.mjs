// managed by the flow -- an update replaces this file
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { ID_PATTERN as TICKET_ID } from './read-tickets.mjs';
import { RUNTIME_FOLDER } from './runtime.mjs';

export const UNIX_SOCKET_MAX = 107;
export const CHROME_SOCKET_TAILS = ['/com.google.Chrome.XXXXXX/SingletonSocket', '/org.chromium.Chromium.XXXXXX/SingletonSocket'];
const LONGEST_TAIL = Math.max(...CHROME_SOCKET_TAILS.map((tail) => tail.length));
export const COMPILE_CACHE_OFF = { NODE_DISABLE_COMPILE_CACHE: '1' };
const LANE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const VITEST_DUMP_NAME = /^[A-Za-z0-9_-]{21}$/;

export function tmpIsTmpfs(mounts) {
  const fields = String(mounts ?? '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts[1] === '/tmp');
  return fields.length > 0 && fields[fields.length - 1][2] === 'tmpfs';
}

export const mungedPath = (path) => String(path).replace(/[^A-Za-z0-9]/g, '-');

export const laneTempOf = (main, lane) => {
  if (!LANE_ID.test(lane) || lane.includes('..')) throw new Error(`"${lane}" is no lane id`);
  return join(main, RUNTIME_FOLDER, 'tmp', lane);
};

export const ticketTempOf = (main, lane, id) => {
  if (!TICKET_ID.test(id)) throw new Error(`"${id}" is no ticket id`);
  return join(laneTempOf(main, lane), id);
};

const projectKey = (main) => {
  let path = main;
  try {
    path = realpathSync(main);
  } catch {}
  return createHash('sha256').update(path).digest('hex').slice(0, 8);
};

const roomForSocket = (dir) => Buffer.byteLength(dir) + LONGEST_TAIL <= UNIX_SOCKET_MAX;

export function shortTempOf(main, id, { home = homedir(), uid = process.getuid?.() ?? 0 } = {}) {
  if (!TICKET_ID.test(id)) throw new Error(`"${id}" is no ticket id`);
  const onDisk = join(home, '.t', projectKey(main), id);
  return roomForSocket(onDisk) ? onDisk : join('/tmp', `t-${uid}`, projectKey(main), id);
}

export function removeShortTemp(main, id, options) {
  const path = shortTempOf(main, id, options);
  if (!existsSync(path)) return null;
  rmSync(path, { recursive: true, force: true });
  return path;
}

export function laneSessionEnv({ main, lane, ticket, home }) {
  const tmp = shortTempOf(main, ticket, { home });
  const claude = ticketTempOf(main, lane, ticket);
  mkdirSync(tmp, { recursive: true });
  mkdirSync(claude, { recursive: true });
  return { TMPDIR: tmp, ...COMPILE_CACHE_OFF, CLAUDE_CODE_TMPDIR: claude };
}

const RETRIED = new Set(['ENOTEMPTY', 'EBUSY', 'EPERM']);
const pauseFor = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function removeSettled(path, { tries = 6, pause = 250, rm = rmSync, wait = pauseFor } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rm(path, { recursive: true, force: true });
      return { path, removed: true };
    } catch (error) {
      if (attempt >= tries || !RETRIED.has(error?.code)) return { path, removed: false, code: error?.code ?? String(error) };
      wait(pause);
    }
  }
}

export const removeTicketTemp = (main, lane, id, options) => removeSettled(ticketTempOf(main, lane, id), options);

export function heldOf({ session, landing, landingNow, reopen, parked = [], alive }) {
  const live = (record) => (record?.ticket && alive(record) ? record.ticket : null);
  return new Set([live(session), live(landing), landingNow?.ticket, reopen?.ticket, ...parked.map((rec) => rec?.ticket)].filter(Boolean));
}

export function removeLandedTemp(main, lane, { landed, held = new Set(), ...options }) {
  const folder = laneTempOf(main, lane);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => TICKET_ID.test(name) && !held.has(name) && landed(name))
    .map((name) => ({ ticket: name, ...removeSettled(join(folder, name), options) }));
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
};

export async function processEnded(pid, { waitMs = 30e3, pollMs = 200, alive = pidAlive, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), now = Date.now } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  const until = now() + waitMs;
  while (alive(pid)) {
    if (now() >= until) return false;
    await sleep(pollMs);
  }
  return true;
}

export function removeLooseLaneTemp(main, lane) {
  const folder = laneTempOf(main, lane);
  if (!existsSync(folder)) return [];
  const removed = [];
  for (const name of readdirSync(folder)) {
    if (TICKET_ID.test(name) || name.startsWith('release-')) continue;
    rmSync(join(folder, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

function sizeOf(path) {
  let total = 0;
  let info;
  try {
    info = lstatSync(path);
  } catch {
    return 0;
  }
  total += info.size;
  if (!info.isDirectory()) return total;
  try {
    for (const name of readdirSync(path)) total += sizeOf(join(path, name));
  } catch {}
  return total;
}

export function claudeTempFolders(checkout, { env = process.env, uid = process.getuid?.() ?? 0, tmpRoot = '/tmp' } = {}) {
  const names = new Set([mungedPath(checkout)]);
  try {
    names.add(mungedPath(join(realpathSync(dirname(checkout)), basename(checkout))));
  } catch {}
  const bases = [...new Set([env.CLAUDE_CODE_TMPDIR, tmpRoot].filter(Boolean))];
  return bases.flatMap((base) => [...names].map((name) => join(base, `claude-${uid}`, name))).filter(existsSync);
}

export function removeClaudeTemp(checkout, { env = process.env, keep = env.CLAUDE_CODE_SESSION_ID, ...options } = {}) {
  const removed = [];
  for (const folder of claudeTempFolders(checkout, { env, ...options })) {
    const entries = readdirSync(folder);
    const kept = keep && entries.includes(keep);
    const targets = kept ? entries.filter((name) => name !== keep).map((name) => join(folder, name)) : [folder];
    for (const target of targets) {
      const bytes = sizeOf(target);
      rmSync(target, { recursive: true, force: true });
      removed.push({ path: target, bytes });
    }
  }
  return removed;
}
