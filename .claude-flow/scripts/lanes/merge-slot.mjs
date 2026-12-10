#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * The merge queue: QUEUE.json on the coordination branch, one line per lane and ticket; the first line holds the
 * slot. A line joins at the end and leaves when its lane releases it; nothing overtakes, steals or steps over another
 * line.
 *
 *   merge-slot.mjs take [--ticket <ID>] [--park] [--fixes-base <tip>]
 *   merge-slot.mjs release [--ticket <ID> | --all]
 *   merge-slot.mjs status
 *
 * --root <dir>: where git runs and whose hooks apply; default the checkout of the working directory.
 * The calling lane is FLOW_LANE, else the Claude session's lane, else the lane stored in the calling checkout
 * (laneState of ticket-start.mjs). A checkout belongs to a ticket by its worktree marker, a branch carrying the ID,
 * a stopped rebase of such a branch, or as the walk worktree that answers it.
 *
 * take queues the lane's line at the end (without --ticket the line `<lane> -`) and waits until it is first: then the
 *   lane holds the slot and take exits 0. While it waits it clears each line ahead of it that is orphaned
 *   (orphanedLines of queue-owners.mjs: its take, its session and its lane's runner are gone on this machine). It
 *   refuses while a ticket in work started from another base branch (assertBase). --park (needs --ticket) stops behind
 *   another line, keeps the line and prints the park steps; without FLOW_LANE it waits as a plain take. While the
 *   base-red mark (BASE_RED_FILE on the coordination branch) stands, only take --ticket <ID> --fixes-base <tip> queues
 *   (<tip>: 7 to 40 hex that prefix the mark's tip); any other take is refused with the mark's range and log and its
 *   line removed, and so is a line that reaches number 1. Without --park, a take whose flow code changes on the base
 *   branch re-executes on the new code, its line kept.
 *
 * release removes a line of the calling lane from any place. --ticket <ID>: that ticket's line, else the lane's
 *   ticketless line unless its owner record names another checkout. --all: every line of the lane. Neither: the line
 *   of the ticket this checkout belongs to, else the lane's ticketless line; a checkout that names no ticket removes
 *   the lane's only line and refuses with several. Releasing the first line passes the slot on and says whether it
 *   landed on origin/<base>: landed, did not land, or cannot tell. It reads the line's branch, never in the main
 *   checkout: for the board's line in the board's worktree only; for any other line in the caller when it owns the
 *   line, else in the worktree of the line's newest owner on this machine, else in the caller when it belongs to the
 *   line (any linked worktree for a ticketless line). A landed line also fast-forwards the main checkout
 *   and, unless a walk worktree holds it, drops the ticket's claim. It then deletes on origin the branches of pull
 *   requests merged since the line began; each failure is one line on stderr with the command that finishes it.
 *
 * status prints the queue, the orphaned lines (the next take clears them) and the base-red mark. A line is parked
 *   when its lane is this machine's and that lane's .parked record names its ticket.
 *
 * slotState(root, lane, { tickets }) holds only when the first line is the lane's and names a given ticket or none;
 * slotRefusal words the refusal.
 *
 * Exit codes: 0 done (take: the slot is held). 1 a refusal; status: QUEUE.json does not match its schema or repeats a line.
 * 11 take --park behind another line.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { envOf } from '../lib/names.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

import {
  BASE_RED_FILE,
  TICKET_CLAIMS_FILE,
  COORDINATION_BRANCH,
  CoordinationRefusal,
  CoordinationStateError,
  NO_TICKET,
  QUEUE_FILE,
  QueueFormatError,
  TICKET_PATTERN,
  dequeue,
  dequeueAll,
  describeProblem,
  enqueue,
  formatEntry,
  readCachedCoordination,
  formatQueue,
  gitChildEnv,
  lineOf,
  parseBaseRed,
  parseQueue,
  positionOf,
  pushCoordination,
  queueDecision,
  queueProblems,
  readCoordination,
  runGit,
  ticketIdsOnBase,
  withReservedSweep,
  writeCoordination,
} from './coordination.mjs';
import { forgetClaim, laneState } from './ticket-start.mjs';
import { FLOW_ROOT, flowCommand, startRoot } from '../lib/roots.mjs';
import { STARTED_ENV, codeFollower } from '../lib/flow-code.mjs';
import { boardLaneOf, boardWorktreeOf } from '../lib/board-place.mjs';
import { assertBase, baseBranch, baseRef } from '../lib/base-branch.mjs';
import { TargetError } from '../lib/slots.mjs';
import { PARK_EXIT, laneIdOf, readParked } from '../lib/parked.mjs';
import { laneIdForSession } from '../lib/lane-store.mjs';
import { fastForwardMain, mainCheckoutOf } from '../lib/main-checkout.mjs';
import { branchCarries, readMarker, walkAnswers, worktreeGitDir, worktreesOf } from '../lib/worktrees.mjs';
import { hookText } from '../lib/sandbox.mjs';
import { callerIgnore, forgetOwner, orphanedLines, ownersOf, recordOwner, sweepOwners, touchOwner } from '../lib/queue-owners.mjs';
import { TASK_PREFIX } from '../lib/read-tickets.mjs';

export {
  NO_TICKET,
  QUEUE_FILE,
  QueueFormatError,
  dequeue,
  dequeueAll,
  enqueue,
  formatEntry,
  formatQueue,
  gitChildEnv,
  lineOf,
  parseQueue,
  positionOf,
  queueProblems,
};

export { PARK_EXIT };
export const POLL_MS = 20 * 1000;
export const RefusalError = CoordinationRefusal;
export const pushQueue = pushCoordination;

const POLL_FAILURES = 5;
const COMMAND = flowCommand('lanes/merge-slot.mjs');

function writeLine(fd, text) {
  const data = `${text}\n`;
  try {
    writeSync(fd, data);
  } catch (err) {
    if (err.code !== 'EAGAIN') throw err;
    (fd === 1 ? process.stdout : process.stderr).write(data);
  }
}

export const say = (text) => writeLine(1, text);

const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function resolveRoot(argv) {
  const at = argv.indexOf('--root');
  if (at !== -1) return resolve(argv[at + 1]);
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitChildEnv(),
    }).trim();
  } catch {
    return process.cwd();
  }
}

