#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Runs one lane in a tmux pane: claims a ticket (the one named, or the next its pools offer), opens a Claude session
 * for it in a pane below, watches it to its end mark, lands the lane's parked tickets through the merge queue, and
 * goes on until it ends. On new flow code it re-executes itself, keeping the tickets it worked and skipped.
 *
 *   lane.mjs --lane <id> --worker '<name>' (--pool | --ticket <ID>) [--model <model>]
 *
 *   --lane <id>             the lane id: lowercase letters and digits, parts joined by dashes.
 *   --worker '<name>'       the worker's name, given to each session in its prompt.
 *   --pool                  works the pools of the lane's list (worker.mjs assign), in list order; each claim is a
 *                           pool lane's (ticket-start.mjs --pool-claim).
 *   --ticket <ID>           works this one ticket (Start alone): its claim goes ahead past the reserve lines and the
 *                           fit, warned, and it waits for no lane slot. Exactly one of --pool and --ticket.
 *   --model <model>         the sessions' model; default opus. The usage probes run on Haiku whatever it is.
 *
 * Runtime files are in .claude-flow/runtime. finish-<lane> ends the lane before its next ticket, once its parked
 * tickets have landed. <lane>.stop.json stops it; a running session commits first and answers with <lane>.stopped.json.
 * No other mark finishes or stops it. Each JSON file is `<lane>.<kind>.json`, read and written only through its schema
 * (lib/lane-files.mjs); a file that does not match is said on stderr and read as missing. The lane writes:
 *   <lane>.pid                 "<pid>\t<pool|ticket>\t<lane id or ticket ID>" while it runs (text).
 *   <lane>.under-way.json      { at, pid, step } once its first step began.
 *   <lane>.lane-ended.json     { at, reason, code, message } when it ends.
 *   <lane>.skipped.json        [{ id, title, reason, at, fit? }]: refused claims, claims whose estimate does not fit
 *                              (fit: true) and tickets ticket-abort aborted (<lane>.aborted.json), each passed as
 *                              --skip <ID> to ticket-start.mjs --next; cleared at the start, kept on a re-exec; a fit
 *                              skip goes when its ticket is offered once more.
 *   <lane>.wait.json           { pid, until, why } while it waits on a usage limit or a retry.
 *   <lane>.session.json        ticket, title, branch, dir, session, pane, pid, name, model, transcript, started, log
 *                              (the link in tickets/<ID>/logs/).
 *   <lane>.prompt              the session's prompt (text).
 *   <lane>.reopen.json         { ticket, title, session, dir, name, model, transcript, note } after a stop, or when a
 *                              paused session ends; the next run reopens that session with claude --resume and removes
 *                              the file.
 *   <lane>.landing.json        a parked ticket's landing session: the .session fields but model and log, landing: true,
 *                              and fix: true on a fix wake; its prompt in <lane>.landing-prompt, its end mark in
 *                              <lane>.landing-end.json.
 *   <lane>.parked-wait.json    { at, pid, tickets, room } while it waits for its parked tickets or, with room, a lane slot.
 *   <lane>.take-<ID>.log       the output of a parked ticket's merge-slot.mjs take.
 *   <lane>.park-<ID>.log       the output of a parked ticket's park-at-needs-input.mjs.
 *   <lane>.park-<ID>.pid       the lock of a running park-at-needs-input.mjs (lib/park-runs.mjs); the lane removes it
 *                              when it ends the park.
 * Its other files: <lane>.end.json (end.mjs), <lane>.parked.json (lib/parked.mjs), <lane>.rest.json and
 * <lane>.resume-pending.json (lane-rest.mjs), <lane>.ticket-start.json (lane-start.mjs), <lane>.pools.json
 * (pools.mjs), <lane>.removing.json (lane-remove.mjs), <lane>.starting.json, <lane>.frozen.json and the stop marks
 * (worker.mjs), the filing records (lib/filing-records.mjs); pause and paused are text.
 *
 * The session pane splits below the lane's, which shrinks to RUNNER_ROWS, in the ticket's worktree. It runs claude
 * --dangerously-skip-permissions --remote-control <name> --name <name> (--session-id | --resume) <id> --model <model>
 * with the project's session flags, the prompt read from its file by sh -c (tmux refuses a command over about 16 KB).
 * Its environment: FLOW_LANE, FLOW_TICKET, FLOW_SLOT_LANE (<host>/<lane>, its name in the merge queue), FLOW_LANE_NICE,
 * FLOW_QUEUE_GIT (the starting checkout), FLOW_ROOT, CLAUDE_CODE_SHELL_PREFIX, PATH, CLAUDE_CONFIG_DIR when set, the
 * ticket's TMPDIR and CLAUDE_CODE_TMPDIR, NODE_DISABLE_COMPILE_CACHE=1, and CLAUDE_ENV_FILE with a shell_prelude.
 *
 * Ends (5-worker/07-analyse.md, 5-worker/20-end.md): a session's last step is end.mjs, whose mark the lane checks
 * against the base branch. A ticket that cannot go on ends cleanly, never deferred, with its reason and the work log so
 * far in the ticket, and the session prompt names its two ends: at needs-input when a person must answer, supply or do
 * something (a domain or architecture answer, an access, a key, a manual step, another ticket's red gate; the action is
 * the question), its code kept on the ticket's branch: the session pushes that branch with the --no-verify push the
 * teardown names, the one push that may skip the gate and never onto the base branch, and lands only the ticket's
 * update, from a branch of its own off the base branch; the branch is no claim while it waits, and the next claim
 * takes it over (ticket-start.mjs, teardown.mjs and end.mjs keep it on origin); or handed back (end.mjs --waits-for)
 * when it waits for another ticket's work, its open status kept, todo or reopened, the other ticket in its depends, and
 * moved back by its depends alone. A
 * step needed only in operation goes into the UAT or the Developer Notice and holds nothing up. The lane goes on after a
 * merged, needs-input, parked or waits-for mark. A session gone without its end mark (a crash, an /exit, a closed pane),
 * the lane's own or a parked ticket's landing session, ends the lane with the reason no-mark and exit NO_MARK_EXIT (3,
 * laneExit of lane-verbs.mjs; an abort, a stop or a failure keeps its own end), its message naming the ticket; the
 * claim and worktree stay for a person and the next start.
 *
 * Usage (5-worker/02-usage-check.md): every probe runs on Haiku (PROBE_MODEL), whatever --model is. A claim needs a
 * reading under 10 minutes old, else a probe; a failed probe is tried again after 5 minutes, three tries, then the
 * lane claims and leaves the check to ticket-start.mjs. A probe at a limit with a reset time waits for the reset.
 * While a session runs, the lane probes each minute the newest reading is over 10 minutes old, and records the
 * session's W per account when it changed, each minute and at its end. At a limit it ends the takes of the ticket and
 * its parked tickets and runs merge-slot.mjs release --all.
 *
 * Claims: a refused --claims read claims nothing and reads again each 15 s; the fifth refusal in a row fails the lane
 * (a --ticket lane that has worked its ticket ignores a refused read). A fetch collision of --next or a claim is
 * retried each 15 s; the sixth in a row fails the lane. Without GitHub (originAnswers) a failed --next or claim waits a
 * minute and tries again; a failed take counts no refusal and a failed park no failure, each runs again after its
 * backoff. A claim refused at exit 3 is skipped on a pool lane and fails
 * a --ticket lane. Exit 13 (the estimate does not fit in the rest up to the week stop) is skipped on a pool lane, its
 * skip marked fit. When the pools offer nothing more, the tickets skipped for the fit are offered once more (fitRetry,
 * armed at the start, after each claim and after each landing of a parked ticket, one that ended before the wait looked
 * included: parkedLeft); when they are refused again and no parked ticket lands, the lane ends with week. A
 * --ticket lane never gets 13: its claim goes ahead with a warning. Exit 4 (week reserve) ends the lane with week, 11 (five-hour
 * reserve) and 12 (lane limit) wait and claim again; any other refusal fails it. Its own bare claim without a worktree
 * is released in .claude-flow/runtime/tmp/<lane>/release-<ID> and claimed afresh; a throwaway worktree a killed lane
 * left there is removed before the lane looks for the ticket's worktree, so it is never resumed. A branch holding more
 * than the claim fails the lane, which prints why the release refused, the commits origin/<base> lacks and the way
 * back: `git worktree add` of the branch, the setup and fresh hooks in it, the lane started again; and, only for work
 * already on the base branch or not wanted, the branch deleted on origin and the teardown hook.
 *
 * Parked tickets (5-worker/15-park.md): one merge-slot.mjs take per unheld record, in its worktree. A failed take
 * starts again after 60 s, then after 5 minutes. A refused one is noted in the ticket's work log and its session woken
 * to fix the branch. That commit is ended after 10 minutes; a failed one restores the file. The same refusal after a
 * fix, a third in a row, or a failed restore wakes no session: the record's refusal gets the state needs-input, its
 * line is released, and the lane runs park-at-needs-input.mjs for it, one at a time, starting none while a landing or
 * a rest stands, which puts the ticket at needs-input with the refusal as its question, its code kept on its branch
 * and only its update landed; exit 0 drops the record, any other exit runs it again after the take's backoff (one while
 * origin does not answer counts no failure), and the third failure in a row holds the record (park-failed, parkExit of lib/take-refusal.mjs).
 * A park the lane ends (its record gone, a pause, stop, limit or the lane's exit) loses its lock at once and its
 * line 2 s after the kill (ParkRuns of lib/park-runs.mjs).
 * The start lifts every hold but an unfinished abort's; a re-exec keeps them, but RETIRED_HOLDS of lib/parked.mjs. A wake waits for an
 * index.lock to go; the lane removes none. The parked wait polls every 5 s, the wait for a lane slot every minute.
 * A landing session's prompt sends a conflict in a hand-written file out of the slot, always
 * (5-worker/16-slot-and-gate.md), and a red gate of another ticket that it cannot fix to needs-input, that ticket
 * named, its code kept on its branch; it never ends --parked.
 *
 * Exit codes: 0 on every clean end, its reason in <lane>.lane-ended.json (finish, stop, list-finished, nothing-ready,
 * ticket-done, week, aborted); nothing-ready names the open tickets of its pools, the first 12, then how many more.
 * 3 when a session went without its end mark (reason no-mark, the message naming the ticket). 1 on a failure (reason
 * failed). 130 on a SIGINT or SIGTERM while no session is watched. <lane>.lane-ended.json holds the code. The start runs it
 * with `|| exec bash`, so a non-zero exit keeps its pane open with the message.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { envOf, flowEnv, flowTmuxEnv } from '../lib/names.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { blockOfTicket, readPlan, ticketsOnBase } from '../lib/plan.mjs';
import { FLOW_ROOT, flowCommand, flowFile, flowScript, startRoot } from '../lib/roots.mjs';
import { CARRY_ENV, STARTED_ENV, changeWords, codeFollower, decodeCarry, emptyStamp, encodeCarry, endTakesAndWait, followBlockedBy, followStep, removeRecordsOfPids, restartVerdict, sameStamp, stampKey } from '../lib/flow-code.mjs';
import { CLOSED_STATUSES, DELIVERED_STATUSES } from '../lib/board-vocabulary.mjs';
import {
  ID_PATTERN,
  STARTABLE_STATUSES,
  TICKET_REFUSED_EXIT,
  logsDirOf,
  readFrontmatter,
  ticketPathOf,
} from '../lib/read-tickets.mjs';
import { fastForwardMain } from '../lib/main-checkout.mjs';
import { END_GRACE_MS, ParkRuns, dropLock, parkLockOf, startDrops } from '../lib/park-runs.mjs';
import { RETIRED_HOLDS, addParked, clearedHoldFields, dropParked, holdOf, isParked, isStackedHold, readParked, returnOrder, returnRanks, stackedHoldFields, stackedLift, updateParked } from '../lib/parked.mjs';
import { writeClaimHold } from './ticket-start.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { COMMIT_UNFINISHED, appendWorkLogLine, firstLineOf, gitLocked, localText, mayWake, needsInputFields, PARK_FAILED_HOLD, parkCandidate, parksAtNeedsInput, readyRecord, refusalFields, refusedLogLine, refusedRecord, takeCandidate, takeRefusal } from '../lib/take-refusal.mjs';
import { baseBranch, baseRef, originAnswers } from '../lib/base-branch.mjs';
import { TargetError, canonical, comparablePath, gitPaths, projectOf } from '../lib/slots.mjs';
import { hookText, runHook } from '../lib/sandbox.mjs';
import { sessionPreludeEnv } from '../lib/session-prelude.mjs';
import { killLiveSteps, readyLanding, readyLines } from './landing-ready.mjs';
import { sweepInstances } from '../lib/sweep.mjs';
import { fetchQueue } from './merge-slot.mjs';
import { filingWords, openFilings, withoutOwner } from '../lib/filings.mjs';
import { FILING_CHECK_MS, FILING_MAX_MS, REPORT_GRACE_MS, filingName, filingPrompt, filingStillOpen } from './filing-session.mjs';
import { claimRecord, endMarkPath, markOf, promptPath, readRecords as filingRecords, recordLives, removeRecord, writeRecord } from '../lib/filing-records.mjs';
import {
  addressesOfWorktree,
  describeAddresses,
  fetchCollided,
  findWorktree,
  readMarker,
  sleepMs,
  slotOfWorktree,
  stackedOnOf,
  targetDirFor,
  ticketWorktree,
} from '../lib/worktrees.mjs';
import {
  BEAT_EVERY_MS,
  FIT_EXIT,
  FIVE_HOURS_EXIT,
  LANE_LIMIT_EXIT,
  RESERVE_EXIT,
  heldWords,
  limitSource,
  dropWaitMark,
  laneEnded,
  laneWaits,
  spawnBeat,
  writeWaitMark,
} from './limits.mjs';
import { admitFromWait, freezeSession, psListing, reapRemoved, tellSession, thawRecorded } from './worker.mjs';
import { readRemoving } from './lane-remove.mjs';
import { carryWait, isResting, landingDecision, liftRest, mayQueueNext, openStep, readRest, retryResume, stepRest } from './lane-rest.mjs';
import { machineLaneSet, statusReader, sweepInboxes, sweptFileWords, sweptLineWords } from '../lib/inboxes.mjs';
import { laneFilePath, readLaneFile, writeLaneFile } from '../lib/lane-files.mjs';
import { liveLaneRunners } from '../lib/lane-pids.mjs';
import { listedLanes, lanePools, listEndReason, listLabel, readPool, walkLane } from './pools.mjs';
import { afterAbortedStart, dropStart, writeStart } from './lane-start.mjs';
import { ABORTING, COLLISION_TRIES, LANDING_MARKS, NO_MARK_EXIT, filingStep, laneExit, noMarkWords, abortedPath, abortedTicket, afterAborted, afterRefusedStart, claimArgs, claimToResume, finishMarked, finishStep, fitRetry, markPath, offersEndedFor, parkedLeft, parkedRelease, parkedWait, readAborted } from './lane-verbs.mjs';
import {
  LANE_NICE,
  RUNNER_ROWS,
  closePane,
  endTakes,
  landingEndPath,
  landingPath,
  laneClaudeArgs,
  logName,
  paneAlive,
  paneOf,
  takeLogPath,
} from './session.mjs';
import {
  COMPILE_CACHE_OFF,
  laneSessionEnv,
  laneTempOf,
  heldOf,
  processEnded,
  removeLandedTemp,
  removeLooseLaneTemp,
  removeShortTemp,
  removeTicketTemp,
} from '../lib/temp-dirs.mjs';
import {
  findTranscript,
  fiveText,
  freshReading,
  latestReading,
  limitOfReading,
  meterTick,
  percent,
  PROBE_MODEL,
  probe,
  pruneRecords,
  readAccount,
  readRecords,
  record,
  sessionFlagsFor,
  stamp,
  transcriptMeter,
  usageStore,
} from './usage.mjs';

const MAIN = startRoot();
const STATE = runtimeOf(MAIN);
const LANE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let endReason = 'failed';
let failure = null;
let noMark = null;
let filingsHandled = new Set();
let watching = 0;
let abortRequested = false;
const park = {
  lane: null,
  me: null,
  env: null,
  model: 'opus',
  children: new Map(),
  parks: new ParkRuns({
    kill: (child, signal) => killGroupOf(child, signal),
    dropLock: (ticket, pid) => dropLock(parkLockOf(STATE, park.lane, ticket), pid),
    release: (ticket) => lineDone(ticket),
    backoff: (fails) => takeBackoff(fails),
  }),
  landing: null,
  cleaned: false,
  stopAfter: null,
  limitUntil: 0,
  released: new Set(),
  noting: new Set(),
  lockSaid: new Set(),
  timer: null,
  busy: false,
};
const USAGE =
  `usage: ${flowCommand('lanes/lane.mjs')} --lane <id> --worker '<name>' (--pool | --ticket <ID>) [--model <model>]\n  --pool serves the lane from its list of pools (worker.mjs assign <lane id> <pool>…), in list order. Only what stands in a pool is worked.`;

function option(argv, name, fallback = null) {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
}

function fail(message) {
  failure = message;
  process.stderr.write(`[lane] ${message}\n`);
  process.exit(1);
}

const say = (line) => process.stdout.write(`[lane ${new Date().toTimeString().slice(0, 5)}] ${line}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RESET_MARGIN_MS = 60e3;
const READ_TRIES = 3;
const LEAST_WAIT_MS = 5 * 60e3;
const METER_MS = 60e3;
const POLL_MS = 15e3;
const CLOSE_WAIT_MS = 5 * 60e3;
const takeBackoff = (fails) => (fails <= 1 ? 60e3 : 5 * 60e3);
const PARKED_POLL_MS = 5e3;
const ROOM_POLL_MS = 60e3;
const RANKS_FOR_MS = 60e3;
let ranked = { at: 0, rankOf: () => 2 };

function node(script, args, env) {
  if (!script.endsWith('/ticket-start.mjs')) return spawnSync(process.execPath, [flowScript(script), ...args], { cwd: MAIN, env, encoding: 'utf8' });
  return spawnSync(process.execPath, [flowScript(script), ...args], {
    cwd: MAIN,
    env: { ...(env ?? process.env), FLOW_LANE_LOG_FD: '3' },
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe', 1],
  });
}

function git(args) {
  return spawnSync('git', args, { cwd: MAIN, encoding: 'utf8' });
}

function titleOnBase(id) {
  return fieldsOnBase(id)?.title ?? '';
}

function fieldsOnBase(id) {
  const show = git(['show', `${baseRef(MAIN)}:${ticketPathOf(id)}`]);
  if (show.status !== 0) return null;
  try {
    return readFrontmatter(show.stdout.replace(/\r\n/g, '\n'), `${baseRef(MAIN)}:${ticketPathOf(id)}`).fields;
  } catch {
    return { status: show.stdout.match(/^status: (\S+)/m)?.[1] };
  }
}

function statusOnBase(id, { fetch = true } = {}) {
  if (fetch) git(['fetch', '-q', 'origin', baseBranch(MAIN)]);
  const fields = fieldsOnBase(id);
  return fields ? (fields.status ?? '?') : 'not on the base branch';
}

function dependsOnBase(id) {
  const show = git(['show', `${baseRef(MAIN)}:${ticketPathOf(id)}`]);
  const raw = show.status === 0 ? (show.stdout.match(/^depends: *\[(.*)\]/m)?.[1] ?? '') : '';
  return raw.split(',').map((one) => one.trim()).filter(Boolean);
}

function fullLane(env) {
  const run = node('lanes/ticket-start.mjs', ['--block'], env);
  const lane = (run.stdout ?? '').match(/^lane: (\S+)$/m)?.[1];
  if (!lane) fail(`could not tell this lane's id:\n${run.stdout}${run.stderr}`);
  return lane;
}

function readClaims(env) {
  const run = node('lanes/ticket-start.mjs', ['--claims'], env);
  if (run.status !== 0) return { unread: `${run.stdout ?? ''}${run.stderr ?? ''}`.trim() };
  return { claims: (run.stdout ?? '')
    .split('\n')
    .map((row) => row.split('\t'))
    .filter((cells) => cells.length >= 7)
    .map(([id, title, branch, , date, lane]) => ({ id, title, branch: branch.replace(/^origin\//, ''), date, lane })) };
}

const listClaims = (env) => readClaims(env).claims ?? null;

function openClaim(lane, env, aborted = new Set(), { strict = false } = {}) {
  const read = readClaims(env);
  if (!read.claims && strict) return { unread: read.unread };
  const claim = claimToResume(read.claims ?? [], lane, { parked: (id) => isParked(MAIN, lane, id), aborted });
  return claim ? { id: claim.id, title: claim.title, branch: claim.branch } : null;
}

function lacking(branch) {
  const log = git(['log', '--format=%h %s', `${baseRef(MAIN)}..origin/${branch}`]);
  return log.status === 0 ? log.stdout.split('\n').filter(Boolean) : null;
}

const hook = (name, args = []) => hookText(name, { root: MAIN, args });
const ANALYSE = () => flowFile('.claude-flow/rules/flow/5-worker/07-analyse.md');

function noWorktreeRefusal(ticket, lane, notReleased) {
  let dir = '<dir>';
  try {
    const home = lane.startsWith('ticket-') ? null : (blockOfTicket(readPlan(MAIN).plan, ticket.id)?.name ?? null);
    dir = targetDirFor(MAIN, ticketWorktree(MAIN, { id: ticket.id, block: home }).name);
  } catch {}
  const commits = lacking(ticket.branch);
  return [
    `${ticket.id} is claimed by this lane on ${ticket.branch}, but no worktree of it stands here -- the lane stops.`,
    `--claims counts the branch as not landed: it carries a change the base branch lacks, and no merged pull request of it ends at its tip`,
    `(a branch whose work has landed is no claim, and never stops the lane).`,
    ...(notReleased ? [`ticket-start.mjs --release did not release it: ${notReleased}`] : []),
    commits === null
      ? `  its commits on origin cannot be read (git log ${baseRef(MAIN)}..origin/${ticket.branch} failed)`
      : `  on origin it carries ${commits.length} commit(s) the base branch lacks:`,
    ...(commits ?? []).slice(0, 10).map((line) => `    ${line}`),
    ...((commits?.length ?? 0) > 10 ? [`    ... and ${commits.length - 10} more`] : []),
    `From ${MAIN}:`,
    `  to go on with the work, bring the branch back into a worktree with an instance slot, then start the lane again, which resumes it --`,
    `    git worktree add ${dir} ${ticket.branch}, then in ${dir}: ${hook('setup')} && ${hook('fresh')}`,
    `  only if that work is on the base branch already, or not wanted: deleting the branch throws it away --`,
    `    git push origin --delete ${ticket.branch} && ${hook('teardown', [ticket.id])}`,
  ].join('\n');
}

const throwawayOf = (lane, id) => join(laneTempOf(MAIN, lane), `release-${id}`);

function dropThrowaway(tmp) {
  git(['worktree', 'remove', '--force', tmp]);
  rmSync(tmp, { recursive: true, force: true });
  git(['worktree', 'prune']);
}

const samePath = (a, b) => comparablePath(canonical(a)) === comparablePath(canonical(b));

function ticketWorktreeOf(lane, id) {
  const found = findWorktree(MAIN, { id });
  if (!found) return undefined;
  if (samePath(found.path, throwawayOf(lane, id))) {
    say(`${lane}: removes ${found.path}, left behind by a release that did not finish -- it is no worktree of ${id}`);
    dropThrowaway(found.path);
    return findWorktree(MAIN, { id })?.path;
  }
  const temp = dirname(laneTempOf(MAIN, lane));
  if (samePath(dirname(dirname(found.path)), temp) && found.path.endsWith(`/release-${id}`)) {
    say(`${lane}: ${found.path} is another lane's release of ${id}, no worktree of it -- it is not resumed`);
    return undefined;
  }
  return found.path;
}

function staleClaimOut(lane, ticket, env) {
  const branch = ticket.branch;
  const tmp = throwawayOf(lane, ticket.id);
  const local = git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
  dropThrowaway(tmp);
  mkdirSync(dirname(tmp), { recursive: true });
  const added = local
    ? git(['worktree', 'add', '-q', tmp, branch])
    : git(['worktree', 'add', '-q', '--track', '-b', branch, tmp, `origin/${branch}`]);
  if (added.status !== 0) return { why: `its branch could not be checked out to release it (${(added.stderr ?? '').trim()})` };
  let run;
  try {
    run = node('lanes/ticket-start.mjs', ['--release', ticket.id, '--root', tmp], env);
  } finally {
    dropThrowaway(tmp);
  }
  if (run.status === 0) return { released: true };
  if (!local) git(['branch', '-D', branch]);
  const said = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim().split('\n').filter(Boolean);
  return { why: said.find((line) => line.includes('--release')) ?? said.pop() ?? `ticket-start.mjs --release exited ${run.status}` };
}

function reapAtEnd(lane) {
  if (!readRemoving(STATE, lane)) return;
  try {
    const claims = listClaims(park.env ?? { ...process.env, ...flowEnv({ LANE: lane }) });
    if (!claims) return;
    const host = park.me ? park.me.slice(0, park.me.lastIndexOf('/')) : undefined;
    const reaped = reapRemoved({ runtime: STATE, self: process.pid, claims, queue: fetchQueue(MAIN, { strict: false }).entries, host });
    if (reaped.includes(lane)) say(`${lane}: it was being removed and holds nothing -- its files are gone`);
  } catch {}
}

function underWay(lane, step) {
  if (existsSync(laneFilePath(STATE, lane, 'under-way'))) return;
  try {
    writeLaneFile(STATE, lane, 'under-way', { at: new Date().toISOString(), pid: process.pid, step });
  } catch {}
}


const finishRequested = (lane) => finishMarked(STATE, lane);

function stopIdle(lane) {
  const mark = laneFilePath(STATE, lane, 'stop');
  if (!existsSync(mark) || liveSession(lane)) return false;
  rmSync(mark, { force: true });
  return true;
}

const waitPath = (lane) => laneFilePath(STATE, lane, 'wait');

const afterReset = (resetsAt) => Math.max(resetsAt * 1000 + RESET_MARGIN_MS, Date.now() + LEAST_WAIT_MS);

let collisions = 0;
let unreadClaims = 0;
let fitArmed = true;
let fitParked = [];

async function afterUnreadClaims(lane, text) {
  unreadClaims += 1;
  if (unreadClaims >= COLLISION_TRIES) {
    fail(`ticket-start.mjs --claims refused ${unreadClaims} times in a row, so whether this lane holds a claim to resume cannot be told -- it claims no other ticket:\n${text}`);
  }
  return waitUntil(lane, Date.now() + POLL_MS, `ticket-start.mjs --claims refused (${unreadClaims} of ${COLLISION_TRIES}: ${firstLineOf(text)}) -- whether this lane holds a claim to resume cannot be told, so it claims nothing and reads again`);
}

async function afterCollision(lane, { collided, what }) {
  collisions += 1;
  if (afterRefusedStart({ collided: true, tries: collisions }) === 'fail') {
    fail(`${what} -- its fetch of origin collided with another git process ${collisions} times in a row (a lock file left by a killed git stays until it is removed):\n${collided}`);
  }
  return waitUntil(lane, Date.now() + POLL_MS, `${what}: its fetch of origin collided with another git process (${collisions} of ${COLLISION_TRIES}) -- it tries again`);
}

// Without GitHub the lane waits and tries again.
const afterUnreachable = (lane, { what }) => waitUntil(lane, Date.now() + ROOM_POLL_MS, `${what}: GitHub cannot be reached -- it tries again`);

async function waitUntil(lane, until, why) {
  writeLaneFile(STATE, lane, 'wait', { pid: process.pid, until, why });
  say(`${lane}: ${why} -- waits until ${stamp(until / 1000)}`);
  try {
    while (Date.now() < until) {
      if (finishRequested(lane)) {
        say(`${lane}: finish file found while waiting -- the lane looks to its parked tickets before it finishes`);
        return FINISHED;
      }
      if (stopIdle(lane)) {
        say(`${lane}: stop mark found while waiting -- the lane stops`);
        endReason = 'stop';
        return false;
      }
      await sleep(Math.min(30e3, until - Date.now()));
    }
    return true;
  } finally {
    rmSync(waitPath(lane), { force: true });
  }
}

function storeOf(env) {
  const account = readAccount(env);
  return account && !account.unreadable ? usageStore(STATE, account) : null;
}

function keep(store, entry) {
  if (!store) return;
  try {
    record(store, entry);
  } catch {
    return;
  }
}

function laneRuns(pid, lane) {
  const ps = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });
  return (ps.stdout ?? '').includes('lane.mjs') && new RegExp(`--lane ${lane}(\\s|$)`).test(ps.stdout ?? '');
}

function holdPidFile(pidFile, lane, line) {
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, 'utf8').split('\t')[0]);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && laneRuns(pid, lane)) {
      fail(`the lane ${lane} runs already (pid ${pid}) -- the board's Finish on it finishes it after its ticket, its Stop stops it now`);
    }
    rmSync(pidFile, { force: true });
  }
  try {
    writeFileSync(pidFile, line, { flag: 'wx' });
  } catch {
    fail(`the lane ${lane} was started twice at once -- this start stops`);
  }
  process.on('exit', () => {
    if (existsSync(pidFile) && readFileSync(pidFile, 'utf8').startsWith(`${process.pid}\t`)) rmSync(pidFile);
    rmSync(waitPath(lane), { force: true });
  });
}

