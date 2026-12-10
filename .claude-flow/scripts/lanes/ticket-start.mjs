#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Claims a ticket for this lane and opens its worktree; also offers the lane its next ticket, and lists, counts and
 * releases claims. Every form takes `--root <dir>` (default: the git top level of the working directory). How a claim
 * decides is .claude-flow/rules/flow/5-worker/03-claim.md, how the next ticket is chosen 5-worker/01-take.md.
 *
 * A start, --adopt and --next are a lane's runner's alone (Start alone included): FLOW_LANE must name a lane,
 * `lane-…` or `ticket-…`; any other caller is refused (exit 1) and pointed to `worker.mjs ticket-start <ID>`.
 *
 *   ticket-start.mjs <ID> [--pool-claim]
 *     Run in the starting checkout. Checks the usage against the reserve lines and the estimate against the rest up
 *     to the week stop (`usage:` lines; 5-worker/02-usage-check.md), claims, makes the worktree on the claim branch,
 *     runs the setup hook and the sandbox's up, and prints, last, `worktree: <dir>` (a stacked start first prints
 *     `stacked on <ID> at <tip>`). A ticket a worktree here already claims prints the same last line and creates
 *     nothing; one the starting checkout itself claims prints only that it is claimed there. A failed setup rolls back
 *     claim, worktree, instance, slot and branch. --pool-claim is a pool lane's claim: a reading at a reserve line or
 *     an estimate over the remainder refuses it. A `lane-…` lane's claim is always one. A `ticket-…` lane's claim
 *     without it is Start alone's: it goes ahead past both lines and the fit, each named in a `warning` line.
 *   ticket-start.mjs <ID> --adopt
 *     The step of `worker.mjs ticket-takeover --adopt`, in the ticket's own lane: takes over another lane's claim,
 *     opening a worktree on its branch and committing `docs(tasks): take over <id> (<ID>)` with `Taken-from:` and a
 *     work-log line on top, pushed as a fast-forward.
 *   ticket-start.mjs --next --pool <lane id> [--skip <ID>]…
 *     Prints one ticket as `<ID>\t<title>[\t<from>]`: the current branch's claim, `(resume)`; else the first ready
 *     ticket of that lane's pools in order, `(pool <name>)`. --skip leaves a ticket out. Stacking on a
 *     parked ticket adds a `stacking:` line on stderr. Nothing ready prints `No claimable ticket …`.
 *   ticket-start.mjs --block
 *     Prints the lane and every block's state.
 *   ticket-start.mjs --claims [--fetch-once]
 *     One tab-separated line per claim on origin (ID, title, branch, author, date, lane, block). Brings TICKET-CLAIMS
 *     in line with the claim branches and their open pull requests, sweeps RESERVED in a commit of its own
 *     (`coordination: RESERVED lets go of <IDs>, their tickets are on <base>`), and names on stderr a branch that
 *     outlived its merge, with the command that deletes it. A branch outlived its landing when its ticket on
 *     origin/<base> reads anything but `wip` and every patch of the branch is there (`git cherry`), or a squash commit
 *     there carries its claim (same ticket and `Claimed-on:` lane, after the claim commit) and agrees with its tip on
 *     every path the branch or the squash touched; on every path where a merge commit of the branch differs from
 *     `git merge-tree` of its parents, the tip must hold what origin/<base> holds or what a commit of origin/<base> the
 *     branch lacks wrote. A merge that cannot be read so (an octopus, a failed merge-tree) keeps the claim. Whatever
 *     the ticket's status there, a branch also loses its claim once every path a commit of the branch touched reads
 *     at the tip as a blob the base branch holds or once wrote, or once its tip heads, or is an ancestor of the head
 *     of, a pull request of its name merged into the base (one `gh pr list --state merged` per checkout, kept 60 s).
 *   ticket-start.mjs --held [--fetch-once]
 *     One JSON line `{ lane, limit, held }`: the lane's ticket limit (laneTicketLimit) and each ticket it holds with
 *     branch and state (heldState).
 *   ticket-start.mjs --release <ID> [--hard]
 *     On the claiming branch: withdraws this lane's claim from origin with a lease, deletes the local branch, and
 *     leaves the tree on the base branch or detached at origin/<base>. The lease is on the branch's upstream, else
 *     origin/<name>, so a release works after a rebase. A branch origin already lost is only deleted here; a remote
 *     branch of another lane's claim, or one holding more than the claim commit, is refused and nothing is touched;
 *     a local branch that cannot be deleted after the remote delete is named with its `git branch -D`. --hard is the
 *     step of `worker.mjs ticket-takeover --discard`, in the ticket's own lane: deletes another lane's claim branch.
 *
 * --fetch-once does not retry a network failure of the fetch (otherwise retried for about half a minute); `--block`
 * alone reads the same way. A refused fetch reads `git fetch --prune origin failed[ after <n> tries]`, git's last
 * error below it (lib/worktrees.mjs, retryFetch).
 * Any other argument is refused as `Unknown argument`, exit 2.
 *
 * The lane: FLOW_LANE, else in a Claude Code session `session-` and ten hex digits of a sha256 of
 * CLAUDE_CODE_SESSION_ID, both kept with host in flow-lanes.json of the common git dir; else the checkout's
 * directory name and six random hex digits, kept with the host in `<git dir>/flow-lane.json`. FLOW_TICKET_HOST overrides
 * the host; FLOW_LANE_LOG_FD names the fd for the fetch retries, else stderr, each line `[ticket-start hh:mm] <line>`.
 *
 * Only a branch whose name carries the ticket's ID claims it; a board branch (`board/…`, `docs/tasks-…`, `docs/uat-…`,
 * `docs/needs-input-…`) claims nothing. Claimed-by is `<user slug>@<host>`, the slug the git user name folded to
 * lower-case ASCII with hyphens (userSlug of coordination.mjs: `Jörg Weiß` gives `joerg-weiss`), so no space or
 * umlaut reaches a trailer; only Claimed-on tells two workers of one machine apart.
 *
 * The claim commit is made by git plumbing: the ticket of origin/<base>, flipped to `wip` by flip-task-status.mjs in
 * a temporary folder, goes through a temporary index and `commit-tree` on origin/<base>, so no hook runs. A failed
 * flip or commit is exit 1 with its first error line. The push is
 * `git push --force-with-lease=refs/heads/<branch>: -u origin <branch>` (a lease on the kept tip over a kept branch).
 * Over a kept branch the kept code follows in one local commit, `Kept-from: <branch> <tip>`; kept code that conflicts
 * with the base branch is claimed all the same: the paths in conflict stand as on the base branch in that commit
 * (`Kept-conflicts: <paths>`), the start prints them with their kind, the ticket gets a work-log line naming them, and
 * after the setup, the instance and a stacking the start runs `git merge --squash --no-commit <kept tip>` in the
 * worktree, so their conflict stands there unmerged, for the session to settle; when it cannot, it says so, and the
 * work-log line names that merge for the session to run.
 * A push that fails asks origin by the claim commit whether it landed anyway: landed, the start goes on and the branch
 * tracks origin/<branch>; not landed, the local branch goes and nothing is claimed; origin unanswerable, the branch
 * stays and the start says the claim is unverified, to check with --claims. --adopt and a resumed claim whose push
 * cannot be verified, or whose check after the push fails, keep their worktree, or the starting checkout, with the
 * claim on the named branch; the message says how to check it against origin.
 *
 * A lost race withdraws this lane's claim with a lease on its own sha: exit 3 while a rival claim stands, exit 1 when
 * a fresh fetch shows none (`both claims withdrew -- run it again`). A delete that fails is exit 1 with
 * WithdrawPushFailedError (the remote refused, or the lease failed because the branch moved) or WithdrawIncompleteError
 * (the remote delete worked, the local branch stayed); its text gives `git push
 * --force-with-lease=refs/heads/<branch>:<sha> origin :refs/heads/<branch>` and `git branch -D <branch>`, after a
 * failed lease first `git ls-remote origin refs/heads/<branch>`. --claims drops the line once the branch is gone.
 *
 * A start or a resume that meets its branch in a state it cannot claim from names the fix: a rival's open claim
 * (`--release <ID>` by its holder); origin's branch of that name claimed by another lane (rename or delete the local
 * branch); a claim rewritten here since its push (`git push --force-with-lease origin <branch>`); a claim origin never
 * saw that raced on its push (withdrawn, the worktree kept); a local claim branch with no worktree (`git worktree add`,
 * or delete it); another lane's local claim branch, held while that lane's runner lives or the branch is an open claim
 * on origin (exit 3), else a leftover (`git branch -D`, exit 1); a branch origin had and lost (`is gone from origin`:
 * merged, the teardown hook; released, --release).
 *
 * Exit codes: 0 done, nothing ready included. 1 any other refusal or failure, named on stderr. 2 a wrong call.
 * 3 (TICKET_REFUSED_EXIT, a start by ID) with `refused: <reason>` on stdout: the ticket cannot be claimed, by its own
 * status, mode or open depends, or because another lane holds it (claim, worktree, hold, lost race). A ticket
 * no longer `todo` or `reopened` reads `` `<status>` on origin/<base> since it was offered``; a claim on origin by
 * this lane itself is exit 1.
 * 4 (RESERVE_EXIT) and 11 (FIVE_HOURS_EXIT) with a `reserve:` line: a --pool-claim at the week's or the five hours'
 * reserve line.
 * 12 (LANE_LIMIT_EXIT) with a `limit:` line: the lane holds its ticket limit, nothing was made; a claim it already
 * holds still resumes. 13 (FIT_EXIT) with a `fit:` line naming the four numbers: a --pool-claim whose estimate exceeds
 * the remainder; nothing was made.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { FILES, envOf, stateFileExists, stateFileIn, writeStateFile } from '../lib/names.mjs';
import { readTyped, typedJson } from '../lib/typed.mjs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';

import { assertBase, baseBranch, baseRef } from '../lib/base-branch.mjs';
import { TargetError, gitPaths, isLinkedWorktree, mainCheckoutRoot } from '../lib/slots.mjs';
import { flowCommand, flowScript } from '../lib/roots.mjs';
import { hookText } from '../lib/sandbox.mjs';
import {
  FETCH_REFUSED,
  deleteBranchIfExists,
  localBranches,
  planSteps,
  hostHeld,
  reserveSlot,
  retryFetch,
  FETCH_SHORT,
  runPlanStep,
  sandboxRefusal,
  sleepMs,
  teardownWorktree,
  ticketWorktree,
  readMarker,
  worktreesOf,
  writeMarker,
} from '../lib/worktrees.mjs';
import {
  laneIdForSession,
  lanesPath,
  sessionIdOf,
  updateLane,
} from '../lib/lane-store.mjs';
import {
  TICKET_CLAIMS_FILE,
  CLAIM_UNKNOWN,
  COORDINATION_BRANCH,
  claimsDecision,
  dropClaim,
  holdClaim,
  isClaim,
  keepClaim,
  RESERVED_FILE,
  isSingleTicketLane,
  sweepReservedText,
  ticketIdsOnBase,
  writeCoordination,
  userSlug,
} from './coordination.mjs';
import { appendWorkLogLine, logStamp } from '../lib/take-refusal.mjs';
import { mainCheckoutOf } from '../lib/main-checkout.mjs';
import { laneIdOf, readParked } from '../lib/parked.mjs';
import { liveLaneRunners } from '../lib/lane-pids.mjs';
import { RUNTIME_FOLDER, runtimeOf } from '../lib/runtime.mjs';
import { laneTempOf } from '../lib/temp-dirs.mjs';
import {
  FIT_EXIT,
  FIVE_HOURS_EXIT,
  LANE_LIMIT_EXIT,
  RESERVE_EXIT,
  claimsOfAccount,
  heldState,
  laneTicketLimit,
  limitWords,
  lineFromOf,
  needsPerson,
  restPath,
} from './limits.mjs';
import { paneAlive, paneOf } from './session.mjs';
import { readLaneFile } from '../lib/lane-files.mjs';
import { advanceStart, dropStart, patchStart, writeStart } from './lane-start.mjs';
import { offerFromPool, walkLane } from './pools.mjs';
import {
  SUBSCRIPTIONS,
  claimCheck,
  describeStop,
  describeUsage,
  describeFit,
  describeWarning,
  freshReading,
  probe,
  readAccount,
  readRecords,
  record,
  runningReading,
  spentLocally,
  ticketFields,
  usageStore,
  weekLineOf,
  weekTotal,
} from './usage.mjs';
import { spentFrom, usageEntries } from './usage-record.mjs';
import { ticketIdsOfSubject } from '../lib/branch-tickets.mjs';
import {
  FORMER_TICKETS_PATH,
  FORMER_TICKET_PATH_PATTERN,
  TICKETS_PATH,
  TICKET_REFUSED_EXIT,
  formerTicketPathOf,
  isTicketPath,
  readFrontmatter,
  STARTABLE_STATUSES,
  ID_FRAGMENT,
  ID_PATTERN,
  TASK_PREFIX,
  ticketPathOf,
} from '../lib/read-tickets.mjs';
import { DELIVERED_STATUSES, MODES } from '../lib/board-vocabulary.mjs';
import { blockLabel, blockNamed, readPlan, ticketsOnBase } from '../lib/plan.mjs';

const BOARD = flowScript('tickets');

export const TYPES = ['feat', 'fix', 'docs', 'perf', 'refactor', 'test', 'build', 'ci', 'chore'];
const DEFAULT_TYPE = 'feat';
const MAX_BUFFER = 64 * 1024 * 1024;
const LANE_FILE = FILES.lane;
const LANE_BASE_MAX = 20;
const noClaimBranches = (root) => new Set(['origin', 'origin/HEAD', baseRef(root), `origin/${COORDINATION_BRANCH}`]);
const LANE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GIT_CONFIG_ARGS = [
  '-c',
  'color.ui=false',
  '-c',
  'color.advice=false',
  '-c',
  'core.pager=cat',
  '-c',
  'core.quotepath=false',
  '-c',
  'grep.lineNumber=false',
  '-c',
  'grep.column=false',
  '-c',
  'log.showSignature=false',
  '-c',
  'log.decorate=false',
];

export class RefusalError extends Error {}
export class ReserveStopError extends RefusalError {
  constructor(message, window) {
    super(message);
    this.window = window;
  }
}

export class FitRefusalError extends RefusalError {}

export class ClaimUnverifiedError extends RefusalError {}

export class TicketRefusalError extends RefusalError {
  constructor(message, reason) {
    super(message);
    this.reason = reason;
  }
}

export class ClaimPushedError extends Error {
  constructor(branch, message) {
    super(message);
    this.branch = branch;
  }
}

export class WithdrawPushFailedError extends Error {
  constructor(message, { branch }) {
    super(message);
    this.branch = branch;
  }
}

export class WithdrawIncompleteError extends Error {
  constructor(message, { branch, removeCommand }) {
    super(message);
    this.branch = branch;
    this.removeCommand = removeCommand;
  }
}

export function currentHostname() {
  return envOf('TICKET_HOST') || hostname();
}

function gitDirOf(root) {
  const dir = resolve(root, git(root, ['rev-parse', '--absolute-git-dir']).trim());
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

function commonDirOf(root) {
  const dir = resolve(root, git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim());
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

function changeLane(commonDir, id, change) {
  try {
    return updateLane(commonDir, id, change);
  } catch (err) {
    throw new RefusalError(err.message);
  }
}

function storedLane(root, id, { create }) {
  const commonDir = commonDirOf(root);
  const entry = changeLane(
    commonDir,
    id,
    (before) => before ?? (create ? { host: currentHostname() } : null),
  );
  const host = envOf('TICKET_HOST') || entry.host || hostname();
  return {
    id,
    storeId: id,
    host,
    path: lanesPath(commonDir),
    commonDir,
    lane: `${host}/${id}`,
  };
}

export function laneBaseOf(path) {
  const base = basename(resolve(path))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LANE_BASE_MAX)
    .replace(/-+$/, '');
  return base || 'lane';
}

// The checkout's lane, flow-lane.json, through its schema 'flow-lane'; one that cannot be read or does not match refuses.
function readCheckoutLane(path) {
  let data;
  try {
    data = readTyped(path, 'flow-lane');
  } catch (err) {
    throw new RefusalError(`${path} cannot be read (${err.message}) -- it holds this checkout's lane; fix or remove it.`);
  }
  return { id: data.id, host: data.host || null };
}

const writeCheckoutLane = (path, { id, host }, flag = 'w') => writeStateFile(path, typedJson({ id, host }, 'flow-lane', path), { flag });

export function laneState(root) {
  const fixed = envOf('LANE')?.trim();
  if (fixed) {
    if (!LANE_ID_PATTERN.test(fixed)) {
      throw new RefusalError(`FLOW_LANE="${fixed}" is no lane id -- lower case letters, digits and single hyphens.`);
    }
    return storedLane(root, fixed, { create: true });
  }
  const sessionId = sessionIdOf();
  if (sessionId) return storedLane(root, laneIdForSession(sessionId), { create: true });
  const gitDir = gitDirOf(root);
  const path = stateFileIn(gitDir, LANE_FILE);
  let state = stateFileExists(path) ? readCheckoutLane(path) : null;
  if (!state) {
    const fresh = { id: `${laneBaseOf(root)}-${randomBytes(3).toString('hex')}`, host: currentHostname() };
    try {
      writeCheckoutLane(path, fresh, 'wx');
      state = fresh;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      state = readCheckoutLane(path);
    }
  }
  const host = envOf('TICKET_HOST') || state.host || hostname();
  return {
    ...state,
    path,
    host,
    storeId: state.id,
    lane: `${host}/${state.id}`,
  };
}

export function resolveRoot(argv) {
  const at = argv.indexOf('--root');
  if (at !== -1) return resolve(argv[at + 1]);
  try {
    return execFileSync('git', [...GIT_CONFIG_ARGS, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: MAX_BUFFER,
      env: gitChildEnv(),
    }).trim();
  } catch {
    return process.cwd();
  }
}

export function gitChildEnv(base = process.env) {
  return { ...base, LC_ALL: 'C', LANGUAGE: '' };
}

function git(root, args) {
  return execFileSync('git', [...GIT_CONFIG_ARGS, ...args], {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: MAX_BUFFER,
    env: gitChildEnv(),
  });
}

function gitOrNull(root, args) {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}

function toText(v) {
  return Buffer.isBuffer(v) ? v.toString('utf-8') : typeof v === 'string' ? v : '';
}

function detail(err) {
  const text = toText(err?.stderr);
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^To\s/.test(l));
  const reasonLine = lines.find((l) => /^(!|error:|fatal:|hint:|remote:)/i.test(l));
  if (reasonLine) return reasonLine;
  if (lines.length) return lines[lines.length - 1];
  return String(err?.message ?? err).trim();
}

class FlipRefusedError extends Error {}

function flipDetail(err, path) {
  const lines = toText(err?.stderr)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const crashed = /^(file|node):/.test(lines[0] ?? '') && lines.find((l) => /^\w*Error: /.test(l));
  const reason = crashed || lines[0];
  if (!reason) return detail(err);
  return reason.includes(path) ? reason : `${reason} (${path})`;
}

