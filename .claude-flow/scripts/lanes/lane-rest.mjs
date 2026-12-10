// managed by the flow -- an update replaces this file
/**
 * The rest of a lane's working session while a parked ticket of the lane lands: its commands are frozen and its
 * instance is down until the landing ends, then both come back and the session is told `RESUME: …`. A library of
 * lane.mjs (worker.mjs reads the pending RESUME); it runs nothing on its own and sets no exit code. `state` is the
 * runtime folder, `lane` the lane id; the processes, the instance and the session come in through `deps`.
 *
 * `<lane>.rest.json`, the mark (schema lane-rest): at, ticket, phase (`waiting`, `down`, `lifting`), session, dir,
 * frozen ({ at, ticket, session, groups, pids, left }), committing (a pid), unread, and the lift's progress (lifting,
 * down, thawed, tries, up, upWords). readRest reads a mark that does not match as none; isResting counts any mark that
 * exists. `<lane>.resume-pending.json`: { ticket, session, at, why, text }, a RESUME that could not be typed. restPath, readRest,
 * writeRest, dropRest, isResting and resumePath, readResume, writeResume, dropResume read, write and remove the two.
 *
 * commitsRunning(listing, sessionPid): the `git commit` processes of a ps listing ({ pid, ppid, pgid, args }) below
 *   the session in its process tree, or in a process group of that tree other than the session's own.
 *
 * stepRest({ lane, state, session, deps }): one step of the rest; returns { phase: 'none' | 'waiting' | 'down', rest }.
 *   Without a session it ends the frozen commands of a kept mark and drops the mark once the process list can be
 *   read (`none`). A mark of the session's ticket in phase `down` is returned as it is; a mark of another ticket is
 *   replaced. Otherwise it writes the mark, thaws commands an earlier step left frozen, and waits, without a limit,
 *   while the process list cannot be read or a commit of the session runs. Then it freezes the session's commands
 *   (phase `down`) and lists again: a commit begun meanwhile, or a list that cannot be read, thaws them and the rest
 *   waits. Otherwise it stops the instance in `dir`, when that folder exists; a stop that fails is reported and the
 *   rest stays `down`.
 *
 * liftRest({ lane, state, deps }): ends the rest; returns { lifted } with retry, handedOver, gone or told ({ lifted:
 *   false } without a mark). It acts for the live session whose ticket, and session id where the mark names one,
 *   match the mark. When the lane is paused (deps.handover), the rest becomes the pause: the session stays frozen
 *   with its instance down. When the session is gone, its frozen commands are ended, the mark is dropped, no instance
 *   starts and nobody is told. Otherwise it thaws the commands and, for a rest that went down, starts the instance;
 *   a failed start keeps the mark for the next try, four starts at most, after which the RESUME tells the session to
 *   run the `up` hook itself. It drops the mark and types the RESUME; one not typed is kept in
 *   `<lane>.resume-pending.json`. A step that cannot read the process list keeps the mark and returns retry.
 *
 * retryResume({ lane, state, deps }): one try of the pending RESUME, run every tick. The record is cleared when its
 *   session is gone or is another one, when the lane is paused by hand or resting (deps.held), and when the RESUME is
 *   typed; a failed try keeps it with the new reason. Returns { pending } with held or sent.
 *
 * landingDecision({ landing, ready, resting }): 'running' while a landing runs; with no ready take 'lift' while a rest
 *   stands, else 'idle'; with one 'rest-then-land'. mayQueueNext({ landing, resting }): true only with neither.
 *   openStep({ running, landing, resting }): 'go' for a running ticket or when mayQueueNext holds, else 'wait'.
 *   carryWait(result, before): whether a wait for room is still owed after a landing wait: one owed before, or a
 *   landing wait that returned 'again'.
 */
import { existsSync, rmSync } from 'node:fs';

import { laneFilePath, readLaneFile, writeLaneFile } from '../lib/lane-files.mjs';

import { restPath } from './limits.mjs';
import { hookText } from '../lib/sandbox.mjs';

export { restPath };

export const readRest = (state, lane) => readLaneFile(state, lane, 'rest');

export const writeRest = (state, lane, rest) => writeLaneFile(state, lane, 'rest', rest);

export const dropRest = (state, lane) => rmSync(restPath(state, lane), { force: true });

export const isResting = (state, lane) => existsSync(restPath(state, lane));