export function callerCheckout(fallback) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitChildEnv(),
    }).trim();
  } catch {
    return fallback;
  }
}

export function laneOf(identityRoot) {
  let lane;
  try {
    lane = laneState(identityRoot).lane;
  } catch (err) {
    throw new RefusalError(`this lane cannot be read -- ${err.message}`);
  }
  if (typeof lane !== 'string' || !lane || /\s/.test(lane)) {
    throw new RefusalError(`the lane "${lane}" is no single word, so it cannot be a line of the queue.`);
  }
  return lane;
}

export function fetchQueue(root, { strict = true } = {}) {
  const state = readCoordination(root, { strict: strict ? [QUEUE_FILE] : false });
  return { tip: state.tip, entries: parseQueue(state.files[QUEUE_FILE]) };
}

export function fetchBaseRed(root) {
  return parseBaseRed(readCoordination(root, { strict: false }).files[BASE_RED_FILE]);
}

const short = (sha) => String(sha).slice(0, 8);

export const baseRange = (mark) => (mark.base === '-' ? short(mark.tip) : `${short(mark.base)}..${short(mark.tip)}`);

export function baseRedLines(mark) {
  if (!mark) return [];
  if (!mark.tip) {
    return [`[merge-slot] BASE-RED: ${mark.raw} -- fix it by hand on the coordination branch.`];
  }
  return [
    `[merge-slot] BASE IS RED: the full run on ${short(mark.tip)} (the commits ${baseRange(mark)}) failed at ${mark.at} on ${mark.machine}; log ${mark.log}`,
    `[merge-slot] Wait until the base branch is green: a green full run on a tip that contains ${short(mark.tip)} clears the mark. Only the landing that fixes the red run (log ${mark.log}) queues, with ${COMMAND} take --ticket <ID> --fixes-base ${short(mark.tip)}.`,
  ];
}

const FIXES_TIP = /^[0-9a-f]{7,40}$/i;

export function baseRefusal(mark, { fixesBase = false, ticket = NO_TICKET } = {}) {
  if (!mark) return null;
  const names =
    mark.tip && typeof fixesBase === 'string' && FIXES_TIP.test(fixesBase) && mark.tip.startsWith(fixesBase.toLowerCase());
  if (names && ticket !== NO_TICKET) return null;
  let needs = null;
  if (mark.tip && fixesBase) {
    needs = names
      ? `--fixes-base names the ticket of the fix, and none was given: ${COMMAND} take --ticket <ID> --fixes-base ${short(mark.tip)}`
      : `--fixes-base ${typeof fixesBase === 'string' ? fixesBase : ''} does not name the red tip: the mark is on ${mark.tip}.`;
  }
  return [...baseRedLines(mark).map((line) => line.replace(/^\[merge-slot\] /, '')), needs].filter(Boolean).join('\n');
}

async function updateQueue(
  root,
  decide,
  { now = Date.now, push = pushQueue, reservedLanded = null } = {},
) {
  const result = writeCoordination(root, reservedLanded ? withReservedSweep(queueDecision(decide), reservedLanded) : queueDecision(decide), {
    now,
    push,
    strict: [QUEUE_FILE],
    label: 'the queue',
  });
  const written = parseQueue(result.files[QUEUE_FILE]);
  sweepOwners(root, written, { now: now() });
  return {
    changed: result.changed,
    entries: written,
    tip: result.tip,
    outcome: result.outcome,
  };
}

const messageLabel = (entry) => (entry.ticket && entry.ticket !== NO_TICKET ? entry.ticket : entry.lane);

