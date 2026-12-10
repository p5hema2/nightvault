// managed by the flow -- an update replaces this file
import { dirname, isAbsolute, resolve } from 'node:path';

export function descendantsOf(listing, rootPid) {
  const children = new Map();
  for (const proc of listing) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc.pid]);
  const found = [];
  const queue = [rootPid];
  const seen = new Set(queue);
  while (queue.length) {
    for (const pid of children.get(queue.shift()) ?? []) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      found.push(pid);
      queue.push(pid);
    }
  }
  return found;
}

const keyOf = (proc) => `${proc.pid}|${proc.start ?? ''}`;

const MAX_ROUNDS = 100;

export function endTree(rootPid, { listing, signal, sleep, waitMs = 30_000, stepMs = 100, now = Date.now }) {
  const frozen = [];
  const known = new Set();
  const unsignalled = [];
  const kill = (procs) => {
    const present = procs ? new Set(procs.map(keyOf)) : null;
    for (const proc of [...frozen].reverse()) if (!present || present.has(keyOf(proc))) send(proc.pid, 'SIGKILL');
  };
  let signalled = false;
  const send = (pid, name) => {
    const sent = signal(pid, name);
    if (sent) signalled = true;
    return sent;
  };
  let stable = false;
  for (let round = 0; round < MAX_ROUNDS && !stable; round++) {
    const procs = listing();
    if (!procs) {
      kill(null);
      return { ended: [], left: frozen.map((proc) => proc.pid), unread: true, unstable: false, signalled };
    }
    const byPid = new Map(procs.map((proc) => [proc.pid, proc]));
    const pids = [...(byPid.has(rootPid) ? [rootPid] : []), ...descendantsOf(procs, rootPid)];
    const fresh = pids.map((pid) => byPid.get(pid)).filter((proc) => !known.has(keyOf(proc)));
    stable = fresh.length === 0;
    for (const proc of fresh) {
      known.add(keyOf(proc));
      if (send(proc.pid, 'SIGSTOP')) frozen.push(proc);
      else unsignalled.push(proc);
    }
  }
  kill(listing());
  const until = now() + waitMs;
  let left = [];
  for (;;) {
    const procs = listing();
    if (!procs) return { ended: [], left: frozen.map((proc) => proc.pid), unread: true, unstable: !stable, signalled };
    const alive = new Set(procs.filter((proc) => !String(proc.stat ?? '').startsWith('Z')).map(keyOf));
    left = [...frozen, ...unsignalled].filter((proc) => alive.has(keyOf(proc)));
    if (!left.length || now() >= until) break;
    sleep(stepMs);
  }
  const leftPids = left.map((proc) => proc.pid);
  if (!stable) return { ended: [], left: [...new Set([...leftPids, ...frozen.map((proc) => proc.pid)])], unread: false, unstable: true, signalled };
  return { ended: frozen.filter((proc) => !leftPids.includes(proc.pid)).map((proc) => proc.pid), left: leftPids, unread: false, unstable: false, signalled };
}

const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);

export function gitWorkDir(args, cwd) {
  if (cwd) return cwd;
  const words = String(args ?? '').trim().split(/\s+/);
  const dirs = [];
  for (let at = 1; at < words.length; at++) {
    if (words[at] === '-C') dirs.push(words[++at] ?? '');
    else if (GIT_VALUE_OPTIONS.has(words[at])) at++;
    else if (!words[at].startsWith('-')) break;
  }
  const from = dirs.findLastIndex((dir) => isAbsolute(dir));
  return from < 0 ? null : resolve(...dirs.slice(from));
}

export function repoTopOf(dir, hasGit) {
  for (let at = dir; at; at = dirname(at)) {
    if (hasGit(at)) return at;
    if (dirname(at) === at) return null;
  }
  return null;
}

export function gitSubcommand(args) {
  const words = String(args ?? '').trim().split(/\s+/);
  if ((words[0] ?? '').split('/').pop() !== 'git') return null;
  for (let at = 1; at < words.length; at++) {
    if (GIT_VALUE_OPTIONS.has(words[at])) at++;
    else if (!words[at].startsWith('-')) return words[at];
  }
  return null;
}

const LOCK_FREE = new Set(['push', 'fetch', 'ls-remote']);

export function gitInTree(listing, rootPid, ownPid = process.pid) {
  const byPid = new Map(listing.map((proc) => [proc.pid, proc]));
  const mine = new Set([ownPid]);
  for (let up = byPid.get(ownPid); up && up.ppid > 1 && !mine.has(up.ppid); up = byPid.get(up.ppid)) mine.add(up.ppid);
  const rootGroup = byPid.get(rootPid)?.pgid ?? null;
  const tree = descendantsOf(listing, rootPid).map((pid) => byPid.get(pid));
  const groups = new Set(tree.map((proc) => proc.pgid).filter((pgid) => pgid !== rootGroup));
  const inTree = new Set(tree.map((proc) => proc.pid));
  return listing
    .filter((proc) => (inTree.has(proc.pid) || groups.has(proc.pgid)) && !mine.has(proc.pid) && !/^[ZT]/.test(String(proc.stat ?? '')))
    .map((proc) => ({ ...proc, sub: gitSubcommand(proc.args) }))
    .filter((proc) => proc.sub && !LOCK_FREE.has(proc.sub));
}

export function holdsLockIn(locks, dirOf) {
  return (proc) => {
    const top = dirOf(proc);
    if (top === null) return proc.sub === 'commit' || locks.some((lock) => lock.locked());
    const lock = locks.find((one) => top === one.root);
    return Boolean(lock && (proc.sub === 'commit' || lock.locked()));
  };
}

export function lockHolders(listing, rootPid, { holds = () => false, ownPid = process.pid } = {}) {
  return gitInTree(listing, rootPid, ownPid).filter((proc) => holds(proc));
}

export const frozenHolders = (holders, froze) =>
  holders.filter((one) => froze.pids.some((frozen) => frozen.pid === one.pid) || froze.groups.some((group) => group.pgid === one.pgid));

export const PAUSE_GIT_WAIT_MS = 30_000;

export function waitForLock(rootPid, { listing, first, holds, sleep, now = Date.now, waitMs = PAUSE_GIT_WAIT_MS, stepMs = 250, onWait = () => {}, ownPid = process.pid }) {
  const start = now();
  const holdersOf = (procs) => lockHolders(procs, rootPid, { holds, ownPid });
  let procs = first ?? listing();
  if (!procs) return { procs: null, holders: [], seen: [], waitedMs: 0, unread: true };
  let seen = [];
  for (;;) {
    const holders = holdersOf(procs);
    const waitedMs = now() - start;
    if (!holders.length) return { procs, holders, seen, waitedMs, unread: false };
    if (!seen.length) {
      seen = holders;
      onWait(holders);
    }
    if (waitedMs >= waitMs) return { procs, holders, seen, waitedMs, unread: false };
    sleep(stepMs);
    const next = listing();
    if (!next) return { procs, holders, seen, waitedMs: now() - start, unread: true };
    procs = next;
  }
}