const GIT_COMMIT = /(?:^|\s)git\s+(?:-\S+\s+(?:[^-\s'"]\S*\s+)?)*commit(?=$|\s)/;

const isGitCommit = (args) => {
  const [first, ...words] = String(args ?? '').trim().split(/\s+/);
  return (first ?? '').split('/').pop() === 'git' && GIT_COMMIT.test(`git ${words.join(' ')}`);
};

export function commitsRunning(listing, sessionPid) {
  const children = new Map();
  for (const proc of listing) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc]);
  const ownGroup = listing.find((proc) => proc.pid === sessionPid)?.pgid ?? null;
  const found = new Map();
  const groups = new Set();
  const seen = new Set();
  const queue = [...(children.get(sessionPid) ?? [])];
  while (queue.length) {
    const proc = queue.shift();
    if (seen.has(proc.pid)) continue;
    seen.add(proc.pid);
    if (isGitCommit(proc.args)) found.set(proc.pid, proc);
    if (proc.pgid !== ownGroup) groups.add(proc.pgid);
    queue.push(...(children.get(proc.pid) ?? []));
  }
  for (const proc of listing) if (groups.has(proc.pgid) && isGitCommit(proc.args)) found.set(proc.pid, proc);
  return [...found.values()];
}

export function landingDecision({ landing, ready, resting }) {
  if (landing) return 'running';
  if (!ready) return resting ? 'lift' : 'idle';
  return 'rest-then-land';
}

export const mayQueueNext = ({ landing, resting }) => !landing && !resting;

export const openStep = ({ running, landing, resting }) => (running || mayQueueNext({ landing, resting }) ? 'go' : 'wait');

export const resumePath = (state, lane) => laneFilePath(state, lane, 'resume-pending');

export const readResume = (state, lane) => readLaneFile(state, lane, 'resume-pending');

export const writeResume = (state, lane, record) => writeLaneFile(state, lane, 'resume-pending', record);

export const dropResume = (state, lane) => rmSync(resumePath(state, lane), { force: true });

export function retryResume({ lane, state, deps }) {
  const record = readResume(state, lane);
  if (!record) return { pending: false };
  const live = deps.session();
  if (!live || live.ticket !== record.ticket || (record.session && live.session !== record.session)) {
    dropResume(state, lane);
    deps.say(`${lane}: the session of ${record.ticket} that was to be told to resume is gone -- the record is cleared`);
    return { pending: false };
  }
  if (deps.held?.()) {
    dropResume(state, lane);
    deps.say(`${lane}: ${record.ticket} is paused or resting again -- its untold RESUME is cleared; the next resume or lift tells it anew`);
    return { pending: false, held: true };
  }
  const told = deps.tell(live, record.text);
  if (told.sent) {
    dropResume(state, lane);
    deps.say(`${lane}: ${record.ticket} was told to resume`);
    return { pending: false, sent: true };
  }
  writeResume(state, lane, { ...record, why: told.why ?? record.why });
  return { pending: true };
}

export const carryWait = (result, before) => before || result === 'again';

const attempt = (work, fallback) => {
  try {
    return work();
  } catch (error) {
    return typeof fallback === 'function' ? fallback(error) : fallback;
  }
};

export function stepRest({ lane, state, session, deps }) {
  const { listing, freeze, stopInstance, thaw, say, now = () => new Date().toISOString() } = deps;
  const kept = readRest(state, lane);
  if (!session) {
    if (kept) {
      const thawed = kept.frozen ? thaw(kept.frozen, { kill: true }) : { done: [] };
      if (thawed.unread) {
        say(`${lane}: the session of ${kept.ticket} ended while it rested, but the process list could not be read (ps) -- the rest mark stays and the frozen commands are ended once it can`);
        return { phase: 'waiting', rest: kept };
      }
      dropRest(state, lane);
      say(`${lane}: the session of ${kept.ticket} ended while it rested -- its rest mark is cleared`);
    }
    return { phase: 'none' };
  }
  if (kept?.ticket === session.ticket && kept.phase === 'down') return { phase: 'down', rest: kept };
  let rest = kept?.ticket === session.ticket ? kept : { at: now(), ticket: session.ticket, session: session.session ?? null, dir: session.dir ?? null, phase: 'waiting' };
  if (rest !== kept) {
    writeRest(state, lane, rest);
    say(`${lane}: ${session.ticket} rests for the landing of a parked ticket -- its new commands are refused; the landing starts once no commit of it runs`);
  }
  if (rest.frozen) {
    const thawed = thaw(rest.frozen, { kill: false });
    if (thawed.unread) return { phase: 'waiting', rest };
    rest = { ...rest, frozen: undefined };
    writeRest(state, lane, rest);
  }
  const procs = listing();
  if (!procs) {
    if (!rest.unread) {
      rest = { ...rest, unread: true };
      writeRest(state, lane, rest);
      say(`${lane}: the process list could not be read (ps), so whether ${session.ticket} commits cannot be told -- the rest waits`);
    }
    return { phase: 'waiting', rest };
  }
  const commits = commitsRunning(procs, session.pid);
  if (commits.length) {
    if (!rest.committing) {
      rest = { ...rest, committing: commits[0].pid, unread: undefined };
      writeRest(state, lane, rest);
      say(`${lane}: ${session.ticket} is inside a commit (pid ${commits[0].pid}) -- the rest waits for it to end, without a limit; the line keeps its place`);
    }
    return { phase: 'waiting', rest };
  }
  const froze = freeze(session.pid, procs);
  const frozen = { at: rest.at, ticket: session.ticket, session: session.session ?? null, groups: froze.groups, pids: froze.pids, left: froze.left };
  rest = { ...rest, committing: undefined, unread: undefined, phase: 'down', frozen };
  writeRest(state, lane, rest);
  const again = listing();
  const late = again ? commitsRunning(again, session.pid) : [];
  if (!again || late.length) {
    const thawed = thaw(frozen, { kill: false });
    rest = { ...rest, phase: 'waiting', committing: late[0]?.pid, unread: again ? undefined : true, frozen: thawed.unread ? frozen : undefined };
    writeRest(state, lane, rest);
    say(
      again
        ? `${lane}: a commit of ${session.ticket} started while its commands were frozen (pid ${late[0].pid}) -- they are thawed and the rest waits for the commit`
        : `${lane}: the process list could not be read (ps) after the freeze, so a late commit of ${session.ticket} cannot be ruled out -- its commands are thawed and the rest waits`,
    );
    return { phase: 'waiting', rest };
  }
  const down = session.dir && existsSync(session.dir) ? attempt(() => stopInstance(session.dir), (error) => ({ ok: false, error: error.message })) : null;
  const count = froze.groups.length + froze.pids.length;
  say(
    `${lane}: ${session.ticket} rests -- ${count} command${count === 1 ? '' : 's'} frozen, ${down ? `its instance ${down.ok ? 'down' : `NOT down${down.error ? ` (${down.error})` : ''}`}` : 'no instance of its own'}; the landing starts`,
  );
  return { phase: 'down', rest };
}

export function liftRest({ lane, state, deps }) {
  const { session, handover, handOver, startInstance, thaw, tell, say, now = () => new Date().toISOString() } = deps;
  let rest = readRest(state, lane);
  if (!rest) return { lifted: false };
  if (!rest.lifting) {
    rest = { ...rest, lifting: true, down: rest.phase === 'down' };
    writeRest(state, lane, rest);
  }
  const found = session();
  const live = found && found.ticket === rest.ticket && (!rest.session || found.session === rest.session) ? found : null;
  const keep = (changes, why) => {
    rest = { ...rest, ...changes };
    writeRest(state, lane, rest);
    say(`${lane}: the rest of ${rest.ticket} stays -- ${why}; the next tick tries again`);
    return { lifted: false, retry: true };
  };
  if (live && handover()) {
    handOver(rest);
    dropRest(state, lane);
    say(`${lane}: the landing ended while the lane is paused -- ${rest.ticket} stays frozen with its instance down; the resume brings it back`);
    return { lifted: true, handedOver: true };
  }
  if (!live) {
    const thawed = rest.frozen && !rest.thawed ? thaw(rest.frozen, { kill: true }) : { done: [] };
    if (thawed.unread) return keep({}, 'the process list could not be read (ps), so the frozen commands of the gone session are not ended yet');
    dropRest(state, lane);
    say(`${lane}: the session of ${rest.ticket} is gone -- its rest ends; the frozen commands of it ended`);
    return { lifted: true, gone: true };
  }
  let carried = 0;
  if (rest.frozen && !rest.thawed) {
    const thawed = thaw(rest.frozen, { kill: false });
    if (thawed.unread) return keep({}, 'the process list could not be read (ps), so the frozen commands are not thawed yet');
    carried = thawed.done?.length ?? 0;
    rest = { ...rest, thawed: true, phase: 'lifting' };
    writeRest(state, lane, rest);
  }
  if (rest.phase !== 'lifting') {
    rest = { ...rest, phase: 'lifting' };
    writeRest(state, lane, rest);
  }
  let instance = 'its instance was not touched';
  if (rest.down && !rest.up) {
    let up = null;
    let error = null;
    try {
      up = rest.dir && existsSync(rest.dir) ? startInstance(rest.dir) : null;
    } catch (thrown) {
      error = thrown.message;
    }
    if ((error || up?.ok === false) && (rest.tries ?? 0) < 3) return keep({ tries: (rest.tries ?? 0) + 1 }, `its instance could not be started${error ? ` (${error})` : ''}`);
    rest = { ...rest, up: true, upWords: up === null && !error ? 'it has no instance of its own' : error || up?.ok === false ? 'its instance could not be started' : 'its instance is up' };
    writeRest(state, lane, rest);
  }
  if (rest.upWords) instance = rest.upWords;
  const text =
    `RESUME: you rested from ${String(rest.at).slice(11, 16)} for the landing of a parked ticket of this lane, which has ended. ` +
    `${rest.down ? (instance === 'its instance is up' ? 'Your instance is up again and ' : `Your instance could not be started (run \`${hookText('up')}\` when you need it) and `) : ''}` +
    'your commands carry on; carry on exactly where you stopped.';
  const told = tell(live, text);
  dropRest(state, lane);
  if (told.sent) dropResume(state, lane);
  else {
    writeResume(state, lane, { ticket: rest.ticket, session: rest.session ?? null, at: now(), why: told.why ?? 'unknown', text });
  }
  say(
    `${lane}: ${rest.ticket} carries on -- ${instance}, ${carried} frozen command(s) carried on, ${told.sent ? 'told to go on' : `RESUME not delivered (${told.why ?? 'unknown'}) -- the lane tries again every tick; tell it by hand`}`,
  );
  return { lifted: true, told: Boolean(told.sent) };
}