async function takeLine(
  root,
  {
    lane,
    ticket = NO_TICKET,
    park = false,
    fixesBase = false,
    baseRed = fetchBaseRed,
    now = Date.now,
    sleep = defaultSleep,
    push = pushQueue,
    out = say,
    walk = false,
    orphans = (entries) => orphanedLines(root, entries, callerIgnore()),
    owner = {},
    codeCheck = null,
    resumed = false,
  },
) {
  const board = laneIdOf(lane) === boardLaneOf(mainCheckoutOf(root));
  const own = () => recordOwner(root, lane, ticket, { worktree: callerCheckout(root), now: now(), board, ...owner });
  const closed = () => baseRefusal(baseRed(root), { fixesBase, ticket });
  const label = ticket === NO_TICKET ? lane : ticket;
  const leave = async (why) => {
    const left = await updateQueue(
      root,
      (current, atNow) => {
        const removal = dequeue(current, lane, atNow, ticket);
        return removal.entries.length === current.length
          ? null
          : { entries: removal.entries, message: `coordination: ${label} leaves the queue (${why})` };
      },
      { now, push },
    );
    forgetOwner(root, lane, ticket);
    return left;
  };
  const refusedAtStart = resumed ? null : closed();
  if (refusedAtStart) {
    try {
      await leave('the base branch is red');
    } catch (err) {
      out(`[merge-slot] the line of ${lane} could not be removed (${err.message.split('\n')[0]}).`);
    }
    throw new RefusalError(refusedAtStart);
  }
  const queue = (message) => (entries, at) => {
    const result = enqueue(entries, { lane, ticket, now: at });
    return result.changed ? { entries: result.entries, message } : null;
  };
  let failures = 0;
  const transient = async (attempt) => {
    try {
      const result = await attempt();
      failures = 0;
      return result;
    } catch (err) {
      if (err instanceof CoordinationStateError || ++failures > POLL_FAILURES) throw err;
      out(`[merge-slot] the queue cannot be written just now (${err.message.split('\n')[0]}) -- trying again.`);
      await sleep(POLL_MS);
      return null;
    }
  };
  const joinQueue = () => updateQueue(root, queue(`coordination: ${label} queues up`), { now, push });
  let joined = null;
  while (!joined) joined = resumed ? await transient(joinQueue) : await joinQueue();
  let { entries } = joined;
  if (lineOf(entries, lane, ticket) !== -1) own();
  let reported = null;
  let downReported = false;

  let rounds = 0;
  for (;;) {
    if (rounds++ > 0 && codeCheck) codeCheck({ label });
    const at = lineOf(entries, lane, ticket);
    if (at === -1) {
      out(`[merge-slot] ${label} (${lane}) is no longer in the queue -- queueing up again at the end.`);
      ({ entries } = await updateQueue(root, queue(`coordination: ${label} queues up again`), { now, push }));
      if (lineOf(entries, lane, ticket) !== -1) own();
      reported = null;
      continue;
    }
    if (at === 0) {
      const checked = await transient(async () => ({ text: closed() }));
      if (!checked) continue;
      if (checked.text) {
        await leave('the base branch is red');
        throw new RefusalError(`${checked.text}\n${lane} left the queue; take again when the base branch is green.`);
      }
      out(`[merge-slot] you hold the slot: ${lane}, ticket ${entries[0].ticket}. Rebase, push, merge, then release it.`);
      return;
    }
    if (orphans(entries.slice(0, at)).length) {
      // judged again on the queue the write decides on: a line its take picked up meanwhile stays
      let gone = [];
      const cleared = await transient(() =>
        updateQueue(
          root,
          (current, atNow) => {
            const mine = lineOf(current, lane, ticket);
            gone = orphans(mine === -1 ? current : current.slice(0, mine));
            let rest = current;
            for (const one of gone) rest = dequeue(rest, one.entry.lane, atNow, one.entry.ticket).entries;
            return rest.length === current.length
              ? null
              : { entries: rest, message: `coordination: ${label} clears the orphaned ${gone.length === 1 ? 'line' : 'lines'} of ${gone.map((one) => messageLabel(one.entry)).join(', ')}` };
          },
          { now, push },
        ),
      );
      if (!cleared) continue;
      for (const one of gone) {
        forgetOwner(root, one.entry.lane, one.entry.ticket);
        out(`[merge-slot] cleared the ${one.words}.`);
      }
      entries = cleared.entries;
      reported = null;
      continue;
    }
    const first = entries[0];
    if (park) {
      out(
        `[merge-slot] parked: ${label} is number ${at + 1} of ${entries.length}, behind ${first.lane} (ticket ${first.ticket}). Its line stays; the lane lands it when the line is first. ` +
          `Now: ${hookText('down')} in the worktree of ${label}, add the work-log line "- <date> <time> — parked at number ${at + 1} of the merge queue; the lane lands it when its line is first", ` +
          `commit it, then run ${flowCommand('lanes/end.mjs')} ${label} --parked from the starting checkout.`,
      );
      return 'parked';
    }
    const key = entries.slice(0, at).map(formatEntry).join('|');
    if (reported !== key) {
      reported = key;
      out(`[merge-slot] position ${at + 1} of ${entries.length}, waiting. The slot is held by ${first.lane} (ticket ${first.ticket}, since ${first.since}).`);
    }
    if (!downReported && ticket !== NO_TICKET && !walk) {
      downReported = true;
      out(
        `[merge-slot] the gate is green, so take the instance down while you wait (volumes kept): ${hookText('down')} in the worktree of ${ticket}. A docs-path branch has none. It stays down until you hold the slot.`,
      );
    }
    touchOwner(root, lane, ticket, { now: now(), ...(owner.pid ? { pid: owner.pid } : {}) });
    await sleep(POLL_MS);
    try {
      ({ entries } = fetchQueue(root));
      failures = 0;
    } catch (err) {
      if (err instanceof CoordinationStateError || ++failures > POLL_FAILURES) throw err;
      out(`[merge-slot] the queue cannot be read just now (${err.message.split('\n')[0]}) -- trying again.`);
    }
  }
}

export function followCode(follower, out) {
  return ({ label }) => {
    const change = follower.changed();
    if (!change) {
      follower.lagging();
      return;
    }
    if (!change.onBase) {
      const why = `the checkout holds code other than ${follower.baseRef}`;
      out(`[merge-slot] cannot re-execute on the new flow code (${why}) -- waits on the old code, its line kept`);
      follower.problem(why, change.key);
      return;
    }
    out(`[merge-slot] the flow's code changed (${change.words}) -- ${label} keeps its line and re-executes on the new code`);
    const result = follower.restart({ key: change.key, argv: follower.argv });
    if (!result.ok) {
      out(`[merge-slot] cannot re-execute on the new flow code (${result.why}) -- waits on the old code, its line kept`);
    }
  };
}