function pushDetail(err) {
  const text = `${toText(err?.stdout)}\n${toText(err?.stderr)}`;
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^To\s/.test(l))
    .filter((l) => !/^error:\s*failed to push some refs/i.test(l));
  const first = lines.findIndex((l) => /^(!|ERROR\b|error:|fatal:)/.test(l));
  if (first >= 0) return lines.slice(first, first + 3).join('\n');
  if (lines.length) return lines.slice(-3).join('\n');
  return detail(err);
}

function isMissingPathError(err) {
  const text = toText(err?.stderr);
  return /does not exist in|exists on disk, but not/i.test(text || String(err?.message ?? ''));
}

function isLeaseRejection(err) {
  return /\[rejected\]|stale info/i.test(toText(err?.stderr));
}

function normalizeTicketContent(content) {
  let s = content;
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s.replace(/\r\n/g, '\n');
}

const LANE_LOG_FD = Number(process.env.FLOW_LANE_LOG_FD);
delete process.env.FLOW_LANE_LOG_FD;

export function laneLogLine(line, { fd = LANE_LOG_FD, write = writeSync, fallback = (text) => process.stderr.write(text) } = {}) {
  const text = `[ticket-start ${new Date().toTimeString().slice(0, 5)}] ${line}\n`;
  if (Number.isInteger(fd) && fd > 2) {
    try {
      write(fd, text);
      return;
    } catch {}
  }
  fallback(text);
}

export function fetchPrune(root, retry = {}) {
  const failed = retryFetch(() => {
    try {
      git(root, ['fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*']);
      return { status: 0 };
    } catch (err) {
      return { status: 1, stderr: toText(err?.stderr), err };
    }
  }, { say: laneLogLine, ...retry });
  if (failed) {
    const after = failed.tries > 1 ? ` after ${failed.tries} tries` : '';
    throw new RefusalError(`${FETCH_REFUSED}${after} -- no claim without a current view.\n${detail(failed.err)}`);
  }
}

export function slugify(title) {
  const words = String(title)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let slug = '';
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > 40) break;
    slug = next;
  }
  return slug || 'ticket';
}

export { ticketPathOf };
const CLAIM_SCOPES = [TICKETS_PATH, FORMER_TICKETS_PATH];
const claimPathsOf = (id) => [ticketPathOf(id), formerTicketPathOf(id)];
const isClaimPath = (path) => isTicketPath(path) || FORMER_TICKET_PATH_PATTERN.test(path);
export const branchName = (type, id, slug) => `${type}/${id.toLowerCase()}-${slug}`;

export function readFileAtRef(root, ref, path) {
  try {
    const raw = git(root, ['show', `${ref}:${path}`]);
    return normalizeTicketContent(raw);
  } catch (err) {
    if (isMissingPathError(err)) return null;
    throw new RefusalError(`could not read ${ref}:${path} -- ${detail(err)}`);
  }
}

export function ticketAtRef(root, ref, id) {
  const [path, content] = claimPathsOf(id)
    .map((one) => [one, readFileAtRef(root, ref, one)])
    .find(([, text]) => text !== null) ?? [null, null];
  if (content === null) return null;
  let parsed;
  try {
    parsed = readFrontmatter(content, `${ref}:${path}`);
  } catch (err) {
    throw new RefusalError(`${ref}:${path} could not be read -- ${err.message}`);
  }
  return { fields: parsed.fields, body: parsed.body, content };
}