function nextTicket(env, skipped, poolLane = null) {
  const skip = [...skipped.keys()].flatMap((id) => ['--skip', id]);
  const run = node('lanes/ticket-start.mjs', ['--next', ...(poolLane ? ['--pool', poolLane] : []), ...skip], env);
  if (run.status === LANE_LIMIT_EXIT) return { limit: (run.stdout ?? '').match(/^limit: (.+)$/m)?.[1] ?? 'the lane is at its ticket limit' };
  if (run.status !== 0) {
    const text = `${run.stdout}${run.stderr}`;
    if (fetchCollided(text)) return { collided: text, what: 'ticket-start.mjs --next refused' };
    if (!originAnswers(MAIN)) return { unreachable: true, what: 'ticket-start.mjs --next' };
    fail(`ticket-start.mjs --next refused:\n${text}`);
  }
  collisions = 0;
  const [id, title, note] = (run.stdout ?? '').trim().split('\n')[0].split('\t');
  return ID_PATTERN.test(id ?? '') ? { id, title, resuming: note === '(resume)', poolName: /^\(pool (.+)\)$/.exec(note ?? '')?.[1] ?? null } : null;
}

function claim(ticket, env, { skippable, only = null, lane = envOf('LANE', env), extra = [] }) {
  const run = node('lanes/ticket-start.mjs', [ticket.id, ...extra], env);
  const after = afterAbortedStart({ status: run.status, aborted: abortedTicket(STATE, lane, ticket.id), only });
  if (after) return { aborted: after };
  const refused = [...(run.stdout ?? '').matchAll(/^refused: (.+)$/gm)].pop()?.[1];
  if (run.status === RESERVE_EXIT) {
    const reserve = [...(run.stdout ?? '').matchAll(/^reserve: (.+)$/gm)].pop()?.[1];
    return { reserve: reserve ?? 'the measured usage is at the reserve line' };
  }
  if (run.status === FIVE_HOURS_EXIT) {
    const five = [...(run.stdout ?? '').matchAll(/^reserve: (.+)$/gm)].pop()?.[1];
    return { five: five ?? 'the five-hour usage is at the reserve line' };
  }
  if (run.status === LANE_LIMIT_EXIT) return { limit: (run.stdout ?? '').match(/^limit: (.+)$/m)?.[1] ?? 'the lane is at its ticket limit' };
  if (skippable && run.status === FIT_EXIT) {
    return { fit: [...(run.stdout ?? '').matchAll(/^fit: (.+)$/gm)].pop()?.[1] ?? 'its estimate does not fit in the rest up to the week stop' };
  }
  if (run.status !== 0 && !originAnswers(MAIN)) return { unreachable: true, what: `claiming ${ticket.id}` };
  if (skippable && run.status === TICKET_REFUSED_EXIT && refused) return { refused };
  const dir = [...(run.stdout ?? '').matchAll(/^worktree: (\S+)$/gm)].pop()?.[1];
  if (run.status !== 0 && fetchCollided(`${run.stdout}${run.stderr}`)) return { collided: `${run.stdout}${run.stderr}`, what: `claiming ${ticket.id} failed` };
  collisions = 0;
  if (run.status !== 0 || !dir) fail(`claiming ${ticket.id} failed:\n${run.stdout}${run.stderr}`);
  for (const line of (run.stdout ?? '').match(/^warning .+$/gm) ?? []) say(`${lane}: ${line}`);
  return { dir };
}

function waitText(wait, { skipped, branches }) {
  if (wait.claimed) return `${wait.id} is claimed on ${branches.get(wait.id)}`;
  if (skipped.has(wait.id)) return `${wait.id} is skipped: ${skipped.get(wait.id).reason}`;
  if (!wait.status) return `${wait.id} is not on the base branch yet`;
  if (STARTABLE_STATUSES.includes(wait.status)) return `${wait.id} is \`${wait.status}\` but not offered -- its depends, a claim on a local branch, or another lane of this machine holds it`;
  return `${wait.id} is at \`${wait.status}\``;
}

const OPEN_LINES_CAP = 12;

function poolWords(lane) {
  const names = lanePools(STATE, lane);
  if (!names.length) return 'no pool';
  const part = (name) => {
    const pool = readPool(STATE, name);
    return pool ? `${name} (${listLabel(pool)})` : `${name} (gone)`;
  };
  return `its pools ${names.map(part).join(' → ')}`;
}