export async function takeSlot(root, options) {
  try {
    return await takeLine(root, options);
  } finally {
    touchOwner(root, options.lane, options.ticket ?? NO_TICKET, {
      now: (options.now ?? Date.now)(),
      force: true,
      ...(options.owner?.pid ? { pid: options.owner.pid } : {}),
    });
  }
}

const LANDING = { skewMs: 10 * 60e3, timeoutMs: 60e3, committer: 'noreply@github.com' };

const gitWithin = (root, args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: gitChildEnv(),
    timeout: LANDING.timeoutMs,
  });

// The commits of the line's branch, compared with the base branch by patch identity: true when every one has its
// equal there (a rebase merge rewrites the commits, never their patches), false when one has none, null when no
// branch can be read or it has no commit of its own -- a head on the base branch tells nothing.
function patchesLanded(root, worktree) {
  if (!worktree || !existsSync(worktree)) return null;
  try {
    const head = gitWithin(worktree, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
    const marks = gitWithin(worktree, ['cherry', baseRef(root), head]).split('\n').filter(Boolean);
    return marks.length ? marks.every((mark) => mark.startsWith('-')) : null;
  } catch {
    return null;
  }
}

// Whether the line landed on the base branch since it began: a squash -- a first-parent commit since then that GitHub
// committed and that names the ticket in its subject's closing parentheses -- or a rebase merge, which the merging
// person commits: the commits of the line's branch, in `worktree`, found there by patch identity. The subject alone
// never counts for a person's commit, as the board's edits name their ticket too. A line without a ticket is judged by
// its branch alone; null when nothing can tell.
export function landedSince(root, entry, { worktree = null } = {}) {
  if (!entry?.ticket || Number.isNaN(Date.parse(entry.since))) return null;
  const since = new Date(Date.parse(entry.since) - LANDING.skewMs).toISOString();
  let commits;
  try {
    gitWithin(root, ['fetch', '-q', 'origin', baseBranch(root)]);
    commits = gitWithin(root, ['log', baseRef(root), '--first-parent', `--since=${since}`, '--format=%ce%x09%s'])
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'));
  } catch {
    return null;
  }
  const ticketed = entry.ticket !== NO_TICKET;
  if (ticketed) {
    const named = new RegExp(`\\((?:[^()]*[ ,])?${entry.ticket}(?:[ ,][^()]*)?\\)(?: \\(#\\d+\\))?\\s*$`);
    if (commits.some(([committer, subject]) => committer === LANDING.committer && named.test(subject ?? ''))) return true;
  }
  const patches = patchesLanded(root, worktree);
  return patches ?? (ticketed ? false : null);
}

const GH_MERGED_TIMEOUT_MS = 30e3;
const notBranches = (root) => new Set([baseBranch(root), 'HEAD', COORDINATION_BRANCH]);

const failureOf = (err) =>
  String(err?.stderr ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ??
  err?.message ??
  'it failed';

function mergedPulls(root, { gh = 'gh' } = {}) {
  try {
    const out = execFileSync(
      gh,
      ['pr', 'list', '--state', 'merged', '--base', baseBranch(root), '--limit', '100', '--json', 'number,headRefName,headRefOid,baseRefName,mergedAt'],
      {
        cwd: root,
        encoding: 'utf-8',
        timeout: GH_MERGED_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      },
    );
    const pulls = JSON.parse(out);
    if (!Array.isArray(pulls)) throw new Error('gh answered with something other than a list of pull requests');
    return { pulls };
  } catch (err) {
    return { error: failureOf(err) };
  }
}

function remoteHeads(root) {
  try {
    const heads = new Map();
    for (const line of gitWithin(root, ['ls-remote', '--heads', 'origin']).split('\n')) {
      const [oid, ref] = line.trim().split(/\s+/);
      if (oid && ref?.startsWith('refs/heads/')) heads.set(ref.slice('refs/heads/'.length), oid);
    }
    return { heads };
  } catch (err) {
    return { error: failureOf(err) };
  }
}

function deleteRemoteBranch(root, branch, oid) {
  try {
    gitWithin(root, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${oid}`, 'origin', `:refs/heads/${branch}`]);
    return {};
  } catch (err) {
    return { error: failureOf(err) };
  }
}

function descendsFromAny(root, oid, ancestors) {
  return ancestors.some((ancestor) => {
    try {
      gitWithin(root, ['merge-base', '--is-ancestor', ancestor, oid]);
      return true;
    } catch {
      return false;
    }
  });
}

export function deleteMergedBranches(
  root,
  entry,
  { pulls = mergedPulls, remoteHeads: readHeads = remoteHeads, deleteRemote = deleteRemoteBranch, descends = descendsFromAny } = {},
) {
  const done = [];
  const problems = [];
  const at = Date.parse(entry?.since ?? '');
  if (Number.isNaN(at)) return { done, problems };
  const since = at - LANDING.skewMs;
  const asked = pulls(root);
  if (asked.error) {
    problems.push(
      `[merge-slot] the merged pull requests could not be listed (${asked.error}), so a merged branch left on origin stays: ` +
        `gh pr list --state merged --base ${baseBranch(root)}, then git push origin --delete <branch> for each merged since ${new Date(since).toISOString().slice(0, 19)}Z.`,
    );
    return { done, problems };
  }
  const merged = new Map();
  for (const pull of asked.pulls) {
    if (pull?.baseRefName !== baseBranch(root) || typeof pull.headRefName !== 'string' || notBranches(root).has(pull.headRefName)) continue;
    if (!(Date.parse(pull.mergedAt ?? '') >= since)) continue;
    merged.set(pull.headRefName, [...(merged.get(pull.headRefName) ?? []), pull]);
  }
  if (!merged.size) return { done, problems };
  const read = readHeads(root);
  if (read.error) {
    problems.push(
      `[merge-slot] the branches on origin could not be read (git ls-remote --heads origin: ${read.error}); a merged branch left there stays: ` +
        `${[...merged.keys()].map((branch) => `git push origin --delete ${branch}`).join('; ')}`,
    );
    return { done, problems };
  }
  for (const [branch, group] of merged) {
    const oid = read.heads.get(branch);
    if (!oid) continue;
    const exact = group.find((pull) => pull.headRefOid === oid);
    if (!exact) {
      if (descends(root, oid, group.map((pull) => pull.headRefOid))) {
        const last = group[0];
        problems.push(
          `[merge-slot] ${branch} stays on origin: it is at ${oid.slice(0, 8)}, past the head of merged pull request #${last.number} (${String(last.headRefOid).slice(0, 8)}); the operator decides on it.`,
        );
      }
      continue;
    }
    const gone = deleteRemote(root, branch, oid);
    if (gone.error) {
      problems.push(`[merge-slot] ${branch} could not be deleted on origin (${gone.error}); pull request #${exact.number} is merged: git push origin --delete ${branch}`);
      continue;
    }
    done.push(`[merge-slot] deleted ${branch} on origin: pull request #${exact.number} is merged`);
  }
  return { done, problems };
}

