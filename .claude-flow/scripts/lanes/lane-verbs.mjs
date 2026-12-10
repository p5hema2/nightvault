// managed by the flow -- an update replaces this file
/**
 * The lane runner's decisions and its small state files, kept free of tmux and git so the specs can hold them.
 * Imported by lane.mjs and worker.mjs, never run. `state` is the runtime folder, `lane` a lane id.
 *
 * Finish mark: a lane's finish is the file `finish-<lane>`; no other file finishes a lane.
 *
 * finishMarked(state, lane) -> boolean
 *   Whether the mark is there.
 * liftLaneFinish(state, lane) -> boolean
 *   Removes the mark and `<lane>.removing.json`; returns whether the mark was there.
 * resumeLiftsFinish({ finish, held }) -> boolean
 *   Whether a resume takes the finish back: only when `finish` is set and `held` is not. The caller passes
 *   `held` true when the lane holds a paused session (its own, its landing session's or a parked ticket's)
 *   or a reopen record.
 */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { laneFilePath } from '../lib/lane-files.mjs';
import { readTypedEntries, writeTyped } from '../lib/typed.mjs';

export function parkedRelease({ paused, limited, stopping, finishing, stopAfter }) {
  if (paused) return 'paused';
  if (limited) return 'at the usage limit';
  if (stopping) return 'stopping';
  if (stopAfter && (!finishing || stopAfter === 'stop')) return `stopping (${stopAfter})`;
  return null;
}

export function parkedWait({ open, landing, stopAfter, finishing }) {
  if (!open && !landing) return 'done';
  if (stopAfter && (!finishing || stopAfter === 'stop')) return 'end';
  return 'wait';
}

// A lane whose session went without its end mark ends with this code, so the start's `|| exec bash` keeps its pane open.
export const NO_MARK_EXIT = 3;

// The words of a session gone without its end mark, naming its ticket; a session paused when it went is reopened by
// a resume, any other resumed by the next start in a fresh session.
export const noMarkWords = (ticket, { landing = false, paused = false } = {}) =>
  `${landing ? 'the landing session of the parked ' : ''}${ticket} ended without its end mark (a crash, an /exit or a closed pane) -- ` +
  `its claim and worktree stay for a person to look at; ${paused ? 'resume reopens its session' : 'the next start resumes it in a fresh session'}`;

// How a lane's run ends: its reason, the exit code it sets and the message of its lane-ended mark. A session gone
// without its end mark, the lane's own or a parked ticket's landing session, makes the end no-mark with NO_MARK_EXIT,
// whatever end the lane reached otherwise, but an abort, a stop (the board resumes a stopped lane; the held parked
// record names the ticket) or a failure (exit 1); every other end exits 0.
const KEEPS_ITS_END = ['aborted', 'stop', 'failed'];
export function laneExit({ reason, noMark = null, filings = null }) {
  const gone = Boolean(noMark) && !KEEPS_ITS_END.includes(reason);
  const message = [gone ? noMark : null, filings].filter(Boolean).join('\n') || null;
  return { reason: gone ? 'no-mark' : reason, code: gone ? NO_MARK_EXIT : null, message };
}

export function filingStep({ running, paused, pending }) {
  if (running || !pending) return 'claim';
  return paused ? 'wait' : 'land';
}

export function finishStep({ finishing, running, open, landing, claimed = false }) {
  if (!finishing || running || claimed) return null;
  return open || landing ? 'wait' : 'end';
}

const finishFile = (state, lane) => join(state, `finish-${lane}`);

export const finishMarked = (state, lane) => existsSync(finishFile(state, lane));

export function liftLaneFinish(state, lane) {
  const had = finishMarked(state, lane);
  rmSync(finishFile(state, lane), { force: true });
  rmSync(laneFilePath(state, lane, 'removing'), { force: true });
  return had;
}

// A pool lane's claim says so (--pool-claim), so a reserve line or an estimate that does not fit in the rest up to the
// week stop refuses it; a --ticket lane's claim (Start alone) goes ahead past them all, warned.
export const claimArgs = ({ pool = false } = {}) => (pool ? ['--pool-claim'] : []);