function endWithoutPool(lane, skipped, env) {
  try {
    const plan = readPlan(MAIN).plan;
    const onBase = ticketsOnBase(MAIN);
    const branches = new Map((listClaims(env) ?? []).map((claim) => [claim.id, claim.branch]));
    const statusOf = (id) => onBase.get(id)?.status;
    const blockTickets = (name) => plan.blocks.find((one) => one.name === name)?.tickets ?? [];
    const walked = walkLane(STATE, lane);
    const words = walked.names.length ? `the pools ${walked.names.join(' → ')}` : 'no pool';
    const reason = listEndReason(walked.entries, { blockTickets, statusOf });
    if (reason === 'list-finished') {
      say(walked.entries.length ? `${lane}: every ticket of ${words} is at uat, done, dropped or deferred` : `${lane}: its list holds no pool`);
      return reason;
    }
    say(`${lane}: ${words} offer${walked.names.length === 1 ? 's' : ''} no ticket now:`);
    const everything = walked.entries.flatMap((one) => one.pool.items);
    const listed = [...new Set(everything.flatMap((item) => (item.ticket ? [item.ticket] : blockTickets(item.block))))].filter(
      (id) => !CLOSED_STATUSES.includes(statusOf(id) ?? ''),
    );
    for (const id of listed.slice(0, OPEN_LINES_CAP)) {
      say(`${lane}:   ${waitText({ id, status: statusOf(id) ?? null, claimed: branches.has(id) }, { skipped, branches })}`);
    }
    if (listed.length > OPEN_LINES_CAP) say(`${lane}:   and ${listed.length - OPEN_LINES_CAP} more open tickets`);
    return reason;
  } catch (error) {
    say(`${lane}: why the pools offer nothing could not be read -- ${error.message}`);
    return 'nothing-ready';
  }
}

const skippedPath = (lane) => laneFilePath(STATE, lane, 'skipped');

function skipTicket(lane, skipped, ticket, reason, { fit = false } = {}) {
  skipped.set(ticket.id, { id: ticket.id, title: ticket.title, reason, at: new Date().toISOString(), ...(fit ? { fit: true } : {}) });
  writeLaneFile(STATE, lane, 'skipped', [...skipped.values()]);
  say(`${lane}: skips ${ticket.id}: ${reason}`);
  say(
    fit
      ? `${lane}:   skipped for the fit; the next ready ticket of its feed follows`
      : `${lane}:   skipped until the lane starts again; the next ready ticket of its feed follows`,
  );
}

function sweepInboxLines(lane) {
  try {
    const lanes = machineLaneSet(listedLanes(STATE), [lane, ...liveLaneRunners(STATE).map((entry) => entry.id)]);
    const result = sweepInboxes(STATE, { files: false, lanes, statusOf: statusReader(ticketsOnBase(MAIN)) });
    for (const one of [...result.files.map(sweptFileWords), ...result.lines.map(sweptLineWords)]) say(`${lane}: ${one}`);
  } catch (error) {
    say(`${lane}: the inboxes were not swept -- ${firstLineOf(String(error?.message ?? error))}`);
  }
}

function readInbox(lane, ticketId) {
  const parts = [];
  const own = ticketId ? `ticket-${ticketId.toLowerCase()}` : null;
  for (const name of ['all.md', `${lane}.md`, ...(own && own !== lane ? [`${own}.md`] : [])]) {
    const path = join(STATE, name);
    if (existsSync(path)) parts.push(readFileSync(path, 'utf8').trim());
  }
  return parts.filter(Boolean).join('\n\n');
}

function prompt({ lane, worker, pool = null, ticket, dir }) {
  sweepInboxLines(lane);
  const inbox = readInbox(lane, ticket.id);
  const found = addressesOfWorktree(dir);
  const sandbox = found ? ` with its local instance (${describeAddresses(found.addresses)})` : '';
  return [
    pool
      ? `You are ${worker}, the lane \`${lane}\`, working ${pool}, ticket by ticket.`
      : `You are ${worker}, the lane \`${lane}\`, working the single ticket ${ticket.id}, picked out by the operator.`,
    'This session is interactive and under Remote Control: the operator can read along, at the machine or on the phone,',
    'and interrupt you. It works exactly one ticket; the lane starts the next ticket in a session of its own.',
    '',
    `Your ticket is ${ticket.id} -- "${ticket.title}". It is claimed for this lane, and its worktree is your working`,
    `directory (${dir})${sandbox}; the starting checkout is ${MAIN}. Load \`/flow:architekt\` and`,
    `follow the worker's way of ${flowFile('.claude-flow/rules/flow/5-worker/README.md')} from planning the slice to the merge (steps 14 to`,
    `20 there, ${flowFile('.claude-flow/rules/flow/5-worker/14-queue.md')} to ${flowFile('.claude-flow/rules/flow/5-worker/20-end.md')}): the specialists, the reviewer,`,
    `the gate, and the merge slot as always. When everything is committed, the checks of ${flowFile('.claude-flow/rules/flow/5-worker/11-review.md')} are green and the ticket is flipped to`,
    `\`uat\`, start \`${flowCommand('lanes/merge-slot.mjs')} take --ticket ${ticket.id} --park\` from the starting checkout, in the`,
    'background, and end your turn: it notifies you when it exits, and its exit code decides.',
    '- Exit 0: your line is first and holds the slot. Land it as always: `rebase.mjs` (it names the instance by its exit',
    `  code: \`${hook('up')}\`), the gate (\`${hook('gate')}\`), the push, the pull request, the merge, \`node`,
    `  ${flowFile('lanes/merge-slot.mjs')} release --ticket ${ticket.id}\`, \`${hook('teardown', [ticket.id])}\`, then the end command.`,
    '- Exit 11: you are parked. Your line stays in the merge queue behind another one, and the lane lands this ticket later, by',
    `  resuming this very session when your line is first. Do the steps \`take\` printed: \`${hook('down')}\` in your worktree, the`,
    '  work-log line it names, a commit of that line, then',
    `  \`${flowCommand('lanes/end.mjs')} ${ticket.id} --parked\` from the starting checkout. Land nothing, release nothing, leave`,
    '  the worktree as it is: the lane opens the next ticket in a session of its own.',
    '',
    'Nothing is asked here. A domain or architecture question, or anything else only a person can answer, supply or do, ends your',
    "work on this ticket, and so does another ticket's work that is not delivered: call no AskUserQuestion and never end your turn",
    `to wait for an answer. Such a ticket ends cleanly, as ${ANALYSE()} says ("When the ticket cannot go on"): name the reason in`,
    'the ticket, write into its work log what happened so far, build nothing further on it, and end it at needs-input or handed back',
    '(below) -- never `deferred`.',
    '',
    'A PAUSE needs nothing from you: the lane freezes your running commands and takes your instance down without asking. While it',
    'lasts every command you start is refused with `lane paused -- wait for resume` (exit 75): end your turn and wait, without',
    'ending the session. A RESUME message brings the instance back, your frozen commands carry on, and you carry on exactly where',
    'you stood.',
    '',
    'A STOP message means the operator stops your work now. Start nothing new -- no agent, no gate, no merge slot (end a background',
    `\`take\` and release your line with \`merge-slot.mjs release --ticket ${ticket.id}\`). Add one work-log line saying where you stand,`,
    `commit what you have once (a wip commit is fine; its subject names ${ticket.id}), run`,
    `\`node ${flowScript('lanes/worker.mjs')} stopped\` and end your turn. The lane closes this session; the ticket stays wip`,
    'with its worktree and claim, and a resume reopens this very session.',
    '',
    `How this session ends: its last step is always \`${flowCommand('lanes/end.mjs')} ${ticket.id}\`, run from the starting`,
    "checkout (with `--parked` when take exited 11). It checks the outcome against origin and writes the ticket's end mark; the",
    'lane then closes this pane.',
    'Never close the session yourself.',
    `- Merged: release your line (\`merge-slot.mjs release --ticket ${ticket.id}\`), run \`${hook('teardown', [ticket.id])}\` from the starting checkout, then the end command.`,
    '- Parked behind the merge queue (take exit 11): the steps above, then the end command with `--parked`. The lane closes this',
    '  pane after your report and resumes the session to land the ticket once its line is first; you are told what to do then.',
    '- Parked at needs-input: a person must answer, supply or do something -- a domain or architecture question, an access, a key, a',
    "  manual step, or another ticket's red gate you cannot fix here, that ticket named. Write it into `## Needs input` -- the question",
    '  in one sentence (an action as the question), each option with what it costs, and your recommendation --, flip the ticket to',
    "  needs-input in your worktree and commit it. The branch is not merged: only the ticket's update lands, from a branch of its own",
    `  off the base branch, as ${ANALYSE()} says ("The code kept at needs-input"). Then \`${hook('teardown', [ticket.id])}\`: while origin`,
    '  lacks your branch\'s tip it refuses and names the one push that may skip the gate (`--no-verify`, onto your own branch only,',
    '  never the base branch) -- run exactly that push, then the teardown again, then the end command. The code stays on origin.',
    `- Handed back: it needs another ticket's work that is not delivered. As early as possible, before building on it, run \`${flowCommand('lanes/end.mjs')} ${ticket.id} --waits-for <other ID> --note '<what the next taker needs>'\``,
    '  and follow what it prints (it hands the ticket back to its pool in two runs, its open status kept and the other ticket in its',
    '  depends; the work is thrown away, the note is what the next taker gets).',
    'When the end command refuses, it names what is missing: do that, and run it again.',
    'Never a second ticket, no `ticket-start.mjs` and no claim: the lane script does that.',
    `A filing of new tickets (a worktree on \`docs/tasks-*\` opened by \`${flowCommand('tickets/filing-open.mjs')} <slug>\`, filed by \`tasks-new.mjs\` there, never in the starting checkout) is landed in this`,
    `session before the end command, as ${flowFile('.claude-flow/rules/flow/2-tickets/01-filing.md')} says; the end command refuses while it is open.`,
    'Wait for background work -- the agents, the merge slot, the gate -- by ending your turn: each one notifies this',
    'session when it finishes. Call no ScheduleWakeup: the notification always comes first, and every wakeup is one more',
    'call on the whole context.',
    "At a usage limit, wait in the CLI's own dialog and carry on after the reset. The lane gives up your place in the",
    'merge queue while the limit lasts: afterwards, look at `merge-slot.mjs status` and queue again if your line is gone.',
    'After the end command your final message is the report: the ticket, the pull request, the status on the base branch, or why',
    'it cannot go on -- in English.',
    inbox ? `\nInstructions from the process lane:\n${inbox}` : '',
  ].join('\n');
}

const removeLooseTemp = (lane) => {
  if (!park.landing) removeLooseLaneTemp(MAIN, lane);
};
const SESSION_EXIT_WAIT_MS = 30e3;
const removeMergedTemp = async (lane, id, mark, pid) => {
  if (mark?.outcome !== 'merged' && mark?.outcome !== 'waits-for') return;
  if (!(await processEnded(pid, { waitMs: SESSION_EXIT_WAIT_MS }))) {
    say(`${lane}: the session process ${pid} of ${id} still runs ${SESSION_EXIT_WAIT_MS / 1e3} s after its pane closed -- its temporary folder is removed now; what it writes there later stays (a landed ticket's goes at the lane's next start)`);
  }
  const left = removeTicketTemp(MAIN, lane, id);
  if (!left.removed) say(`${lane}: the temporary folder of ${id} is not removed (${left.code}: its session was still writing there as it ended) -- ${left.path} stays; nothing waits on it`);
  try {
    removeShortTemp(MAIN, id);
  } catch (error) {
    say(`${lane}: the short temporary folder of ${id} is not removed (${error?.code ?? error}); nothing waits on it`);
  }
};
const endPath = (lane) => laneFilePath(STATE, lane, 'end');
const project = () => projectOf(MAIN);

const heldTickets = (lane) =>
  heldOf({
    session: readLaneFile(STATE, lane, 'session'),
    landing: readLaneFile(STATE, lane, 'landing'),
    landingNow: park.landing,
    reopen: readLaneFile(STATE, lane, 'reopen'),
    parked: readParked(MAIN, lane),
    alive: (record) => paneAlive(paneOf(record), record.pid),
  });

function removeLandedLeftovers(lane) {
  const landed = (id) => DELIVERED_STATUSES.includes(statusOnBase(id, { fetch: false }));
  for (const one of removeLandedTemp(MAIN, lane, { landed, held: heldTickets(lane) })) {
    say(
      one.removed
        ? `${lane}: removed ${one.path}, the temporary folder the landed ${one.ticket} left`
        : `${lane}: the temporary folder of the landed ${one.ticket} is not removed (${one.code}) -- ${one.path} stays; nothing waits on it`,
    );
  }
}

const sessionName = ({ ticket }) => `${project()} ${ticket.id}: ${ticket.title}`;

function branchOf(dir, ticket, env) {
  const current = spawnSync('git', ['-C', dir, 'branch', '--show-current'], { encoding: 'utf8' }).stdout.trim();
  return current || ((listClaims(env) ?? []).find((claim) => claim.id === ticket.id)?.branch ?? '');
}

function linkLog(info) {
  const dir = logsDirOf(MAIN, info.ticket);
  const log = join(dir, logName());
  try {
    mkdirSync(dir, { recursive: true });
    symlinkSync(info.transcript, log);
    return log;
  } catch {
    return null;
  }
}

const COPY_RETRY_MS = 2e3;

const COPY_TRIES = 3;

function copyLaneShell(part) {
  const from = flowScript('lanes/lane-shell.sh');
  for (let attempt = 1; ; attempt += 1) {
    try {
      copyFileSync(from, part);
      const copied = readFileSync(part);
      if (copied.length && copied.equals(readFileSync(from))) return;
      if (attempt >= COPY_TRIES) throw new Error(`${from} changed while it was copied, ${COPY_TRIES} times`);
    } catch (error) {
      if (attempt >= COPY_TRIES) throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, COPY_RETRY_MS);
  }
}

function shellPrefix(lane, ticket) {
  const to = join(STATE, `${lane}.${ticket}.lane-shell.sh`);
  const part = `${to}.${process.pid}`;
  try {
    copyLaneShell(part);
    chmodSync(part, 0o755);
    renameSync(part, to);
  } finally {
    rmSync(part, { force: true });
  }
  return to;
}

function openPane({ lane, dir, env, promptFile, ticket, args }) {
  const paneEnv = laneSessionEnv({ main: MAIN, lane, ticket });
  let prefix;
  let prelude;
  say(fastForwardMain(MAIN).line);
  try {
    prefix = shellPrefix(lane, ticket);
  } catch (err) {
    return { error: `the shell prefix cannot be written: ${err.message}` };
  }
  try {
    prelude = sessionPreludeEnv({ root: MAIN, state: STATE, lane, ticket, env });
  } catch (err) {
    return { error: `the shell prelude of config.project.yaml cannot be written for the session: ${err.message}` };
  }
  const opened = spawnSync(
    'tmux',
    [
      'split-window',
      '-v',
      '-t',
      process.env.TMUX_PANE,
      '-P',
      '-F',
      '#{pane_id}\t#{pane_pid}\t#{window_name}',
      '-c',
      dir,
      ...flowTmuxEnv({ LANE: lane, TICKET: ticket, SLOT_LANE: park.me, LANE_NICE: LANE_NICE, QUEUE_GIT: MAIN }),
      '-e',
      `FLOW_ROOT=${FLOW_ROOT}`,
      '-e',
      `CLAUDE_CODE_SHELL_PREFIX=${prefix}`,
      '-e',
      `PATH=${env.PATH}`,
      ...(env.CLAUDE_CONFIG_DIR ? ['-e', `CLAUDE_CONFIG_DIR=${env.CLAUDE_CONFIG_DIR}`] : []),
      ...Object.entries({ ...paneEnv, ...prelude }).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      '--',
      'sh',
      '-c',
      'exec claude "$@" "$(cat "$0")"',
      promptFile,
      ...args,
    ],
    { encoding: 'utf8' },
  );
  if (opened.status !== 0) return { error: opened.stderr };
  const [pane, pid, window] = opened.stdout.trim().split('\t');
  spawnSync('tmux', ['resize-pane', '-t', process.env.TMUX_PANE, '-y', String(RUNNER_ROWS)], { encoding: 'utf8' });
  return { pane, pid, window };
}

const reopenPath = (lane) => laneFilePath(STATE, lane, 'reopen');

function clearHoldMarks(lane) {
  for (const mark of ['pause', 'paused', 'frozen', 'stopped']) rmSync(markPath(STATE, lane, 'session', mark), { force: true });
  if (readLaneFile(STATE, lane, 'stop')?.ticket) rmSync(laneFilePath(STATE, lane, 'stop'), { force: true });
}

function dropLandingFrozen(lane) {
  const path = markPath(STATE, lane, 'landing', 'frozen');
  const frozen = readLaneFile(STATE, lane, 'landing-frozen');
  if (!frozen) return true;
  if (thawRecorded(frozen, { kill: true }).unread) {
    say(`${lane}: the process list could not be read (ps) -- the landing session's frozen record and pause marks stay`);
    return false;
  }
  rmSync(path, { force: true });
  return true;
}

function dropLandingMarks(lane) {
  if (!dropLandingFrozen(lane)) return;
  clearLandingMarks(lane);
}

function clearLandingMarks(lane) {
  for (const mark of LANDING_MARKS) rmSync(markPath(STATE, lane, 'landing', mark), { force: true });
}