const ownLines = (entries, lane) => entries.filter((entry) => entry.lane === lane);

const describeLines = (lines) => lines.map((entry) => `${entry.ticket} (since ${entry.since})`).join(', ');

export async function releaseSlot(
  root,
  { lane, ticket = '', all = false, caller = null, now = Date.now, push = pushQueue, landed = landedSince, onBase = (dir) => ticketIdsOnBase(dir, { fetch: true }) },
) {
  const told = new Map();
  let baseIds;
  const reservedLanded = () => (baseIds === undefined ? (baseIds = onBase(root)) : baseIds);
  // The checkout whose HEAD is the line's branch: the board's worktree for the board's line, else the caller when it
  // owns the line, else the newest owner's, else the caller when it belongs to the line. Never the main checkout: no
  // line's branch stands there.
  const main = mainCheckoutOf(root);
  const linked = (path) => Boolean(path) && existsSync(path) && realOr(path) !== realOr(main);
  const branchOf = (entry) => {
    if (entry.ticket === NO_TICKET && entry.lane?.split('/').pop() === boardLaneOf(main)) {
      const board = boardWorktreeOf(main);
      return linked(board) ? board : null;
    }
    const worktrees = ownersOf(root, entry.lane, entry.ticket)
      .filter((record) => linked(record.worktree))
      .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
      .map((record) => record.worktree);
    if (linked(caller) && worktrees.some((path) => realOr(path) === realOr(caller))) return caller;
    if (worktrees.length) return worktrees[0];
    if (!linked(caller)) return null;
    return entry.ticket === NO_TICKET || callerBelongsTo(root, caller, entry.ticket) ? caller : null;
  };
  const landedOf = (entry) => {
    const key = `${entry.ticket} ${entry.since}`;
    if (!told.has(key)) told.set(key, landed(root, entry, { worktree: branchOf(entry) }));
    return told.get(key);
  };
  const ticketlessLineOf = (entries, lane) => {
    const at = lineOf(entries, lane, NO_TICKET);
    if (at === -1 || !caller) return at;
    const owners = ownersOf(root, lane, NO_TICKET).filter((record) => record.worktree);
    return owners.length && !owners.some((record) => realOr(record.worktree) === realOr(caller)) ? -1 : at;
  };
  const lineToRelease = (entries) => {
    if (ticket) {
      const at = lineOf(entries, lane, ticket);
      return at !== -1 ? at : ticketlessLineOf(entries, lane);
    }
    const own = ownLines(entries, lane);
    const mine = caller ? own.filter((entry) => entry.ticket !== NO_TICKET && callerBelongsTo(root, caller, entry.ticket)) : [];
    if (mine.length === 1) return entries.indexOf(mine[0]);
    const named = caller ? callerTicketOf(root, caller) : null;
    if (named) return ticketlessLineOf(entries, lane);
    if (own.length <= 1) return own.length ? entries.indexOf(own[0]) : -1;
    throw new RefusalError(
      `${lane} has ${own.length} lines in the merge queue (${describeLines(own)}) and this checkout names none of them: ` +
        `${COMMAND} release --ticket <ID> releases one, ${COMMAND} release --all every line of the lane.`,
    );
  };
  const result = await updateQueue(
    root,
    (entries, at) => {
      if (all) {
        const removal = dequeueAll(entries, lane, at);
        if (!removal.removed.length) return { status: 'absent' };
        const first = removal.wasFirst ? removal.removed[0] : null;
        const lands = first ? landedOf(first) : false;
        return {
          entries: removal.entries,
          message: `coordination: ${lane} leaves the queue (${removal.removed.map(messageLabel).join(', ')})`,
          status: removal.wasFirst ? 'released' : 'left',
          landed: lands,
          position: entries.indexOf(removal.removed[0]) + 1,
          entry: first ?? removal.removed[0],
          count: removal.removed.length,
          gone: removal.removed,
        };
      }
      const index = lineToRelease(entries);
      if (index === -1) {
        const own = ownLines(entries, lane);
        if (!ticket && caller && callerTicketOf(root, caller)) return { status: 'absent' };
        return own.length ? { status: 'kept', entry: own[0] } : { status: 'absent' };
      }
      const entry = entries[index];
      const removal = dequeue(entries, lane, at, entry.ticket);
      const lands = removal.wasFirst ? landedOf(entry) : false;
      const what = !removal.wasFirst
        ? 'leaves the queue'
        : lands === null
          ? 'releases the slot'
          : lands
            ? 'lands and releases the slot'
            : 'releases the slot without a landing';
      return {
        entries: removal.entries,
        message: `coordination: ${messageLabel(entry)} ${what}`,
        status: removal.wasFirst ? 'released' : 'left',
        landed: lands,
        position: index + 1,
        entry,
        count: 1,
        gone: [entry],
      };
    },
    { now, push, reservedLanded },
  );
  for (const line of result.outcome?.gone ?? []) forgetOwner(root, line.lane, line.ticket);
  sweepOwners(root, result.entries, { now: now() });
  return {
    status: result.outcome?.status ?? 'absent',
    landed: result.outcome?.landed ?? null,
    entry: result.outcome?.entry ?? null,
    position: result.outcome?.position ?? null,
    count: result.outcome?.count ?? 0,
    entries: result.entries,
  };
}