const fitSkips = (skipped) => [...skipped.values()].filter((one) => one?.fit).map((one) => one.id);

// When the pools offer nothing more: the tickets skipped for the fit, offered once more while the retry is armed. A
// landing or a new week may have made room since they were skipped; the lane arms the retry at its start, after each
// claim and after each landing of its parked tickets, and disarms it when it offers them.
export const fitRetry = (skipped, armed) => (armed ? fitSkips(skipped) : []);

// Why the pools offer nothing more: `week` once a ticket was skipped because its estimate does not fit (after its
// retry), else null (the lane reads the pools for its reason).
export const offersEndedFor = (skipped) => (fitSkips(skipped).length ? 'week' : null);

// Whether a parked ticket of the lane left it (landed) since the retry was disarmed: a landing that ended before the
// lane's wait for its parked tickets looked arms the retry too.
export const parkedLeft = (before, now) => before.some((id) => !now.includes(id));

export const COLLISION_TRIES = 5;
export const afterRefusedStart = ({ collided, tries }) => (collided && tries <= COLLISION_TRIES ? 'again' : 'fail');

export const resumeLiftsFinish = ({ finish, held }) => Boolean(finish) && !held;

export const LANDING_MARKS = ['pause', 'paused', 'frozen', 'stop', 'stopped'];

// The marks of a lane's session and of its landing session. pause and paused are text (the time, the ticket); frozen,
// stop and stopped are JSON, `<id>.<mark>.json` (lib/lane-files.mjs).
const JSON_MARKS = ['frozen', 'stop', 'stopped'];

export const markKind = (role, mark) => (role === 'landing' ? `landing-${mark}` : mark);
export const markPath = (state, id, role, mark) =>
  JSON_MARKS.includes(mark) ? laneFilePath(state, id, markKind(role, mark)) : join(state, `${id}.${markKind(role, mark)}`);

export function laneTargets(id, { runtime, alive, parked = [], sessionsOf = () => [] }) {
  const targets = [];
  const seen = new Set();
  const add = (lane, role, session) => {
    if (!session || !alive(session)) return;
    const key = session.pane ?? `${lane}.${role}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ id: lane, role, session });
  };
  add(id, 'session', runtime.session ?? null);
  add(id, 'landing', runtime.landing ?? null);
  for (const rec of parked) {
    for (const other of sessionsOf(rec.ticket)) add(other.lane, other.role, other.session);
  }
  return targets;
}

const reportToStderr = (error) => {
  process.stderr.write(`[worker] ${error.message ?? error}\n`);
  process.exitCode = 1;
};

export function eachTarget(targets, act, { report = reportToStderr, expected = () => true } = {}) {
  return targets.map((target, index) => {
    try {
      return act(target, index);
    } catch (error) {
      if (!expected(error)) throw error;
      report(error);
      return null;
    }
  });
}

export function resumeStartsRunner({ running, resumed, endReason, parked }) {
  return !running && resumed === 0 && endReason === 'stop' && parked > 0;
}

export const ABORTING = 'aborting';

export const abortedPath = (state, lane) => laneFilePath(state, lane, 'aborted');

export const readAborted = (path) => readTypedEntries(path, 'lane-aborted');

export const abortedTicket = (state, lane, ticket) => readAborted(abortedPath(state, lane)).some((entry) => entry.ticket === ticket);

export function dropAborted(path, ticket) {
  const list = readAborted(path).filter((entry) => entry.ticket !== ticket);
  if (!list.length) return rmSync(path, { force: true });
  writeTyped(path, 'lane-aborted', list);
}

export function addAborted(path, { ticket, session = null, paused = false, at = new Date().toISOString() }) {
  const list = readAborted(path).filter((entry) => entry.ticket !== ticket);
  list.push({ ticket, session, paused: Boolean(paused), at });
  return writeTyped(path, 'lane-aborted', list);
}

export function afterAborted({ aborted, paused }) {
  if (!aborted) return null;
  return paused ? 'stop' : 'continue';
}

export function claimToResume(claims, lane, { parked = () => false, aborted = new Set() } = {}) {
  return claims.find((c) => c.lane === lane && !parked(c.id) && !aborted.has(c.id)) ?? null;
}