function reopenOf(lane, ticket, dir) {
  const rec = readLaneFile(STATE, lane, 'reopen');
  if (!rec) return null;
  if (rec.ticket === ticket.id && rec.session && rec.dir === dir) return rec;
  say(`${lane}: the reopen record names ${rec.ticket ?? '?'} in ${rec.dir ?? '?'}, not ${ticket.id} in ${dir} -- dropped; the session opens afresh`);
  rmSync(reopenPath(lane), { force: true });
  return null;
}

function reopenPrompt({ lane, worker, ticket, dir, rec, instance }) {
  return [
    `RESUME: ${rec.note}. You are ${worker}, the lane \`${lane}\`; this is your session of ${ticket.id} -- "${ticket.title}", reopened.`,
    `Your worktree is ${dir}; ${instance}. Carry on the same work exactly where you stood -- your earlier context is here.`,
    'The lane rules of your first prompt still hold: the merge slot and the end command as before, no question to the operator, and',
    'a PAUSE or STOP message is followed as it was described there.',
  ].join('\n');
}

function sessionFlags(ticket, branch) {
  return sessionFlagsFor(MAIN, { id: ticket.id ?? ticket.ticket, branch });
}

function openSession({ lane, ticket, dir, model, text, env, reopen = null }) {
  const session = reopen?.session ?? randomUUID();
  const name = reopen?.name ?? sessionName({ ticket });
  const branch = branchOf(dir, ticket, env);
  if (!branch) fail(`${ticket.id}: the branch of ${dir} cannot be told -- check out its claim branch there`);
  const transcript = reopen?.transcript ?? findTranscript(dir, session, env);
  const promptFile = join(STATE, `${lane}.prompt`);
  writeFileSync(promptFile, `${text}\n`);
  rmSync(endPath(lane), { force: true });
  clearHoldMarks(lane);
  if (reopen) rmSync(reopenPath(lane), { force: true });
  removeLooseTemp(lane);
  const opened = openPane({
    lane,
    dir,
    env,
    promptFile,
    ticket: ticket.id,
    args: laneClaudeArgs({ name, session, resume: Boolean(reopen), model: reopen?.model ?? model, flags: sessionFlags(ticket, branch) }),
  });
  if (opened.error) fail(`the pane for ${ticket.id} cannot be opened:\n${opened.error}`);
  const { pane, pid, window } = opened;
  const info = {
    ticket: ticket.id,
    title: ticket.title,
    branch,
    dir,
    session,
    pane,
    pid: Number(pid),
    name,
    model: reopen?.model ?? model,
    transcript,
    started: new Date().toISOString(),
  };
  writeLaneFile(STATE, lane, 'session', info);
  info.log = linkLog(info);
  writeLaneFile(STATE, lane, 'session', info);
  say(
    `${lane}: ${ticket.id} ${reopen ? 'resumes (reopened)' : 'runs'} in the pane ${pane} of the tmux window ${window} as "${name}"; transcript ${info.log ?? transcript}`,
  );
  return info;
}

function liveSession(lane) {
  const running = readLaneFile(STATE, lane, 'session');
  const pane = paneOf(running);
  if (!running?.ticket || !paneAlive(pane, running.pid)) return null;
  return running;
}

function* turnRecords(transcript) {
  let lines = [];
  try {
    lines = readFileSync(transcript, 'utf8').split('\n');
  } catch {
    return;
  }
  for (let at = lines.length - 1; at >= 0; at--) {
    let entry;
    try {
      entry = JSON.parse(lines[at]);
    } catch {
      continue;
    }
    if ((entry.type === 'user' || entry.type === 'assistant') && !entry.isSidechain) yield entry;
  }
}

function turnEnded(transcript, since) {
  const last = turnRecords(transcript).next().value;
  const stop = last?.message?.stop_reason;
  return (
    last?.type === 'assistant' &&
    (stop === 'end_turn' || stop === 'stop_sequence') &&
    Date.parse(last.timestamp) >= since
  );
}

function lastWords(transcript) {
  for (const entry of turnRecords(transcript)) {
    if (entry.type !== 'assistant') continue;
    const text = (entry.message?.content ?? []).filter((block) => block.type === 'text').at(-1)?.text;
    if (text?.trim()) return text.trim().split('\n').slice(-6).join('\n');
  }
  return '';
}

async function enterLimit({ lane, ticket, hit, env }) {
  const wait = park.parks.waitMs(endTakes(ticket.id) + endParkedTakes() > 0);
  if (wait) await sleep(wait);
  park.parks.takeEnded();
  const slot = node('lanes/merge-slot.mjs', ['release', '--all'], env).stdout ?? '';
  const queue = /released:/.test(slot)
    ? ', its merge slot released'
    : /leaves the queue/.test(slot)
      ? ', its place in the merge queue given up'
      : '';
  const until = afterReset(hit.resetsAt);
  park.limitUntil = until;
  park.released.clear();
  const type = hit.type ?? 'a window';
  writeLaneFile(STATE, lane, 'wait', { pid: process.pid, until, why: `the usage limit (${type})` });
  const sits =
    hit.type === 'seven_day'
      ? "the session waits in its own dialog, and after the reset for the operator's word"
      : 'the session sits it out in its own dialog';
  say(
    `${lane}: the account is at its usage limit (${type}) until ${stamp(until / 1000)} -- ${sits}, left alone${queue}`,
  );
  return until;
}

function watchSession({ lane, ticket, info, store, env, landing = false }) {
  const recordKind = landing ? 'landing' : 'session';
  const endKind = landing ? 'landing-end' : 'end';
  const endFile = laneFilePath(STATE, lane, endKind);
  return new Promise((done) => {
    watching++;
    let meter = transcriptMeter(info.transcript);
    const state = { weighed: new Map(), until: null, unsaid: true };
    let aborted = false;
    let wake = null;
    const nap = (ms) =>
      new Promise((resume) => {
        const timer = setTimeout(resume, ms);
        wake = () => {
          clearTimeout(timer);
          resume();
        };
      });
    const onSignal = () => {
      aborted = true;
      wake?.();
    };
    const resolve = () => {
      if (existsSync(info.transcript)) return;
      const found = findTranscript(info.dir, info.session, env);
      if (found === info.transcript || !existsSync(found)) return;
      info.transcript = found;
      meter = transcriptMeter(found);
      if (info.log) rmSync(info.log, { force: true });
      info.log = linkLog(info);
      writeLaneFile(STATE, lane, recordKind, info);
    };
    const weigh = () => {
      resolve();
      meterTick({ state: STATE, meter, account: readAccount(env), session: info.session, ticket: ticket.id, weighed: state.weighed });
    };
    const limitHit = () => {
      const fresh = freshReading(readRecords(store));
      if (fresh) return limitOfReading(fresh);
      const probed = probe(PROBE_MODEL, { env });
      if (probed.reading) keep(store, probed.reading);
      return probed.limit;
    };
    const readings = async () => {
      if (!store) return;
      if (state.until) {
        if (Date.now() < state.until) return;
        rmSync(waitPath(lane), { force: true });
        state.until = null;
        say(`${lane}: the usage limit has reset`);
        return;
      }
      const hit = limitHit();
      if (hit?.resetsAt) state.until = await enterLimit({ lane, ticket, hit, env });
      else if (hit && state.unsaid) {
        state.unsaid = false;
        say(`${lane}: the account reported a usage limit without a reset time -- nothing is done about it`);
      }
    };
    const finish = (result) => {
      weigh();
      watching--;
      rmSync(laneFilePath(STATE, lane, recordKind), { force: true });
      if (!landing) rmSync(waitPath(lane), { force: true });
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      done(result);
    };
    const closeOnTurn = async (mark) => {
      const since = Date.parse(mark.at) || 0;
      const until = Date.now() + CLOSE_WAIT_MS;
      while (
        !aborted &&
        Date.now() < until &&
        paneAlive(info.pane, info.pid) &&
        !turnEnded(info.transcript, since)
      ) {
        await nap(POLL_MS);
      }
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    const ownMark = () => {
      const mark = readLaneFile(STATE, lane, endKind);
      if (!mark) return null;
      const why =
        mark.ticket !== ticket.id || mark.session !== info.session
          ? `it is ${mark.ticket}'s of session ${mark.session}, not this session's`
          : untrusted(mark, { landing, fix: Boolean(info.fix) });
      if (!why) return mark;
      say(
        `${lane}: the end mark ${mark.outcome ?? '?'} of ${mark.ticket ?? '?'} is no end of ${ticket.id} -- ${why}; removed`,
      );
      rmSync(endFile, { force: true });
      return null;
    };
    const stoppedKind = landing ? 'landing-stopped' : 'stopped';
    const stoppedFile = laneFilePath(STATE, lane, stoppedKind);
    const stopMark = () => {
      const mark = readLaneFile(STATE, lane, stoppedKind);
      if (!mark) return null;
      if (mark.ticket === ticket.id && mark.session === info.session) return mark;
      say(`${lane}: the stop acknowledgement of ${mark.ticket ?? '?'} (session ${mark.session ?? '?'}) is no stop of ${ticket.id}; removed`);
      rmSync(stoppedFile, { force: true });
      return null;
    };
    (async () => {
      let meteredAt = 0;
      for (;;) {
        if (aborted) {
          closePane(info.pane, info.pid);
          if (endTakes(ticket.id)) await sleep(2e3);
          node('lanes/merge-slot.mjs', ['release', '--ticket', ticket.id], env);
          return finish({ aborted: true });
        }
        if (!paneAlive(info.pane, info.pid)) return finish({ mark: ownMark() });
        const own = ownMark();
        if (own) {
          await closeOnTurn(own);
          if (aborted) continue;
          weigh();
          closePane(info.pane, info.pid);
          return finish({ mark: own });
        }
        const halted = stopMark();
        if (halted) {
          await closeOnTurn(halted);
          if (aborted) continue;
          weigh();
          closePane(info.pane, info.pid);
          return finish({ stopped: halted });
        }
        if (Date.now() - meteredAt >= METER_MS) {
          meteredAt = Date.now();
          weigh();
          if (!landing) await readings();
        }
        await nap(POLL_MS);
      }
    })().catch((error) => fail(`watching ${ticket.id} failed: ${error.message}`));
  });
}

function untrusted(mark, { landing = false, fix = false } = {}) {
  const status = statusOnBase(mark.ticket);
  const landed = DELIVERED_STATUSES.includes(status);
  if (mark.outcome === 'parked') {
    if (landing && !fix) return 'a landing session is never parked';
    return landed || status === 'needs-input' ? `the ticket is \`${status}\` on the base branch` : null;
  }
  if (mark.outcome === 'merged' && !landed) return `the ticket is \`${status}\` on the base branch`;
  if (mark.outcome === 'needs-input' && status !== 'needs-input') return `the ticket is \`${status}\` on the base branch`;
  if (mark.outcome === 'waits-for') {
    const depends = mark.waitsFor ? dependsOnBase(mark.ticket) : [];
    if (!STARTABLE_STATUSES.includes(status) || !depends.includes(mark.waitsFor)) {
      return `the base branch has the ticket at \`${status}\`, ${mark.waitsFor ? `without ${mark.waitsFor} in its depends` : 'and the mark names no ticket it waits for'}`;
    }
    return null;
  }
  if (!['merged', 'needs-input', 'waits-for'].includes(mark.outcome)) return 'it names no outcome end.mjs writes';
  return null;
}

function stopInstance(dir, env) {
  const slot = slotOfWorktree(gitPaths(dir));
  if (slot === null) return null;
  try {
    return runHook('down', { root: MAIN, cwd: dir, env, quiet: true });
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    return { ok: false };
  }
}

function startInstance(dir, env) {
  const slot = slotOfWorktree(gitPaths(dir));
  if (slot === null) return null;
  try {
    return runHook('up', { root: MAIN, cwd: dir, env });
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    return { ok: false };
  }
}

function instanceWords(dir) {
  if (!existsSync(dir)) return 'its worktree is gone, so there is no instance';
  const up = startInstance(dir, process.env);
  if (up === null) return 'no sandbox is registered for its worktree, so there is no instance to bring up';
  return up.ok === false
    ? `its instance could not be started -- run \`${hook('up')}\` in the worktree when you need it`
    : 'its instance is up again';
}

function writeReopen(lane, { ticket, info, dir, model, note }) {
  writeLaneFile(STATE, lane, 'reopen', {
    ticket: ticket.id,
    title: ticket.title,
    session: info.session,
    dir,
    name: info.name,
    model: info.model ?? model,
    transcript: info.transcript,
    note,
  });
}

const pausedTime = (lane) => {
  for (const mark of ['paused', 'pause']) {
    let first = '';
    try {
      first = readFileSync(join(STATE, `${lane}.${mark}`), 'utf8').split('\n')[0];
    } catch {}
    if (Date.parse(first)) return new Date(first).toTimeString().slice(0, 5);
  }
  return 'an unknown time';
};

async function standDown({ lane, ticket, dir, env }) {
  const ended = endTakes(ticket.id);
  if (ended) await sleep(END_GRACE_MS);
  const slot = node('lanes/merge-slot.mjs', ['release', '--ticket', ticket.id], env).stdout ?? '';
  const down = existsSync(dir) ? stopInstance(dir, env) : null;
  say(
    `${lane}: ${ticket.id} stood down${ended ? ', its merge-slot take ended' : ''}` +
      `${/released:|leaves the queue/.test(slot) ? ', its merge slot given up' : ''}` +
      `${down ? `, its instance ${down.ok ? 'down' : 'NOT down'}` : ''}`,
  );
}

// True when merge-slot.mjs released the line (or there was none).
const releaseLine = (ticketId) => node('lanes/merge-slot.mjs', ['release', '--ticket', ticketId], park.env).status === 0;
// A line is done with unless its release failed while origin does not answer: then it stays for a later try.
const lineDone = (ticketId) => releaseLine(ticketId) || originAnswers(MAIN);

function endParkedTakes() {
  let ended = park.parks.endAll();
  for (const entry of park.children.values()) {
    entry.ended = true;
    if (!entry.exited) {
      entry.child.kill('SIGTERM');
      ended++;
    }
  }
  park.children.clear();
  return ended;
}

function startTake(rec) {
  const log = takeLogPath(STATE, park.lane, rec.ticket);
  const logged = existsSync(log) ? statSync(log).size : 0;
  const fd = openSync(log, 'a');
  const before = park.children.get(rec.ticket);
  try {
    writeFileSync(fd, `\n--- ${new Date().toISOString()} take --ticket ${rec.ticket}\n`);
    const child = spawn(
      process.execPath,
      [flowScript('lanes/merge-slot.mjs'), 'take', '--ticket', rec.ticket],
      { cwd: rec.dir, env: park.env, stdio: ['ignore', fd, fd] },
    );
    const entry = {
      child,
      confirmed: false,
      ended: false,
      exited: false,
      fails: before?.fails ?? 0,
      retryAt: 0,
      problem: before?.problem ?? rec.problem,
    };
    park.children.set(rec.ticket, entry);
    const failed = (problem) => {
      entry.exited = true;
      if (entry.ended) return;
      entry.fails++;
      entry.retryAt = Date.now() + takeBackoff(entry.fails);
      entry.problem = problem;
      try {
        updateParked(MAIN, park.lane, rec.ticket, { problem });
      } catch {
        entry.problem = problem;
      }
    };
    child.on('error', (error) => failed(error.message));
    child.on('exit', (code) => {
      if (entry.ended) {
        entry.exited = true;
        return;
      }
      if (code !== 0) {
        const reachable = originAnswers(MAIN);
        const refusal = reachable ? takeRefusal(readFileSync(log).subarray(logged).toString(), code) : null;
        if (refusal) takeRefused(rec, entry, refusal, log, failed);
        else failed(`take exited ${code}${reachable ? '' : ', GitHub cannot be reached'} (see ${log})`);
        return;
      }
      entry.exited = true;
      entry.confirmed = true;
      entry.fails = 0;
      entry.problem = undefined;
      try {
        updateParked(MAIN, park.lane, rec.ticket, { problem: undefined, refused: undefined });
      } catch {}
      say(`${park.lane}: the merge slot is held for the parked ${rec.ticket}`);
    });
    say(`${park.lane}: queues the parked ${rec.ticket} (merge-slot take, log ${log})`);
  } finally {
    closeSync(fd);
  }
}

const NOTE_COMMIT_MS = 10 * 60e3;

const KILL_GRACE_MS = 5e3;

function parkForPerson(rec, refused, cause) {
  const { lane } = park;
  try {
    updateParked(MAIN, lane, rec.ticket, needsInputFields(refused, cause));
    endTakeOf(rec.ticket);
    releaseLine(rec.ticket);
  } catch (error) {
    say(`${lane}: the needs-input park of the parked ${rec.ticket} could not be recorded (${error.message})`);
    return;
  }
  say(`${lane}: ${cause} for the parked ${rec.ticket} -- its line is released; the lane parks it at needs-input, the refusal its question`);
}

function killGroupOf(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {}
  }
}