export async function releaseAfterLanding(
  root,
  { ticket, now = Date.now, push = pushQueue, cleanup = deleteMergedBranches, onBase },
) {
  try {
    runGit(root, ['remote', 'get-url', 'origin']);
  } catch {
    return { status: 'no-origin', entry: null };
  }
  if (!fetchQueue(root).entries.length) return { status: 'absent', entry: null };
  const lane = laneOf(callerCheckout(root));
  const { status, landed, entry, position } = await releaseSlot(root, { lane, ticket, caller: callerCheckout(root), now, push, ...(onBase && { onBase }) });
  const forgotten = landed === true && entry?.ticket === ticket ? forgetClaim(root, ticket, `landed on ${baseBranch(root)}`) : null;
  const main = landed === true ? fastForwardMain(root) : null;
  const branches = status === 'released' ? cleanup(root, entry) : { done: [], problems: [] };
  return { status, landed, entry, position, forgotten, main, branches };
}

export function lineLabel(entry) {
  if (!entry.ticket || entry.ticket === NO_TICKET) return `${entry.lane}  ${entry.ticket}  ${entry.since}`;
  return `${entry.ticket} (lane ${entry.lane}, since ${entry.since})`;
}

export function statusLines(entries, { lane = '', parked = () => false, orphaned = () => false } = {}) {
  if (!entries.length) return ['[merge-slot] the queue is empty -- the slot is free.'];
  return entries.map((entry, i) => {
    const who = entry.lane === null ? `unreadable: ${entry.raw}` : lineLabel(entry);
    const marks = [
      i === 0 ? 'holds the slot' : 'waiting',
      entry.lane !== null && parked(entry) ? 'parked' : null,
      entry.lane !== null && orphaned(entry) ? 'orphaned' : null,
      entry.lane !== null && entry.lane === lane ? 'this lane' : null,
    ].filter(Boolean);
    return `[merge-slot] ${i + 1}  ${who}  (${marks.join(', ')})`;
  });
}

export function slotState(root, lane, { tickets, cached = false } = {}) {
  const seen = cached ? readCachedCoordination(root) : null;
  const entries = seen ? parseQueue(seen.files[QUEUE_FILE]) : fetchQueue(root).entries;
  const mine = (entry) =>
    entry.lane === lane && (!tickets?.length || entry.ticket === NO_TICKET || tickets.includes(entry.ticket));
  const at = entries.findIndex(mine);
  return {
    entries,
    unread: Boolean(seen) && !seen.tip,
    position: at,
    holds: at === 0,
    otherTicket: at !== 0 && entries[0]?.lane === lane ? entries[0].ticket : null,
  };
}

export function slotRefusal(state, { lane, tickets, doing }) {
  if (state.holds) return null;
  const ticket = tickets?.[0] ?? '<ID>';
  if (state.otherTicket) {
    return [
      `${lane} holds the slot for ${state.otherTicket}, its other ticket -- only the line of the ticket being worked may ${doing}.`,
      `${ticket}${state.position === -1 ? ' has no line in the queue' : ` is number ${state.position + 1}`}: it waits until ${state.otherTicket} is released or has landed.`,
      `Queue up and wait for the slot: ${COMMAND} take --ticket ${ticket}`,
      `After the merge: ${COMMAND} release --ticket ${ticket}`,
    ].join('\n');
  }
  const where =
    state.position === -1
      ? `${lane} is not in the merge queue`
      : `${lane} is number ${state.position + 1} in the merge queue, behind ${state.entries[0].lane} (${state.entries[0].ticket})`;
  return [
    `${where} -- only the lane at the front of the queue may ${doing}.`,
    `Queue up and wait for the slot: ${COMMAND} take --ticket ${ticket}`,
    'It returns when the slot is yours -- a call that times out keeps its place, run it again.',
    `After the merge: ${COMMAND} release --ticket ${ticket}`,
  ].join('\n');
}

const realOr = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

