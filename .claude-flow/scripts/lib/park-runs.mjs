// managed by the flow -- an update replaces this file
/**
 * The parks a lane runs (lanes/park-at-needs-input.mjs, one process group each) and what a park it ends leaves: its
 * lock and its merge-slot line (5-worker/15-park.md, "Needs input, by the lane"). A library for lane.mjs and
 * park-at-needs-input.mjs, with no command line; what touches processes, files or origin comes in as a function, so the
 * specs run it as it runs in the lane.
 *
 * parkLockOf(runtime, lane, id): `<runtime>/<lane>.park-<ID>.pid`, the lock a run of the park takes.
 * isParkProcess(pid, id): true when pid is a live `park-at-needs-input.mjs --ticket <ID>` of this user (`ps -o
 *   uid=,args=`); where ps cannot run or refuses its options, a pid this user may signal is taken for one.
 * takeLock(lock, { pid, holds, now, staleMs }): writes pid into lock exclusively. An existing lock holds while
 *   holds(holder) says its pid is a park of the ticket, or while it reads empty and is younger than staleMs
 *   (EMPTY_LOCK_STALE_MS, a run that is writing it); any other lock (a dead pid, a pid reused by another process or
 *   another user's, an old empty one, garbage) is stale and taken over. Two runs taking over the same stale lock at the
 *   same moment may both hold it: only the lane starts parks, one per ticket at a time.
 * dropLock(lock, pid): removes lock when it names pid or reads empty, so the lane leaves no lock of a park it ended.
 * startDrops(rec, { status, exists }): whether the lane's start drops a parked record: its ticket `status` on the
 *   base branch delivered, `uat`, `done` or `dropped`, or its worktree gone (exists false) -- but not a record the lane
 *   parks at needs-input, whose park goes on without its worktree.
 * ParkRuns: the lane's running parks, by ticket, and the lines of the parks it ended (`ended`, ticket to kill time).
 *   Each entry is { child, ended, exited, fails, retryAt }.
 *   start(ticket, child): the entry of a park just spawned, its failures carried over from the entry it replaces.
 *   exited(ticket, entry, code, { reachable }): the act for a park that exited (parkExit of lib/take-refusal.mjs),
 *     null when it was ended or had exited; the lock goes when it names the exited pid. 'drop' removes the entry; 'retry' and 'hold'
 *     keep it with its retryAt, so a hold that could not be written waits for its backoff before the park runs again.
 *   end(ticket), endAll(): end a running park: its process group gets SIGTERM, its lock goes, its line waits in
 *     `ended`; the entry goes. They return whether, or how many, a running park was ended.
 *   settle(): releases the lines of the ended parks whose kill is END_GRACE_MS old, so a take the park ran that pushes
 *     its QUEUE.json line just after the kill is released too (the grace of the lane's other ends); it never waits, and a
 *     line within its grace, or one whose release failed (release returned false), stays for a later settle. Returns
 *     the released tickets.
 *   waitMs(endedNow): what a caller that releases lines itself waits first: the whole grace when it has just ended
 *     something (endedNow), else what is left of the grace of the ended parks; endedWaitMs() the latter alone.
 *   takeEnded(): the ended tickets, forgotten, for a caller that releases them itself (the lane's exit, its limit).
 *   takeOver(ticket): for a ticket the lane is about to claim anew, after the caller waited out the grace: its ended
 *     line goes now, so no later settle takes the line of its new session, whatever the claim gives. True when it
 *     released; a failed release keeps the line.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DELIVERED_STATUSES } from './board-vocabulary.mjs';
import { parkExit, parksAtNeedsInput } from './take-refusal.mjs';

export const END_GRACE_MS = 2e3;
export const EMPTY_LOCK_STALE_MS = 5e3;
const PS_TIMEOUT_MS = 2e3;

export const parkLockOf = (runtime, lane, id) => join(runtime, `${lane}.park-${id}.pid`);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function ownLive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const listArgs = (pid) => spawnSync('ps', ['-ww', '-o', 'uid=,args=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS });

export function isParkProcess(pid, id, { ps = listArgs, live = ownLive, uid = process.getuid?.() } = {}) {
  const listed = ps(pid);
  if (listed.error || (listed.status && String(listed.stderr ?? '').trim())) return live(pid);
  const [, owner, args = ''] = /^\s*(\d+)\s+(.*)$/s.exec(listed.stdout ?? '') ?? [];
  if (uid !== undefined && owner !== undefined && Number(owner) !== uid) return false;
  return /park-at-needs-input\.mjs/.test(args) && new RegExp(`--ticket ${escape(id)}(\\s|$)`).test(args);
}

export function takeLock(lock, { pid = process.pid, holds = () => false, now = Date.now, staleMs = EMPTY_LOCK_STALE_MS } = {}) {
  for (let round = 0; round < 3; round++) {
    try {
      writeFileSync(lock, `${pid}\n`, { flag: 'wx' });
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let text;
      let mtime;
      try {
        text = readFileSync(lock, 'utf8').trim();
        mtime = statSync(lock).mtimeMs;
      } catch (read) {
        if (read.code === 'ENOENT') continue;
        throw read;
      }
      if (!text) {
        if (now() - mtime < staleMs) return false;
      } else {
        const holder = Number(text);
        if (Number.isInteger(holder) && holder > 0 && holder !== pid && holds(holder)) return false;
      }
      rmSync(lock, { force: true });
    }
  }
  return false;
}

export function dropLock(lock, pid) {
  let text;
  try {
    text = readFileSync(lock, 'utf8').trim();
  } catch {
    return false;
  }
  if (text && Number(text) !== pid) return false;
  rmSync(lock, { force: true });
  return true;
}

export const startDrops = (rec, { status, exists }) =>
  DELIVERED_STATUSES.includes(status) || ['uat', 'done', 'dropped'].includes(status) || (!exists && !parksAtNeedsInput(rec));

export class ParkRuns {
  /**
   * kill(child, signal) ends a park's process group, dropLock(ticket, pid) its lock, release(ticket) its line on
   * origin, false to keep it for a later try; backoff(fails) is the wait before a failed park runs again.
   */
  constructor({ kill, dropLock: drop, release, now = Date.now, backoff, grace = END_GRACE_MS }) {
    Object.assign(this, { kill, drop, release, now, backoff, grace });
    this.entries = new Map();
    this.ended = new Map();
  }

  get size() {
    return this.entries.size;
  }

  get(ticket) {
    return this.entries.get(ticket);
  }

  tickets() {
    return [...this.entries.keys()];
  }

  start(ticket, child) {
    const before = this.entries.get(ticket);
    const entry = { child, ended: false, exited: false, fails: before?.fails ?? 0, retryAt: 0 };
    this.entries.set(ticket, entry);
    return entry;
  }

  exited(ticket, entry, code, { reachable = true } = {}) {
    if (entry.exited) return null;
    entry.exited = true;
    this.drop(ticket, entry.child.pid);
    if (entry.ended) return null;
    const next = parkExit(code, entry.fails, { reachable });
    entry.fails = next.fails;
    if (next.act === 'drop') {
      if (this.entries.get(ticket) === entry) this.entries.delete(ticket);
      return 'drop';
    }
    entry.retryAt = this.now() + this.backoff(Math.max(entry.fails, 1));
    return next.act;
  }

  end(ticket) {
    const entry = this.entries.get(ticket);
    if (!entry) return false;
    this.entries.delete(ticket);
    entry.ended = true;
    if (entry.exited) return false;
    this.kill(entry.child, 'SIGTERM');
    this.drop(ticket, entry.child.pid);
    this.ended.set(ticket, this.now());
    return true;
  }

  endAll() {
    let count = 0;
    for (const ticket of this.tickets()) if (this.end(ticket)) count++;
    return count;
  }

  endedWaitMs() {
    if (!this.ended.size) return 0;
    return Math.max(0, Math.max(...this.ended.values()) + this.grace - this.now());
  }

  waitMs(endedNow) {
    return Math.max(endedNow ? this.grace : 0, this.endedWaitMs());
  }

  takeEnded() {
    const tickets = [...this.ended.keys()];
    this.ended.clear();
    return tickets;
  }

  takeOver(ticket) {
    if (!this.ended.has(ticket) || !this.release(ticket)) return false;
    this.ended.delete(ticket);
    return true;
  }

  settle() {
    if (!this.ended.size) return [];
    const now = this.now();
    const due = [...this.ended].filter(([, at]) => now - at >= this.grace).map(([ticket]) => ticket);
    const released = due.filter((ticket) => this.release(ticket));
    for (const ticket of released) this.ended.delete(ticket);
    return released;
  }
}