function startPark(rec) {
  const { lane } = park;
  const log = join(STATE, `${lane}.park-${rec.ticket}.log`);
  const fd = openSync(log, 'a');
  try {
    writeFileSync(fd, `\n--- ${new Date().toISOString()} park-at-needs-input --ticket ${rec.ticket}\n`);
    const child = spawn(process.execPath, [flowScript('lanes/park-at-needs-input.mjs'), '--ticket', rec.ticket], {
      cwd: MAIN,
      env: park.env,
      stdio: ['ignore', fd, fd],
      detached: true,
    });
    const entry = park.parks.start(rec.ticket, child);
    const ended = (code, problem) => {
      const act = park.parks.exited(rec.ticket, entry, code, { reachable: code === 0 || originAnswers(MAIN) });
      if (!act) return;
      if (act === 'drop') return dropParkedNow();
      try {
        updateParked(MAIN, lane, rec.ticket, act === 'hold' ? { problem, held: PARK_FAILED_HOLD } : { problem });
      } catch {}
      if (act === 'hold') {
        releaseLine(rec.ticket);
        return say(`${lane}: parking ${rec.ticket} at needs-input failed ${entry.fails} times (${problem}) -- it is held (${PARK_FAILED_HOLD}) for a person, its line released; the lane's next start runs it again`);
      }
      say(`${lane}: parking ${rec.ticket} at needs-input stopped (${problem}) -- it runs again after a backoff`);
    };
    child.on('error', (error) => ended(1, error.message));
    child.on('exit', (code) => ended(code ?? 1, `park-at-needs-input exited ${code} (see ${log})`));
    const dropParkedNow = () => {
      try {
        dropParked(MAIN, lane, rec.ticket);
      } catch (error) {
        return say(`${lane}: ${rec.ticket} is at needs-input, but its parked record could not be dropped (${error.message})`);
      }
      say(`${lane}: ${rec.ticket} is at needs-input on the base branch, the refusal its question, its code kept on its branch -- its record is dropped`);
    };
    say(`${lane}: parks ${rec.ticket} at needs-input (park-at-needs-input.mjs, log ${log})`);
  } finally {
    closeSync(fd);
  }
}

function takeRefused(rec, entry, text, log, failed) {
  const { lane } = park;
  let refused;
  let cause;
  try {
    const prior = readParked(MAIN, lane).find((one) => one.ticket === rec.ticket)?.refused;
    ({ refused, cause } = refusedRecord(prior, text));
    updateParked(MAIN, lane, rec.ticket, refusalFields(refused));
  } catch (error) {
    say(`${lane}: the refusal of the take of the parked ${rec.ticket} could not be recorded (${error.message}) -- the take is retried after its backoff`);
    failed(`take refused: ${firstLineOf(text)} (see ${log})`);
    return;
  }
  entry.exited = true;
  entry.refused = true;
  entry.retryAt = Infinity;
  entry.problem = undefined;
  say(`${lane}: the merge-slot take of the parked ${rec.ticket} was refused: ${refused.line} (log ${log}); it is not retried`);
  if (cause) return parkForPerson(rec, refused, cause);
  noteRefusal(rec, refused);
  say(`${lane}: the lane wakes the session of the parked ${rec.ticket} to fix the branch`);
}

function restoreFile(rec, file) {
  const checkout = spawnSync('git', ['-C', rec.dir, 'checkout', '--', file], { env: park.env, timeout: 60e3 });
  const same = spawnSync('git', ['-C', rec.dir, 'diff', '--quiet', 'HEAD', '--', file], { env: park.env, timeout: 60e3 });
  return checkout.status === 0 && same.status === 0;
}

function noteRefusal(rec, refused) {
  const file = join(rec.dir, ticketPathOf(rec.ticket));
  const lane = park.lane;
  const finish = (why) => {
    if (why && !restoreFile(rec, file)) {
      say(`${lane}: the work-log line of the refused ${rec.ticket} is not committed (${why}) and the file could not be restored -- it is left as it is`);
      parkForPerson(rec, refused, COMMIT_UNFINISHED);
    } else if (why) say(`${lane}: the work-log line of the refused ${rec.ticket} is not committed (${why}); the file is restored`);
    park.noting.delete(rec.ticket);
  };
  try {
    if (!existsSync(file)) return;
    const next = appendWorkLogLine(readFileSync(file, 'utf8'), refusedLogLine({ line: localText(refused.line, MAIN) }));
    if (next === null) return say(`${lane}: ${file} has no "## Work log" -- the refusal of ${rec.ticket} is not noted there`);
    park.noting.add(rec.ticket);
    writeFileSync(file, next);
    const commit = spawn('git', ['-C', rec.dir, 'commit', '-q', '-m', `docs(tasks): the lane notes the refused merge-slot take (${rec.ticket})`, '--', file], {
      env: park.env,
      stdio: 'ignore',
      detached: true,
    });
    let why = null;
    const killGroup = (signal) => {
      try {
        process.kill(-commit.pid, signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      why = 'git commit ran over 10 minutes and was killed';
      killGroup('SIGTERM');
      timer.hardKill = setTimeout(() => killGroup('SIGKILL'), KILL_GRACE_MS);
    }, NOTE_COMMIT_MS);
    commit.on('error', (error) => {
      why = error.message;
    });
    commit.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(timer.hardKill);
      finish(why ?? (code === 0 ? null : `git commit exited ${code}`));
    });
  } catch (error) {
    park.noting.delete(rec.ticket);
    say(`${lane}: the refusal of ${rec.ticket} could not be noted in its work log (${error.message})`);
  }
}

function lockedWorktree(dir, ticket) {
  const { locked, error } = gitLocked(dir, { env: park.env });
  if (error && !park.lockSaid.has(ticket)) {
    park.lockSaid.add(ticket);
    say(`${park.lane}: whether the worktree of the parked ${ticket} holds an index.lock cannot be read (${error}) -- its wake goes ahead`);
  }
  return locked;
}

function fixPrompt({ lane, rec }) {
  return [
    `Your ticket ${rec.ticket} -- "${rec.title}" -- is parked in the merge queue, and the lane's own \`merge-slot.mjs take --ticket ${rec.ticket}\``,
    `in your worktree was refused. You are the lane \`${lane}\`'s session for ${rec.ticket}, resumed; your worktree is your working directory`,
    `(${rec.dir}), the starting checkout is ${MAIN}. The refusal, as the take wrote it:`,
    '',
    ...String(rec.refused.text).split('\n').map((line) => `    ${line}`),
    '',
    `Fix the branch so that the take passes: the refusal names what is missing. Bringing the branch onto ${baseRef(MAIN)} is`,
    `\`git -c merge.flow-generated.driver=true -c merge.conflictStyle=diff3 -c merge.directoryRenames=true rebase ${baseRef(MAIN)}\``,
    `(the fix wake, ${flowFile('.claude-flow/rules/flow/5-worker/15-park.md')}; the rebase outside the slot, ${flowFile('.claude-flow/rules/flow/5-worker/16-slot-and-gate.md')}). Run the targeted suites of what you changed, not the full gate; bring the instance up`,
    `only if a check needs it, and down again (\`${hook('down')}\`). Commit, then run \`${flowCommand('lanes/end.mjs')} ${rec.ticket} --parked\` from the starting checkout.`,
    'Run no take, no push, no merge and no release for the fix: the lane queues the ticket again once you have ended.',
    '',
    'If you cannot fix it -- a domain or architecture question, anything only a person can answer, supply or do -- the ticket',
    `parks at needs-input as ${ANALYSE()} says ("When the ticket cannot go on"): the flip committed on your branch, and only its`,
    'update, with `## Needs input` and the work log, landed from a branch of its own off the base branch, as "The code kept at',
    `needs-input" there says: the one take, push, merge and release you run. Then \`${hook('teardown', [rec.ticket])}\`, which names`,
    'the one push that may skip the gate (`--no-verify`, onto your own branch only) while origin lacks your code: run exactly that,',
    'the teardown again, then the end command.',
    'Never close the session yourself; your final message after the end command is the report -- in English.',
  ].join('\n');
}

function landingPrompt({ lane, rec, ready = null }) {
  const opening = [
    `Your ticket ${rec.ticket} -- "${rec.title}" -- was parked in the merge queue and has its turn: its line is first and`,
    `holds the slot (the lane's own \`merge-slot.mjs take --ticket ${rec.ticket}\` holds it). You are the lane \`${lane}\`'s`,
    `session for ${rec.ticket}, resumed; your worktree is your working directory (${rec.dir}), the starting checkout is ${MAIN}.`,
    '',
  ];
  const conflict = [
    `When \`rebase.mjs\` stops on a conflict in a hand-written file, follow the path it prints and do not resolve it by hand inside the slot:`,
    `\`git rebase --abort\`, \`release --ticket ${rec.ticket}\`, rebase outside the slot, then \`take --ticket ${rec.ticket}\``,
    `again in the background, at the end of the queue. A conflict in a hand-written file always leaves the slot (${flowFile('.claude-flow/rules/flow/5-worker/16-slot-and-gate.md')}).`,
  ];
  const steps = ready
    ? [
        ...readyLines(ready, { hook, base: baseRef(MAIN), rebase: flowCommand('gate/rebase.mjs') }),
        `After the gate: the release (\`${flowCommand('lanes/merge-slot.mjs')} release --ticket ${rec.ticket}\`), \`${hook('teardown', [rec.ticket])}\``,
        `from the starting checkout, then \`${flowCommand('lanes/end.mjs')} ${rec.ticket}\`. Start no second \`take\`: the slot is held. If`,
        `\`merge-slot.mjs status\` shows your line gone (a usage limit gives it up), run \`take --ticket ${rec.ticket}\` in the background and wait.`,
        ...(ready.ok || ready.failed.name === 'rebase' ? conflict : []),
      ]
    : [
        `Go on with the landing of ${flowFile('.claude-flow/rules/flow/5-worker/16-slot-and-gate.md')} from \`rebase.mjs\`, exactly as after a take that exited 0:`,
        `\`rebase.mjs\` (bring the instance up as its exit code says: \`${hook('up')}\`), the gate (\`${hook('gate')}\`), the push, the`,
        `pull request, the merge, \`${flowCommand('lanes/merge-slot.mjs')} release --ticket ${rec.ticket}\`, \`${hook('teardown', [rec.ticket])}\``,
        `from the starting checkout, then \`${flowCommand('lanes/end.mjs')} ${rec.ticket}\`. Start no second \`take\`: the slot is held. If`,
        `\`merge-slot.mjs status\` shows your line gone (a usage limit gives it up), run \`take --ticket ${rec.ticket}\` in the background and wait.`,
        ...conflict,
      ];
  return [
    ...opening,
    ...steps,
    '',
    'Never end with `--parked`. If you cannot land it -- a domain or architecture question, a red gate of another ticket you cannot',
    `fix here, anything only a person can answer, supply or do -- it goes into \`## Needs input\` (ticket parked at needs-input, its`,
    'code kept on its own branch, only its update landed, then the push the teardown names, the teardown and the end command),',
    `as ${ANALYSE()} says ("The code kept at needs-input").`,
    'Never close the session yourself; your final message after the end command is the report -- in English.',
  ].join('\n');
}

function openLanding(rec, fix = false, ready = null) {
  const { lane, env } = park;
  const promptFile = join(STATE, `${lane}.landing-prompt`);
  writeFileSync(promptFile, `${(fix ? fixPrompt : landingPrompt)({ lane, rec, ready })}\n`);
  if (fix) {
    try {
      updateParked(MAIN, lane, rec.ticket, { refused: { ...rec.refused, wakes: (rec.refused.wakes ?? 0) + 1 } });
    } catch (error) {
      return { error: `the wake could not be counted (${error.message}) -- no pane is opened`, bookkeeping: true };
    }
  }
  rmSync(landingEndPath(STATE, lane), { force: true });
  clearLandingMarks(lane);
  const name = rec.name ?? `${project()} ${rec.ticket}: ${rec.title}`;
  const opened = openPane({
    lane,
    dir: rec.dir,
    env,
    promptFile,
    ticket: rec.ticket,
    args: laneClaudeArgs({ name, session: rec.session, resume: true, model: rec.model ?? park.model, flags: sessionFlags({ id: rec.ticket }, rec.branch) }),
  });
  if (opened.error) {
    if (fix) {
      try {
        updateParked(MAIN, lane, rec.ticket, { refused: { ...rec.refused, wakes: rec.refused.wakes ?? 0 } });
      } catch {}
    }
    return { error: opened.error };
  }
  const info = {
    ticket: rec.ticket,
    title: rec.title,
    branch: rec.branch,
    dir: rec.dir,
    session: rec.session,
    pane: opened.pane,
    pid: Number(opened.pid),
    name,
    transcript: rec.transcript ?? findTranscript(rec.dir, rec.session, env),
    started: new Date().toISOString(),
    landing: true,
    ...(fix ? { fix: true } : {}),
  };
  writeLaneFile(STATE, lane, 'landing', info);
  say(`${lane}: ${rec.ticket} resumes in the pane ${opened.pane} of the tmux window ${opened.window} as "${name}" ${fix ? 'to fix the branch its refused take names' : 'to land'}`);
  return info;
}

async function runLanding(rec, adopted) {
  const { lane, env } = park;
  const fixing = rec.refused?.state === 'fixing';
  let ready = null;
  if (!adopted && !fixing) {
    ready = await readyLanding({
      dir: rec.dir,
      lane,
      ticket: rec.ticket,
      env,
      root: MAIN,
      stateDir: STATE,
      say,
      halted: () =>
        abortRequested ||
        ['stop', 'landing-stop', 'landing-stopped'].some((kind) => existsSync(laneFilePath(STATE, lane, kind))) ||
        !readParked(MAIN, lane).some((one) => one.ticket === rec.ticket),
      paused: () => lanePaused(lane),
      pending: () => readParked(MAIN, lane).find((one) => one.ticket === rec.ticket)?.renew ?? null,
      remember: (verdict) => updateParked(MAIN, lane, rec.ticket, { renew: verdict ?? undefined }),
    });
    if (ready.stopped) {
      park.children.delete(rec.ticket);
      releaseLine(rec.ticket);
      if (abortRequested) return;
      if (existsSync(rec.dir)) stopInstance(rec.dir, env);
      for (const name of ['stop', 'stopped']) rmSync(markPath(STATE, lane, 'landing', name), { force: true });
      if (readParked(MAIN, lane).some((one) => one.ticket === rec.ticket)) park.stopAfter ??= 'stop';
      if (readParked(MAIN, lane).some((one) => one.ticket === rec.ticket)) {
        say(`${lane}: a stop came while the landing of the parked ${rec.ticket} was readied -- its line is released, its record stays; the next start queues it again`);
      } else {
        say(`${lane}: the parked record of ${rec.ticket} vanished while its landing was readied (it was dropped or landed elsewhere) -- its line is released and the readying ended`);
      }
      return;
    }
  }
  const info = adopted ?? openLanding(rec, fixing, ready);
  let outcome;
  if (info.bookkeeping) {
    say(`${lane}: the wake of the parked ${rec.ticket} waits -- ${info.error}; the next tick tries again`);
    return;
  }
  if (info.error) {
    say(`${lane}: the session of the parked ${rec.ticket} could not be resumed: ${String(info.error).trim()}`);
    outcome = { mark: null };
  } else {
    outcome = await watchSession({ lane, ticket: { id: rec.ticket, title: rec.title }, info, store: null, env, landing: true });
    if (!paneAlive(info.pane, info.pid)) await removeMergedTemp(lane, rec.ticket, outcome.mark, info.pid);
  }
  park.children.delete(rec.ticket);
  if (outcome.aborted) return;
  const { mark, stopped } = outcome;
  if (!mark && !stopped && ['pause', 'paused'].some((name) => existsSync(markPath(STATE, lane, 'landing', name)))) {
    releaseLine(rec.ticket);
    dropLandingFrozen(lane);
    say(`${lane}: the landing session of the parked ${rec.ticket} ended while paused -- its line is released; it stays out of the queue until the resume`);
    return;
  }
  if (stopped) {
    releaseLine(rec.ticket);
    if (existsSync(rec.dir)) stopInstance(rec.dir, env);
    for (const name of ['stop', 'stopped']) rmSync(markPath(STATE, lane, 'landing', name), { force: true });
    park.stopAfter ??= 'stop';
    say(
      `${lane}: the landing session of the parked ${rec.ticket} stopped after commit ${stopped.head?.slice(0, 9) ?? '?'} -- its line is released, ` +
        'its record stays; the next start queues it again',
    );
    return;
  }
  if (mark && (mark.outcome === 'merged' || mark.outcome === 'needs-input')) {
    dropParked(MAIN, lane, rec.ticket);
    const detail = mark.pr ? `, pull request #${mark.pr}` : '';
    say(`${lane}: the parked ${rec.ticket} ended: ${mark.outcome}${detail}, on the base branch: ${statusOnBase(rec.ticket)}`);
    return;
  }
  if (info.fix && mark?.outcome === 'parked') {
    if (existsSync(rec.dir)) stopInstance(rec.dir, env);
    const now = readParked(MAIN, lane).find((one) => one.ticket === rec.ticket);
    updateParked(MAIN, lane, rec.ticket, { refused: { ...(now?.refused ?? rec.refused), state: 'fixed' } });
    say(`${lane}: the session of the parked ${rec.ticket} fixed its branch and ended parked -- the take is queued again`);
    return;
  }
  releaseLine(rec.ticket);
  if (existsSync(rec.dir)) stopInstance(rec.dir, env);
  updateParked(MAIN, lane, rec.ticket, { held: 'no-mark' });
  park.stopAfter ??= 'no-mark';
  noMark ??= noMarkWords(rec.ticket, { landing: true });
  say(
    `${lane}: the landing session of the parked ${rec.ticket} ended without its end mark -- its line is released and it is held; ` +
      'the lane stops after its current ticket, and the next start queues it again',
  );
}