function stoppedRebase(gitDir) {
  if (!gitDir) return null;
  for (const name of ['rebase-merge', 'rebase-apply']) {
    if (!existsSync(join(gitDir, name))) continue;
    let branch = null;
    try {
      branch =
        readFileSync(join(gitDir, name, 'head-name'), 'utf-8')
          .trim()
          .replace(/^refs\/heads\//, '') || null;
    } catch {}
    return { dir: join(gitDir, name), branch };
  }
  return null;
}

const walkOfSession = (marker, lane) =>
  marker.lane === lane || (Boolean(marker.session) && lane.endsWith(`/${laneIdForSession(marker.session)}`));

export function walkOfLane(root, lane, caller, ticket) {
  if (ticket === NO_TICKET) return null;
  const own = readMarker(caller);
  if (walkAnswers(own, ticket)) return { path: caller, marker: own };
  const walks = [];
  for (const entry of worktreesOf(root)) {
    if (!existsSync(entry.path)) continue;
    const marker = readMarker(entry.path);
    if (walkAnswers(marker, ticket) && walkOfSession(marker, lane)) walks.push({ path: entry.path, marker });
  }
  return walks.find((walk) => walk.marker.subject === ticket) ?? walks[0] ?? null;
}

const BRANCH_TICKET = /^[^/]+\/([a-z][a-z0-9]*-\d+)(?:-|$)/i;

export function callerTicketOf(root, caller) {
  const marker = readMarker(caller);
  if (typeof marker?.ticket === 'string' && marker.ticket) return marker.ticket;
  const listed = worktreesOf(root).find((entry) => realOr(entry.path) === realOr(caller));
  const rebase = stoppedRebase(worktreeGitDir(caller));
  for (const branch of [marker?.branch, listed?.branch, rebase?.branch]) {
    const found = BRANCH_TICKET.exec(branch ?? '');
    if (found) return found[1];
  }
  return null;
}

export function callerBelongsTo(root, caller, ticket) {
  if (ticket === NO_TICKET) return true;
  const idLower = ticket.toLowerCase();
  const marker = readMarker(caller);
  const listed = worktreesOf(root).find((entry) => realOr(entry.path) === realOr(caller));
  const rebase = stoppedRebase(worktreeGitDir(caller));
  return (
    marker?.ticket === ticket ||
    walkAnswers(marker, ticket) ||
    [marker?.branch, listed?.branch, rebase?.branch].some((branch) => branchCarries(branch, idLower))
  );
}

export function parkedOfThisMachine(root, lane) {
  const host = String(lane).includes('/') ? String(lane).split('/')[0] : null;
  return (entry) => {
    if (!host || !String(entry.lane).startsWith(`${host}/`)) return false;
    try {
      return readParked(root, laneIdOf(entry.lane)).some((record) => record.ticket === entry.ticket);
    } catch {
      return false;
    }
  };
}

const USAGE = [
  `usage: ${COMMAND} take [--ticket <ID>] [--park] [--fixes-base <tip>]`,
  `       ${COMMAND} release [--ticket <ID> | --all]`,
  `       ${COMMAND} status`,
  'options: --root <dir> (where git runs and whose hooks apply)',
  `         --fixes-base <tip> (take only, with --ticket: the landing fixes the red run on <tip>, at least 7 hex of the mark's tip; the only one a base-red mark lets in)`,
  `         --park (take only, with --ticket, in a lane session (FLOW_LANE): behind another line, keep the line and stop with exit ${PARK_EXIT} so the session parks the ticket (end.mjs <ID> --parked) and the lane lands it when its line is first; first in the queue it exits 0; without FLOW_LANE it waits as a plain take)`,
  `         --ticket / --all (release only: one line of the lane, or every line of it; with neither, the line of this checkout's ticket, else the lane's only line)`,
  `         a lane holds one line per ticket; the lines are told apart by lane and ticket`,
].join('\n');

function optionValue(argv, name) {
  const at = argv.indexOf(name);
  if (at === -1) return undefined;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('--')) throw new RefusalError(`${name} needs a value.\n${USAGE}`);
  return value;
}

const VALUE_OPTIONS = ['--root', '--ticket', '--fixes-base'];

