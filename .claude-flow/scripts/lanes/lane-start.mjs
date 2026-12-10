// managed by the flow -- an update replaces this file
/**
 * The start mark of a lane: `<state>/<lane>.ticket-start.json`, { ticket, pid, branch, dir, phase, since, at }, through
 * its schema lane-ticket-start (lib/lane-files.mjs),
 * that says which step of a ticket's start runs and since when. A library; it has no command line.
 *
 * The phases, in order: claim, worktree, setup, session. ticket-start.mjs writes claim before its claim checks, when it
 * knows the lane id before them and the start is no --adopt; it moves to worktree once the claim is pushed, and to setup
 * once the worktree exists, for the plan steps after it (the setup hook, the sandbox's up). Its mark goes when it exits.
 * lane.mjs writes session when ticket-start.mjs returns a claim, and removes the mark once the session is open, when the
 * lane starts and when it exits. branch and dir stay null until the claim names them. at is when the mark was written,
 * since when its phase began. The pid is that of the process running the step.
 *
 * - readStart(path): the mark, or null when it is missing, not JSON or does not match its schema.
 * - writeStart(state, lane, record): writes the mark whole, by rename; the record, or null when the write fails.
 * - advanceStart(state, lane, phase) / patchStart(state, lane, fields): moves the phase (since is now) or sets fields,
 *   only when the mark's pid is this process.
 * - dropStart(state, lane, pid?): removes the mark; with a pid, only a mark of that pid.
 * - liveStart(state, lane): the mark with its lane and ended: false while its pid runs ticket-start.mjs (lane.mjs at
 *   session), true when it does not (a killed start leaves its mark), null when the process list cannot be read.
 * - startMarks(state): the lanes that have a mark. startOfTicket(state, ticket): that ticket's mark short of session.
 * - heldElsewhere({ sessions, parked, otherClaim, marker, lane }): whether a session, a parked record, another lane's
 *   claim or another lane's worktree marker holds the ticket; worker.mjs ticket-abort then drops an ended mark alone.
 * - afterAbortedStart({ status, aborted, only }): after a start that failed because it was aborted, 'end' for a
 *   one-ticket lane, else 'next'; null when the start did not fail or was not aborted.
 * - startWords(record): "starts <ticket>: claim → worktree → [project setup 4 min] → session", the current phase in
 *   brackets with its length (minutesOf, lengthOf); worker.mjs shows a lane's live start with it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';

import { LANE_FILES, laneFilePath, laneOfFile, writeLaneFile } from '../lib/lane-files.mjs';
import { readTypedOr } from '../lib/typed.mjs';

export const START_MARK = 'ticket-start';

export const PHASES = ['claim', 'worktree', 'setup', 'session'];

export const PHASE_WORDS = { claim: 'claim', worktree: 'worktree', setup: 'project setup', session: 'session' };

export const startPath = (state, lane) => laneFilePath(state, lane, START_MARK);

export const readStart = (path) => readTypedOr(path, LANE_FILES[START_MARK]);

export function writeStart(state, lane, { ticket, pid = process.pid, branch = null, dir = null, phase = 'claim', at = new Date().toISOString(), since = at }) {
  const record = { ticket, pid, branch, dir, phase, since, at };
  try {
    writeLaneFile(state, lane, START_MARK, record);
  } catch {
    return null;
  }
  return record;
}

export function advanceStart(state, lane, phase, { pid = process.pid, now = new Date().toISOString() } = {}) {
  const record = readStart(startPath(state, lane));
  if (!record || record.pid !== pid || record.phase === phase) return record;
  return writeStart(state, lane, { ...record, phase, since: now });
}

export function patchStart(state, lane, patch, { pid = process.pid } = {}) {
  const record = readStart(startPath(state, lane));
  if (!record || record.pid !== pid) return record;
  return writeStart(state, lane, { ...record, ...patch });
}

export function dropStart(state, lane, pid = null) {
  const path = startPath(state, lane);
  if (pid !== null && readStart(path)?.pid !== pid) return false;
  rmSync(path, { force: true });
  return true;
}

export function pidRuns(pid, needle) {
  const listed = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });
  if (listed.error || (listed.status !== 0 && listed.status !== 1)) return null;
  return (listed.stdout ?? '').includes(needle);
}

export function liveStart(state, lane, { runs = pidRuns } = {}) {
  const record = readStart(startPath(state, lane));
  if (!record) return null;
  const runner = record.phase === 'session' ? 'lane.mjs' : 'ticket-start.mjs';
  const running = runs(record.pid, runner);
  return { ...record, lane, ended: running === null ? null : !running };
}

export const heldElsewhere = ({ sessions = 0, parked = false, otherClaim = false, marker = null, lane }) =>
  sessions > 0 || parked || otherClaim || Boolean(marker && marker.lane !== lane);

export function afterAbortedStart({ status, aborted, only }) {
  if (status === 0 || !aborted) return null;
  return only ? 'end' : 'next';
}

export function startMarks(state) {
  if (!existsSync(state)) return [];
  return readdirSync(state)
    .map((file) => laneOfFile(file, START_MARK))
    .filter(Boolean);
}

export function startOfTicket(state, ticket, options = {}) {
  for (const lane of startMarks(state)) {
    const found = liveStart(state, lane, options);
    if (found?.ticket === ticket && found.phase !== 'session') return found;
  }
  return null;
}

export const minutesOf = (since, now = Date.now()) => Math.max(0, Math.round((now - (Date.parse(since) || now)) / 60e3));

export const lengthOf = (since, now = Date.now()) => {
  const minutes = minutesOf(since, now);
  return minutes < 1 ? 'under a minute' : `${minutes} min`;
};

export function startWords(record, now = Date.now()) {
  const at = PHASES.indexOf(record.phase);
  const steps = PHASES.map((phase, index) => (index === at ? `[${PHASE_WORDS[phase]} ${lengthOf(record.since, now)}]` : PHASE_WORDS[phase]));
  return `starts ${record.ticket}: ${steps.join(' → ')}`;
}