const endMark = (session) => readLaneFile(STATE, park.lane, 'end')?.ticket === session.ticket;

function restableSession() {
  const session = liveSession(park.lane);
  return session && !endMark(session) ? session : null;
}

const pausedByHand = (lane) => ['pause', 'paused'].some((mark) => existsSync(join(STATE, `${lane}.${mark}`)));

function restDeps() {
  const lane = park.lane;
  return {
    listing: psListing,
    freeze: (pid, listing) => freezeSession(pid, { listing }),
    stopInstance: (dir) => stopInstance(dir, park.env),
    startInstance: (dir) => startInstance(dir, park.env),
    thaw: (frozen, options) => thawRecorded(frozen, options),
    tell: tellSession,
    say,
    session: restableSession,
    handover: () => lanePaused(lane),
    handOver: (rest) => {
      const at = `${rest.at}\n${rest.ticket}\n`;
      writeFileSync(join(STATE, `${lane}.pause`), at);
      writeFileSync(join(STATE, `${lane}.paused`), at);
      // A rest still waiting froze nothing: no record, which a resume reads as nothing frozen and no take ended.
      if (rest.frozen) writeLaneFile(STATE, lane, 'frozen', { ...rest.frozen, takeEnded: false });
    },
  };
}

function restForLanding() {
  const lane = park.lane;
  const kept = readRest(STATE, lane);
  const session = restableSession();
  const rests = session && (kept || !pausedByHand(lane)) ? session : null;
  return stepRest({ lane, state: STATE, session: rests, deps: restDeps() }).phase;
}

function liftRestNow() {
  return liftRest({ lane: park.lane, state: STATE, deps: restDeps() });
}

function startLanding(rec, adopted = null) {
  const done = runLanding(rec, adopted)
    .catch((error) => say(`${park.lane}: landing the parked ${rec.ticket} failed: ${error.message}`))
    .then(() => liftRestNow())
    .catch((error) => say(`${park.lane}: bringing the resting session back failed: ${error.message}`))
    .finally(() => {
      park.landing = null;
    });
  park.landing = { ticket: rec.ticket, done };
}

const lanePaused = (lane) =>
  ['pause', 'paused', 'landing-pause', 'landing-paused'].some((mark) => existsSync(join(STATE, `${lane}.${mark}`)));

async function control() {
  const lane = park.lane;
  retryResume({ lane, state: STATE, deps: { session: restableSession, held: () => ['pause', 'paused'].some((mark) => existsSync(join(STATE, `${lane}.${mark}`))) || isResting(STATE, lane), tell: tellSession, say } });
  const records = readParked(MAIN, lane);
  const alive = new Set(records.map((rec) => rec.ticket));
  for (const [ticket, entry] of [...park.children]) {
    if (alive.has(ticket)) continue;
    entry.ended = true;
    if (!entry.exited) entry.child.kill('SIGTERM');
    park.children.delete(ticket);
  }
  for (const ticket of park.parks.tickets()) if (!alive.has(ticket)) park.parks.end(ticket);
  const finishing = finishRequested(lane);
  const why = parkedRelease({
    paused: lanePaused(lane),
    limited: Date.now() < park.limitUntil,
    stopping: existsSync(laneFilePath(STATE, lane, 'stop')),
    finishing,
    stopAfter: park.stopAfter,
  });
  const retryRest = () => {
    if (landingDecision({ landing: Boolean(park.landing), ready: false, resting: isResting(STATE, lane) }) === 'lift') liftRestNow();
  };
  if (why) {
    retryRest();
    const waiting = records.filter((rec) => rec.ticket !== park.landing?.ticket && !park.released.has(rec.ticket));
    if (waiting.length || park.children.size || park.parks.size || park.parks.ended.size) {
      const endedNow = endParkedTakes() > 0;
      const wait = park.parks.waitMs(endedNow);
      if (wait) await sleep(wait);
      const settled = new Set(park.parks.settle());
      const left = waiting.filter((rec) => settled.has(rec.ticket) || (!park.parks.ended.has(rec.ticket) && lineDone(rec.ticket)));
      for (const rec of left) park.released.add(rec.ticket);
      if (left.length) {
        say(`${lane}: ${why} -- the parked ${left.map((rec) => rec.ticket).join(', ')} leave the merge queue; the records stay`);
      }
    }
    return;
  }
  park.parks.settle();
  if (park.parks.ended.size) return;
  park.released.clear();
  roundFetched = false;
  retryLifts(records);
  if (park.landing && !landingMarked()) {
    endOtherTakes(park.landing.ticket);
    return;
  }
  for (const rec of records) {
    if (rec.ticket === park.landing?.ticket) continue;
    if (rec.held) {
      judgeStackedHold(rec, records);
      continue;
    }
    if (parksAtNeedsInput(rec)) continue;
    if (!existsSync(rec.dir)) {
      holdWorktreeGone(rec);
      continue;
    }
    const stacked = stackedState(rec, records);
    if (stacked.held) {
      const fields = stackedHoldFields(stacked.held, stacked.base);
      updateParked(MAIN, lane, rec.ticket, fields);
      endTakeOf(rec.ticket);
      releaseLine(rec.ticket);
      say(`${lane}: the parked ${rec.ticket} is held -- ${stacked.held}; its line is released`);
      postHold({ ...rec, ...fields });
      continue;
    }
    const entry = park.children.get(rec.ticket);
    if (entry?.confirmed && stacked.behind) {
      releaseLine(rec.ticket);
      park.children.set(rec.ticket, {
        child: null,
        confirmed: false,
        ended: false,
        exited: true,
        fails: 0,
        retryAt: Date.now() + takeBackoff(1),
      });
      say(`${lane}: the parked ${rec.ticket} is stacked on a ticket that has not landed -- its line is released and queues again behind`);
    }
  }
  if (abortRequested) {
    retryRest();
    return;
  }
  const fresh = readParked(MAIN, lane);
  const ready = park.landing
    ? null
    : readyRecord(fresh, {
        confirmed: (rec) => Boolean(park.children.get(rec.ticket)?.confirmed),
        waking: (rec) => mayWake(rec, { noting: park.noting, exists: existsSync, locked: (dir) => lockedWorktree(dir, rec.ticket) }),
      });
  const lifting = readRest(STATE, lane)?.lifting === true;
  const decision = landingDecision({ landing: Boolean(park.landing), ready: Boolean(ready) && !lifting, resting: isResting(STATE, lane) });
  if (decision === 'lift') liftRestNow();
  if (decision === 'rest-then-land') {
    if (restForLanding() === 'waiting') return;
    startLanding(ready);
    endOtherTakes(ready.ticket);
    return;
  }
  if (!mayQueueNext({ landing: Boolean(park.landing), resting: isResting(STATE, lane) })) return;
  let queued = null;
  const inQueue = (rec) => {
    if (queued === null) {
      try {
        queued = fetchQueue(MAIN, { strict: false }).entries;
      } catch {
        queued = [];
      }
    }
    return queued.some((line) => line.lane === park.me && line.ticket === rec.ticket);
  };
  const next = takeCandidate(inReturnOrder(fresh), {
    landing: park.landing?.ticket,
    entryOf: (ticket) => park.children.get(ticket),
    inQueue,
    now: Date.now(),
  });
  if (next) startTake(next);
  const parkNext = parkCandidate(inReturnOrder(fresh), { landing: park.landing?.ticket, entryOf: (ticket) => park.parks.get(ticket), now: Date.now() });
  if (parkNext) startPark(parkNext);
}

const postFailed = new Set();
const liftFailed = new Set();
let roundFetched = false;

function postHold(rec, hold = holdOf(rec), lane = park.lane) {
  const what = hold ? 'hold' : 'lift';
  try {
    writeClaimHold(MAIN, rec.ticket, hold, `coordination: ${rec.ticket} ${hold ? `is held by ${lane}` : 'is no longer held'}`);
    if (hold) updateParked(MAIN, lane, rec.ticket, { heldPosted: true });
    postFailed.delete(`${rec.ticket}:${what}`);
    if (!hold) liftFailed.delete(rec.ticket);
    return true;
  } catch (error) {
    if (!hold) liftFailed.add(rec.ticket);
    if (postFailed.has(`${rec.ticket}:${what}`)) return false;
    postFailed.add(`${rec.ticket}:${what}`);
    say(`${lane}: the ${what} of the parked ${rec.ticket} is not on the coordination branch yet -- ${firstLineOf(error?.message ?? error)}`);
    return false;
  }
}

function retryLifts(records) {
  for (const ticket of [...liftFailed]) {
    const rec = records.find((one) => one.ticket === ticket);
    if (rec && isStackedHold(rec)) {
      liftFailed.delete(ticket);
      continue;
    }
    postHold({ ticket }, null);
  }
}

function holdWorktreeGone(rec) {
  const lane = park.lane;
  updateParked(MAIN, lane, rec.ticket, { ...clearedHoldFields(), held: 'worktree-gone' });
  endTakeOf(rec.ticket);
  releaseLine(rec.ticket);
  say(`${lane}: the worktree of the parked ${rec.ticket} is gone (${rec.dir}) -- it is held, not landed, and its line is released`);
}

function judgeStackedHold(rec, records) {
  const lane = park.lane;
  if (!isStackedHold(rec)) return;
  if (!existsSync(rec.dir)) {
    holdWorktreeGone(rec);
    postHold(rec, null);
    return;
  }
  const state = stackedState(rec, records);
  const lift = stackedLift(rec, state);
  if (!lift) {
    if (!rec.heldPosted) postHold(rec);
    return;
  }
  updateParked(MAIN, lane, rec.ticket, lift.fields);
  const why = state.delivered ? 'is delivered' : state.behind ? 'is parked here and not held' : 'no longer holds it back (it is not stacked on it any more)';
  say(`${lane}: the parked ${rec.ticket} was held (${lift.reason}) -- its base ${lift.base} ${why}, it queues again`);
  postHold(rec, null);
}

function inReturnOrder(records) {
  if (Date.now() - ranked.at > RANKS_FOR_MS) {
    try {
      const { plan } = readPlan(MAIN, { cached: true });
      ranked = { at: Date.now(), rankOf: returnRanks({ blocks: plan.blocks, tickets: ticketsOnBase(MAIN), closed: CLOSED_STATUSES }) };
    } catch {
      ranked = { at: Date.now(), rankOf: () => 2 };
    }
  }
  return returnOrder(records, ranked.rankOf);
}

function endOtherTakes(keep) {
  for (const [ticket, entry] of [...park.children]) {
    if (ticket === keep) continue;
    entry.ended = true;
    if (!entry.exited) entry.child.kill('SIGTERM');
    park.children.delete(ticket);
  }
}

function endTakeOf(ticket) {
  const entry = park.children.get(ticket);
  if (!entry) return;
  entry.ended = true;
  if (!entry.exited) entry.child?.kill('SIGTERM');
  park.children.delete(ticket);
}

function landingMarked() {
  const mark = readLaneFile(STATE, park.lane, 'landing-end');
  return mark?.ticket === park.landing?.ticket && ['merged', 'needs-input'].includes(mark?.outcome);
}

function stackedState(rec, records) {
  const base = stackedOnOf(readMarker(rec.dir))?.ticket;
  if (!base) return {};
  const parked = records.find((one) => one.ticket === base);
  if (parked && !parked.held) return { behind: true, base };
  const status = statusOnBase(base, { fetch: !roundFetched });
  roundFetched = true;
  if (DELIVERED_STATUSES.includes(status)) return { delivered: true, base };
  return {
    base,
    held: `it is stacked on ${base}, which is \`${status}\` on the base branch${parked ? ` and held here (${parked.held})` : ''} and will not land before it`,
  };
}

async function tick() {
  if (park.busy || abortRequested || !park.lane) return;
  park.busy = true;
  try {
    await control();
  } catch (error) {
    say(`${park.lane}: the parked tickets could not be looked after: ${error.message}`);
  } finally {
    park.busy = false;
  }
}