export async function run(argv, { out = say, err = (text) => writeLine(2, text), cleanup = deleteMergedBranches, follow = null } = {}) {
  const [command, ...rest] = argv;
  if (!['take', 'release', 'status'].includes(command)) throw new RefusalError(USAGE);
  const known = ['--root', '--ticket', '--park', '--all', '--fixes-base'];
  for (const arg of rest.filter((a) => a.startsWith('--'))) {
    if (!known.includes(arg)) throw new RefusalError(`unknown option ${arg}.\n${USAGE}`);
  }
  const words = rest.filter((arg, i) => !arg.startsWith('--') && !VALUE_OPTIONS.includes(rest[i - 1]));
  if (words.length) throw new RefusalError(`${command} takes no word.\n${USAGE}`);
  if (command !== 'take' && (rest.includes('--park') || rest.includes('--fixes-base'))) {
    throw new RefusalError(`${command} takes no --park and no --fixes-base.\n${USAGE}`);
  }
  if (command === 'status' && (rest.includes('--ticket') || rest.includes('--all'))) {
    throw new RefusalError(`status takes no --ticket and no --all.\n${USAGE}`);
  }
  if (rest.includes('--all') && command !== 'release') throw new RefusalError(`--all belongs to release.\n${USAGE}`);
  if (rest.includes('--all') && rest.includes('--ticket')) throw new RefusalError(`--all and --ticket exclude each other.\n${USAGE}`);
  const root = resolveRoot(rest);
  const lane = laneOf(callerCheckout(root));

  if (command === 'status') {
    const state = fetchQueue(root, { strict: false });
    const orphans = orphanedLines(root, state.entries, callerIgnore());
    const orphanKeys = new Set(orphans.map((one) => `${one.entry.lane} ${one.entry.ticket}`));
    for (const line of statusLines(state.entries, {
      lane,
      parked: parkedOfThisMachine(root, lane),
      orphaned: (entry) => orphanKeys.has(`${entry.lane} ${entry.ticket}`),
    })) {
      out(line);
    }
    for (const one of orphans) out(`[merge-slot] ${one.words} -- the next take clears it`);
    for (const line of baseRedLines(parseBaseRed(readCoordination(root, { strict: false }).files[BASE_RED_FILE]))) {
      out(line);
    }
    const problems = queueProblems(state.entries);
    for (const problem of problems) out(`[merge-slot] PROBLEM: ${describeProblem(problem)}`);
    if (problems.length) process.exitCode = 1;
    return;
  }
  if (command === 'release') {
    const named = optionValue(rest, '--ticket');
    if (named !== undefined && !TICKET_PATTERN.test(named)) {
      throw new RefusalError(`--ticket takes a ticket id like ${TASK_PREFIX}-12, not "${named}".`);
    }
    const all = rest.includes('--all');
    const result = await releaseSlot(root, { lane, ticket: named ?? '', all, caller: callerCheckout(root) });
    const ownTicket = !named && !all ? callerTicketOf(root, callerCheckout(root)) : null;
    if (result.status === 'absent') {
      out(`[merge-slot] nothing to release: ${ownTicket ? `${ownTicket} has no line` : `${lane} is not in the queue`}.`);
    }
    else if (result.status === 'kept') {
      out(`[merge-slot] nothing released: ${lane} has no line for ${named}; its line for ${result.entry.ticket} stays.`);
    } else if (all) {
      out(`[merge-slot] ${lane} gave up ${result.count} ${result.count === 1 ? 'line' : 'lines'} of the queue${result.status === 'released' ? '; the slot passes on' : ''}.`);
    } else if (result.status === 'released') {
      const held = result.entry.ticket === NO_TICKET ? 'its branch' : result.entry.ticket;
      const told =
        result.landed === null
          ? `gives up the slot of ${held}, but cannot tell whether it landed on ${baseRef(root)}`
          : result.landed
            ? `landed ${held} on ${baseRef(root)}`
            : `gives up the slot of ${held}, which did not land on ${baseRef(root)}`;
      out(`[merge-slot] released: ${lane} ${told}; the slot passes on.`);
      if (result.landed === true) out(fastForwardMain(root).line);
      if (
        result.landed === true &&
        result.entry.ticket !== NO_TICKET &&
        !walkOfLane(root, lane, callerCheckout(root), result.entry.ticket)
      ) {
        const forgotten = forgetClaim(root, result.entry.ticket, `landed on ${baseBranch(root)}`);
        if (forgotten) out(`[merge-slot] ${TICKET_CLAIMS_FILE} still names ${result.entry.ticket} -- ${forgotten}`);
      }
    } else out(`[merge-slot] ${messageLabel(result.entry)} leaves the queue: ${lane} was not at the front.`);
    if (result.status === 'released') {
      const branches = cleanup(root, result.entry);
      for (const line of branches.done) out(line);
      for (const line of branches.problems) err(line);
    }
    return;
  }
  try {
    assertBase(root);
  } catch (err) {
    if (err instanceof TargetError) throw new RefusalError(err.message);
    throw err;
  }
  const ticket = optionValue(rest, '--ticket') ?? NO_TICKET;
  if (ticket !== NO_TICKET && !TICKET_PATTERN.test(ticket)) {
    throw new RefusalError(`--ticket takes a ticket id like ${TASK_PREFIX}-12, not "${ticket}".`);
  }
  let park = rest.includes('--park');
  if (park) {
    if (ticket === NO_TICKET) throw new RefusalError(`--park needs --ticket <ID>: a parked line is the line of a ticket.\n${USAGE}`);
    if (!envOf('LANE')?.trim()) {
      out('[merge-slot] note: --park needs a lane session (FLOW_LANE is not set); waiting as a plain take.');
      park = false;
    }
  }
  const follower = park || !follow ? null : follow({ lane, ticket: ticket === NO_TICKET ? '' : ticket });
  const taken = await takeSlot(root, {
    lane,
    ticket,
    park,
    fixesBase: optionValue(rest, '--fixes-base') ?? false,
    out,
    walk: Boolean(walkOfLane(root, lane, callerCheckout(root), ticket)),
    codeCheck: follower ? followCode(follower, out) : null,
    resumed: Boolean(follower?.previous),
  });
  if (taken === 'parked') process.exitCode = PARK_EXIT;
}

function reportRefusal(err) {
  writeLine(2, `\n  ${err.message.split('\n').join('\n  ')}\n`);
}

async function main() {
  migrateFlowState();
  try {
    await run(process.argv.slice(2), {
      follow: ({ lane, ticket }) => {
        const follower = codeFollower({
          kind: 'take',
          lane,
          ticket,
          stateRoot: startRoot(),
          codeRoot: FLOW_ROOT,
          baseRef: baseRef(startRoot()),
        });
        delete process.env[STARTED_ENV];
        return follower;
      },
    });
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
    reportRefusal(err);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