export function workingTreeDirty(root) {
  return git(root, ['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean);
}

export function remoteBranches(root) {
  let out;
  try {
    out = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin']);
  } catch (err) {
    throw new RefusalError(`could not list remote branches -- ${detail(err)}`);
  }
  return out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((b) => !noClaimBranches(root).has(b));
}

function idFromTicketPath(path) {
  const id = path.slice(path.lastIndexOf('/') + 1, -3);
  return ID_PATTERN.test(id) ? id : null;
}

function changedTicketPaths(root, ref, pathScope, base = baseRef(root)) {
  let out;
  try {
    out = execFileSync(
      'git',
      [...GIT_CONFIG_ARGS, 'log', '--format=', '--name-only', '-z', `${base}..${ref}`, '--', ...[pathScope].flat()],
      {
        cwd: root,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: MAX_BUFFER,
        env: gitChildEnv(),
      },
    );
  } catch (err) {
    throw new RefusalError(`could not list ticket commits on ${ref} -- ${detail(err)}`);
  }
  const seen = new Set();
  for (const path of out.split('\0')) {
    if (path && isClaimPath(path)) seen.add(path);
  }
  return [...seen];
}

function gitCatFileBatch(root, requests) {
  if (requests.length === 0) return new Map();
  const input = requests.map((r) => `${r}\n`).join('');
  let out;
  try {
    out = execFileSync('git', [...GIT_CONFIG_ARGS, 'cat-file', '--batch'], {
      cwd: root,
      input,
      maxBuffer: MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: gitChildEnv(),
    });
  } catch (err) {
    throw new RefusalError(`could not read ticket files across branches -- ${detail(err)}`);
  }
  const buf = Buffer.isBuffer(out) ? out : Buffer.from(out, 'utf-8');
  const result = new Map();
  let offset = 0;
  let idx = 0;
  while (offset < buf.length && idx < requests.length) {
    const nl = buf.indexOf(0x0a, offset);
    if (nl === -1) break;
    const header = buf.slice(offset, nl).toString('utf-8');
    offset = nl + 1;
    const req = requests[idx++];
    if (header.endsWith(' missing')) {
      result.set(req, null);
      continue;
    }
    const parts = header.split(' ');
    const size = Number(parts[2]);
    const content = buf.slice(offset, offset + size).toString('utf-8');
    offset += size + 1;
    result.set(req, content);
  }
  return result;
}

const BOARD_BRANCH_PATTERN = /^(?:board\/|docs\/(?:tasks|uat|needs-input)-)/;

const branchOfRef = (ref) => ref.replace(/^refs\/remotes\/origin\//, '').replace(/^refs\/heads\//, '').replace(/^origin\//, '');

function ownTicketPaths(ref, paths) {
  if (ref === 'HEAD') return paths;
  const branch = branchOfRef(ref);
  const own = BOARD_BRANCH_PATTERN.test(branch) ? null : branchTicketIdLower(branch);
  return paths.filter((path) => own !== null && idFromTicketPath(path)?.toLowerCase() === own);
}

export function claimsAcrossRefs(root, refs, { pathScope = CLAIM_SCOPES, bases = new Map() } = {}) {
  const result = new Map(refs.map((ref) => [ref, new Map()]));
  if (refs.length === 0) return result;

  const pathsByRef = new Map();
  for (const ref of refs) {
    pathsByRef.set(ref, ownTicketPaths(ref, changedTicketPaths(root, ref, pathScope, bases.get(ref))));
  }

  const requests = [];
  for (const ref of refs) for (const path of pathsByRef.get(ref)) requests.push(`${ref}:${path}`);
  const blobs = gitCatFileBatch(root, requests);

  let i = 0;
  for (const ref of refs) {
    for (const path of pathsByRef.get(ref)) {
      const key = requests[i++];
      const content = blobs.get(key);
      if (content == null) continue;
      const id = idFromTicketPath(path);
      if (!id) continue;
      let status;
      let title = '';
      let effort = '';
      try {
        const { fields } = readFrontmatter(normalizeTicketContent(content), key);
        status = fields.status;
        title = fields.title ?? '';
        effort = fields.effort ?? '';
      } catch {
        status = 'unreadable';
      }
      if (status && !STARTABLE_STATUSES.includes(status)) {
        result.get(ref).set(id, { path, status, title, effort });
      }
    }
  }
  return result;
}

const claimedByTrailer = (root, host) => `${userSlug((gitOrNull(root, ['config', 'user.name']) ?? '').trim())}@${host}`;

function laneTrailerOf(body) {
  const match = /^Claimed-on:\s*(\S+)\s*$/m.exec(body);
  return match ? match[1] : null;
}

function blockTrailerOf(body) {
  const match = /^Block:\s*(.+?)\s*$/m.exec(body);
  return match ? match[1] : null;
}

function takenFromTrailerOf(body) {
  const match = /^Taken-from:\s*(\S+)\s*$/m.exec(body);
  return match ? match[1] : null;
}

function isLegacyLane(lane) {
  return !lane.includes('/');
}

function gitLogRecords(root, args) {
  let out;
  try {
    out = git(root, args);
  } catch (err) {
    throw new RefusalError(`could not read commit history -- ${detail(err)}`);
  }
  return out
    .split('\x1e')
    .map((r) => r.replace(/^\n+/, ''))
    .filter((r) => r.trim().length > 0)
    .map((r) => r.split('\x1f'));
}

export function claimCommit(root, ref, path) {
  let records;
  try {
    records = gitLogRecords(root, [
      'log',
      '--reverse',
      '--format=%H%x1f%aI%x1f%an%x1f%ae%x1f%B%x1e',
      `${baseRef(root)}..${ref}`,
      '--',
      ...[path].flat(),
    ]);
  } catch (err) {
    throw new RefusalError(`could not read the claim commit for ${path} on ${ref} -- ${detail(err)}`);
  }
  if (records.length === 0) return null;
  const claiming = records.filter((record) => laneTrailerOf(record.slice(4).join('\x1f')) !== null);
  const chosen = claiming.length > 0 ? claiming[claiming.length - 1] : records[0];
  const [sha, authorDate, authorName, authorEmail, ...bodyParts] = chosen;
  const body = bodyParts.join('\x1f');
  return {
    sha,
    authorDate,
    authorName,
    authorEmail,
    lane: laneTrailerOf(body),
    section: blockTrailerOf(body),
    takenFrom: takenFromTrailerOf(body),
  };
}

function claimsForId(root, id, { branches } = {}) {
  const refs = branches ?? remoteBranches(root);
  if (refs.length === 0) return [];
  const path = claimPathsOf(id);
  const byRef = claimsAcrossRefs(root, refs, { pathScope: path });
  const claims = [];
  for (const ref of refs) {
    const claim = byRef.get(ref)?.get(id);
    if (!claim) continue;
    const commit = claimCommit(root, ref, path);
    if (!commit) continue;
    claims.push({ id, branch: ref, status: claim.status, ...commit });
  }
  return withoutLandedClaims(root, claims);
}

function claimedByText(claims) {
  return `claimed by ${claims
    .map((c) => `lane ${idOfLane(c.lane) ?? 'unknown'} on ${String(c.branch).replace(/^origin\//, '')}`)
    .join(', ')}`;
}

function describeClaim(c) {
  return `  ${c.branch} (\`${c.status}\`), claimed by ${c.authorName} <${c.authorEmail}> on ${c.authorDate}`;
}

export function checkClaimable(root, id) {
  fetchPrune(root);

  const onBase = ticketAtRef(root, baseRef(root), id);
  if (!onBase) throw new RefusalError(`${id}: no such ticket on ${baseRef(root)} -- merge its creation first.`);
  if (!STARTABLE_STATUSES.includes(onBase.fields.status)) {
    throw new TicketRefusalError(
      `${id} is \`${onBase.fields.status}\` on ${baseRef(root)}, not \`todo\` or \`reopened\`.`,
      `\`${onBase.fields.status}\` on ${baseRef(root)} since it was offered`,
    );
  }

  const claims = claimsForId(root, id);
  if (claims.length) {
    const text = [`${id} is already claimed on:`, ...claims.map(describeClaim)].join('\n');
    const me = laneState(root);
    if (claims.some((claim) => claim.lane === me.lane)) throw new RefusalError(text);
    throw new TicketRefusalError(text, claimedByText(claims));
  }

  checkLaneMayClaim(root, id);
  return onBase;
}

export const ticketLaneId = (id) => `ticket-${id.toLowerCase()}`;

function currentRef(root) {
  const branch = gitOrNull(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (branch) return { ref: branch.trim(), detached: false };
  return { ref: git(root, ['rev-parse', 'HEAD']).trim(), detached: true };
}

function switchToRef(root, previous) {
  if (previous.detached) git(root, ['switch', '-q', '--detach', previous.ref]);
  else git(root, ['switch', '-q', previous.ref]);
}

function localBranchExists(root, branch) {
  try {
    git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

function remoteBranchState(root, branch, sha) {
  let out;
  try {
    out = git(root, ['ls-remote', 'origin', `refs/heads/${branch}`]);
  } catch {
    return 'unknown';
  }
  const line = out.split('\n').find(Boolean);
  if (!line) return 'not-landed';
  return line.split('\t')[0].trim() === sha ? 'landed' : 'diverged';
}

function adoptLandedPush(root, branch) {
  try {
    git(root, ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
    git(root, ['branch', '-q', `--set-upstream-to=origin/${branch}`, branch]);
  } catch {}
}

function liveLaneIds(root) {
  let trees = [];
  try {
    trees = worktreesOf(root);
  } catch {}
  return new Set(liveLaneRunners(runtimeOf(trees[0]?.path ?? root)).map((runner) => runner.id));
}

function openClaimBranches(root, id) {
  try {
    return new Set(claimsForId(root, id).map((open) => open.branch));
  } catch {
    return new Set();
  }
}

function localClaimHeld(root, id, branch, owner, live = liveLaneIds(root)) {
  return live.has(idOfLane(owner)) || openClaimBranches(root, id).has(`origin/${branch}`);
}

function localBranchTaken(root, id, branch, { justCreated = false } = {}) {
  const theirs = claimCommit(root, `refs/heads/${branch}`, claimPathsOf(id));
  if (theirs?.lane && theirs.lane !== laneState(root).lane) {
    if (justCreated || localClaimHeld(root, id, branch, theirs.lane)) {
      return new TicketRefusalError(
        `${id} is claimed on ${branch} by lane ${theirs.lane} on this machine since ${theirs.authorDate} -- it is that lane's. Work another ticket.`,
        `claimed by lane ${theirs.lane} on ${branch} since ${theirs.authorDate}`,
      );
    }
    return new RefusalError(
      `${id}: the local branch ${branch} of lane ${theirs.lane} is a leftover with no claim on origin and no live runner -- ` +
        `remove it (git branch -D ${branch}) and start the ticket again.`,
    );
  }
  return new RefusalError(
    `a local branch named ${branch} already exists -- remove it (git branch -D ${branch}) and start the ticket again.`,
  );
}

export function claimBranchFor(root, id) {
  const onBase = ticketAtRef(root, baseRef(root), id);
  if (!onBase) throw new RefusalError(`${id}: no such ticket on ${baseRef(root)} -- merge its creation first.`);
  const named = branchName(DEFAULT_TYPE, id, slugify(onBase.fields.title ?? id));
  const onOrigin = new Set(remoteBranches(root));
  let branch = named;
  for (let n = 2; onOrigin.has(`origin/${branch}`); n += 1) branch = `${named}-${n}`;
  if (localBranchExists(root, branch)) throw localBranchTaken(root, id, branch);
  return branch;
}

/**
 * The branch on origin that keeps the code of `id` at needs-input: its ticket reads `needs-input` on it and it carries
 * a claim commit of `id`. Null when there is none; refused when there are several, which only a person can settle.
 */
export function keptBranchOf(root, id) {
  const refs = remoteBranches(root);
  if (refs.length === 0) return null;
  const path = claimPathsOf(id);
  const byRef = claimsAcrossRefs(root, refs, { pathScope: path });
  const kept = [];
  for (const ref of refs) {
    if (!isKeptClaim(byRef.get(ref)?.get(id))) continue;
    if (!isKeptBranchName(root, ref.replace(/^origin\//, ''), id)) continue;
    const commit = claimCommit(root, ref, path);
    if (!commit?.lane) continue;
    kept.push({ branch: ref.replace(/^origin\//, ''), tip: git(root, ['rev-parse', '--verify', `${ref}^{commit}`]).trim(), lane: commit.lane ?? null });
  }
  if (kept.length > 1) {
    throw new RefusalError(
      `${id}: ${kept.length} branches keep its code at needs-input (${kept.map((one) => one.branch).join(', ')}) -- keep one and ` +
        'delete the others on origin (git push origin --delete <branch>), then start the ticket again.',
    );
  }
  return kept[0] ?? null;
}

/**
 * The ticket's own branch, `<type>/<id>-<words>` (any ticket's ID when `id` is null), of a plain shape that no shell or
 * git option reads otherwise, and never the base branch.
 */
export function isKeptBranchName(root, branch, id = null) {
  const ticket = id ? id.toLowerCase() : '[a-z]+-[0-9]+';
  const shape = new RegExp(`^(?:${TYPES.join('|')})/${ticket}-[a-z0-9][a-z0-9._-]*$`);
  return shape.test(branch) && branch !== baseBranch(root) && gitOrNull(root, ['check-ref-format', '--branch', branch]) !== null;
}

/**
 * Where origin stands for a branch that keeps a ticket's code at needs-input, against the local tip `local`, whose own
 * claim lane is the one that may push over origin's tip:
 * `{ held }` when origin holds it; `{ push }`, the one push that may skip the gate, with a lease on exactly the oid read,
 * onto the branch's own ref; `{ moved }` when another lane's claim stands there now, which no push of this session may
 * overwrite; `{ unknown }` when origin cannot be read.
 */
export function keptOnOriginState(root, branch, id, local) {
  if (!isKeptBranchName(root, branch, id)) return { unknown: `${branch} is not ${id}'s own branch (<type>/${id.toLowerCase()}-…), so no push onto it is named` };
  const listed = gitOrNull(root, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]);
  if (listed === null) return { unknown: `origin cannot be read for ${branch}` };
  const tip = listed.split(/\s/)[0] || '';
  const push = (lease) => `git push --no-verify --force-with-lease=refs/heads/${branch}:${lease} origin refs/heads/${branch}:refs/heads/${branch}`;
  if (!tip) return { push: push('') };
  if (gitOrNull(root, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]) === null) {
    return { unknown: `origin's ${branch} cannot be fetched` };
  }
  if (gitOrNull(root, ['merge-base', '--is-ancestor', local, tip]) !== null) return { held: true, tip };
  if (gitOrNull(root, ['merge-base', '--is-ancestor', tip, local]) !== null) return { push: push(tip), tip };
  const theirs = claimCommit(root, tip, claimPathsOf(id))?.lane ?? null;
  const lane = claimCommit(root, local, claimPathsOf(id))?.lane ?? null;
  if (!lane || theirs !== lane) {
    return { moved: `origin's ${branch} is at ${tip.slice(0, 9)}, which the local branch does not hold and which carries ${theirs ? `the claim of ${theirs}` : 'no claim of this lane'}: no push from here may overwrite it -- settle the local commits by hand` };
  }
  return { push: push(tip), tip };
}

/** The kept tip a branch took over, from the `Kept-from:` line of its replay commit, while origin's branch is not it. */
export function keptFromOf(root, ref) {
  const values = gitOrNull(root, ['log', '--format=%(trailers:key=Kept-from,valueonly)', '--grep=^Kept-from: ', `${baseRef(root)}..${ref}`]);
  const match = (values ?? '').split('\n').map((line) => /^(\S+) ([0-9a-f]{40,64})$/.exec(line)).find(Boolean);
  return match ? { branch: match[1], tip: match[2] } : null;
}

/** A path as the flow prints or commits it: as it stands when plain, else JSON-quoted, so no byte of it acts on a terminal or a trailer. */
export function shownPath(path) {
  if (/^[\w./@+-][\w./@+=-]*$/.test(path)) return path;
  return JSON.stringify(path).replace(/[\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const inTree = (root, tree, path) => Boolean(gitOrNull(root, ['--literal-pathspecs', 'ls-tree', tree, '--', path])?.trim());

/**
 * The commit that carries the kept code onto a new claim: `git merge-tree` of the claim commit and the kept tip, the
 * ticket's own file taken from the claim commit. Returns `{ tree, conflicts, messages }`. A conflict elsewhere does not
 * stop the claim: those paths stand as on the base branch in `tree`, so the worktree's setup builds; `messages` is one
 * line per path with its kind, and the ticket's file gets a work-log line naming the files and the squash merge that
 * brings their conflict in, which the session settles first (07-analyse.md, the code kept at needs-input). The paths
 * come from whoever pushed the kept branch: read NUL-separated, never through git's quoting or its messages, matched
 * literally, and printed or committed only through shownPath.
 */
export function keptReplayTree(root, id, claimSha, kept, { at = new Date() } = {}) {
  let out;
  try {
    out = gitBytes(root, ['merge-tree', '-z', '--write-tree', '--name-only', '--no-messages', claimSha, kept.tip]);
  } catch (err) {
    if (err?.status !== 1 || !Buffer.isBuffer(err.stdout)) throw new RefusalError(`${id}: the code kept on ${kept.branch} could not be merged onto the claim -- ${detail(err)}`);
    out = err.stdout;
  }
  const [merged, ...conflicted] = nulFields(out);
  if (!/^[0-9a-f]{40,64}$/.test(merged ?? '')) throw new RefusalError(`${id}: git merge-tree gave no tree for ${kept.branch}.`);
  const own = new Set(claimPathsOf(id));
  const conflicts = [...new Set(conflicted)].filter((path) => !own.has(path));
  const onBase = treeEntries(root, claimSha);
  const inKept = treeEntries(root, kept.tip);
  const inMerge = treeEntries(root, merged);
  const messages = conflicts.map((path) => {
    const kind = onBase.has(path) && inKept.has(path) ? 'changed on both sides' : onBase.has(path) ? 'deleted in the kept code' : inKept.has(path) ? `deleted on ${baseBranch(root)}` : 'a file and a folder of one name';
    return `${shownPath(textOfPath(path))}: ${kind}`;
  });
  const stems = conflicts.filter((path) => !onBase.has(path) && !inKept.has(path)).map((path) => path.replace(/~[^/~]*$/, '')).filter((stem) => onBase.has(stem));
  const touched = [...own, ...conflicts, ...stems];
  const under = (path, roots) => roots.some((one) => path === one || path.startsWith(`${one}/`));
  const zero = '0'.repeat(merged.length);
  const removals = [...inMerge.keys()].filter((path) => under(path, touched)).map((path) => `0 ${zero}\t${path}\0`);
  const additions = [...onBase.entries()].filter(([path]) => under(path, touched)).map(([path, entry]) => `${entry}\t${path}\0`);
  const folder = claimTempFolder(root);
  try {
    const env = { GIT_INDEX_FILE: join(folder, 'index') };
    gitWith(root, ['read-tree', merged], env);
    for (const lines of [removals, additions]) {
      if (lines.length) gitBytes(root, ['update-index', '-z', '--index-info'], { env, input: Buffer.from(lines.join(''), 'latin1') });
    }
    if (conflicts.length) {
      const path = claimPathsOf(id).find((one) => onBase.has(one));
      const text = path ? git(root, ['show', `${claimSha}:${path}`]) : null;
      const logged = text === null ? null : appendWorkLogLine(text, keptConflictLogLine(root, kept, conflicts.map(textOfPath), at));
      if (logged !== null) {
        const ticket = join(folder, 'ticket.md');
        writeFileSync(ticket, logged);
        const blob = git(root, ['hash-object', '-w', '--', ticket]).trim();
        gitWith(root, ['update-index', '--add', '--cacheinfo', `${onBase.get(path).split(' ')[0]},${blob},${path}`], env);
      }
    }
    return { tree: gitWith(root, ['write-tree'], env).trim(), conflicts: conflicts.map(textOfPath), messages };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** git with its stdout as bytes, for paths that need not be UTF-8; `input` and `env` as execFileSync takes them. */
function gitBytes(root, args, { env = {}, input } = {}) {
  return execFileSync('git', [...GIT_CONFIG_ARGS, ...args], {
    cwd: root,
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    maxBuffer: MAX_BUFFER,
    env: gitChildEnv({ ...process.env, ...env }),
  });
}

/** The NUL-separated fields of git's -z output, each byte kept as one latin1 character, so a path round-trips exactly. */
const nulFields = (bytes) => bytes.toString('latin1').split('\0').filter(Boolean);

/** A path read by nulFields as text to show: its bytes read as UTF-8. */
const textOfPath = (path) => Buffer.from(path, 'latin1').toString('utf8');

/** Every blob and link of a tree, recursively: path (as nulFields keeps it) to `<mode> <type> <oid>`. */
function treeEntries(root, tree) {
  const entries = new Map();
  for (const field of nulFields(gitBytes(root, ['ls-tree', '-r', '-z', '--full-tree', tree]))) {
    const tab = field.indexOf('\t');
    if (tab > 0) entries.set(field.slice(tab + 1), field.slice(0, tab));
  }
  return entries;
}

/** The squash merge that brings the conflict of the kept code into a worktree, as the session runs it when the start could not. */
export const keptMergeCommand = (kept) => `git merge --squash --no-commit ${kept.tip}`;

/** The work-log line of a takeover whose kept code conflicts with the base branch: what the session settles first. */
export function keptConflictLogLine(root, kept, conflicts, at = new Date()) {
  return (
    `- ${logStamp(at)} — the claim took the code kept at needs-input on ${kept.branch} (${kept.tip.slice(0, 9)}) over; it ` +
    `conflicts with ${baseBranch(root)} in ${conflicts.map(shownPath).join(', ')}: in the takeover's commit they stand as on ` +
    `${baseBranch(root)}, and after the setup the start runs \`${keptMergeCommand(kept)}\` in the worktree; when their ` +
    'conflict is not there, run it yourself. Settle it first, before building on, and name the files and the decision here.'
  );
}

/**
 * Brings the conflict of a takeover into its worktree after the setup, the instance and a stacking: a squash merge of
 * the kept tip, uncommitted, its unmerged paths as git leaves them, so git refuses a commit until each is resolved and
 * binary and deleted files show as conflicts too; the ticket's own file is put back as the branch holds it. Merged
 * against what the worktree stands on, a stacked ticket's change stays. Returns null, or why it did not.
 */
export function mergeKeptConflicts(dir, id, kept) {
  try {
    git(dir, ['merge', '--squash', '--no-commit', kept.tip]);
  } catch (err) {
    if (err?.status !== 1 || !gitOrNull(dir, ['ls-files', '-u'])?.trim()) return firstLine(toText(err?.stderr).trim() || err);
  }
  try {
    for (const path of claimPathsOf(id)) {
      if (inTree(dir, 'HEAD', path)) git(dir, ['--literal-pathspecs', 'checkout', 'HEAD', '--', path]);
      else git(dir, ['--literal-pathspecs', 'rm', '-q', '-f', '--ignore-unmatch', '--', path]);
    }
  } catch (err) {
    return `the ticket's own file could not be put back (${firstLine(err)})`;
  }
  return null;
}

/** Puts the kept code onto the local claim branch, one commit on top of the claim commit; the push waits for the gate. */
export function replayKept(root, id, branch, claimSha, kept, replay) {
  const { tree, conflicts = [], messages = [] } = replay;
  if (git(root, ['rev-parse', `${claimSha}^{tree}`]).trim() === tree) return claimSha;
  const body = conflicts.length
    ? [`It conflicts with ${baseBranch(root)}: these paths stand as on ${baseBranch(root)}; the start brings their conflict into the worktree.`, ...messages].join('\n')
    : null;
  const sha = git(root, [
    'commit-tree',
    tree,
    '-p',
    claimSha,
    '-m',
    `chore(tasks): the code kept at needs-input, onto ${baseBranch(root)} (${id})`,
    ...(body ? ['-m', body] : []),
    '-m',
    [`Kept-from: ${kept.branch} ${kept.tip}`, ...(conflicts.length ? [`Kept-conflicts: ${conflicts.map(shownPath).join(', ')}`] : [])].join('\n'),
  ]).trim();
  git(root, ['update-ref', `refs/heads/${branch}`, sha, claimSha]);
  return sha;
}

/** Gives the kept tip its branch on origin back, under a lease on the claim commit that replaced it. */
export function restoreKept(root, id, branch, claimSha, kept) {
  try {
    git(root, ['push', '-q', '--no-verify', `--force-with-lease=refs/heads/${branch}:${claimSha}`, 'origin', `${kept.tip}:refs/heads/${branch}`]);
  } catch (err) {
    throw new WithdrawPushFailedError(
      `${id}: the claim on ${branch} is withdrawn here, but the code kept at needs-input (${kept.tip}) could not be put back on origin -- ` +
        `run: git push --no-verify --force-with-lease=refs/heads/${branch}:${claimSha} origin ${kept.tip}:refs/heads/${branch}\n${pushDetail(err)}`,
      { branch },
    );
  }
}

function claimTrailers(root, id) {
  const state = laneState(root);
  const trailers = [`Claimed-on: ${state.lane}`, `Claimed-by: ${claimedByTrailer(root, state.host)}`];
  const home = planSections(root).find((section) => section.rows.some((row) => row.id === id));
  if (home) trailers.push(`Block: ${home.id}`);
  return trailers;
}

function flipToWip(id, treeRoot, ticketPath) {
  try {
    execFileSync(process.execPath, [join(BOARD, 'flip-task-status.mjs'), 'wip', id, '--root', treeRoot], {
      cwd: treeRoot,
      stdio: 'pipe',
      maxBuffer: MAX_BUFFER,
    });
  } catch (err) {
    throw new FlipRefusedError(flipDetail(err, ticketPath));
  }
}

function claimCommitFailure(err) {
  return new RefusalError(
    `could not create the claim commit -- ${err instanceof FlipRefusedError ? err.message : detail(err)}`,
  );
}

function gitWith(root, args, env) {
  return execFileSync('git', [...GIT_CONFIG_ARGS, ...args], {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: MAX_BUFFER,
    env: gitChildEnv({ ...process.env, ...env }),
  });
}

function claimTempFolder(root) {
  let base = tmpdir();
  try {
    base = laneTempOf(root, laneState(root).id);
  } catch {}
  try {
    mkdirSync(base, { recursive: true });
  } catch {
    base = tmpdir();
  }
  return mkdtempSync(join(base, 'claim-'));
}

export function createClaimCommitAt(root, id, branch) {
  if (localBranchExists(root, branch)) throw localBranchTaken(root, id, branch);
  const trailers = claimTrailers(root, id);
  const folder = claimTempFolder(root);
  try {
    const base = git(root, ['rev-parse', '--verify', baseRef(root)]).trim();
    const path = claimPathsOf(id).find((one) => gitOrNull(root, ['cat-file', '-e', `${base}:${one}`]) !== null);
    if (!path) throw new RefusalError(`${id}: no such ticket on ${baseRef(root)} -- merge its creation first.`);
    const file = join(folder, 'tree', path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, git(root, ['show', `${base}:${path}`]));
    flipToWip(id, join(folder, 'tree'), path);
    const blob = git(root, ['hash-object', '-w', '--', file]).trim();
    const env = { GIT_INDEX_FILE: join(folder, 'index') };
    gitWith(root, ['read-tree', base], env);
    gitWith(root, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], env);
    const tree = gitWith(root, ['write-tree'], env).trim();
    const sha = gitWith(
      root,
      ['commit-tree', tree, '-p', base, '-m', `docs(tasks): start ${id.toLowerCase()} (${id})`, '-m', trailers.join('\n')],
      env,
    ).trim();
    try {
      git(root, ['update-ref', `refs/heads/${branch}`, sha, '']);
    } catch (err) {
      if (localBranchExists(root, branch)) throw localBranchTaken(root, id, branch, { justCreated: true });
      throw err;
    }
    return sha;
  } catch (err) {
    if (err instanceof RefusalError) throw err;
    throw claimCommitFailure(err);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function pushClaim(root, branch, { createOnly = false, over = null } = {}) {
  if (over) {
    git(root, ['push', '-q', '--no-verify', `--force-with-lease=refs/heads/${branch}:${over}`, '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
    return;
  }
  const lease = createOnly ? [`--force-with-lease=refs/heads/${branch}:`] : [];
  git(root, ['push', '-q', '--no-verify', ...lease, '-u', 'origin', branch]);
}

function pureClaimPaths(id) {
  return new Set([
    ...claimPathsOf(id),
    `${FORMER_TICKETS_PATH}/${TASK_PREFIX}/README.md`,
    'docs/tasks/TASKS.md',
  ]);
}

function isPureClaimCommit(root, sha, id) {
  let out;
  try {
    out = git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', sha]);
  } catch (err) {
    throw new RefusalError(`could not inspect the commit at ${sha} -- ${detail(err)}`);
  }
  const paths = out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (paths.length === 0) return false;
  const allowed = pureClaimPaths(id);
  return paths.every((p) => allowed.has(p));
}

function pureClaimTip(root, ref, id) {
  const ahead = git(root, ['rev-list', '--count', `${baseRef(root)}..${ref}`]).trim();
  if (ahead !== '1') return null;
  const sha = git(root, ['rev-parse', ref]).trim();
  return isPureClaimCommit(root, sha, id) ? sha : null;
}

function releasableTip(root, ref, id, commit) {
  if (!commit?.takenFrom) return pureClaimTip(root, ref, id);
  return null;
}

function branchUpstream(root, branch) {
  const up = gitOrNull(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{u}`]);
  const trimmed = up ? up.trim() : '';
  return trimmed && trimmed !== baseRef(root) ? trimmed : `origin/${branch}`;
}

function claimRivals(root, id, myBranch) {
  const myRef = `origin/${myBranch}`;
  return claimsForId(root, id, { branches: remoteBranches(root).filter((ref) => ref !== myRef) });
}

function describeRival(rival, id) {
  return `  ${rival.branch}: lane ${rival.lane ? laneLabel(rival.lane) : 'unknown'}, ${id}, the same ticket`;
}

function rivalRefusal(id, branch, rivals, verb) {
  return new RefusalError(
    [
      `${id}: ${branch} is not ${verb} -- another lane holds an open claim against it:`,
      ...rivals.map((rival) => describeRival(rival, id)),
      '',
      `Release one of them: this claim (${flowCommand('lanes/ticket-start.mjs')} --release ${id}, on ${branch}) or the other lane's ` +
        '(--release <ID>, by the lane that holds it) -- a ticket has one claim at a time.',
    ].join('\n'),
  );
}

export function checkResumedClaim(root, id, branch) {
  const rivals = claimRivals(root, id, branch);
  if (rivals.length > 0) throw rivalRefusal(id, branch, rivals, 'resumed');
}

function upstreamGone(root, branch) {
  const out = gitOrNull(root, ['for-each-ref', '--format=%(upstream)%09%(upstream:track)', `refs/heads/${branch}`]);
  const [upstream = '', track = ''] = (out ?? '').replace(/\n$/, '').split('\t');
  return upstream !== '' && track === '[gone]';
}

function patchIdOf(root, sha) {
  try {
    const shown = execFileSync('git', [...GIT_CONFIG_ARGS, 'show', '--format=', sha], {
      cwd: root,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_BUFFER,
      env: gitChildEnv(),
    });
    const out = execFileSync('git', ['patch-id', '--stable'], {
      cwd: root,
      input: shown,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      env: gitChildEnv(),
    });
    return out.split(' ')[0].trim() || null;
  } catch {
    return null;
  }
}

function stackedBranch(root, branch) {
  try {
    const entry = worktreesOf(root).find((one) => one.branch === branch && one.path);
    return entry ? Boolean(readMarker(entry.path)?.stackedOn?.tip) : false;
  } catch {
    return false;
  }
}

function sameClaimPatch(root, branch, local, theirs) {
  if (!local || !theirs || !stackedBranch(root, branch)) return false;
  const mine = patchIdOf(root, local.sha);
  return mine !== null && mine === patchIdOf(root, theirs.sha);
}

export function originVerdict(root, id, branch) {
  const path = claimPathsOf(id);
  const local = claimCommit(root, `refs/heads/${branch}`, path);
  if (!remoteBranches(root).includes(`origin/${branch}`)) {
    return { kind: 'absent', gone: upstreamGone(root, branch), local };
  }
  const carried =
    local !== null && gitOrNull(root, ['merge-base', '--is-ancestor', local.sha, `origin/${branch}`]) !== null;
  const theirs = claimCommit(root, `origin/${branch}`, path);
  if (!carried && sameClaimPatch(root, branch, local, theirs)) {
    return theirs?.lane && local?.lane && theirs.lane !== local.lane
      ? { kind: 'diverged', local, theirs, takenOver: true }
      : { kind: 'carried', local };
  }
  if (carried && theirs?.lane && local?.lane && theirs.lane !== local.lane) {
    return { kind: 'diverged', local, theirs, takenOver: true };
  }
  if (carried) return { kind: 'carried', local };
  return { kind: 'diverged', local, theirs };
}

function goneRefusal(id, branch) {
  return new RefusalError(
    [
      `${id}: ${branch} is gone from origin -- the claim was merged or released there, and it is not pushed again.`,
      `Merged: \`${hookText('teardown', { args: [id] })}\`, from the starting checkout, removes its worktree and branch. ` +
        `Released: \`${flowCommand('lanes/ticket-start.mjs')} --release ${id}\`, on ${branch}, removes the leftover local branch.`,
    ].join('\n'),
  );
}

function divergedRefusal(id, branch, verdict, where = null) {
  const theirs = verdict.theirs?.lane ?? null;
  const mine = verdict.local?.lane ?? null;
  if (verdict.takenOver) {
    return new RefusalError(
      [
        `${id}: ${branch} was taken over by lane ${laneLabel(theirs)} -- it is not this lane's (${laneLabel(mine)}) any more.`,
        'Stop working on it: nothing is resumed and nothing is pushed. The worktree here is left as it is.',
      ].join('\n'),
    );
  }
  if (theirs && mine && theirs !== mine) {
    return new RefusalError(
      [
        `${id}: origin already has a branch ${branch}, and its claim is lane ${laneLabel(theirs)}'s, not this lane's (${laneLabel(mine)}) -- ` +
          'it is not resumed, and nothing is pushed over it.',
        'Rename or delete the local branch and start the ticket again once that claim is merged or released.',
      ].join('\n'),
    );
  }
  return new RefusalError(
    [
      `${id}: origin holds another version of ${branch} than the claim commit here -- it was rewritten (rebased) here since the last push.`,
      `To go on, push the rewritten branch${where ? ` from ${where}` : ''}: git push --force-with-lease origin ${branch}`,
    ].join('\n'),
  );
}

function deleteRemoteClaim(root, id, branch, leaseSha, { recover = null } = {}) {
  try {
    git(root, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${leaseSha}`, 'origin', `:refs/heads/${branch}`]);
  } catch (err) {
    const remains = recover ? 'the claim stays on origin' : 'both claims remain';
    if (isLeaseRejection(err)) {
      const check = recover
        ? ` Check \`git ls-remote origin refs/heads/${branch}\` first; only if it is still this lane's claim, delete it with a lease on the sha ` +
          `it shows (${recover[0]
            .replace(/--force-with-lease=refs\/heads\/[^ :]+:[0-9a-f]+/, `--force-with-lease=refs/heads/${branch}:<that sha>`)})` +
          (recover.length > 1 ? `, then run: ${recover.slice(1).join(' ; ')}` : '')
        : '';
      throw new WithdrawPushFailedError(
        `${id}: could not delete ${branch} on origin -- the remote branch moved: another push landed on it ` +
          `after the last fetch, and ${remains}; resolve it by hand.${check}\n${pushDetail(err)}`,
        { branch },
      );
    }
    throw new WithdrawPushFailedError(
      recover
        ? `${id}: could not delete ${branch} on origin -- ${remains}. Once the remote accepts the delete, run: ${recover.join(' ; ')}\n${pushDetail(err)}`
        : `${id}: could not delete ${branch} on origin -- ${remains}. ` +
            `Run \`${flowCommand('lanes/ticket-start.mjs')} --release ${id}\` once the remote accepts the delete.\n${pushDetail(err)}`,
      { branch },
    );
  }
}

export function resolveAfterPush(root, id, myBranch, previous) {
  fetchPrune(root);
  const others = claimRivals(root, id, myBranch);
  if (others.length === 0) return { kind: 'clean', others: [] };

  const leaseSha = pureClaimTip(root, `origin/${myBranch}`, id);
  if (!leaseSha) return { kind: 'blocked', others };

  deleteRemoteClaim(root, id, myBranch, leaseSha);

  if (previous === null) return { kind: 'withdrawn', others };

  try {
    switchToRef(root, previous);
    git(root, ['branch', '-q', '-D', myBranch]);
  } catch (err) {
    throw new WithdrawIncompleteError(
      `${id}: the remote claim on ${myBranch} is withdrawn, but the local branch could not be removed -- ` +
        `run \`git branch -D ${myBranch}\` (after switching away from it) to finish.\n${detail(err)}`,
      { branch: myBranch, removeCommand: `git branch -D ${myBranch}` },
    );
  }

  return { kind: 'withdrawn', others };
}

function holdersText(rivals) {
  return rivals
    .map((rival) => {
      const lane = rival.lane ?? 'unknown';
      const on = String(rival.branch).replace(/^origin\//, '');
      return `claimed by lane ${lane} on ${on}${rival.authorDate ? ` since ${rival.authorDate}` : ''}`;
    })
    .join('; ');
}

function lostRace(root, id, branch, rivals) {
  let standing = [];
  try {
    fetchPrune(root);
    standing = claimsForId(root, id);
  } catch (err) {
    return new RefusalError(
      `${id}: ${branch} withdrew, but the claims that stand could not be read (${firstLine(err)}) -- run it again. Nothing was set up.`,
    );
  }
  if (standing.length === 0) {
    return new RefusalError(`${id}: both claims withdrew -- run it again. Nothing was set up.`);
  }
  return new TicketRefusalError(
    [
      `${id}: ${branch} lost the race -- another lane holds the ticket:`,
      ...rivals.map((rival) => describeRival(rival, id)),
      'Nothing was set up: no worktree, no install, no instance. Work another ticket.',
    ].join('\n'),
    holdersText(rivals),
  );
}

function dropLocalClaim(root, id, branch) {
  try {
    git(root, ['branch', '-q', '-D', branch]);
  } catch (err) {
    if (localBranchExists(root, branch)) {
      throw new WithdrawIncompleteError(
        `${id}: the claim attempt on ${branch} is withdrawn, but the local branch could not be removed -- ` +
          `run \`git branch -D ${branch}\` to finish.\n${detail(err)}`,
        { branch, removeCommand: `git branch -D ${branch}` },
      );
    }
  }
}

const recoverCommands = (branch, sha) => [
  `git push --force-with-lease=refs/heads/${branch}:${sha} origin :refs/heads/${branch}`,
  `git branch -D ${branch}`,
];

function testSeamClaimBarrier() {
  const barrier = envOf('CLAIM_BARRIER');
  if (!barrier) return;
  writeFileSync(`${barrier}.ready`, `${process.pid}\n`);
  for (let waited = 0; !existsSync(`${barrier}.go`) && waited < 60000; waited += 50) sleepMs(50);
}

export function claimTicket(root, id, branch, { kept = null } = {}) {
  testSeamClaimBarrier();
  const claimSha = createClaimCommitAt(root, id, branch);
  let replay = null;
  if (kept) {
    try {
      replay = keptReplayTree(root, id, claimSha, kept);
    } catch (err) {
      dropLocalClaim(root, id, branch);
      throw err;
    }
  }
  try {
    pushClaim(root, branch, kept ? { over: kept.tip } : { createOnly: true });
  } catch (pushErr) {
    const state = remoteBranchState(root, branch, claimSha);
    if (state === 'unknown') {
      throw new ClaimUnverifiedError(
        `could not push the claim -- ${pushDetail(pushErr)} -- could not verify whether the claim reached ` +
          `origin as ${branch}; check with --claims before starting again.`,
      );
    }
    if (state !== 'landed') {
      dropLocalClaim(root, id, branch);
      let rivals = [];
      if (state === 'diverged') {
        try {
          fetchPrune(root);
          rivals = claimsForId(root, id);
        } catch {}
      }
      if (rivals.length > 0) throw lostRace(root, id, branch, rivals);
      throw new RefusalError(
        state === 'diverged'
          ? kept
            ? `could not push the claim -- ${pushDetail(pushErr)} -- ${branch} moved on origin since it was read as the code kept at needs-input (${kept.tip.slice(0, 9)}); nothing is claimed, start the ticket again.`
            : `could not push the claim -- ${pushDetail(pushErr)} -- origin already holds a branch named ${branch}; nothing is claimed.`
          : `could not push the claim -- ${pushDetail(pushErr)} -- nothing is claimed.`,
      );
    }
    adoptLandedPush(root, branch);
  }
  let rivals;
  let tip = null;
  try {
    fetchPrune(root);
    tip = git(root, ['rev-parse', '--verify', `origin/${branch}`]).trim();
    rivals = claimRivals(root, id, branch);
  } catch (err) {
    withdrawRemote(root, id, branch, claimSha, kept);
    dropLocalClaim(root, id, branch);
    throw new RefusalError(
      `${id}: the claim on ${branch} could not be verified against origin -- ${detail(err)} -- it is withdrawn, nothing was set up.`,
    );
  }
  if (tip !== claimSha) {
    const theirs = claimCommit(root, `origin/${branch}`, claimPathsOf(id));
    rivals = [{ branch: `origin/${branch}`, lane: theirs?.lane ?? null, authorDate: theirs?.authorDate }, ...rivals];
  }
  if (rivals.length > 0) {
    if (tip === claimSha) withdrawRemote(root, id, branch, claimSha, kept);
    dropLocalClaim(root, id, branch);
    throw lostRace(root, id, branch, rivals);
  }
  recordClaim(root, id, branch, `refs/heads/${branch}`);
  const tookOver = kept ? { kept, replay, replayed: replayKept(root, id, branch, claimSha, kept, replay) } : {};
  return { branch, pushed: true, kind: 'clean', others: [], claimSha, ...tookOver };
}

function withdrawRemote(root, id, branch, claimSha, kept) {
  if (kept) restoreKept(root, id, branch, claimSha, kept);
  else deleteRemoteClaim(root, id, branch, claimSha, { recover: recoverCommands(branch, claimSha) });
}

export function releaseSetupClaim(root, id, branch, claimSha, kept = null) {
  const left = [];
  try {
    if (kept) restoreKept(root, id, branch, claimSha, kept);
    else deleteRemoteClaim(root, id, branch, claimSha, { recover: [recoverCommands(branch, claimSha)[0]] });
  } catch (err) {
    left.push(
      kept
        ? `the code kept at needs-input on ${branch} (${firstLine(err)}) -- once the kept tip is back on origin, ` +
            `\`${flowCommand('lanes/ticket-start.mjs')} --claims\` drops the line`
        : `the claim on origin and its ${TICKET_CLAIMS_FILE} entry (${firstLine(err)}) -- once the claim is deleted on origin, ` +
            `\`${flowCommand('lanes/ticket-start.mjs')} --claims\` drops the line`,
    );
    return left;
  }
  const dropped = forgetClaim(root, id, 'setup failed, the claim is released');
  if (dropped) left.push(`the ${TICKET_CLAIMS_FILE} entry of ${id} -- ${dropped}`);
  return left;
}

function pushAndCheckClaim(root, id, branch, claimSha, { previous, resumed = false }) {
  try {
    pushClaim(root, branch);
  } catch (pushErr) {
    const state = remoteBranchState(root, branch, claimSha);
    if (state === 'unknown') {
      throw new ClaimUnverifiedError(
        `could not push the claim -- ${pushDetail(pushErr)} -- could not verify whether the claim reached ` +
          `origin as ${branch}; ${resumed ? 'run --next again, which pushes and checks it.' : 'check with --claims before starting again.'}`,
      );
    }
    if (state === 'not-landed' || state === 'diverged') {
      if (resumed && state === 'diverged') {
        throw new RefusalError(
          `could not push the claim -- ${pushDetail(pushErr)} -- origin holds a different claim on ${branch}: another ` +
            'push landed there first. Nothing was pushed over it, and the local branch stays as it is; --next names whose claim it is.',
        );
      }
      if (resumed) {
        throw new RefusalError(
          `could not push the claim -- ${pushDetail(pushErr)} -- ${branch} stays as it is and origin has no claim; ` +
            'run --next again once the push works.',
        );
      }
      throw new RefusalError(`could not push the claim -- ${pushDetail(pushErr)} -- nothing is claimed.`);
    }
    adoptLandedPush(root, branch);
  }
  let result;
  try {
    result = resolveAfterPush(root, id, branch, previous);
  } catch (err) {
    if (err instanceof WithdrawPushFailedError || err instanceof WithdrawIncompleteError) throw err;
    throw new ClaimPushedError(
      branch,
      `the claim is pushed on ${branch}, but checking it against other claims failed -- ${detail(err)}`,
    );
  }
  if (result.kind === 'clean') recordClaim(root, id, branch);
  return { branch, pushed: true, ...result };
}

export function claimRecordOf(claim) {
  return {
    id: claim.id,
    lane: claim.lane ?? CLAIM_UNKNOWN,
    user: userSlug(claim.authorName),
    section: claim.section ?? CLAIM_UNKNOWN,
    since: claim.authorDate,
    branch: String(claim.branch ?? '').replace(/^origin\//, ''),
    size: claim.effort || CLAIM_UNKNOWN,
    status: claim.status ?? CLAIM_UNKNOWN,
    pr: claim.pr ?? CLAIM_UNKNOWN,
    title: claim.title ?? CLAIM_UNKNOWN,
  };
}

function claimOnHead(root, id, branch, ref = 'HEAD') {
  const commit = claimCommit(root, ref, claimPathsOf(id));
  const ticket = ticketAtRef(root, ref, id);
  return {
    id,
    branch,
    lane: commit?.lane ?? laneState(root).lane,
    authorName: commit?.authorName ?? '',
    authorDate: commit?.authorDate ?? new Date().toISOString(),
    section: commit?.section ?? sectionOfPlanRow(root, id),
    status: ticket?.fields.status ?? null,
    title: ticket?.fields.title ?? null,
    effort: ticket?.fields.effort ?? null,
  };
}

function sectionOfPlanRow(root, id) {
  try {
    const found = planSections(root).find((section) => section.rows.some((row) => row.id === id));
    return found?.id ?? found?.title ?? null;
  } catch {
    return null;
  }
}

export function writeClaimRecord(root, record, message) {
  return writeCoordination(
    root,
    claimsDecision((entries) => ({ ...keepClaim(entries, record), message })),
    {
      strict: [TICKET_CLAIMS_FILE],
      label: `the ${TICKET_CLAIMS_FILE} file`,
    },
  );
}

export function writeClaimHold(root, id, hold, message) {
  return writeCoordination(
    root,
    claimsDecision((entries) => ({ ...holdClaim(entries, id, hold), message })),
    {
      strict: [TICKET_CLAIMS_FILE],
      label: `the ${TICKET_CLAIMS_FILE} file`,
    },
  );
}

export function dropClaimRecord(root, id, message) {
  return writeCoordination(
    root,
    claimsDecision((entries) => ({ ...dropClaim(entries, id), message })),
    {
      strict: [TICKET_CLAIMS_FILE],
      label: `the ${TICKET_CLAIMS_FILE} file`,
    },
  );
}

const runtimeOfRoot = (root) => {
  try {
    return runtimeOf(mainCheckoutRoot(root));
  } catch {
    return runtimeOf(root);
  }
};

export function forgetClaim(root, id, why) {
  try {
    dropClaimRecord(root, id, `coordination: ${id} ${why}`);
    return null;
  } catch (err) {
    return firstLine(err);
  }
}

function recordClaim(root, id, branch, ref = 'HEAD') {
  try {
    const claim = claimOnHead(root, id, branch, ref);
    writeClaimRecord(root, claimRecordOf(claim), `coordination: ${id} claimed by ${claim.lane}`);
    return;
  } catch (failure) {
    console.error(
      `warning: ${id} is claimed, but ${TICKET_CLAIMS_FILE} on the coordination branch was not written -- ${firstLine(failure)}`,
    );
  }
}

function firstLine(err) {
  return String(err?.message ?? err).split('\n')[0];
}

export function releaseClaim(root, id) {
  fetchPrune(root);
  const current = currentRef(root);
  if (current.detached) {
    throw new RefusalError(`--release ${id}: HEAD is detached -- switch to the branch that claims ${id} first.`);
  }
  const branch = current.ref;
  const path = claimPathsOf(id);

  const byRef = claimsAcrossRefs(root, ['HEAD'], { pathScope: path });
  if (!byRef.get('HEAD')?.has(id)) {
    throw new RefusalError(
      `--release ${id}: ${branch} carries no claim commit for ${id} -- switch to the branch that claims it.`,
    );
  }
  if (branch === baseBranch(root)) {
    throw new RefusalError(`--release ${id}: ${baseBranch(root)} cannot claim a ticket -- switch to the branch that claims ${id}.`);
  }

  const commit = claimCommit(root, 'HEAD', path);
  const myEmail = git(root, ['config', 'user.email']).trim();
  if (!commit || commit.authorEmail !== myEmail) {
    const claimedBy = commit ? commit.authorEmail : 'unknown';
    throw new RefusalError(`--release ${id}: claimed by ${claimedBy}; only they release it.`);
  }

  if (!releasableTip(root, 'HEAD', id, commit)) {
    if (commit?.takenFrom) {
      throw new RefusalError(
        `--release ${id}: this claim was taken over from ${laneLabel(commit.takenFrom)} and carries its work, which a release would delete. ` +
          `To drop it all the same, on the operator's word: git push origin --delete ${branch}`,
      );
    }
    throw new RefusalError(`--release ${id}: your branch carries more than the claim; push or drop that work first.`);
  }
  if (workingTreeDirty(root).length) {
    throw new RefusalError(`--release ${id}: the working tree has changes -- commit, stash or drop them first.`);
  }

  const remoteRef = branchUpstream(root, branch);
  const remoteName = remoteRef.startsWith('origin/') ? remoteRef.slice('origin/'.length) : branch;
  const remoteExists = remoteBranches(root).includes(remoteRef);

  if (remoteExists) {
    const remoteCommit = claimCommit(root, remoteRef, path);
    const theirs = remoteCommit?.lane ?? null;
    const mine = commit.lane ?? null;
    if (theirs !== mine) {
      throw new RefusalError(
        `--release ${id}: ${remoteRef} carries a claim of another lane (${theirs ? laneLabel(theirs) : 'no lane'}), ` +
          `not this branch's (${mine ? laneLabel(mine) : 'no lane'}) -- another lane's claim is never deleted, ` +
          'and nothing was touched here either. Rename or delete the local branch by hand.',
      );
    }
    const remoteLease = releasableTip(root, remoteRef, id, remoteCommit);
    if (!remoteLease) {
      throw new RefusalError(
        `--release ${id}: ${remoteRef} holds more than the claim commit -- resolve it by hand before releasing.`,
      );
    }
    try {
      git(root, [
        'push',
        '-q',
        `--force-with-lease=refs/heads/${remoteName}:${remoteLease}`,
        'origin',
        `:refs/heads/${remoteName}`,
      ]);
    } catch (err) {
      if (isLeaseRejection(err)) {
        throw new WithdrawPushFailedError(
          `--release ${id}: could not delete ${remoteName} on origin -- the remote branch moved: another push ` +
            `landed on it after the last fetch, and the claim remains; resolve it by hand.\n${pushDetail(err)}`,
          { branch: remoteName },
        );
      }
      throw new WithdrawPushFailedError(
        `--release ${id}: could not delete ${remoteName} on origin -- the claim remains. ` +
          `Run --release ${id} again once the remote accepts the delete.\n${pushDetail(err)}`,
        { branch: remoteName },
      );
    }
  }

  try {
    try {
      git(root, ['switch', '-q', baseBranch(root)]);
    } catch {
      git(root, ['switch', '-q', '--detach', baseRef(root)]);
    }
    git(root, ['branch', '-q', '-D', branch]);
  } catch (err) {
    throw new WithdrawIncompleteError(
      `--release ${id}: ${remoteExists ? 'the remote claim is withdrawn' : 'there was nothing on origin to release'}, ` +
        `but the local branch ${branch} could not be removed -- run \`git branch -D ${branch}\` (after switching away ` +
        `from it) to finish.\n${detail(err)}`,
      { branch, removeCommand: `git branch -D ${branch}` },
    );
  }

  const forgotten = forgetClaim(root, id, 'is released');
  return { branch, remoteBranch: remoteName, remoteExisted: remoteExists, forgotten };
}

export const KEPT_STATUS = 'needs-input';

/** A branch whose ticket reads `needs-input` on it holds the code kept at needs-input: no claim, the next claim takes it over. */
export const isKeptClaim = (claim) => claim?.status === KEPT_STATUS;

function remoteClaims(root) {
  const branches = remoteBranches(root);
  const byRef = claimsAcrossRefs(root, branches, { pathScope: CLAIM_SCOPES });
  const claims = [];
  for (const ref of branches) {
    for (const [id, claim] of byRef.get(ref) ?? []) {
      if (isKeptClaim(claim)) continue;
      const commit = claimCommit(root, ref, claimPathsOf(id));
      if (commit) claims.push({ id, title: claim.title, effort: claim.effort, branch: ref, status: claim.status, ...commit });
    }
  }
  return claims;
}

const GH_TIMEOUT_MS = 20000;

function openPullRequests(root) {
  const numbers = new Map();
  let out;
  try {
    out = execFileSync('gh', ['pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,headRefName'], {
      cwd: root,
      encoding: 'utf8',
      timeout: GH_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_BUFFER,
    });
  } catch {
    return numbers;
  }
  try {
    for (const pull of JSON.parse(out)) {
      if (typeof pull?.headRefName === 'string' && Number.isInteger(pull?.number)) {
        numbers.set(pull.headRefName, `#${pull.number}`);
      }
    }
  } catch {}
  return numbers;
}

export function reconcileClaims(root, claims) {
  const pulls = openPullRequests(root);
  const records = claims.map((claim) => {
    const branch = String(claim.branch ?? '').replace(/^origin\//, '');
    return claimRecordOf({ ...claim, branch, pr: pulls.get(branch) ?? null });
  });
  const wanted = new Set(records.map((record) => record.id));
  return writeCoordination(
    root,
    claimsDecision((entries) => {
      let next = entries;
      let changed = false;
      for (const entry of entries) {
        if (!isClaim(entry) || wanted.has(entry.id)) continue;
        const dropped = dropClaim(next, entry.id);
        next = dropped.entries;
        changed = changed || dropped.changed;
      }
      for (const record of records) {
        const kept = keepClaim(next, record);
        next = kept.entries;
        changed = changed || kept.changed;
      }
      return {
        entries: next,
        changed,
        message: `coordination: ${TICKET_CLAIMS_FILE} is brought in line with the branches`,
      };
    }),
    {
      strict: [TICKET_CLAIMS_FILE],
      label: `the ${TICKET_CLAIMS_FILE} file`,
    },
  );
}

export function sweepReserved(root, { landed = ticketIdsOnBase(root, { fetch: true }) } = {}) {
  if (!landed) return { changed: false, removed: [] };
  let removed = [];
  const result = writeCoordination(
    root,
    (files) => {
      const swept = sweepReservedText(files[RESERVED_FILE], landed);
      if (!swept) return null;
      removed = swept.removed;
      return {
        files: { [RESERVED_FILE]: swept.text },
        message: `coordination: RESERVED lets go of ${swept.removed.join(', ')}, their tickets are on ${baseBranch(root)}`,
      };
    },
    { strict: false, label: 'the reserved ticket numbers' },
  );
  return { changed: result.changed, removed: result.changed ? removed : [] };
}

export function listClaims(root, { landed = null, retry = {} } = {}) {
  fetchPrune(root, retry);
  return claimsListed(root, landed);
}

const claimEndsAt = (status) => status !== null && status !== 'wip';

const pathsOf = (out) => (out === null ? null : out.split('\0').filter(Boolean));

function squashLandings(root) {
  const landings = [];
  const records = gitLogRecords(root, [
    'log',
    '--format=%H%x1f%s%x1f%B%x1e',
    '--grep=^\\* docs(tasks): start ',
    '--grep=^\\* docs(tasks): take over ',
    baseRef(root),
  ]);
  for (const [sha, subject, ...bodyParts] of records) {
    const named = ticketIdsOfSubject(subject);
    if (!named.length) continue;
    for (const entry of claimsInSquashBody(bodyParts.join('\x1f'), named)) {
      if (entry.lane) landings.push({ sha, id: entry.id, lane: entry.lane });
    }
  }
  return landings;
}

function autoMergeTree(root, first, second) {
  let out;
  try {
    out = git(root, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', first, second]);
  } catch (err) {
    if (err?.status !== 1) return null;
    out = toText(err.stdout);
  }
  return /^[0-9a-f]{40,64}(?=\0|\n|$)/.exec(out)?.[0] ?? null;
}

function mergeResolutionPaths(root, ref) {
  const merges = gitOrNull(root, ['log', '--merges', '--format=%H %P', `${baseRef(root)}..${ref}`]);
  if (merges === null) return null;
  const paths = new Set();
  for (const line of merges.split('\n').filter(Boolean)) {
    const [merge, ...parents] = line.split(' ');
    if (parents.length !== 2) return null;
    const tree = autoMergeTree(root, ...parents);
    const own = tree && pathsOf(gitOrNull(root, ['diff', '--no-renames', '--name-only', '-z', tree, merge]));
    if (!own) return null;
    for (const path of own) paths.add(path);
  }
  return paths;
}

const ABSENT = 'absent';
const entryOrAbsent = (mode, oid) => (/^0+$/.test(oid) ? ABSENT : `${mode} ${oid}`);

function blobsAt(root, ref, paths) {
  const out = gitOrNull(root, ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', ref, '--', ...paths]);
  if (out === null) return null;
  const blobs = new Map();
  for (const entry of out.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const [mode, , oid] = entry.slice(0, tab).split(' ');
    blobs.set(entry.slice(tab + 1), entryOrAbsent(mode, oid));
  }
  return blobs;
}

function blobsBaseWrote(root, ref, paths) {
  const out = gitOrNull(root, [
    '--literal-pathspecs',
    'log',
    '--no-renames',
    '--diff-merges=first-parent',
    '--raw',
    '--no-abbrev',
    '-z',
    '--format=',
    baseRef(root),
    `^${ref}`,
    '--',
    ...paths,
  ]);
  if (out === null) return null;
  const written = new Map();
  const tokens = out.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const raw = tokens[i].replace(/^\n+/, '');
    if (!raw.startsWith(':')) continue;
    const path = tokens[(i += 1)];
    if (!written.has(path)) written.set(path, new Set());
    const [, mode, , oid] = raw.split(' ');
    written.get(path).add(entryOrAbsent(mode, oid));
  }
  return written;
}

function blobsHeldByBase(root, ref, paths) {
  const tip = blobsAt(root, ref, paths);
  const held = blobsAt(root, baseRef(root), paths);
  const written = blobsBaseWrote(root, ref, paths);
  if (tip === null || held === null || written === null) return false;
  return paths.every((path) => {
    const blob = tip.get(path) ?? ABSENT;
    return (held.get(path) ?? ABSENT) === blob || Boolean(written.get(path)?.has(blob));
  });
}

function resolutionsOnBase(root, ref) {
  const resolved = mergeResolutionPaths(root, ref);
  if (resolved === null) return false;
  if (resolved.size === 0) return true;
  return blobsHeldByBase(root, ref, [...resolved]);
}

function containedInBase(root, tip) {
  const touched = pathsOf(
    gitOrNull(root, ['log', '--no-renames', '--diff-merges=first-parent', '--name-only', '-z', '--format=', `${baseRef(root)}..${tip}`]),
  );
  if (touched === null) return false;
  const paths = [...new Set(touched)];
  return paths.length === 0 || blobsHeldByBase(root, tip, paths);
}

const MERGED_PULLS_TTL_MS = 60e3;
const mergedPullsMemo = new Map();

function mergedPullRequests(root, { now = Date.now() } = {}) {
  const memo = mergedPullsMemo.get(root);
  if (memo && now - memo.at < MERGED_PULLS_TTL_MS) return memo.heads;
  const heads = new Map();
  try {
    const out = execFileSync(
      'gh',
      ['pr', 'list', '--state', 'merged', '--base', baseBranch(root), '--limit', '200', '--json', 'number,headRefName,headRefOid,baseRefName'],
      { cwd: root, encoding: 'utf8', timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER },
    );
    for (const pull of JSON.parse(out)) {
      if (pull?.baseRefName !== baseBranch(root) || typeof pull?.headRefName !== 'string' || typeof pull?.headRefOid !== 'string') continue;
      heads.set(pull.headRefName, [...(heads.get(pull.headRefName) ?? []), pull.headRefOid]);
    }
  } catch {
    heads.clear();
  }
  mergedPullsMemo.set(root, { at: now, heads });
  return heads;
}

function headOfMergedPull(root, claim, tip) {
  const heads = mergedPullRequests(root).get(String(claim.branch).replace(/^origin\//, ''));
  return Boolean(heads?.some((oid) => oid === tip || descendsFrom(root, oid, tip)));
}

function squashHoldsBranch(root, squash, ref) {
  const differing = pathsOf(gitOrNull(root, ['diff', '--no-renames', '--name-only', '-z', squash, ref]));
  if (differing === null) return false;
  if (differing.length === 0) return true;
  const touched = pathsOf(
    gitOrNull(root, ['log', '--no-renames', '--diff-merges=first-parent', '--name-only', '-z', '--format=', `${baseRef(root)}..${ref}`]),
  );
  const squashed = pathsOf(gitOrNull(root, ['diff', '--no-renames', '--name-only', '-z', `${squash}^`, squash]));
  if (touched === null || squashed === null) return false;
  const watched = new Set([...touched, ...squashed]);
  return !differing.some((path) => watched.has(path));
}

function patchesOnBase(root, ref) {
  const cherry = gitOrNull(root, ['cherry', baseRef(root), ref]);
  return cherry !== null && !cherry.split('\n').some((line) => line.startsWith('+'));
}

function landedOnBase(root, claim, landings) {
  return (patchesOnBase(root, claim.branch) || squashCarries(root, claim, landings)) && resolutionsOnBase(root, claim.branch);
}

function squashCarries(root, claim, landings) {
  if (!claim.lane || !claim.sha) return false;
  return landings().some(
    (squash) =>
      squash.id === claim.id &&
      squash.lane === claim.lane &&
      !descendsFrom(root, claim.sha, squash.sha) &&
      squashHoldsBranch(root, squash.sha, claim.branch),
  );
}

function statusOnBaseOrNull(root, id) {
  try {
    return ticketAtRef(root, baseRef(root), id)?.fields.status ?? null;
  } catch {
    return null;
  }
}

function landedClaimsOf(root, claims) {
  let all = null;
  const landings = () => (all ??= squashLandings(root));
  const statuses = new Map();
  const ended = new Map();
  for (const claim of claims) {
    if (!statuses.has(claim.id)) statuses.set(claim.id, statusOnBaseOrNull(root, claim.id));
    const status = statuses.get(claim.id);
    const tip = gitOrNull(root, ['rev-parse', '--verify', '--quiet', `${claim.branch}^{commit}`])?.trim();
    if (!tip) continue;
    if (claimEndsAt(status) && landedOnBase(root, { ...claim, branch: tip }, landings)) {
      ended.set(claim, { status, tip });
    } else if (containedInBase(root, tip) || headOfMergedPull(root, claim, tip)) {
      ended.set(claim, { status, tip });
    }
  }
  return ended;
}

const describeLandedClaim = (claim) =>
  `${claim.id}: ${claim.branch} outlived its merge -- it carries nothing the base branch lacks (or is the head of a merged pull request), ` +
  `so it is no claim; delete it with: git push origin --delete ${claim.branch.replace(/^origin\//, '')}`;

export function claimsThatStay(root, id) {
  const standing = listClaims(root).filter((claim) => claim.id === id);
  const statusOnBase = standing.length ? statusOnBaseOrNull(root, id) : null;
  return standing.map((claim) => ({
      branch: claim.branch.replace(/^origin\//, ''),
      lane: claim.lane ?? null,
      why: `it carries work ${baseRef(root)} does not have (the ticket ${statusOnBase ? `reads \`${statusOnBase}\` on ${baseRef(root)}` : `is not on ${baseRef(root)}`})`,
    }));
}

function withoutLandedClaims(root, all) {
  const claims = all.filter((claim) => !isKeptClaim(claim));
  if (claims.length === 0) return claims;
  const ended = landedClaimsOf(root, claims);
  return ended.size ? claims.filter((claim) => !ended.has(claim)) : claims;
}

function claimsListed(root, landed) {
  const all = remoteClaims(root);
  const ended = landedClaimsOf(root, all);
  const claims = all.filter((claim) => !ended.has(claim));
  if (landed) {
    for (const [claim, { status, tip }] of ended) {
      landed.push({ id: claim.id, branch: claim.branch, lane: claim.lane ?? null, status, tip });
    }
  }
  let sections = [];
  try {
    sections = planSections(root);
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
  }
  const listed = claims.map((claim) => ({
    ...claim,
    section:
      claim.section ??
      sections.find((s) => s.rows.some((row) => row.id === claim.id))?.id ??
      sections.find((s) => s.rows.some((row) => row.id === claim.id))?.title ??
      null,
  }));
  listed.sort((a, b) => a.id.localeCompare(b.id) || a.branch.localeCompare(b.branch));
  return listed;
}

export function parkedTicketsOf(root, lane) {
  if (!lane) return [];
  try {
    return readParked(root, lane);
  } catch {
    return [];
  }
}

const markedSince = (path, since) => {
  try {
    return statSync(path).mtimeMs >= since;
  } catch {
    return false;
  }
};

const sessionLives = (session) => Boolean(session?.ticket && paneAlive(paneOf(session), session.pid));

export function ticketsHeldBy(root, lane, deps = {}) {
  if (!lane) return [];
  const laneId = laneIdOf(lane);
  const {
    claims = remoteClaims(root),
    statusOf = (id) => ticketAtRef(root, baseRef(root), id)?.fields.status,
    merged = (claim) => mergedOnBase(root, claim.id, claim.branch),
    runtime = runtimeOf(mainCheckoutOf(root)),
    parkedRecords = parkedTicketsOf(root, lane),
    alive = sessionLives,
    exists = existsSync,
  } = deps;
  const candidates = new Map();
  const add = (id, branch, extra = {}) => {
    if (!id || candidates.has(id)) return;
    candidates.set(id, { id, branch: String(branch ?? '').replace(/^origin\//, ''), ...extra });
  };
  for (const claim of claims) if (claim.lane === lane) add(claim.id, claim.branch);
  for (const record of parkedRecords) add(record.ticket, record.branch, { held: record.held ?? null });
  const landing = readLaneFile(runtime, laneId, 'landing');
  const session = readLaneFile(runtime, laneId, 'session');
  for (const one of [session, landing]) if (one?.ticket && alive(one)) add(one.ticket, one.branch);
  for (const record of parkedRecords) if (record.held && candidates.has(record.ticket)) candidates.get(record.ticket).held = record.held;
  const sessionFacts = session?.ticket
    ? {
        ticket: session.ticket,
        alive: alive(session),
        resting: exists(restPath(runtime, laneId)),
        paused: markedSince(join(runtime, `${laneId}.paused`), Date.parse(session.started) || 0),
      }
    : null;
  const landingFacts = landing?.ticket
    ? { ticket: landing.ticket, alive: alive(landing), paused: markedSince(join(runtime, `${laneId}.landing-paused`), Date.parse(landing.started) || 0) }
    : null;
  const reopen = readLaneFile(runtime, laneId, 'reopen')?.ticket ?? null;
  const parkedIds = parkedRecords.map((record) => record.ticket);
  const held = [];
  for (const claim of candidates.values()) {
    if (!STARTABLE_STATUSES.includes(statusOf(claim.id))) continue;
    if (merged(claim)) continue;
    const state = heldState({ id: claim.id, session: sessionFacts, landing: landingFacts, parked: parkedIds, reopen });
    held.push({ id: claim.id, branch: claim.branch, state, ...(claim.held ? { held: claim.held } : {}) });
  }
  return held.sort((a, b) => a.id.localeCompare(b.id));
}

export class LaneLimitError extends RefusalError {}

export function checkLaneMayClaim(root, id = null, deps = {}) {
  const me = deps.me ?? laneState(root);
  const held = (deps.held ?? ticketsHeldBy)(root, me.lane).filter((one) => one.id !== id);
  const limit = (deps.limit ?? laneTicketLimit)(root, laneIdOf(me.lane));
  if (held.length >= limit.limit) {
    const claiming = id ?? 'a new claim';
    throw new LaneLimitError(
      [
        `${claiming} is refused: this lane (${me.lane}) already holds ${held.length} of ${limit.limit} tickets (${limitWords(limit)}), in any state:`,
        ...held.map((one) => `  ${one.id} on ${one.branch}: ${one.state}${one.held ? `, held: ${one.held}` : ''}${needsPerson(one) ? ' -- needs a person' : ''}`),
        '',
        `A lane holds at most ${limit.limit}. The lane claims again once one of them has landed, stands at needs-input on ${baseBranch(root)} or was aborted.`,
      ].join('\n'),
    );
  }
}

const planMemo = new Map();

export function planSections(root, { fresh = false } = {}) {
  let plan = fresh ? undefined : planMemo.get(root);
  if (!plan) {
    try {
      ({ plan } = readPlan(root));
    } catch (err) {
      throw new RefusalError(`the plan (PLAN.json on origin's coordination branch) could not be read -- ${err.message}`);
    }
    planMemo.set(root, plan);
  }
  return plan.blocks.map((block) => ({
    id: block.name,
    name: block.name,
    title: block.name,
    about: block.about,
    rows: block.tickets.map((id) => ({ id })),
  }));
}

function branchTicketIdLower(branch) {
  const m = new RegExp(`^[^/]+\\/(${TASK_PREFIX.toLowerCase()}-[1-9][0-9]*)(?:-|$)`).exec(branch);
  return m ? m[1] : null;
}

export function claimOfHead(root) {
  const current = currentRef(root);
  if (current.detached || current.ref === baseBranch(root)) return null;
  const idLower = branchTicketIdLower(current.ref);
  if (!idLower) return null;

  const stackTip = readMarker(root)?.stackedOn?.tip;
  const byRef = claimsAcrossRefs(root, ['HEAD'], {
    pathScope: CLAIM_SCOPES,
    bases: stackTip ? new Map([['HEAD', stackTip]]) : undefined,
  });
  const claims = byRef.get('HEAD');
  if (!claims) return null;
  for (const [id, claim] of claims) {
    if (id.toLowerCase() === idLower) return { id, title: claim.title, branch: current.ref };
  }
  return null;
}

export function ownClaim(root) {
  const found = claimOfHead(root);
  if (!found) return null;
  const paths = gitPaths(root);
  if (paths && !isLinkedWorktree(paths)) {
    const owner = idOfLane(claimCommit(root, 'HEAD', claimPathsOf(found.id))?.lane ?? null);
    if (owner !== laneState(root).id) {
      warnOtherLaneCheckout(root, found.branch);
      return null;
    }
  }
  return found;
}

const idOfLane = (lane) => (lane && lane.includes('/') ? lane.slice(lane.lastIndexOf('/') + 1) : lane);

let otherLaneCheckoutWarned = false;

function warnOtherLaneCheckout(path, branch) {
  if (otherLaneCheckoutWarned) return;
  otherLaneCheckoutWarned = true;
  console.error(
    `warning: ${path} stands on ${branch}, a claim of another lane -- a starting checkout belongs on the base branch ` +
      `(git switch ${baseBranch(path)}); that claim is ignored for this lane.`,
  );
}

const tipOfBranch = (root, branch) =>
  gitOrNull(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`])?.trim() || null;

const isAncestorOf = (root, ancestor, descendant) =>
  gitOrNull(root, ['merge-base', '--is-ancestor', ancestor, descendant]) !== null;

export const shortTip = (tip) => String(tip).slice(0, 9);

export function stackingOf(root, lane, depends) {
  const unlanded = depends.filter((depId) => {
    const dep = ticketAtRef(root, baseRef(root), depId);
    return !(dep && DELIVERED_STATUSES.includes(dep.fields.status));
  });
  if (unlanded.length === 0) return null;
  const parked = parkedTicketsOf(root, lane);
  const heads = [];
  const unmet = [];
  for (const depId of unlanded) {
    const record = parked.find((one) => one.ticket === depId);
    const tip = record?.branch ? tipOfBranch(root, record.branch) : null;
    if (tip) heads.push({ ticket: depId, branch: record.branch, tip });
    else unmet.push(depId);
  }
  if (unmet.length) return { unmet, parked: heads.length };
  const top = heads.find((one) => heads.every((other) => other === one || isAncestorOf(root, other.tip, one.tip)));
  return top ? { stackOn: top } : { unmet: unlanded, parked: heads.length, split: true };
}

function readiness(root, id, ticket, lane) {
  if (!ticket || !STARTABLE_STATUSES.includes(ticket.fields.status)) return null;
  const depends = Array.isArray(ticket.fields.depends) ? ticket.fields.depends : [];
  const stacking = stackingOf(root, lane, depends);
  if (!stacking) return {};
  return stacking.stackOn ? { stackOn: stacking.stackOn } : null;
}

export function stackBases(root) {
  const bases = new Map();
  let trees = [];
  try {
    trees = worktreesOf(root);
  } catch {}
  for (const entry of trees) {
    if (!entry.branch || !entry.path) continue;
    const tip = readMarker(entry.path)?.stackedOn?.tip;
    if (tip) bases.set(`refs/heads/${entry.branch}`, tip);
  }
  return bases;
}

const CLAIM_LINE = `docs\\(tasks\\): (?:start|take over) \\S+ \\((${ID_FRAGMENT})\\)`;
const CLAIM_SUBJECT = new RegExp(`^${CLAIM_LINE}$`);
const SQUASH_ENTRY = new RegExp(`^\\* ${CLAIM_LINE}\\s*$`);

export function claimsInSquashBody(body, ids) {
  const claims = new Map();
  let open = null;
  for (const line of String(body).split(/\r?\n/)) {
    if (line.startsWith('* ')) {
      const match = SQUASH_ENTRY.exec(line);
      open = match && (!ids || ids.includes(match[1])) ? { id: match[1], lines: [] } : null;
      if (open) {
        claims.delete(open.id);
        claims.set(open.id, open);
      }
    } else if (open) {
      open.lines.push(line);
    }
  }
  return [...claims.values()].map(({ id, lines }) => {
    const text = lines.join('\n');
    return { id, lane: laneTrailerOf(text), section: blockTrailerOf(text) };
  });
}

function planSectionsOrNone(root) {
  try {
    return planSections(root);
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
    return [];
  }
}

function mergedClaims(root) {
  const records = gitLogRecords(root, [
    'log',
    '--format=%H%x1f%aI%x1f%s%x1f%B%x1e',
    '--grep=^docs(tasks): start ',
    '--grep=^\\* docs(tasks): start ',
    '--grep=^docs(tasks): take over ',
    '--grep=^\\* docs(tasks): take over ',
    baseRef(root),
  ]);
  const claims = [];
  let planNow = null;
  for (const [sha, authorDate, subject, ...bodyParts] of records) {
    const body = bodyParts.join('\x1f');
    const found = [];
    const subjectMatch = CLAIM_SUBJECT.exec(subject);
    if (subjectMatch) {
      found.push({ id: subjectMatch[1], lane: laneTrailerOf(body), section: blockTrailerOf(body), squash: false });
    }
    const named = ticketIdsOfSubject(subject);
    if (named.length) for (const entry of claimsInSquashBody(body, named)) found.push({ ...entry, squash: true });
    for (const entry of found) {
      if (!entry.lane || claims.some((claim) => claim.sha === sha && claim.id === entry.id)) continue;
      const claim = { sha, authorDate, lane: entry.lane, id: entry.id, section: entry.section, squash: entry.squash };
      if (!claim.section) {
        const home = (planNow ??= planSectionsOrNone(root)).find((s) => s.rows.some((row) => row.id === claim.id));
        claim.section = home ? home.name ?? (home.id ?? home.title) : null;
      }
      claims.push(claim);
    }
  }
  return claims;
}

function squashMergedClaim(root, own, ref = 'HEAD') {
  const claim = claimCommit(root, ref, claimPathsOf(own.id));
  if (!claim?.lane) return null;
  return (
    mergedClaims(root).find(
      (merged) =>
        merged.squash &&
        merged.id === own.id &&
        merged.lane === claim.lane &&
        !descendsFrom(root, claim.sha, merged.sha),
    ) ?? null
  );
}

function descendsFrom(root, commit, ancestor) {
  return gitOrNull(root, ['merge-base', '--is-ancestor', ancestor, commit]) !== null;
}

function sectionTitlesFor(sections, id, trailerSection) {
  const titles = new Set();
  const named = trailerSection ? blockNamed(sections, trailerSection) : null;
  if (named) titles.add(named.title);
  for (const s of sections) if (s.rows.some((row) => row.id === id)) titles.add(s.title);
  return titles;
}

export function sectionStates(root) {
  const sections = planSections(root);
  const branches = remoteBranches(root);
  const claimsByRef = claimsAcrossRefs(root, branches, { pathScope: CLAIM_SCOPES });
  const byTitle = new Map(sections.map((section) => [section.title, { section, open: [] }]));

  const claims = [];
  for (const ref of branches) {
    for (const [id, claim] of claimsByRef.get(ref) ?? []) {
      const commit = claimCommit(root, ref, claimPathsOf(id));
      if (commit) claims.push({ id, branch: ref, status: claim.status, ...commit });
    }
  }
  const standing = new Set(withoutLandedClaims(root, claims));
  for (const claim of claims) if (!standing.has(claim)) claimsByRef.get(claim.branch).delete(claim.id);

  for (const claim of standing) {
    if (!claim.lane) continue;
    for (const title of sectionTitlesFor(sections, claim.id, claim.section)) {
      byTitle.get(title).open.push({ lane: claim.lane, id: claim.id, branch: claim.branch });
    }
  }

  return { sections, branches, claimsByRef, byTitle };
}

function laneLabel(lane) {
  return isLegacyLane(lane) ? `${lane} (a host-only trailer)` : lane;
}

export const readyRank = (fields) =>
  STARTABLE_STATUSES.includes(fields?.status) && fields.type === 'bug' ? 0 : fields?.status === 'reopened' ? 1 : 2;

export function rankedRows(rows, ticketOf) {
  return rows
    .map((row) => ({ row, ticket: ticketOf(row.id) }))
    .sort((a, b) => readyRank(a.ticket?.fields) - readyRank(b.ticket?.fields));
}

export function firstReadyIn(root, section, claimedIds, skip = [], lane = null) {
  const readable = (id) => {
    try {
      return ticketAtRef(root, baseRef(root), id);
    } catch (err) {
      if (err instanceof RefusalError) return null;
      throw err;
    }
  };
  const onBase = ticketsOnBase(root);
  const open = section.rows.filter((row) => STARTABLE_STATUSES.includes(onBase.get(row.id)?.status));
  for (const { row, ticket } of rankedRows(open, readable)) {
    if (claimedIds.has(row.id) || skip.includes(row.id)) continue;
    const ready = readiness(root, row.id, ticket, lane);
    if (!ready) continue;
    return { id: row.id, title: ticket?.fields.title ?? '', resuming: false, ...(ready.stackOn ? { stackOn: ready.stackOn } : {}) };
  }
  return null;
}

export function localClaims(root) {
  const branches = localBranches(root).filter((branch) => branch !== baseBranch(root));
  if (branches.length === 0) return [];
  const refs = branches.map((branch) => `refs/heads/${branch}`);
  const byRef = claimsAcrossRefs(root, refs, { pathScope: CLAIM_SCOPES, bases: stackBases(root) });
  const claims = [];
  refs.forEach((ref, index) => {
    for (const [id, claim] of byRef.get(ref) ?? []) claims.push({ id, branch: branches[index], status: claim.status });
  });
  return claims;
}

export function ticketsHeldHere(root, me) {
  const held = new Map();
  let trees = [];
  try {
    trees = worktreesOf(root);
  } catch {}
  const runners = liveLaneRunners(runtimeOf(trees[0]?.path ?? root));
  for (const runner of runners) {
    if (runner.kind !== 'ticket' || runner.id === me.id || !ID_PATTERN.test(runner.what)) continue;
    held.set(runner.what, { lane: runner.id, where: `its ticket worker runs on this machine, pid ${runner.pid}` });
  }
  const live = new Set(runners.map((runner) => runner.id));
  const unclaimed = (branch) => gitOrNull(root, ['rev-list', '--count', `${baseRef(root)}..refs/heads/${branch}`])?.trim() === '0';
  for (const entry of trees.slice(1)) {
    if (!entry.path || !entry.branch) continue;
    const marker = readMarker(entry.path);
    if (!marker?.ticket || !marker.lane || marker.lane === me.id || held.has(marker.ticket)) continue;
    if (!live.has(marker.lane) && !unclaimed(entry.branch)) continue;
    held.set(marker.ticket, { lane: marker.lane, where: `worktree ${entry.path}` });
  }
  const marked = new Set(trees.filter((entry) => entry.path && entry.branch && readMarker(entry.path)?.ticket).map((entry) => entry.branch));
  for (const claim of localClaims(root)) {
    if (held.has(claim.id) || marked.has(claim.branch) || trees[0]?.branch === claim.branch) continue;
    const owner = idOfLane(claimCommit(root, `refs/heads/${claim.branch}`, claimPathsOf(claim.id))?.lane ?? null);
    if (!owner || owner === me.id) continue;
    if (!localClaimHeld(root, claim.id, claim.branch, owner, live)) continue;
    held.set(claim.id, { lane: owner, where: `its claim on ${claim.branch} is being set up, its worktree has no marker yet` });
  }
  return held;
}

function claimedIdsOf(root, states, me) {
  const ids = new Set();
  for (const ref of states.branches) for (const id of states.claimsByRef.get(ref)?.keys() ?? []) ids.add(id);
  for (const claim of localClaims(root)) ids.add(claim.id);
  for (const id of ticketsHeldHere(root, me).keys()) ids.add(id);
  return ids;
}

function describeSectionState(entry, me) {
  const mine = (lane) => (lane === me.lane ? ' (this lane)' : '');
  if (!entry.open.length) return 'free';
  return entry.open.map((c) => `open claim by lane ${laneLabel(c.lane)}${mine(c.lane)}: ${c.id} on ${c.branch}`).join('; ');
}

function sectionListing(root, board, me) {
  const claimedIds = claimedIdsOf(root, board, me);
  return board.sections.map((section) => {
    const state = describeSectionState(board.byTitle.get(section.title), me);
    const ready = firstReadyIn(root, section, claimedIds, [], me.lane);
    return `  ${blockLabel(section)}: ${state}; ${ready ? `first ready: ${ready.id}` : 'nothing ready'}`;
  });
}

export function sectionStatus(root) {
  const me = laneState(root);
  let cached = false;
  try {
    fetchPrune(root, FETCH_SHORT);
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
    cached = true;
  }
  let states = null;
  try {
    states = sectionStates(root);
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
  }
  return {
    lane: me.lane,
    cached,
    listing: states ? sectionListing(root, states, me) : [],
  };
}

function homeRef(root) {
  if (localBranchExists(root, baseBranch(root))) return { ref: baseBranch(root), detached: false };
  return { ref: git(root, ['rev-parse', baseRef(root)]).trim(), detached: true };
}

function checkNotSettled(root, own) {
  const closed = (why) =>
    new RefusalError(
      [
        `${own.id}: ${why} -- the claim was merged or closed there, and ${own.branch} is not pushed again.`,
        `Merged: \`${hookText('teardown', { args: [own.id] })}\`, from the starting checkout, removes its worktree and branch. ` +
          `Released: \`${flowCommand('lanes/ticket-start.mjs')} --release ${own.id}\`, on ${own.branch}, removes the leftover local branch.`,
      ].join('\n'),
    );
  const onBase = ticketAtRef(root, baseRef(root), own.id);
  if (!onBase) throw new RefusalError(`${own.id}: no such ticket on ${baseRef(root)} -- ${own.branch} is not pushed.`);
  if (!STARTABLE_STATUSES.includes(onBase.fields.status)) {
    throw closed(`the ticket is \`${onBase.fields.status}\` on ${baseRef(root)}, not \`todo\` or \`reopened\``);
  }
  const settled = mergedOnBase(root, own.id);
  if (settled) throw closed(settled);
}

function mergedOnBase(root, id, ref = 'HEAD') {
  const cherry = gitOrNull(root, ['cherry', baseRef(root), ref]);
  if (cherry !== null && !cherry.split('\n').some((line) => line.startsWith('+'))) {
    return `every patch of the branch is on ${baseRef(root)} already`;
  }
  const squashed = squashMergedClaim(root, { id }, ref);
  if (squashed) return `a squash commit on ${baseRef(root)} (${squashed.sha.slice(0, 8)}) carries its claim`;
  return null;
}

function pushOwnClaim(root, own, verdict) {
  if (verdict.gone) throw goneRefusal(own.id, own.branch);
  checkNotSettled(root, own);
  const paths = gitPaths(root);
  const claimSha = git(root, ['rev-parse', 'HEAD']).trim();
  const previous = paths && isLinkedWorktree(paths) ? null : homeRef(root);
  if (previous !== null) {
    const dirty = workingTreeDirty(root);
    if (dirty.length) {
      throw new RefusalError(
        [
          'the working tree has changes -- the withdrawal after the push may switch branches, so nothing is pushed:',
          ...dirty.map((line) => `  ${line}`),
          '',
          'Commit or stash them first.',
        ].join('\n'),
      );
    }
  }
  const rivals = claimRivals(root, own.id, own.branch);
  if (rivals.length > 0) throw rivalRefusal(own.id, own.branch, rivals, 'pushed');
  let result;
  try {
    result = pushAndCheckClaim(root, own.id, own.branch, claimSha, {
      previous,
      resumed: true,
    });
  } catch (err) {
    if (err instanceof ClaimPushedError) {
      throw new RefusalError(`${err.message}\nRun --next again: it checks the claim against origin.`);
    }
    if (err instanceof WithdrawPushFailedError || err instanceof WithdrawIncompleteError) {
      throw new RefusalError(err.message);
    }
    throw err;
  }
  if (result.kind === 'clean') return;
  const lines = [`${own.id}: ${own.branch} was never on origin, and it raced with ${branchNamesOf(result.others)}.`];
  if (result.kind === 'blocked') {
    lines.push(
      'It should withdraw, but it holds more than the claim commit, so it was not deleted -- resolve it by hand.',
    );
  } else if (previous === null) {
    lines.push(
      `Its claim is withdrawn from origin and nothing is claimed; the worktree stays at ${root} -- ` +
        `\`${hookText('teardown', { args: [own.id, '--force'] })}\`, from the starting checkout, removes it.`,
    );
  } else {
    lines.push('Its claim is withdrawn from origin, the local branch is removed, and nothing is claimed.');
  }
  lines.push(
    'Start the ticket again once the other claim is merged or released (--release <ID>, by the lane that holds it).',
  );
  throw new RefusalError(lines.join('\n'));
}

export function checkNextMayClaim(root) {
  fetchPrune(root);
  if (!ownClaim(root)) checkLaneMayClaim(root);
}

export function offerOfPool(root, pool, claimedIds, skip, lane) {
  let planned = null;
  const sections = () => (planned ??= planSections(root));
  return offerFromPool(pool, (item) => {
    const section = item.block ? sections().find((entry) => entry.name === item.block) : { rows: [{ id: item.ticket }] };
    return section ? firstReadyIn(root, section, claimedIds, skip, lane) : null;
  });
}

export function offerOfPools(root, entries, claimedIds, skip, lane) {
  for (const { name, pool } of entries) {
    const found = offerOfPool(root, pool, claimedIds, skip, lane);
    if (found) return { ...found, poolName: name };
  }
  return null;
}

export function walkOfLane(root, poolLane) {
  return walkLane(runtimeOfRoot(root), poolLane);
}

export function nextClaimable(root, { laneChecked = false, skip = [], poolLane }) {
  fetchPrune(root);

  const own = ownClaim(root);
  if (own) {
    const verdict = originVerdict(root, own.id, own.branch);
    if (verdict.kind === 'absent') pushOwnClaim(root, own, verdict);
    else if (verdict.kind === 'diverged') throw divergedRefusal(own.id, own.branch, verdict);
    else checkResumedClaim(root, own.id, own.branch);
    return { id: own.id, title: own.title, resuming: true };
  }

  if (!laneChecked) checkLaneMayClaim(root);

  const me = laneState(root);
  const board = sectionStates(root);
  let walked;
  try {
    walked = walkOfLane(root, poolLane);
  } catch (err) {
    if (err instanceof TargetError) throw new RefusalError(err.message);
    throw err;
  }
  const ready = offerOfPools(root, walked.entries, claimedIdsOf(root, board, me), skip, me.lane);
  return ready ?? { id: null, pools: walked.names, lane: poolLane };
}

export function claimingWorktree(root, id) {
  const claims = localClaims(root).filter((claim) => claim.id === id);
  if (claims.length === 0) return null;
  const trees = worktreesOf(root);
  for (const claim of claims) {
    const index = trees.findIndex((entry) => entry.branch === claim.branch);
    if (index > 0) return { kind: 'worktree', path: trees[index].path, branch: claim.branch };
    if (index === 0) return { kind: 'checkout', path: trees[0].path, branch: claim.branch };
  }
  return { kind: 'branch', branch: claims[0].branch };
}

function claimOwnerLane(root, held, id) {
  if (held.kind === 'worktree') {
    const marked = readMarker(held.path)?.lane;
    if (marked) return marked;
  }
  return idOfLane(claimCommit(root, `refs/heads/${held.branch}`, claimPathsOf(id))?.lane ?? null);
}

function heldOutcome(root, id, held) {
  if (held.kind === 'branch') {
    const setup = ticketsHeldHere(root, laneState(root)).get(id);
    if (setup) {
      throw new TicketRefusalError(
        `${id} is held by lane ${setup.lane} (${setup.where}) -- it is that lane's to claim. Work another ticket.`,
        `claimed by lane ${setup.lane} (${setup.where})`,
      );
    }
    throw new RefusalError(
      `${id} is claimed by the local branch ${held.branch}, where no worktree stands -- add one by hand ` +
        `(git worktree add <dir> ${held.branch}) or delete the branch, then start the ticket again.`,
    );
  }
  const me = laneState(root);
  const owner = claimOwnerLane(root, held, id);
  const mine = owner !== null && owner === me.id;
  if (held.kind === 'checkout' && !mine) {
    warnOtherLaneCheckout(held.path, held.branch);
    return null;
  }
  if (held.kind === 'worktree' && !mine) {
    throw new TicketRefusalError(
      `${id} is claimed on ${held.branch} by lane ${owner ?? 'unknown'} (worktree ${held.path}), and this lane is ` +
        `${me.lane} -- that worktree is not this lane's to enter. Work another ticket, or have that session continue it.`,
      `claimed by lane ${owner ?? 'unknown'} on ${held.branch}`,
    );
  }
  fetchPrune(root);
  const verdict = originVerdict(root, id, held.branch);
  if (verdict.kind === 'absent') {
    if (verdict.gone) throw goneRefusal(id, held.branch);
    throw new RefusalError(
      `${id}: the claim was never verified on origin -- ${held.branch} is not there. ` +
        `Push it from ${held.path} (\`git push -u origin ${held.branch}\`) and start the ticket again, which checks it against ` +
        `the other lanes; or release it (${flowCommand('lanes/ticket-start.mjs')} --release ${id}).`,
    );
  }
  if (verdict.kind === 'diverged') throw divergedRefusal(id, held.branch, verdict, held.path);
  checkResumedClaim(root, id, held.branch);
  if (held.kind === 'checkout') return { kind: 'existing', id, path: held.path, branch: held.branch, here: true };
  return { kind: 'existing', id, path: held.path, branch: held.branch };
}

function claimsOfOtherLanes(root, id, me) {
  return claimsForId(root, id).filter(
    (claim) => claim.lane && claim.lane !== me.lane && !mergedOnBase(root, id, claim.branch),
  );
}

function requireStartableOnBase(root, id, what) {
  const onBase = ticketAtRef(root, baseRef(root), id);
  if (!onBase) throw new RefusalError(`${what}: ${id}: no such ticket on ${baseRef(root)}.`);
  if (!STARTABLE_STATUSES.includes(onBase.fields.status)) {
    throw new RefusalError(
      `${what}: ${id} is \`${onBase.fields.status}\` on ${baseRef(root)}, not \`todo\` or \`reopened\`.`,
    );
  }
}

function requireTicketLane(me, id, what) {
  if (me.id === ticketLaneId(id)) return;
  throw new RefusalError(
    `${what}: another lane's claim is taken over or dropped only through its ticket's own worker, by the user: ${flowCommand('lanes/worker.mjs')} ticket-takeover ${id} [--adopt|--discard]`,
  );
}

function checkAdoptable(root, id) {
  const what = `--adopt ${id}`;
  fetchPrune(root);
  const me = laneState(root);
  requireTicketLane(me, id, what);
  const home = planSections(root).find((section) => section.rows.some((row) => row.id === id)) ?? null;
  requireStartableOnBase(root, id, what);
  const claims = claimsOfOtherLanes(root, id, me);
  if (claims.length === 0) {
    throw new RefusalError(
      `${what}: ${id} has no open claim of another lane on origin -- --adopt takes over a claim another lane left. ` +
        `A free ticket starts with Start alone: ${flowCommand('lanes/worker.mjs')} ticket-start ${id}`,
    );
  }
  if (claims.length > 1) {
    throw new RefusalError(
      [
        `${what}: ${id} has more than one open claim of another lane -- decide by hand which stands:`,
        ...claims.map(describeClaim),
      ].join('\n'),
    );
  }
  const [claim] = claims;
  return {
    branch: claim.branch.replace(/^origin\//, ''),
    from: claim.lane ?? 'unknown',
    section: home ? home.name ?? (home.id ?? home.title) : null,
  };
}

function appendTakeoverLog(content, { date, lane, from }) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const heading = /^## Work log[ \t]*\r?$/m.exec(content);
  if (!heading) return null;
  const block = [
    `### ${date} — taken over by ${lane} from ${from}`,
    '',
    `${lane} took this ticket over from ${from}, which left it unfinished; the work on this branch up to here is theirs.`,
  ].join(eol);
  const after = content.slice(heading.index + heading[0].length);
  const next = /^## /m.exec(after);
  const at = next ? heading.index + heading[0].length + next.index : content.length;
  const before = content.slice(0, at).replace(/\s+$/, '');
  return `${before}${eol}${eol}${block}${eol}${next ? eol : ''}${content.slice(at)}`;
}

function adoptTicket(root, id, { branch, adopting }) {
  const lane = laneState(root).lane;
  const path = claimPathsOf(id).find((one) => existsSync(join(root, one))) ?? ticketPathOf(id);
  const file = join(root, path);
  const content = readFileSync(file, 'utf-8');
  const date = new Date().toISOString().slice(0, 10);
  const next = appendTakeoverLog(content, { date, lane, from: adopting.from });
  if (next === null)
    throw new RefusalError(`${id}: ${path} has no "## Work log" section -- fix the ticket on ${branch} first.`);
  const trailers = [`Claimed-on: ${lane}`, `Claimed-by: ${claimedByTrailer(root, laneState(root).host)}`];
  if (adopting.section) trailers.push(`Block: ${adopting.section}`);
  trailers.push(`Taken-from: ${adopting.from}`);
  try {
    writeFileSync(file, next);
    git(root, ['add', '--', path]);
    git(root, [
      'commit',
      '-q',
      '--only',
      '-m',
      `docs(tasks): take over ${id.toLowerCase()} (${id})`,
      '-m',
      trailers.join('\n'),
      '--',
      path,
    ]);
  } catch (err) {
    throw new RefusalError(`could not create the takeover commit -- ${detail(err)}`);
  }
  const claimSha = git(root, ['rev-parse', 'HEAD']).trim();
  try {
    return pushAndCheckClaim(root, id, branch, claimSha, { previous: null });
  } catch (err) {
    if (err instanceof RefusalError && !(err instanceof ClaimUnverifiedError)) {
      const moved = /\[rejected\]|non-fast-forward|fetch first|stale info|\bmoved\b/i.test(err.message);
      throw new RefusalError(
        `${err.message}\n${id}: ${branch} was not taken over -- ` +
          (moved
            ? 'it moved on origin meanwhile; run --adopt again.'
            : "the push's own error is above (a refusal by the pre-push hook names what to run); fix that, then run --adopt again."),
      );
    }
    throw err;
  }
}

export function discardClaim(root, id) {
  const what = `--release ${id} --hard`;
  fetchPrune(root);
  const me = laneState(root);
  requireTicketLane(me, id, what);
  requireStartableOnBase(root, id, what);
  const claims = claimsOfOtherLanes(root, id, me);
  if (claims.length === 0) {
    throw new RefusalError(
      `${what}: ${id} has no open claim of another lane on origin -- nothing to discard. ` +
        `This lane's own claim is released with --release ${id} on its branch.`,
    );
  }
  if (claims.length > 1) {
    throw new RefusalError(
      [
        `${what}: ${id} has more than one open claim of another lane -- decide by hand which stands, nothing was deleted:`,
        ...claims.map(describeClaim),
      ].join('\n'),
    );
  }
  const discarded = [];
  for (const claim of claims) {
    const branch = claim.branch.replace(/^origin\//, '');
    const sha = git(root, ['rev-parse', '--verify', `refs/remotes/${claim.branch}`]).trim();
    try {
      git(root, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${sha}`, 'origin', '--delete', branch]);
    } catch (err) {
      const moved = isLeaseRejection(err);
      throw new WithdrawPushFailedError(
        `${what}: could not delete ${branch} on origin -- ` +
          (moved
            ? 'the remote branch moved: another push landed on it after the last fetch, and the claim remains; run it again to see it.'
            : 'the claim remains; run it again once the remote accepts the delete.') +
          `\n${pushDetail(err)}`,
        { branch },
      );
    }
    discarded.push({ branch, lane: claim.lane });
  }
  return discarded;
}

function rolledBack(result, { released = false, left = [] } = {}) {
  if (result.refusal) return `Not rolled back: ${result.refusal}`;
  const undone = released
    ? 'its instance, its worktree, its branch and its slot are removed, its claim on origin is withdrawn and its TICKET-CLAIMS.json entry dropped'
    : 'its instance, its worktree, its branch and its slot are removed';
  const remaining = [...result.left, ...left];
  if (remaining.length === 0) {
    return released
      ? `Rolled back: ${undone}; the ticket is claimable again.`
      : `Rolled back: ${undone}; nothing is claimed.`;
  }
  return released
    ? `Rolled back as far as it went -- what is left: ${remaining.join('; ')}.`
    : `Rolled back as far as it went -- what is left: ${remaining.join('; ')}. Nothing is claimed.`;
}

function stackingFor(root, lane, id) {
  const ticket = ticketAtRef(root, baseRef(root), id);
  const depends = Array.isArray(ticket?.fields.depends) ? ticket.fields.depends : [];
  const stacking = stackingOf(root, lane, depends);
  if (!stacking) return null;
  if (stacking.stackOn) return stacking.stackOn;
  const why = stacking.split ? 'are parked by this lane but do not lie on one branch' : 'has not landed and is not parked by this lane';
  throw new TicketRefusalError(
    [
      `${id} depends on ${stacking.unmet.join(', ')}, which ${why}. Nothing was started.`,
      'Land them first, or start it once the parked tickets are on one chain (each stacked on the one before).',
    ].join('\n'),
    `its depends are open: ${stacking.unmet.join(', ')}`,
  );
}

export function stackWorktree(dir, id, branch, base) {
  const tip = tipOfBranch(dir, base.branch) ?? base.tip;
  const stackedOn = { ticket: base.ticket, branch: base.branch, tip };
  writeMarker(dir, { ...(readMarker(dir) ?? {}), stackedOn });
  try {
    git(dir, ['rebase', '--onto', tip, baseRef(dir)]);
  } catch (err) {
    gitOrNull(dir, ['rebase', '--abort']);
    throw new RefusalError(
      `${id}: the claim is pushed on ${branch}, but it could not be replayed onto ${base.ticket} (${base.branch}, ${shortTip(tip)}) -- ${detail(err)}\n` +
        `The worktree stays at ${dir}, its marker already stacked on ${base.ticket} at ${shortTip(tip)}. Run \`git rebase --onto ${tip} ${baseRef(dir)}\` there, ` +
        `resolve, then \`${hookText('up')}\` (its instance is not up yet); or release the claim with --release ${id}.`,
    );
  }
  let startRoot = dir;
  let outcome;
  try {
    startRoot = mainCheckoutRoot(dir);
    outcome = runPlanStep({ cwd: dir, root: startRoot, cmd: 'hook', args: ['setup'], hook: 'setup' });
  } catch (err) {
    if (!(err instanceof TargetError)) throw err;
    outcome = { ok: false, status: err.message };
  }
  if (!outcome.ok) {
    throw new RefusalError(
      `${id}: stacked on ${base.ticket} (the marker is written), but the \`setup\` hook (\`${hookText('setup', { root: startRoot })}\`) failed (${typeof outcome.status === 'string' ? outcome.status : `exit ${outcome.status ?? 'signal'}`}) in ${dir} -- run it there by hand, then \`${hookText('up')}\`.`,
    );
  }
  return stackedOn;
}

function usageReading(store) {
  const fresh = freshReading(readRecords(store));
  if (fresh) return fresh;
  const probed = probe('haiku');
  if (!probed.reading) return null;
  try {
    record(store, probed.reading);
  } catch {}
  return probed.reading;
}

export function claimGate(root, mainRoot, id, { pool = false } = {}) {
  const own = ticketFields(mainRoot, { id });
  if (own.modeText !== null && own.mode === null) {
    throw new TicketRefusalError(
      `${id}: the mode "${own.modeText}" is not one the CLI takes -- the ticket must name one of ${MODES.join(', ')} (or none).`,
      `the mode "${own.modeText}" is not one the CLI takes`,
    );
  }
  if (own.estimate === null) {
    console.log(`warning ${id}: the ticket has no estimate -- the architect must estimate it; it is claimed without one.`);
  }
  const account = readAccount();
  if (!account || account.unreadable) {
    console.log(`usage: the account is unknown (${account ? '~/.claude.json unreadable' : 'no claude.ai account'}), so the usage could not be read; ${id} is claimed without the check.`);
    return;
  }
  const state = runtimeOf(mainRoot);
  const store = usageStore(state, account);
  let reading = usageReading(store);
  if (!reading) {
    reading = runningReading(readRecords(store));
    if (!reading) {
      console.log(`usage: the usage of the account (${account.kind}) could not be read; ${id} is claimed without the check.`);
      return;
    }
    console.log(`usage: the usage of the account (${account.kind}) could not be read now; the check runs on the reading from ${Math.max(0, Math.round((Date.now() - reading.t) / 60e3))} min ago.`);
  }
  const entries = usageEntries(mainRoot);
  const others = spentFrom(entries, { host: envOf('TICKET_HOST') || hostname() });
  const local = spentLocally({ state });
  const { counted } = claimsOfAccount({ main: mainRoot, claims: listClaims(root).filter((claim) => claim.id !== id), accountId: account.id });
  const claims = counted.map((claim) => ({
    id: claim.id,
    estimate: ticketFields(mainRoot, claim).estimate,
    spent: local(claim.id) + (others.get(claim.id) ?? 0),
  }));
  const { total } = weekTotal(store, account, entries);
  const weekLine = weekLineOf(mainRoot, account);
  const check = claimCheck({
    reading,
    total,
    reserve: SUBSCRIPTIONS[account.kind].reserve,
    weekLine: weekLine.line,
    lineFrom: lineFromOf(weekLine),
    claims,
    own: { id, estimate: own.estimate },
    pool,
    force: !pool,
  });
  if (weekLine.problem) console.log(`usage: ${weekLine.problem}; the reserve line is today's ${weekLine.line} %`);
  console.log(`usage: ${describeUsage(check)}`);
  if (check.unestimated.length) console.log(`usage: open claims without an estimate count nothing: ${check.unestimated.join(', ')}`);
  if (check.refused && check.stop) throw new ReserveStopError(describeStop(check), check.stop.window);
  if (check.refused) throw new FitRefusalError(describeFit(check));
  const warning = describeWarning(id, check);
  if (warning) console.log(pool ? warning : `${warning} -- Start alone goes ahead`);
  if (!pool) {
    for (const stop of [check.weekStop, check.fiveStop].filter(Boolean)) console.log(`warning ${id}: ${describeStop({ stop })} -- Start alone goes ahead`);
  }
}

function peekLaneId(root) {
  try {
    const fixed = envOf('LANE')?.trim();
    if (fixed) return LANE_ID_PATTERN.test(fixed) ? fixed : null;
    const sessionId = sessionIdOf();
    if (sessionId) return laneIdForSession(sessionId);
    const path = stateFileIn(gitDirOf(root), LANE_FILE);
    return stateFileExists(path) ? (readCheckoutLane(path)?.id ?? null) : null;
  } catch {
    return null;
  }
}

function markStart(stateDir, laneId, ticket) {
  try {
    mkdirSync(stateDir, { recursive: true });
  } catch {
    return null;
  }
  const record = writeStart(stateDir, laneId, { ticket, phase: 'claim' });
  if (!record) return null;
  process.on('exit', () => dropStart(stateDir, laneId, process.pid));
  return record;
}

export function requireBase(root) {
  try {
    return assertBase(root);
  } catch (err) {
    if (err instanceof TargetError) throw new RefusalError(err.message);
    throw err;
  }
}

export function startInWorktree(root, id, { adopt = false, pool = false } = {}) {
  const paths = gitPaths(root);
  if (!paths) throw new RefusalError(`${root} is not a git repository.`);
  const mainRoot = paths.root;
  requireBase(mainRoot);

  const held = claimingWorktree(mainRoot, id);
  if (held && adopt) {
    throw new RefusalError(
      `${id}: --adopt: this machine already has the local branch ${held.branch}${held.path ? ` (${held.path})` : ''} for it -- ` +
        'remove that branch and its worktree by hand (git worktree remove, git branch -D) if its worker is gone, then adopt again.',
    );
  }
  if (held) {
    const outcome = heldOutcome(root, id, held);
    if (outcome) return outcome;
  }
  const taken = adopt ? null : ticketsHeldHere(mainRoot, laneState(root)).get(id);
  if (taken) {
    throw new TicketRefusalError(
      `${id} is held by lane ${taken.lane} (${taken.where}) -- it is that lane's to claim. Work another ticket.`,
      `claimed by lane ${taken.lane} (${taken.where})`,
    );
  }
  if (isLinkedWorktree(paths)) {
    let startedFrom = 'the starting checkout';
    try {
      startedFrom = worktreesOf(mainRoot)[0].path;
    } catch {}
    throw new RefusalError(
      `${mainRoot} is a worktree: a ticket is started from the starting checkout, which opens the ticket's worktree -- ` +
        `run it in ${startedFrom}.`,
    );
  }

  const stateDir = runtimeOfRoot(mainRoot);
  const peeked = adopt ? null : peekLaneId(root);
  const early = peeked ? markStart(stateDir, peeked, id) : null;
  const adopting = adopt ? checkAdoptable(root, id) : null;
  if (adopting) checkLaneMayClaim(root, id);
  else checkClaimable(root, id);
  if (!adopting) claimGate(root, mainRoot, id, { pool });
  const lane = laneState(root);
  const marking = early && peeked === lane.id ? early : null;
  const stacking = adopting ? null : stackingFor(root, lane.lane, id);
  const home = planSections(root).find((section) => section.rows.some((row) => row.id === id));
  const kept = adopting ? null : keptBranchOf(root, id);
  if (kept && localBranchExists(root, kept.branch)) throw localBranchTaken(root, id, kept.branch);
  const branch = adopting ? adopting.branch : kept ? kept.branch : claimBranchFor(root, id);
  const base = adopting ? `origin/${branch}` : baseRef(root);
  if (adopting && localBranchExists(root, branch)) {
    throw new RefusalError(
      `${id}: --adopt: a local branch named ${branch} already exists here -- remove it (git branch -D ${branch}) and adopt again.`,
    );
  }
  const unready = sandboxRefusal(mainRoot);
  if (unready) throw new RefusalError(unready);
  const hostPorts = hostHeld({ mainRoot, say: (line) => console.log(line) });
  let named;
  try {
    named = ticketWorktree(mainRoot, { id, block: isSingleTicketLane(lane.lane) ? null : (home?.name ?? null) });
  } catch (err) {
    if (!(err instanceof TargetError)) throw err;
    throw new RefusalError(err.message);
  }
  const { dir, steps } = planSteps({
    mainRoot,
    ...named,
    base,
    fetch: false,
    branch,
    onExistingBranch: !adopting,
    instance: !stacking,
  });
  if (marking) patchStart(stateDir, lane.id, { branch, dir });
  let created = false;
  let claimed = null;
  let reserved = null;
  let rolled = null;
  const owned = () =>
    created ||
    worktreesOf(mainRoot).some((entry) => entry.path && entry.branch === branch && samePath(entry.path, dir));
  const rollback = () => {
    if (rolled) return rolled;
    try {
      rolled = owned()
        ? teardownWorktree({
            mainRoot,
            commonDir: paths.commonDir,
            dir,
            branch,
            slot: reserved?.slot ?? null,
            force: true,
            verifyMerged: false,
          })
        : deleteBranchIfExists(mainRoot, branch);
    } catch (err) {
      rolled = { done: [], left: [`the rollback itself failed (${err?.message ?? err})`] };
    }
    return rolled;
  };
  const failWith = (message, cause) => {
    const result = rollback();
    const released = claimed?.pushed ? releaseSetupClaim(mainRoot, id, branch, claimed.claimSha, kept) : [];
    const text = `${message}\n${rolledBack(result, { released: Boolean(claimed?.pushed), left: released })}`;
    const refusal =
      cause instanceof TicketRefusalError && !result.refusal && result.left.length === 0 && released.length === 0
        ? new TicketRefusalError(text, cause.reason)
        : new RefusalError(text);
    throw Object.assign(refusal, cause ? { cause } : {});
  };

  if (!adopting) {
    claimed = claimTicket(mainRoot, id, branch, { kept });
    console.log(`${id}: claimed on ${branch}`);
    console.log(`pushed -u origin ${branch}`);
    if (claimed.kept) {
      console.log(
        claimed.replayed === claimed.claimSha
          ? `${id}: took the branch kept at needs-input on ${branch} (${kept.tip.slice(0, 9)}) over -- it held no code beyond the ticket`
          : `${id}: took the code kept at needs-input on ${branch} (${kept.tip.slice(0, 9)}) over -- origin holds the claim commit, ` +
              `the code goes on onto ${baseBranch(mainRoot)} in one commit here (${claimed.replayed.slice(0, 9)}), pushed after the gate`,
      );
      if (claimed.replay.conflicts.length) {
        console.log(
          `${id}: the kept code conflicts with ${baseBranch(mainRoot)} in ${claimed.replay.conflicts.map(shownPath).join(', ')} -- they stand as on ` +
            `${baseBranch(mainRoot)} in that commit, their conflict goes into the worktree after the setup; the session settles it first, ` +
            'as its work log says',
        );
        for (const line of claimed.replay.messages) console.log(`  ${line}`);
      }
    }
    claimed = { ...claimed, announced: true };
  }

  let failure = null;
  if (marking) advanceStart(stateDir, lane.id, 'worktree');
  try {
    for (const step of steps) {
      const outcome = runPlanStep(step);
      if (!outcome.ok) {
        failure = `\`${step.hook ? hookText(step.hook, { root: step.root }) : `${step.cmd} ${step.args.join(' ')}`}\` failed (exit ${outcome.status ?? 'signal'}).`;
        break;
      }
      if (step.creates) {
        created = true;
        writeMarker(dir, { ticket: id, branch, startedFrom: mainRoot, lane: lane.id, base: baseBranch(mainRoot) });
        reserved = reserveSlot({ mainRoot, dir, held: hostPorts });
        if (marking) advanceStart(stateDir, lane.id, 'setup');
      }
    }
  } catch (err) {
    return failWith(err?.message ?? String(err), err);
  }
  if (failure !== null) return failWith(failure);

  let result = claimed;
  try {
    if (adopting) {
      result = adoptTicket(dir, id, { branch, adopting });
    }
  } catch (err) {
    if (
      err instanceof ClaimUnverifiedError ||
      err instanceof ClaimPushedError ||
      err instanceof WithdrawPushFailedError ||
      err instanceof WithdrawIncompleteError
    ) {
      err.worktree = dir;
      throw err;
    }
    return failWith(err?.message ?? String(err), err);
  }
  if (result.kind === 'withdrawn') {
    const removal = rollback();
    const clean = !removal.refusal && removal.left.length === 0;
    let standing = [];
    try {
      fetchPrune(mainRoot);
      standing = claimsForId(mainRoot, id);
    } catch {}
    return { ...result, id, path: dir, rolledBack: rolledBack(removal), clean, standing };
  }
  let stackedOn = null;
  const stackHere = Boolean(stacking) && result.kind === 'clean';
  if (stackHere) stackedOn = stackWorktree(dir, id, branch, stacking);
  if (stacking && (stackHere || result.kind !== 'clean')) {
    const up = planSteps({ mainRoot, ...named, base, fetch: false, branch, onExistingBranch: !adopting, instance: true }).steps.find((step) => step.sandbox);
    let outcome = { ok: false, status: null };
    try {
      outcome = runPlanStep(up);
    } catch (err) {
      outcome = { ok: false, status: err?.message ?? null };
    }
    if (!outcome.ok) {
      throw new RefusalError(
        `${id}: stacked on ${stacking.ticket} (the marker is written), but the instance did not come up (${outcome.status ?? 'signal'}) in ${dir} -- run \`${hookText('up')}\` there.`,
      );
    }
  }
  if (claimed?.replay?.conflicts?.length) {
    const why = mergeKeptConflicts(dir, id, claimed.kept);
    console.log(
      why
        ? `${id}: the conflict of the kept code could not be brought into ${dir} (${why}) -- the session runs \`${keptMergeCommand(claimed.kept)}\` itself first`
        : `${id}: the conflict of the kept code is in ${dir}, uncommitted, as a squash merge of ${claimed.kept.tip.slice(0, 9)} leaves it`,
    );
  }
  return {
    ...result,
    id,
    path: dir,
    ...(stackedOn ? { stackedOn } : {}),
    ...(adopting ? { takenFrom: adopting.from } : {}),
  };
}

function usage(reason) {
  if (reason) console.error(reason);
  console.error('');
  console.error('  A start, --adopt and --next are a lane\'s runner\'s alone: FLOW_LANE names a lane (lane-… or ticket-…).');
  console.error('  ticket-start.mjs <ID> [--pool-claim] [--root <dir>]');
  console.error(
    '    --pool-claim is a pool lane\'s claim: a reserve line (exit 4, 11) or an estimate over the rest up to the week stop (exit 13) refuses it; a lane-… claim is always one, a ticket-… claim without it is Start alone\'s and goes ahead past both, warned.',
  );
  console.error('  ticket-start.mjs --claims [--fetch-once] [--root <dir>]');
  console.error('  ticket-start.mjs --held [--fetch-once] [--root <dir>]');
  console.error('    --fetch-once tries a fetch that fails passingly once, for a reader that has a view to fall back on; without it the fetch is tried again for about half a minute.');
  console.error('  ticket-start.mjs --next --pool <lane id> [--skip <ID>]… [--root <dir>]');
  console.error(`    --pool walks the list of pools of the lane (${RUNTIME_FOLDER}/<lane id>.pools) in order, each pool in its written order; a lane never configured has no pool. Nothing outside a pool is offered.`);
  console.error('  ticket-start.mjs --block [--root <dir>]');
  console.error('  ticket-start.mjs --release <ID> [--hard] [--root <dir>]');
  console.error('  ticket-start.mjs <ID> --adopt [--root <dir>]');
  process.exit(2);
}

function reportRefusal(err) {
  console.error('');
  console.error(`  ${err.message}`);
  console.error('');
}

function branchNamesOf(claims) {
  return claims
    .map((c) => (c.lane ? `${c.branch} (lane ${c.lane}${c.section ? `, section "${c.section}"` : ''})` : c.branch))
    .join(', ');
}

function refusing(work) {
  try {
    return work();
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
    if (err instanceof LaneLimitError) {
      console.log(`limit: ${err.message.split('\n')[0]}`);
      reportRefusal(err);
      process.exit(LANE_LIMIT_EXIT);
    }
    reportRefusal(err);
    process.exit(1);
  }
}

function printSectionStatus(status) {
  console.log(`lane: ${status.lane}`);
  if (status.cached) console.log('(cached, origin cannot be reached)');
  if (status.listing.length) console.log(['The sections:', ...status.listing].join('\n'));
}

// A start, --adopt and --next are a lane's runner's alone, Start alone's included (5-worker/03-claim.md).
function requireRunner() {
  const lane = envOf('LANE')?.trim() ?? '';
  if (/^(lane|ticket)-/.test(lane)) return;
  console.error(
    `refused: a ticket is claimed only by a lane's runner, and FLOW_LANE names no lane${lane ? ` ("${lane}")` : ''} -- ` +
      `start it with \`${flowCommand('lanes/worker.mjs')} ticket-start <ID>\` (Start alone), or put it in a lane's pool.`,
  );
  process.exit(1);
}

function main() {
  migrateFlowState();
  const argv = process.argv.slice(2);
  const root = resolveRoot(argv);
  let mode = 'start';
  let id = null;
  let releaseId = null;
  let hard = false;
  let adopt = false;
  let pool = false;
  let poolLane = null;
  let fetchOnce = false;
  const skip = [];
  const isValue = (arg) => arg !== undefined && !arg.startsWith('--');

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') i++;
    else if (a === '--claims') mode = 'claims';
    else if (a === '--next') mode = mode === 'start' ? 'next' : usage('--next goes with --pool <lane id> alone.');
    else if (a === '--held') mode = 'held';
    else if (a === '--fetch-once') fetchOnce = true;
    else if (a === '--hard') hard = true;
    else if (a === '--adopt') adopt = true;
    else if (a === '--pool-claim') pool = true;
    else if (a === '--pool') {
      poolLane = argv[++i];
      if (!isValue(poolLane)) usage('--pool needs the id of a lane, like lane-1.');
    } else if (a === '--skip') {
      const skipped = argv[++i];
      if (!skipped || !ID_PATTERN.test(skipped)) usage(`--skip needs a ticket ID, not "${skipped ?? ''}".`);
      skip.push(skipped);
    } else if (a === '--block') mode = mode === 'start' ? 'section' : usage('--block stands alone.');
    else if (a === '--release') {
      mode = 'release';
      releaseId = argv[++i];
    } else if (id === null && !a.startsWith('--')) id = a;
    else usage(`Unknown argument: ${a}`);
  }

  if (skip.length && mode !== 'next') usage('--skip goes with --next: it leaves a ticket out of the offer.');
  if ((poolLane !== null) !== (mode === 'next')) usage('--next goes with --pool <lane id>: a lane offers from its pools.');
  if (hard && mode !== 'release') usage('--hard goes with --release <ID>.');
  if (fetchOnce && mode !== 'claims' && mode !== 'held') usage('--fetch-once goes with --claims or --held.');
  if (adopt && (id === null || mode !== 'start' || hard)) usage('--adopt goes with a ticket ID alone.');
  if (pool && (mode !== 'start' || adopt)) usage('--pool-claim goes with a ticket ID alone.');
  const alone = Boolean(envOf('LANE')?.trim().startsWith('ticket-'));
  if (id !== null && mode !== 'start') usage(`Unknown argument: ${id}`);
  if (mode === 'start' || mode === 'next') requireRunner();
  if (!alone) pool = true;

  if (mode === 'held') {
    refusing(() => fetchPrune(root, fetchOnce ? FETCH_SHORT : {}));
    const me = refusing(() => laneState(root));
    const limit = laneTicketLimit(root, laneIdOf(me.lane));
    console.log(JSON.stringify({ lane: me.lane, limit, held: ticketsHeldBy(root, me.lane) }));
    return;
  }

  if (mode === 'section') {
    printSectionStatus(refusing(() => sectionStatus(root)));
    return;
  }

  if (mode === 'next') refusing(() => requireBase(root));

  if (mode === 'claims') {
    let claims;
    const landed = [];
    try {
      claims = listClaims(root, { landed, retry: fetchOnce ? FETCH_SHORT : {} });
    } catch (err) {
      if (!(err instanceof RefusalError)) throw err;
      reportRefusal(err);
      process.exit(1);
    }
    try {
      reconcileClaims(root, claims);
    } catch (err) {
      console.error(`warning: ${TICKET_CLAIMS_FILE} on the coordination branch was not brought in line -- ${firstLine(err)}`);
    }
    try {
      sweepReserved(root);
    } catch (err) {
      console.error(`warning: ${RESERVED_FILE} on the coordination branch was not swept -- ${firstLine(err)}`);
    }
    for (const line of landed.map(describeLandedClaim)) console.error(line);
    if (claims.length === 0) {
      console.log('No ticket is claimed on any branch.');
      return;
    }
    for (const c of claims) {
      console.log(
        `${c.id}\t${c.title}\t${c.branch}\t${c.authorName} <${c.authorEmail}>\t${c.authorDate}\t${c.lane ?? '-'}\t${c.section ?? '-'}`,
      );
    }
    return;
  }

  if (mode === 'next') {
    refusing(() => checkNextMayClaim(root));
    const next = refusing(() => nextClaimable(root, { laneChecked: true, skip, poolLane }));
    if (!next.id) {
      console.log(next.pools.length ? `No claimable ticket in the pools ${next.pools.join(' → ')}.` : `No claimable ticket: ${next.lane} has no pool.`);
      return;
    }
    console.log(`${next.id}\t${next.title}${next.resuming ? '\t(resume)' : next.poolName ? `\t(pool ${next.poolName})` : ''}`);
    if (next.stackOn) {
      console.error(
        `stacking: ${next.id} depends on ${next.stackOn.ticket}, parked by this lane at ${shortTip(next.stackOn.tip)} -- ticket-start.mjs ${next.id} stacks its branch on it.`,
      );
    }
    return;
  }

  if (mode === 'release') {
    if (!releaseId || !ID_PATTERN.test(releaseId)) usage(`"${releaseId}" is not a ticket ID.`);
    try {
      if (hard) {
        for (const claim of discardClaim(root, releaseId)) {
          console.log(`${releaseId}: discarded ${claim.branch} of ${claim.lane}`);
        }
        const dropped = forgetClaim(root, releaseId, 'is discarded');
        if (dropped) console.error(`warning: ${TICKET_CLAIMS_FILE} still names ${releaseId} -- ${dropped}`);
        return;
      }
      const result = releaseClaim(root, releaseId);
      if (result.remoteExisted) {
        console.log(`${releaseId}: released ${result.branch}`);
      } else {
        console.log(`${releaseId}: nothing on origin to release; the local branch is removed.`);
      }
      if (result.forgotten) console.error(`warning: ${TICKET_CLAIMS_FILE} still names ${releaseId} -- ${result.forgotten}`);
      return;
    } catch (err) {
      if (err instanceof WithdrawPushFailedError || err instanceof WithdrawIncompleteError) {
        console.error('');
        console.error(`  ${err.message}`);
        console.error('');
        process.exit(1);
      }
      if (err instanceof RefusalError) {
        reportRefusal(err);
        process.exit(1);
      }
      throw err;
    }
  }

  if (!id) usage('No ticket ID given.');
  if (!ID_PATTERN.test(id)) usage(`"${id}" is not a ticket ID.`);

  try {
    const result = startInWorktree(root, id, { adopt, pool });
    if (result.kind === 'existing' && result.here) {
      console.log(`${id} is already claimed by this checkout (branch ${result.branch}); nothing was created.`);
    } else if (result.kind === 'existing') {
      console.log(
        `${id} is already claimed by the worktree ${result.path} (branch ${result.branch}); nothing was created.`,
      );
      console.log(`worktree: ${result.path}`);
    } else if (result.kind === 'clean') {
      if (!result.announced) {
        console.log(`${id}: taken over on ${result.branch} from ${result.takenFrom}`);
        console.log(`pushed -u origin ${result.branch}`);
      }
      if (result.stackedOn) console.log(`stacked on ${result.stackedOn.ticket} at ${shortTip(result.stackedOn.tip)}`);
      console.log(`worktree: ${result.path}`);
    } else if (result.kind === 'withdrawn') {
      const skip = result.clean && result.standing.length > 0;
      console.log(
        `${id}: ${result.branch} raced with ${branchNamesOf(result.others)} -- it withdraws` +
          (skip ? `; ${branchNamesOf(result.standing)} still claims it.` : ', run it again.'),
      );
      if (result.rolledBack) console.log(result.rolledBack);
      if (skip) {
        console.log(`refused: ${claimedByText(result.standing)}`);
        process.exit(TICKET_REFUSED_EXIT);
      }
      process.exitCode = 1;
    } else if (result.kind === 'blocked' && adopt) {
      console.error(
        `${id}: ${result.branch} is taken over and pushed, but ${branchNamesOf(result.others)} also claims this ticket -- ` +
          `it is not deleted (it holds work). Settle it with the user: worker.mjs ticket-takeover ${id} --discard discards the other claim.`,
      );
      if (result.path) console.error(`The worktree stays at ${result.path}.`);
      process.exitCode = 1;
    } else if (result.kind === 'blocked') {
      console.error(
        `${id}: ${result.branch} should withdraw -- ${branchNamesOf(result.others)} also claims ` +
          'this ticket -- but it holds more than the claim commit, so it was not deleted. Resolve it by hand.',
      );
      if (result.path) console.error(`The worktree stays at ${result.path}.`);
      process.exitCode = 1;
    }
  } catch (err) {
    if (err instanceof WithdrawPushFailedError || err instanceof WithdrawIncompleteError) {
      console.error('');
      console.error(`  ${err.message}`);
      if (err.worktree) console.error(`  The worktree stays at ${err.worktree}.`);
      console.error('');
      process.exit(1);
    }
    if (err instanceof ClaimPushedError) {
      console.error('');
      console.error(`  ${err.message}`);
      console.error('');
      console.error(
        `  The claim is on ${err.branch}. Check it against origin by hand; if it must withdraw, run --release ${id}.`,
      );
      if (err.worktree) console.error(`  The worktree stays at ${err.worktree}.`);
      console.error('');
      process.exit(1);
    }
    if (err instanceof ClaimUnverifiedError && err.worktree) {
      console.error('');
      console.error(`  ${err.message}`);
      console.error(`  The worktree stays at ${err.worktree}.`);
      console.error('');
      process.exit(1);
    }
    if (err instanceof TicketRefusalError) {
      reportRefusal(err);
      console.log(`refused: ${err.reason}`);
      process.exit(TICKET_REFUSED_EXIT);
    }
    if (err instanceof ReserveStopError) {
      console.log(`reserve: ${err.message}`);
      reportRefusal(err);
      process.exit(err.window === 'five hours' ? FIVE_HOURS_EXIT : RESERVE_EXIT);
    }
    if (err instanceof LaneLimitError) {
      console.log(`limit: ${err.message.split('\n')[0]}`);
      reportRefusal(err);
      process.exit(LANE_LIMIT_EXIT);
    }
    if (err instanceof FitRefusalError) {
      console.log(`fit: ${err.message}`);
      reportRefusal(err);
      process.exit(FIT_EXIT);
    }
    if (err instanceof RefusalError) {
      reportRefusal(err);
      process.exit(1);
    }
    throw err;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