function reviveParked(lane, { restarted = false } = {}) {
  const records = readParked(MAIN, lane);
  for (const rec of records) {
    const status = statusOnBase(rec.ticket);
    if (startDrops(rec, { status, exists: existsSync(rec.dir) })) {
      dropParked(MAIN, lane, rec.ticket);
      say(`${lane}: the parked ${rec.ticket} is ${existsSync(rec.dir) ? `\`${status}\` on the base branch` : 'without its worktree'} -- its record is dropped`);
      continue;
    }
    if (rec.held === ABORTING) {
      say(`${lane}: the parked ${rec.ticket} is held (${ABORTING}) -- its abort did not finish -- abort it again`);
      continue;
    }
    if (rec.held && (!restarted || RETIRED_HOLDS.includes(rec.held))) {
      updateParked(MAIN, lane, rec.ticket, clearedHoldFields());
      if (rec.heldKind === 'stacked') postHold(rec, null, lane);
      say(`${lane}: the parked ${rec.ticket} was held (${rec.held}) -- it queues again`);
    }
  }
  const left = readParked(MAIN, lane);
  if (left.length) say(`${lane}: parked tickets: ${left.map((rec) => rec.ticket).join(', ')} -- queued oldest first, resumed when their line is first`);
  const resumed = readLaneFile(STATE, lane, 'landing');
  const adopt = Boolean(resumed?.ticket && paneAlive(resumed.pane, resumed.pid) && left.some((rec) => rec.ticket === resumed.ticket));
  const landingMark = readLaneFile(STATE, lane, 'landing-end');
  if (!(adopt && landingMark?.ticket === resumed.ticket && landingMark?.session === resumed.session)) {
    rmSync(landingEndPath(STATE, lane), { force: true });
  }
  if (adopt) {
    say(`${lane}: the landing session of ${resumed.ticket} still runs in the pane ${resumed.pane} -- the lane watches it again`);
    startLanding(left.find((rec) => rec.ticket === resumed.ticket), resumed);
  } else {
    rmSync(landingPath(STATE, lane), { force: true });
    dropLandingMarks(lane);
    if (isResting(STATE, lane)) {
      say(`${lane}: a rest mark stands without a landing -- the rested session carries on`);
      liftRestNow();
    }
  }
}

async function waitForParked(lane, { finishing = false } = {}) {
  try {
    return await waitingForParked(lane, finishing);
  } finally {
    dropWaitMark(STATE, lane);
  }
}

async function waitingForParked(lane, finishing) {
  let waited = false;
  let named = '';
  for (;;) {
    if (abortRequested) {
      endReason = 'aborted';
      return 'end';
    }
    if (finishing && !finishRequested(lane)) {
      say(`${lane}: the finish is taken back -- the lane looks for more work again`);
      return 'again';
    }
    const open = readParked(MAIN, lane).filter((rec) => !rec.held);
    const next = parkedWait({ open: open.length > 0, landing: Boolean(park.landing), stopAfter: park.stopAfter, finishing: finishRequested(lane) });
    if (next === 'done') return waited ? 'again' : 'none';
    if (next === 'end') {
      if (park.landing) await park.landing.done;
      endReason = park.stopAfter;
      return 'end';
    }
    if (!park.landing && stopIdle(lane)) {
      say(`${lane}: stop mark found while waiting for its parked tickets -- the lane stops`);
      endReason = 'stop';
      return 'end';
    }
    const tickets = [...new Set([...(park.landing ? [park.landing.ticket] : []), ...open.map((rec) => rec.ticket)])];
    if (tickets.join(',') !== named) {
      const { written } = laneWaits(lane, tickets, { state: STATE });
      if (!waited) {
        say(
          `${lane}: waits for the parked ${tickets.join(', ')} before it looks for more work -- ` +
            (written
              ? `it no longer counts against the lane limits`
              : 'its wait mark could not be written, so it still counts against the lane limits'),
        );
      }
      if (written) named = tickets.join(',');
    }
    waited = true;
    await sleep(PARKED_POLL_MS);
  }
}

const LIMIT_REFRESH_MS = 30e3;

function heldNow(env, { once = false } = {}) {
  const run = node('lanes/ticket-start.mjs', ['--held', ...(once ? ['--fetch-once'] : [])], env);
  if (run.status !== 0) return null;
  try {
    const read = JSON.parse((run.stdout ?? '').trim().split('\n').pop());
    return Array.isArray(read?.held) && Number.isInteger(read?.limit?.limit) ? read : null;
  } catch {
    return null;
  }
}

const holdsLine = (lane, read) =>
  `${lane}: holds ${read.held.length} of ${read.limit.limit} tickets (${limitSource(read.limit)}): ${heldWords(read.held)} -- claims nothing until one has landed`;

async function waitAtLimit(lane, env, first) {
  let read = first;
  let readAt = Date.now();
  const refresh = () => {
    if (read && Date.now() - readAt < LIMIT_REFRESH_MS) return;
    read = heldNow(env, { once: true }) ?? read;
    readAt = Date.now();
  };
  refresh();
  return waitHolding(lane, {
    until: () => {
      refresh();
      return Boolean(read) && read.held.length < read.limit.limit;
    },
    line: () => (read ? holdsLine(lane, read) : `${lane}: waits -- the tickets it holds could not be read (ticket-start.mjs --held)`),
    tickets: () => (read ? read.held.map((one) => one.id) : []),
  });
}

function waitForLandingEnd(lane) {
  return waitHolding(lane, {
    until: () => mayQueueNext({ landing: Boolean(park.landing), resting: isResting(STATE, lane) }),
    line: () =>
      park.landing
        ? `${lane}: the landing of ${park.landing.ticket} runs -- no session of the lane opens beside it`
        : `${lane}: the rest of ${readRest(STATE, lane)?.ticket ?? 'its session'} is not lifted yet -- no claim and no session until it is`,
    tickets: () => (park.landing ? [park.landing.ticket] : []),
  });
}

async function waitHolding(lane, { until, line, tickets }) {
  let named = '';
  let waited = false;
  try {
    for (;;) {
      if (abortRequested) {
        endReason = 'aborted';
        return 'end';
      }
      const finishing = finishRequested(lane);
      const open = readParked(MAIN, lane).filter((rec) => !rec.held);
      const next = parkedWait({ open: open.length > 0, landing: Boolean(park.landing), stopAfter: park.stopAfter, finishing });
      if (next === 'end') {
        if (park.landing) await park.landing.done;
        endReason = park.stopAfter;
        return 'end';
      }
      if (finishing && next === 'done') return 'again';
      if (!park.landing && stopIdle(lane)) {
        say(`${lane}: stop mark found while it waits -- the lane stops`);
        endReason = 'stop';
        return 'end';
      }
      if (until()) return waited ? 'again' : 'none';
      const text = line();
      if (text !== named) {
        const { written } = laneWaits(lane, tickets(), { state: STATE });
        say(
          `${text}${written ? (waited ? '' : `; it no longer counts against the lane limits`) : ' (its wait mark could not be written, so it still counts against the lane limits)'}`,
        );
        if (written) named = text;
      }
      waited = true;
      await sleep(PARKED_POLL_MS);
    }
  } finally {
    dropWaitMark(STATE, lane);
  }
}

async function waitForRoom(lane, ticket) {
  try {
    return await waitingForRoom(lane, ticket, new Date().toISOString());
  } finally {
    dropWaitMark(STATE, lane);
  }
}

async function waitingForRoom(lane, ticket, since) {
  let said = false;
  for (;;) {
    if (abortRequested) {
      endReason = 'aborted';
      return false;
    }
    if (park.stopAfter || finishRequested(lane)) {
      say(`${lane}: stops before ${ticket.id} -- ${park.stopAfter ?? 'a finish mark'}`);
      endReason = park.stopAfter ?? 'finish';
      return false;
    }
    if (stopIdle(lane)) {
      say(`${lane}: stops before ${ticket.id} -- a stop mark`);
      endReason = 'stop';
      return false;
    }
    writeWaitMark(STATE, lane, [], { room: since });
    const room = admitFromWait(lane);
    if (room.fits) {
      spawnBeat(MAIN);
      if (said) say(`${lane}: a lane slot is free (${room.why}) -- it takes ${ticket.id}`);
      return true;
    }
    if (!said) {
      say(
        `${lane}: its parked tickets are through and ${ticket.id} is ready, so it counts again -- ${room.why}; it ` +
          'waits for a free slot, ' +
          'its slot reserved, ahead of every lane that began to wait for one after it, and starts no session over the limit',
      );
    }
    said = true;
    await sleep(ROOM_POLL_MS);
  }
}

function parkedCleanup({ all }) {
  clearInterval(park.timer);
  if (park.cleaned) return;
  park.cleaned = true;
  const wait = park.parks.waitMs(endParkedTakes() > 0);
  if (wait) sleepMs(wait);
  const endedParks = park.parks.takeEnded();
  if (!park.lane) return;
  if (all) {
    if (park.landing) {
      const info = readLaneFile(STATE, park.lane, 'landing');
      if (info?.pane) closePane(info.pane, info.pid);
    }
    node('lanes/merge-slot.mjs', ['release', '--all'], park.env);
    return;
  }
  const records = readParked(MAIN, park.lane);
  for (const rec of records) {
    if (rec.ticket !== park.landing?.ticket && !park.released.has(rec.ticket)) releaseLine(rec.ticket);
  }
  for (const ticket of endedParks) if (!records.some((rec) => rec.ticket === ticket)) releaseLine(ticket);
}

const AGAIN = 'again';

const FINISHED = 'finish';

const UNREAD = 'unread';

async function readUsage({ lane, account, store, env }) {
  for (let tries = 1; ; tries++) {
    const fresh = freshReading(readRecords(store));
    if (fresh) return fresh;
    const probed = probe(PROBE_MODEL, { env });
    if (probed.reading) keep(store, probed.reading);
    if (probed.limit?.resetsAt) {
      const waited = await waitUntil(
        lane,
        afterReset(probed.limit.resetsAt),
        `the account is at its usage limit (${probed.limit.type ?? 'a window'})`,
      );
      if (waited === FINISHED) return FINISHED;
      return waited ? AGAIN : null;
    }
    if (probed.reading) return probed.reading;
    if (tries >= READ_TRIES) {
      say(`${lane}: the usage of the account (${account.kind}) could not be read: ${probed.error ?? 'no reading'}`);
      return UNREAD;
    }
    const waited = await waitUntil(lane, Date.now() + 5 * 60e3, 'the usage of the account could not be read');
    if (waited === FINISHED) return FINISHED;
    if (!waited) return null;
  }
}

async function usageBeforeClaim({ lane, ticket, env }) {
  const account = readAccount(env);
  if (account?.unreadable) {
    say(`${lane}: warning: ~/.claude.json could not be read, so the account is unknown -- ${ticket.id} is claimed without the usage check`);
    return { unchecked: true };
  }
  if (!account) {
    say(`${lane}: no claude.ai account is logged in -- ${ticket.id} is claimed without the usage check`);
    return { unchecked: true };
  }
  const store = usageStore(STATE, account);
  const reading = await readUsage({ lane, account, store, env });
  if (reading === UNREAD) {
    say(`${lane}: warning: the usage of the account could not be read -- ${ticket.id} is claimed without the usage check`);
    return { unchecked: true };
  }
  if (!reading || reading === AGAIN || reading === FINISHED) return reading;
  say(`${lane}: before claiming ${ticket.id}: week ${percent(reading.week * 100)}, five hours ${fiveText(reading)} (${account.kind})`);
  return { reading, accountId: account.id };
}

function filingsToLand(lane, { fetch = true } = {}) {
  let found;
  try {
    found = openFilings(MAIN, { lane, fetch });
  } catch (error) {
    say(`${lane}: the filings of the lane could not be read -- ${error.message}`);
    return [];
  }
  if (found.note) say(`${lane}: ${found.note}`);
  const live = filingRecords(STATE, lane).filter((record) => recordLives(record));
  const mine = found.filings.filter((one) => one.tickets.length && !filingsHandled.has(one.worktree) && !live.some((record) => resolve(record.dir) === resolve(one.worktree)));
  return withoutOwner(mine, { handled: filingsHandled, liveSession: readLaneFile(STATE, lane, 'landing')?.session ?? null });
}

function filingsLeftNote(lane) {
  try {
    const open = openFilings(MAIN, { lane }).filings.filter((one) => one.tickets.length);
    return open.length ? `left open: ${open.map(filingWords).join('; ')}` : null;
  } catch {
    return null;
  }
}

async function landFiling(lane, env, one) {
  const id = one.tickets[0];
  const session = randomUUID();
  const name = filingName(project(), one);
  const promptFile = promptPath(STATE, lane, one.worktree);
  writeFileSync(promptFile, `${filingPrompt({ lane, one, id, main: MAIN })}\n`);
  const base = { ticket: id, tickets: one.tickets, dir: one.worktree, branch: one.branch, session, pane: null, name, started: new Date().toISOString(), owner: 'runner' };
  const claim = claimRecord(STATE, lane, base);
  if (!claim.ok) {
    say(`${lane}: no session opens for the filing ${one.tickets.join(', ')}: a ${claim.held.owner ?? 'filing'} session (process ${claim.held.pid}) lands it in ${one.worktree}`);
    return 'landed';
  }
  rmSync(endMarkPath(STATE, lane, one.worktree), { force: true });
  const opened = openPane({
    lane,
    dir: one.worktree,
    env,
    promptFile,
    ticket: id,
    args: laneClaudeArgs({ name, session, resume: false, model: park.model, flags: sessionFlags({ id }, one.branch) }),
  });
  filingsHandled.add(one.worktree);
  if (opened.error) {
    removeRecord(STATE, lane, one.worktree);
    say(`${lane}: the session that lands the filing ${one.tickets.join(', ')} could not be opened (${String(opened.error).trim()}) -- it stays open in ${one.worktree}`);
    return 'landed';
  }
  const info = { ticket: id, tickets: one.tickets, dir: one.worktree, branch: one.branch, session, pane: opened.pane, pid: Number(opened.pid), name, started: new Date().toISOString() };
  writeRecord(STATE, lane, { ...base, pane: info.pane, panePid: info.pid });
  say(`${lane}: the filing ${one.tickets.join(', ')} (${one.branch}) has no session -- one opens in the pane ${opened.pane} of the tmux window ${opened.window} as "${name}" to land it`);
  const began = Date.now();
  let checked = began;
  let outcome = null;
  let stopped = false;
  let timedOut = false;
  let landedSeen = false;
  for (;;) {
    const mark = markOf(STATE, lane, one.worktree, session);
    if (mark) {
      outcome = mark;
      const since = Date.parse(mark.at) || 0;
      const until = Date.now() + CLOSE_WAIT_MS;
      const transcript = findTranscript(one.worktree, session, env);
      while (!abortRequested && Date.now() < until && paneAlive(info.pane, info.pid) && !turnEnded(transcript, since)) await sleep(POLL_MS);
      break;
    }
    if (!paneAlive(info.pane, info.pid)) break;
    if (abortRequested || existsSync(laneFilePath(STATE, lane, 'stop'))) {
      stopped = true;
      break;
    }
    if (Date.now() - began > FILING_MAX_MS) {
      timedOut = true;
      break;
    }
    if (Date.now() - checked >= FILING_CHECK_MS) {
      checked = Date.now();
      if (!filingStillOpen(MAIN, one)) {
        landedSeen = true;
        await sleep(REPORT_GRACE_MS);
        break;
      }
    }
    await sleep(POLL_MS);
  }
  closePane(info.pane, info.pid);
  removeRecord(STATE, lane, one.worktree);
  if (stopped || timedOut) {
    say(
      stopped
        ? `${lane}: a stop came while the filing ${one.tickets.join(', ')} was landing -- its session is closed; the filing stays open in ${one.worktree}`
        : `${lane}: the session that lands the filing ${one.tickets.join(', ')} gave no end mark within ${FILING_MAX_MS / 3600e3} h -- its session is closed; the filing stays open in ${one.worktree}`,
    );
    return stopped ? (abortRequested ? 'aborted' : 'again') : 'landed';
  }
  if (outcome?.outcome === 'filed' || landedSeen) say(`${lane}: the filing ${one.tickets.join(', ')} landed -- ${one.branch} is on the base branch`);
  else if (outcome) say(`${lane}: the filing ${one.tickets.join(', ')} was left open: ${outcome.reason ?? 'no reason given'} -- it stays in ${one.worktree}`);
  else say(`${lane}: the session that lands the filing ${one.tickets.join(', ')} ended without its end mark -- the filing stays open in ${one.worktree}`);
  return 'landed';
}

async function endParkedTakesAndWait() {
  const entries = [...park.children.values()];
  endParkedTakes();
  removeRecordsOfPids(MAIN, await endTakesAndWait(entries, { sleep, graceMs: KILL_GRACE_MS }));
}

async function followFlowCode(follow, { lane, worked, skipped, afterWait }) {
  const { follower } = follow;
  const base = follower.base();
  const step = followStep({ started: follower.started, base, disk: follower.disk(), failed: follow.failed });
  if (step === 'current') follower.clearProblem();
  if (step !== 'try') return;
  const forward = fastForwardMain(MAIN);
  const disk = follower.disk();
  const after = follower.base();
  const cannot = (why) => {
    say(`${lane}: cannot re-execute on the new flow code (${why}) -- keeps running on the old code`);
    follower.problem(why);
    follow.failed = { base: after, disk };
    void tick();
  };
  const verdict = restartVerdict({ started: follower.started, base: after, disk, baseName: follower.baseRef });
  if (!verdict.restart) {
    cannot(`${verdict.why}${forward.reason ? `: ${forward.reason}` : ''}`);
    return;
  }
  say(`${lane}: the flow's code changed (${changeWords(follower.started, disk)}) -- re-executes on the new code, keeping its lane, pools and queue lines`);
  park.busy = true;
  let result;
  try {
    await endParkedTakesAndWait();
    result = follower.restart({
      extra: { [CARRY_ENV]: encodeCarry({ worked: [...worked], skipped: [...skipped.values()], afterWait }) },
    });
  } finally {
    park.busy = false;
  }
  if (!result.ok) cannot(result.why);
}

async function followSafely(follow, state) {
  try {
    await followFlowCode(follow, state);
  } catch (error) {
    const why = firstLineOf(error?.message ?? error);
    say(`${state.lane}: cannot re-execute on the new flow code (${why}) -- keeps running on the old code`);
    park.busy = false;
    try {
      follow.follower.problem(why);
      follow.failed = { base: follow.follower.base(), disk: follow.follower.disk() };
    } catch {}
    void tick();
  }
}

function tellFollowLater(follow, lane, reason) {
  const { follower } = follow;
  const base = follower.base();
  if (emptyStamp(base) || sameStamp(base, follower.started)) return;
  const key = stampKey(base);
  if (follow.told === key) return;
  follow.told = key;
  say(`${lane}: the flow's code changed (${changeWords(follower.started, base)}) -- follows after ${reason}`);
}

async function work(argv) {
  const lane = option(argv, '--lane');
  const worker = option(argv, '--worker');
  const only = option(argv, '--ticket');
  const poolLane = argv.includes('--pool');
  const model = option(argv, '--model', 'opus');
  if (!lane || !LANE_ID.test(lane) || !worker || [only, poolLane].filter(Boolean).length !== 1) fail(USAGE);
  if (!process.env.TMUX || !process.env.TMUX_PANE) {
    fail("run this inside a tmux pane: each ticket's session opens in a pane below the lane's");
  }
  if (only && !ID_PATTERN.test(only)) fail(`"${only}" is no ticket ID.\n${USAGE}`);

  const carried = decodeCarry(process.env[CARRY_ENV]);
  const follower = codeFollower({
    kind: 'runner',
    lane,
    stateRoot: MAIN,
    codeRoot: FLOW_ROOT,
    env: process.env,
    baseRef: baseRef(MAIN),
  });
  const follow = { follower, failed: null, told: null };
  delete process.env[CARRY_ENV];
  delete process.env[STARTED_ENV];
  Object.assign(process.env, COMPILE_CACHE_OFF);
  const env = { ...process.env, ...flowEnv({ LANE: lane }) };
  mkdirSync(STATE, { recursive: true });
  holdPidFile(
    join(STATE, `${lane}.pid`),
    lane,
    `${process.pid}\t${poolLane ? 'pool' : 'ticket'}\t${poolLane ? lane : only}\n`,
  );
  rmSync(laneFilePath(STATE, lane, 'starting'), { force: true });
  if (!carried) rmSync(abortedPath(STATE, lane), { force: true });
  rmSync(laneFilePath(STATE, lane, 'under-way'), { force: true });
  dropStart(STATE, lane);
  dropWaitMark(STATE, lane);
  process.on('exit', () => dropStart(STATE, lane, process.pid));
  process.on('exit', (code) => {
    const end = laneExit({ reason: endReason, noMark, filings: filingsLeftNote(lane) });
    laneEnded(lane, failure ? endReason : end.reason, { state: STATE, code, message: failure ?? end.message });
  });
  process.on('exit', () => reapAtEnd(lane));
  spawnBeat(MAIN);
  setInterval(() => spawnBeat(MAIN), BEAT_EVERY_MS).unref();
  sweepInstances(MAIN, { warn: (line) => say(`${lane}: ${line}`) });

  if (poolLane) {
    say(`${lane} (${worker}) works ${poolWords(lane)} with ${model}; the board's Finish, Stop and Pause (worker.mjs finish|stop|pause ${lane}) finish it after its ticket, stop it now with a commit, hold it`);
  } else {
    say(`${lane} (${worker}) works ${only} with ${model}; the board's Finish, Stop and Pause (worker.mjs ticket-finish|ticket-stop|ticket-pause ${only}) finish it after its ticket, stop it now with a commit, hold it`);
  }

  const me = fullLane(env);
  Object.assign(park, { lane, me, env, model });
  process.on('exit', () => parkedCleanup({ all: false }));
  process.on('exit', () => killLiveSteps());
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      abortRequested = true;
      if (watching) return;
      endReason = 'aborted';
      killLiveSteps();
      parkedCleanup({ all: true });
      process.exit(130);
    });
  }
  process.once('SIGHUP', () => {
    killLiveSteps();
    process.kill(process.pid, 'SIGHUP');
  });
  reviveParked(lane, { restarted: Boolean(carried) });
  removeLandedLeftovers(lane);
  park.timer = setInterval(() => void tick(), POLL_MS);
  park.timer.unref();
  if (follower.previous) say(`${lane}: re-executed on the flow's code (${changeWords(follower.previous, follower.started)}), its lane, pools and queue lines kept`);
  const worked = new Set(Array.isArray(carried?.worked) ? carried.worked : []);
  const skipped = new Map((Array.isArray(carried?.skipped) ? carried.skipped : []).filter((one) => one?.id).map((one) => [one.id, one]));
  rmSync(skippedPath(lane), { force: true });
  if (skipped.size) writeLaneFile(STATE, lane, 'skipped', [...skipped.values()]);
  const startStore = storeOf(env);
  if (startStore) pruneRecords(startStore);
  let afterWait = carried?.afterWait === true;
  const abortedIds = () => new Set(readAborted(abortedPath(STATE, lane)).map((entry) => entry.ticket));
  for (;;) {
    const running = liveSession(lane);
    if (!running && stopIdle(lane)) {
      say(`${lane}: stop mark found -- the lane stops`);
      endReason = 'stop';
      return;
    }
    const pending = running ? [] : filingsToLand(lane);
    const filing = filingStep({ running: Boolean(running), paused: lanePaused(lane), pending: pending.length });
    if (filing === 'wait') {
      await sleep(POLL_MS);
      continue;
    }
    if (filing === 'land') {
      const landed = await landFiling(lane, env, pending[0]);
      if (landed === 'aborted') {
        endReason = 'aborted';
        return;
      }
      continue;
    }
    const gone = abortedIds();
    for (const id of gone) {
      if (!skipped.has(id)) skipTicket(lane, skipped, { id, title: titleOnBase(id) }, 'aborted by ticket-abort');
    }
    const open = readParked(MAIN, lane).filter((rec) => !rec.held);
    const finishing = finishRequested(lane);
    const claimed = finishing && !running && Boolean(openClaim(me, env, gone));
    const step = finishStep({ finishing, running: Boolean(running), open: open.length > 0, landing: Boolean(park.landing), claimed });
    if (step === 'wait') {
      const tickets = [...new Set([...(park.landing ? [park.landing.ticket] : []), ...open.map((rec) => rec.ticket)])];
      say(`${lane}: finish -- waits for the parked ${tickets.join(', ')} to land`);
      if ((await waitForParked(lane, { finishing: true })) === 'end') return;
      continue;
    }
    if (step === 'end') {
      if (!finishRequested(lane)) {
        say(`${lane}: the finish is taken back -- the lane looks for more work again`);
        continue;
      }
      say(`${lane}: finish file found -- the lane finishes`);
      endReason = 'finish';
      return;
    }
    if (!running && park.stopAfter) {
      say(`${lane}: a parked ticket ended ${park.stopAfter} -- the lane stops`);
      endReason = park.stopAfter;
      return;
    }
    if (!running && abortRequested) {
      endReason = 'aborted';
      return;
    }
    const held = followBlockedBy({
      only: Boolean(only),
      running: Boolean(running),
      pending: pending.length,
      landing: Boolean(park.landing),
      busy: park.busy,
      stopAfter: park.stopAfter,
      limitUntil: park.limitUntil,
      noting: park.noting.size,
      filings: filingRecords(STATE, lane).filter((record) => recordLives(record)).length,
    });
    if (!held) await followSafely(follow, { lane, worked, skipped, afterWait });
    else if (!only) tellFollowLater(follow, lane, held);
    void tick();
    const resumable = running ? null : openClaim(me, env, gone, { strict: !(only && worked.has(only)) });
    if (resumable?.unread !== undefined) {
      const waited = originAnswers(MAIN) ? await afterUnreadClaims(lane, resumable.unread) : await afterUnreachable(lane, { what: 'ticket-start.mjs --claims' });
      if (!waited) return;
      continue;
    }
    unreadClaims = 0;
    if (!running && !resumable && (!only || (!worked.has(only) && STARTABLE_STATUSES.includes(statusOnBase(only))))) {
      const read = heldNow(env);
      if (read && read.held.length >= read.limit.limit) {
        const waited = await waitAtLimit(lane, env, read);
        if (waited === 'end') return;
        afterWait ||= waited === 'again';
        continue;
      }
    }
    let ticket = running ? { id: running.ticket, title: running.title } : resumable;
    let dir = running?.dir;
    let afresh = false;
    if (running) {
      say(`${lane}: ${ticket.id} still runs in the tmux pane ${running.pane} -- the lane watches it again`);
      underWay(lane, `watches ${ticket.id} again`);
    } else if (ticket) {
      if (abortedIds().has(ticket.id)) continue;
      dir = ticketWorktreeOf(lane, ticket.id);
      if (!dir) {
        const out = staleClaimOut(lane, ticket, env);
        if (!out.released) fail(noWorktreeRefusal(ticket, lane, out.why));
        say(
          `${lane}: released its claim of ${ticket.id} on ${ticket.branch} -- no worktree of it stood here, and the branch ` +
            'held nothing but the claim (ticket-start.mjs --release)',
        );
        afresh = true;
      } else {
        say(`${lane}: resumes ${ticket.id} in ${dir}`);
        underWay(lane, `resumes ${ticket.id}`);
      }
    } else if (only) {
      const status = statusOnBase(only);
      if (worked.has(only) || !STARTABLE_STATUSES.includes(status)) {
        const parked = await waitForParked(lane);
        afterWait ||= parked === 'again';
        if (parked === 'again') continue;
        if (parked === 'end') return;
        say(`${lane}: ${only} is \`${status}\` on the base branch and no longer claimed here -- the lane stops`);
        endReason = 'ticket-done';
        return;
      }
      ticket = { id: only, title: titleOnBase(only) };
    } else {
      ticket = nextTicket(env, skipped, poolLane ? lane : null);
      if (ticket && abortedIds().has(ticket.id)) continue;
      if (ticket?.collided) {
        if (!(await afterCollision(lane, ticket))) return;
        continue;
      }
      if (ticket?.unreachable) {
        if (!(await afterUnreachable(lane, ticket))) return;
        continue;
      }
      if (ticket?.limit) {
        const waited = await waitAtLimit(lane, env, null);
        if (waited === 'end') return;
        afterWait ||= waited === 'again';
        continue;
      }
      if (ticket && poolLane && !ticket.resuming) {
        say(`${lane}: takes ${ticket.id} from the pool ${ticket.poolName ?? '?'}`);
      }
      if (!ticket) {
        const again = fitRetry(skipped, fitArmed);
        if (fitArmed) fitParked = readParked(MAIN, lane).map((rec) => rec.ticket);
        fitArmed = false;
        if (again.length) {
          for (const id of again) skipped.delete(id);
          writeLaneFile(STATE, lane, 'skipped', [...skipped.values()]);
          say(`${lane}: offers ${again.join(', ')} once more -- skipped for the fit, a landing or a new week may have made room`);
          continue;
        }
        const parked = await waitForParked(lane);
        afterWait ||= parked === 'again';
        if (parked === 'again') {
          fitArmed = true;
          continue;
        }
        if (parked === 'end') return;
        if (offersEndedFor(skipped) === 'week' && parkedLeft(fitParked, readParked(MAIN, lane).map((rec) => rec.ticket))) {
          fitArmed = true;
          continue;
        }
        const left = skipped.size ? ` but the skipped ${[...skipped.keys()].join(', ')}` : '';
        say(`${lane}: the pools of its list offer no ticket${left} -- the lane stops`);
        if (offersEndedFor(skipped) === 'week') {
          endWithoutPool(lane, skipped, env);
          say(`${lane}: a ready ticket was skipped because its estimate does not fit in the rest up to the week stop -- the lane ends with week`);
          endReason = 'week';
          return;
        }
        endReason = endWithoutPool(lane, skipped, env);
        return;
      }
    }
    if (!running && abortRequested) {
      endReason = 'aborted';
      return;
    }
    if (afterWait && !running) {
      afterWait = false;
      if (!only && !(await waitForRoom(lane, ticket))) return;
    }
    if (openStep({ running: Boolean(running), landing: Boolean(park.landing), resting: isResting(STATE, lane) }) === 'wait') {
      const waited = await waitForLandingEnd(lane);
      if (waited === 'end') return;
      afterWait = carryWait(waited, afterWait);
      continue;
    }
    const store = storeOf(env);
    let info;
    if (!dir) {
      underWay(lane, afresh ? `released the stale claim of ${ticket.id}, claims it afresh` : `claims ${ticket.id}`);
      if (park.parks.ended.has(ticket.id)) {
        const wait = park.parks.waitMs(false);
        if (wait) await sleep(wait);
        if (!park.parks.takeOver(ticket.id)) {
          if (!(await afterUnreachable(lane, { what: `releasing the ended line of ${ticket.id}` }))) return;
          continue;
        }
      }
      const gate = await usageBeforeClaim({ lane, ticket, env });
      if (!gate) return;
      if (gate === AGAIN || gate === FINISHED) continue;
      if (openStep({ running: false, landing: Boolean(park.landing), resting: isResting(STATE, lane) }) === 'wait') continue;
      const claimed = claim(ticket, env, { skippable: !only, only, lane, extra: claimArgs({ pool: !only }) });
      if (claimed.aborted) {
        say(`${lane}: the start of ${ticket.id} was ended by ticket-abort -- the abort removes what it made; ${claimed.aborted === 'end' ? 'the lane ends' : 'the lane goes on with the next ticket'}`);
        if (claimed.aborted === 'end') {
          endReason = 'aborted';
          return;
        }
        continue;
      }
      if (claimed.reserve) {
        say(`${lane}: ${ticket.id} is not claimed -- ${claimed.reserve} -- the lane stops`);
        endReason = 'week';
        return;
      }
      if (claimed.five) {
        const store = storeOf(env);
        const fiveAt = store ? latestReading(readRecords(store))?.fiveAt : null;
        const until = fiveAt ? afterReset(fiveAt) : Date.now() + 5 * 60e3;
        say(`${lane}: ${ticket.id} is not claimed -- ${claimed.five}`);
        const waited = await waitUntil(lane, until, 'the five-hour usage is at the reserve line');
        if (!waited) return;
        continue;
      }
      if (claimed.limit) {
        say(`${lane}: ${ticket.id} is not claimed -- ${claimed.limit}`);
        const waited = await waitAtLimit(lane, env, null);
        if (waited === 'end') return;
        afterWait ||= waited === 'again';
        continue;
      }
      if (claimed.collided) {
        if (!(await afterCollision(lane, claimed))) return;
        continue;
      }
      if (claimed.unreachable) {
        if (!(await afterUnreachable(lane, claimed))) return;
        continue;
      }
      if (claimed.fit) {
        skipTicket(lane, skipped, ticket, claimed.fit, { fit: true });
        continue;
      }
      if (claimed.refused) {
        skipTicket(lane, skipped, ticket, claimed.refused);
        continue;
      }
      dir = claimed.dir;
      fitArmed = true;
      say(`${lane}: claimed ${ticket.id} "${ticket.title}"${afresh ? ' afresh' : ''} in ${dir}`);
      writeStart(STATE, lane, { ticket: ticket.id, pid: process.pid, dir, phase: 'session' });
    }
    if (!running && abortRequested) {
      endReason = 'aborted';
      return;
    }
    if (!running && stopIdle(lane)) {
      if (existsSync(dir)) stopInstance(dir, env);
      say(`${lane}: stop mark found before the session of ${ticket.id} opened -- the claim and worktree stay, the instance is down, the next start resumes it; the lane stops`);
      endReason = 'stop';
      return;
    }
    if (!running && abortedIds().has(ticket.id)) continue;
    worked.add(ticket.id);
    const reopen = running || afresh ? null : reopenOf(lane, ticket, dir);
    const instance = reopen ? instanceWords(dir) : '';
    info =
      running ??
      openSession({
        lane,
        ticket,
        dir,
        model,
        text: reopen
          ? reopenPrompt({ lane, worker, ticket, dir, rec: reopen, instance })
          : prompt({ lane, worker, pool: poolLane ? poolWords(lane) : null, ticket, dir }),
        env,
        reopen,
      });
    dropStart(STATE, lane, process.pid);
    const { mark, aborted, stopped } = await watchSession({ lane, ticket, info, store, env });
    if (!paneAlive(info.pane, info.pid)) await removeMergedTemp(lane, ticket.id, mark, info.pid);
    if (aborted) {
      say(`${lane}: ${ticket.id} interrupted -- its pane is closed; the command that ended it says what becomes of its work`);
      endReason = 'aborted';
      return;
    }
    if (!mark) {
      const entry = readAborted(abortedPath(STATE, lane)).find((rec) => rec.ticket === ticket.id);
      const after = afterAborted({ aborted: Boolean(entry), paused: entry?.paused });
      if (after) {
        say(`${lane}: ${ticket.id} was aborted by ticket-abort -- its work is thrown away; ${after === 'stop' ? 'the lane was paused and stops -- start it again' : 'the lane goes on'}`);
        if (after === 'stop') {
          endReason = 'stop';
          return;
        }
        continue;
      }
    }
    if (stopped) {
      await standDown({ lane, ticket, dir, env });
      const head = (git(['-C', dir, 'rev-parse', '--short', 'HEAD']).stdout ?? '').trim();
      writeReopen(lane, { ticket, info, dir, model, note: `stopped after commit ${head || stopped.head?.slice(0, 9) || '?'}` });
      rmSync(laneFilePath(STATE, lane, 'stop'), { force: true });
      rmSync(laneFilePath(STATE, lane, 'stopped'), { force: true });
      say(
        `${lane}: ${ticket.id} stopped after commit ${head || '?'} -- its pane is closed, its instance is down; the claim, branch and worktree ` +
          'stay and the ticket stays wip; resume reopens this session',
      );
      endReason = 'stop';
      return;
    }
    if (!mark) {
      const paused = ['pause', 'paused'].some((mark) => existsSync(join(STATE, `${lane}.${mark}`)));
      if (paused) {
        writeReopen(lane, { ticket, info, dir, model, note: `paused at ${pausedTime(lane)}` });
        say(`${lane}: the session of ${ticket.id} ended while paused -- resume reopens it`);
      }
      await standDown({ lane, ticket, dir, env });
      noMark = noMarkWords(ticket.id, { paused });
      say(`${lane}: ${noMark}; the lane stops with exit ${NO_MARK_EXIT} and starts no next ticket`);
      endReason = 'no-mark';
      return;
    }
    if (mark.outcome === 'parked') {
      const down = existsSync(dir) ? stopInstance(dir, env) : null;
      const parked = readParked(MAIN, lane).find((rec) => rec.ticket === ticket.id);
      const fields = { model, name: parked?.name ?? info.name };
      if (parked) updateParked(MAIN, lane, ticket.id, fields);
      else {
        addParked(MAIN, lane, {
          ticket: ticket.id,
          title: ticket.title,
          branch: info.branch,
          dir,
          session: info.session,
          transcript: info.transcript,
          head: mark.head,
          position: mark.position,
          ...fields,
        });
      }
      say(
        `${lane}: ${ticket.id} is parked at number ${mark.position} of the merge queue${down ? `, its instance ${down.ok ? 'down' : 'NOT down'}` : ''} -- ` +
          'the lane lands it when its line is first and goes on with the next ticket',
      );
      const report = lastWords(info.transcript);
      if (report) say(`${lane}: report:\n${report}`);
      void tick();
      continue;
    }
    if (mark.outcome === 'waits-for') {
      say(`${lane}: ${ticket.id} waits for ${mark.waitsFor} -- handed back to its pool, its claim, line, worktree, branch and instance are gone; the lane goes on`);
      const report = lastWords(info.transcript);
      if (report) say(`${lane}: report:\n${report}`);
      continue;
    }
    const detail = mark.pr ? `, pull request #${mark.pr}` : '';
    say(`${lane}: ${ticket.id} ended: ${mark.outcome}${detail}, on the base branch: ${statusOnBase(ticket.id)}`);
    const report = lastWords(info.transcript);
    if (report) say(`${lane}: report:\n${report}`);
  }
}

async function main(argv) {
  migrateFlowState();
  await work(argv);
  if (endReason !== 'aborted' && !abortRequested) await park.landing?.done;
  parkedCleanup({ all: endReason === 'aborted' });
  const end = laneExit({ reason: endReason, noMark });
  if (end.code !== null) {
    say(`${park.lane ?? 'the lane'}: ends with exit ${end.code} (${end.reason}) -- ${noMark}`);
    process.exitCode = end.code;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2).filter((arg) => arg !== '--'));
