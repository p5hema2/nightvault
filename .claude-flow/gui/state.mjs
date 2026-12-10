// managed by the flow -- an update replaces this file
/**
 * The board's reading of the project. createBoard reads origin's base and coordination tips every 30 s, pins them under the board's own refs, scans the checkout every 4 s, and
 * answers what it read in board.state(), which server.mjs serves at GET /api/state.
 *
 * createBoard({ root, runtime, logs, log, flowRoot, remoteEveryMs, localEveryMs })
 *   root           the main checkout
 *   runtime        the lanes' runtime folder
 *   logs           the folder that holds each ticket's session logs
 *   log            takes the board's own lines (default: drops them)
 *   flowRoot       the flow's folder, read for its version (default FLOW_ROOT)
 *   remoteEveryMs  the interval of the remote read (REMOTE_EVERY_MS)
 *   localEveryMs   the interval of the local scan (LOCAL_EVERY_MS)
 *
 * The board: start() takes the last pinned tips, scans once and starts both loops; stop() ends them. refreshNow(),
 * scanNow() and readWorkNow() (which also reads Docker) read at once; noteStateRead() marks a read of /api/state.
 * events, commands, edits, sessions, actions, planning and pools serve the server's routes.
 *
 * board.state(), one JSON; a part not read yet is null:
 *   machine        the host of this machine's lanes
 *   project        name: name of config.project.yaml, else the repository's folder name
 *   flow           the flow's version and its text
 *   statuses       all (STATUS_VALUES), open (OPEN_STATUSES)
 *   types, scopes  every ticket type (TYPE_VALUES) and scope (SCOPES)
 *   ticketPrefix   the ticket ID prefix of the board vocabulary (TASK_PREFIX)
 *   plan           the blocks in order, the block named Archive marked archive: true: id and name (both the block's name), about
 *                  (also title), finished, tickets in
 *                  order (id, status; pending for an entry not on the base branch)
 *   planStamp      the SHA-1 of PLAN.json as formatPlanFile writes the plan shown, which a block's move or removal names
 *   planning       busy: the plan change being written, else null
 *   tickets        per ID the base branch's frontmatter: id, path, title, status, created, statusdate, touched,
 *                  statusnote, prio, effort, targetVersion, milestone (each null when empty), releasedIn, covers,
 *                  depends ([] when empty), scope, and type and touches only when set; needsInput (its
 *                  ## Needs input holds text), blob (the file's blob oid, which a save names as its base), finishedAt
 *                  for a uat, done or dropped ticket
 *   coordination   tip, baseRed; queue lines (lane, ticket, ticketless, since, orphan: the next take clears it); claims,
 *                  each with its state and gone; reserved; strays; who; unreadable files
 *   lanes          per lane of this machine, read by laneReading of worker.mjs: id, kind (pool, ticket, direct or
 *                  ended), start, removing, displayName, pools, poolName, block, what, lane (<host>/<id>),
 *                  feed, pool, tickets (each with its state), limit, resumePending, ticket, runs and pid of its runner,
 *                  waits, and:
 *                    marks    finish, stop, stopped, frozen, reopen, pause, paused, landingPause, landingPaused,
 *                             landingFrozen, landingStop, landingStopped, wait, end, ended (at and reason of the
 *                             runner's last end), skipped
 *                    session  from the .session.json record ticket, branch, dir, session, name, pane, pid, transcript,
 *                             started, then paneAlive; for a live pane also window, lastWrite, byAgent, minutes, asks,
 *                             screen (the pane's screen while asks), paused, quiet, limit, queue (its place), check
 *                             (the gate or test process in its dir, for the queue's first line) and activity (word,
 *                             urgent, why: activityOf of worker.mjs); resting, while its lane lands a parked ticket
 *                    landing  the landing session of a parked ticket, read like session, with fix and its end mark
 *                             (end), else null
 *                    parked   per parked ticket: ticket, title, position in the queue or null, landing, held, problem,
 *                             refused, parkedAt
 *   pools, poolAssignments, poolsRevision  the pools and each lane's pool list
 *   inboxes        the lanes' standing instructions
 *   worktrees      path, branch, head, main, missing, ahead and behind the base branch, changed, unpushed (commits no
 *                  remote branch holds), lastCommit (at, subject), marker (lane, ticket, walk, subject, at of its
 *                  flow-worktree.json mark), pull, users (pid and comm of each process whose working directory lies in it;
 *                  null when /proc cannot be read), instance, project, addresses, indexLock (since, ageSeconds, git,
 *                  processes), error
 *   orphanFolders  the orphaned worktree folders: path, ticket, modified, bytes, sizing, users, registered
 *   masterRun      path, running, since, lastAt, lastResult
 *   base           the base branch: name, source, drift
 *   leftovers      runtime records whose process is gone, each with why: pids (lane, pid: a .pid file of a lane that
 *                  does not run), sessions (lane, ticket, pane: a .session.json record no lane
 *                  reads)
 *   phases         list (id, label, place) and working (id, label, place)
 *   lines          per ticket with a queue line or a parked record here: its line state, words and tone
 *   progress       per running ticket: ticket, here, lane, phase, label (the phase's, or its line state's words led
 *                  by the word of held), place, of, since, note (the gate run's words, why a parked ticket
 *                  is not queued, or the stale claim of another machine's ticket), tone (the line state's, else null),
 *                  stopped (needs-input or null), held (needs-input, paused, parked or null), evidence (the source
 *                  that set the phase and what it read)
 *   board          root, editsWorktree, lane, tmux (session; workers, the tmux sessions of live worker panes)
 *   actions        the verb runs, running and recent: id, verb, target, command line, times, exit, failure details
 *   commands       open and recent, the ended commands the queue keeps, newest first, each a record's summary
 *   edits          the board branch: lane, worktree, branch, commits, tickets, busy, waiting, foreign, notice,
 *                  landing (steps, pr)
 *   limits         the lane limits: source (local or defaults), file, problem, account (type, why, inForce, from,
 *                  heldBy, value, pending), machine (name, inForce, from, value, pending), warning (memoryGb and
 *                  cpuPercent, each value, pending and inForce; inForce; behind), effective, running (machine, lanes,
 *                  account, others), behind; every pending and behind is false, since a change is written at once
 *   usage          null until the first worker.mjs usage --json ends; then at, runError (the board's last run
 *                  failed), stale (an older report is shown), warn.week, and the report of reportOf in worker.mjs:
 *                  unit, account, reading, error, limit, probed, reserve, weekLine, total, totalSource, cut,
 *                  consumed, open, remainder, claims, setAside, rule, waits, accounts
 *   resources      memory, swap, tmp, load, disk; instances (at, error, projects: the running compose projects with
 *                  their owner main, worktree or other; list: every compose project of this repository with root,
 *                  rootExists, running and total containers, startedAt, memory, volumes); warn and thresholds
 *   loads          at, error, warning (memoryGb, cpuPercent), and per ticket and per lane: cpu, memory, over, parts
 *                  (processes, containers, session), lane on a ticket, tickets on a lane
 *   refreshed      remote (at, ok, stale, lastOk, ageSeconds, error, base and coordination oids),
 *                  local (at, ms, the oids read, errors per part)
 */
import { execFile } from 'node:child_process';
import { flowVersion, flowVersionText } from '../scripts/lib/flow-version.mjs';
import { FLOW_ROOT } from '../scripts/lib/roots.mjs';
import { projectNameOf } from '../scripts/lib/flow-config.mjs';
import { blockingPull } from '../scripts/lib/main-checkout.mjs';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

import { createActions } from './actions.mjs';
import { createCommands } from './commands.mjs';
import { createEvents } from './events.mjs';
import { latest } from './latest.mjs';
import { createEdits } from './edit.mjs';
import { git, gitDirOf, gitProcessesIn, gitSync, processesUnder } from './git.mjs';
import {
  COORDINATION_BRANCH,
  MAIN_SLOT,
  NO_TICKET,
  OPEN_STATUSES,
  OWN_REFS,
  PLAN_FILE,
  QUEUE_FILE,
  RESERVED_FILE,
  SCOPES,
  STATUS_VALUES,
  TASK_PREFIX,
  TICKETS_PATH,
  TICKET_CLAIMS_FILE,
  TYPE_VALUES,
  actionsDirOf,
  branchGone,
  claimState,
  comparablePath,
  filesAt,
  isClaim,
  isArchive,
  isTicketPath,
  laneReading,
  machineHost,
  parseClaims,
  parsePlanFile,
  parseQueue,
  parseReserved,
  readFrontmatter,
  scopeOf,
  registeredInstances,
  sandboxName,
  sandboxPortsAsync,
} from './places.mjs';
import { BASE_RED_FILE, claimsOverview, parseBaseRed, strayEntries } from '../scripts/lanes/coordination.mjs';
import { baseBranch, baseDrift, baseDriftLine, resolveBase } from '../scripts/lib/base-branch.mjs';
import { orphanedLines, takeEndedAt } from '../scripts/lib/queue-owners.mjs';
import { sectionFinished } from '../scripts/lanes/section-finished.mjs';
import { masterRunWorktreeOf, readLock as readMasterRunLock, readState as readMasterRunState } from '../scripts/lanes/master-run.mjs';
import { boardLaneOf, boardWorktreeOf } from '../scripts/lib/board-place.mjs';
import { finishedTime, historyArgs, historyVersions, needsHistory } from '../scripts/lib/finished-at.mjs';
import { MARKER_FILE, orphanedWorktrees, readMarker } from '../scripts/lib/worktrees.mjs';
import { stateFileIn } from '../scripts/lib/names.mjs';
import { RUNNING_LANES_FILE, createLimitsReader } from './limits.mjs';
import { planStampOf } from './plan-write.mjs';
import { createPlanning } from './planning.mjs';
import { createPoolEdits, laneLists } from './pool-routes.mjs';
import { listedLanes, primeSharedPools } from '../scripts/lanes/pools.mjs';
import { listInboxes, statusReader } from '../scripts/lib/inboxes.mjs';
import { laneOfFile, readLaneFile } from '../scripts/lib/lane-files.mjs';
import { lineStates } from './page/line-state.mjs';
import { createProgress, phaseList } from './progress.mjs';
import { createResources, parseDu, usageWanted } from './resources.mjs';
import { createSessions } from './session.mjs';

export const REMOTE_EVERY_MS = 30_000;
export const LOCAL_EVERY_MS = 4_000;
const REMOTE_TIMEOUT_MS = 20_000;
const FETCH_TIMEOUT_MS = 120_000;
const TMUX_TIMEOUT_MS = 10_000;
const FOLDER_SIZE_TIMEOUT_MS = 120_000;
const NO_MAINTENANCE = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'fetch.writeCommitGraph=false'];
const tipsOf = (root) => [['base', baseBranch(root)], [COORDINATION_BRANCH, COORDINATION_BRANCH]];

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const firstLine = (error) =>
  String(error?.stderr || error?.message || error)
    .trim()
    .split('\n')[0];
const withoutRaw = ({ raw: _raw, ...entry }) => entry;

const DRIFT_READ_MS = 30e3;

async function oidOf(root, ref) {
  try {
    return (await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null;
  } catch {
    return null;
  }
}

async function hasCommit(root, oid) {
  try {
    await git(root, ['cat-file', '-e', `${oid}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

async function pin(root, name, oid) {
  const ref = `${OWN_REFS}/${name}`;
  if (!(await hasCommit(root, oid))) {
    await git(
      root,
      [
        ...NO_MAINTENANCE,
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        '--no-write-commit-graph',
        '--no-prune',
        '--no-recurse-submodules',
        '--refmap=',
        'origin',
        `+${oid}:${ref}`,
      ],
      { timeout: FETCH_TIMEOUT_MS },
    );
  }
  if ((await oidOf(root, ref)) !== oid) await git(root, ['update-ref', ref, oid]);
}

async function remoteRefs(root) {
  const out = await git(root, ['ls-remote', '--heads', 'origin'], { timeout: REMOTE_TIMEOUT_MS });
  const heads = new Map();
  for (const line of out.split('\n')) {
    const [oid, ref] = line.split('\t');
    if (oid && ref?.startsWith('refs/heads/')) heads.set(ref.slice('refs/heads/'.length), oid);
  }
  return { heads };
}

const planState = (plan, tickets, claims) => {
  const claimed = new Set(claims.map((claim) => claim.id));
  const statusOf = (id) => tickets?.[id]?.status;
  return plan.blocks.map((block) => ({
    id: block.name,
    name: block.name,
    about: block.about,
    title: block.about,
    tickets: block.tickets.map((id) => ({ id, status: tickets?.[id]?.status ?? 'pending' })),
    finished: Boolean(tickets) && sectionFinished(block.tickets, { statusOf, claimed }).finished,
    ...(isArchive(block) ? { archive: true } : {}),
  }));
};

async function blobsOf(root, oids) {
  if (!oids.length) return [];
  const out = await git(root, ['cat-file', '--batch'], { input: `${oids.join('\n')}\n`, buffer: true });
  const texts = [];
  let at = 0;
  for (const oid of oids) {
    const end = out.indexOf(0x0a, at);
    const [, type, size] = out.subarray(at, end).toString('latin1').split(' ');
    if (type !== 'blob') throw new Error(`the blob ${oid} is ${type ?? 'missing'}`);
    texts.push(out.subarray(end + 1, end + 1 + Number(size)).toString('utf8'));
    at = end + 1 + Number(size) + 1;
  }
  return texts;
}

const valueOf = (value) => (value === undefined || value === '' ? null : value);

function ticketOf(id, path, fields) {
  return {
    id,
    path,
    title: valueOf(fields.title),
    status: valueOf(fields.status),
    created: valueOf(fields.created),
    statusdate: valueOf(fields.statusdate),
    touched: valueOf(fields.touched),
    statusnote: valueOf(fields.statusnote),
    prio: valueOf(fields.prio),
    effort: valueOf(fields.effort),
    targetVersion: valueOf(fields.target_version),
    milestone: valueOf(fields.milestone),
    releasedIn: Array.isArray(fields.released_in) ? fields.released_in : [],
    covers: Array.isArray(fields.covers) ? fields.covers : [],
    depends: Array.isArray(fields.depends) ? fields.depends : [],
    scope: scopeOf(fields),
    ...(fields.type === undefined ? {} : { type: fields.type }),
    ...(fields.touches === undefined ? {} : { touches: fields.touches }),
  };
}

const NEEDS_INPUT = /^## Needs input[ \t]*$([\s\S]*?)(?=^## |(?![\s\S]))/m;
export const holdsNeedsInput = (text) => /\S/.test(NEEDS_INPUT.exec(text)?.[1] ?? '');

async function readTickets(root, baseTip) {
  const listed = (await git(root, ['ls-tree', '-r', '-z', baseTip, '--', TICKETS_PATH]))
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      const [, type, oid] = entry.slice(0, tab).split(' ');
      return { type, oid, path: entry.slice(tab + 1) };
    })
    .filter((file) => file.type === 'blob' && isTicketPath(file.path));
  const texts = await blobsOf(
    root,
    listed.map((file) => file.oid),
  );
  const tickets = {};
  const unreadable = [];
  listed.forEach((file, i) => {
    const id = basename(file.path, '.md');
    try {
      tickets[id] = {
        ...ticketOf(id, file.path, readFrontmatter(texts[i], file.path).fields),
        needsInput: holdsNeedsInput(texts[i]),
        blob: file.oid,
      };
    } catch (error) {
      unreadable.push({ path: file.path, error: firstLine(error) });
    }
  });
  return { tickets, unreadable };
}

function readCoordinationAt(root, oid) {
  const files = filesAt(root, oid, { git: gitSync });
  primeSharedPools(root, { tip: oid, files });
  return {
    queue: parseQueue(files[QUEUE_FILE]),
    claims: parseClaims(files[TICKET_CLAIMS_FILE]),
    reserved: parseReserved(files[RESERVED_FILE]),
    planText: files[PLAN_FILE] ?? '',
    runningText: files[RUNNING_LANES_FILE] ?? '',
    baseRed: parseBaseRed(files[BASE_RED_FILE]),
  };
}

const orphanOf = (one) =>
  one
    ? {
        words: one.words,
        worktree: one.record.worktree ?? null,
        worktreeName: basename(one.record.worktree ?? ''),
        branch: one.branch,
        pushed: one.pushed,
        takeEnded: Number.isFinite(takeEndedAt(one.record)) ? new Date(takeEndedAt(one.record)).toISOString() : null,
      }
    : null;

export function coordinationState(root, files, { tip, branches, now, tickets = null }) {
  const unreadable = (name, entries, readable) =>
    entries.filter((entry) => !readable(entry)).map((entry) => ({ file: name, line: entry.raw }));
  const orphans = new Map();
  try {
    for (const one of orphanedLines(root, files.queue)) orphans.set(`${one.entry.lane} ${one.entry.ticket}`, one);
  } catch {}
  return {
    tip,
    baseRed: files.baseRed?.tip ? withoutRaw(files.baseRed) : null,
    queue: files.queue
      .filter((entry) => entry.lane !== null)
      .map((entry) => ({
        lane: entry.lane,
        ticket: entry.ticket,
        ticketless: entry.ticket === NO_TICKET,
        since: entry.since,
        orphan: orphanOf(orphans.get(`${entry.lane} ${entry.ticket}`)),
      })),
    claims: files.claims.filter(isClaim).map((claim) => ({
      ...withoutRaw(claim),
      state: claimState(claim, { branches, now }),
      gone: branchGone(claim, branches),
    })),
    reserved: files.reserved.filter((entry) => entry.id).map(withoutRaw),
    strays: strayEntries(files.reserved, {
      now,
      landed: tickets ? new Set(Object.keys(tickets)) : null,
      carried: (ids) => {
        const names = [...(branches ?? [])].map((name) => String(name).toLowerCase());
        const named = (name, id) => new RegExp(`(?:^|[^a-z0-9])${id.toLowerCase()}(?![0-9])`).test(name);
        return new Set(ids.filter((id) => names.some((name) => named(name, id))));
      },
    }),
    unreadable: [
      ...unreadable(QUEUE_FILE, files.queue, (entry) => entry.lane !== null),
      ...unreadable(TICKET_CLAIMS_FILE, files.claims, isClaim),
      ...unreadable(RESERVED_FILE, files.reserved, (entry) => entry.id),
      ...(files.baseRed && !files.baseRed.tip ? [{ file: BASE_RED_FILE, line: files.baseRed.raw }] : []),
    ],
  };
}

function tmuxLines(args) {
  return new Promise((done) => {
    execFile('tmux', args, { timeout: TMUX_TIMEOUT_MS }, (error, stdout) =>
      done(error ? null : String(stdout).split('\n').filter(Boolean)),
    );
  });
}

export async function boardTmux(env = process.env) {
  if (!env.TMUX) return null;
  const target = env.TMUX_PANE ? ['-t', env.TMUX_PANE] : [];
  return (await tmuxLines(['display-message', '-p', ...target, '#{session_name}']))?.[0] ?? null;
}

async function workerSessions(lanes) {
  const panes = new Set((lanes ?? []).filter((lane) => lane.session?.paneAlive).map((lane) => lane.session.pane));
  if (!panes.size) return [];
  const lines = await tmuxLines(['list-panes', '-a', '-F', '#{pane_id}\t#{session_name}']);
  const names = new Set();
  for (const line of lines ?? []) {
    const [pane, name] = line.split('\t');
    if (panes.has(pane) && name) names.add(name);
  }
  return [...names].sort();
}

function worktreeEntries(out) {
  return out
    .split('\0\0')
    .map((block) => block.split('\0').filter(Boolean))
    .filter((lines) => lines.length && lines[0].startsWith('worktree '))
    .map((lines) => {
      const field = (name) => lines.find((line) => line === name || line.startsWith(`${name} `));
      const value = (name) => field(name)?.slice(name.length + 1) || null;
      return {
        path: value('worktree'),
        head: value('HEAD'),
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        detached: Boolean(field('detached')),
        locked: Boolean(field('locked')),
        prunable: Boolean(field('prunable')),
      };
    });
}

function lockOf(gitDir, worktree, now) {
  let at;
  try {
    at = statSync(join(gitDir, 'index.lock')).mtimeMs;
  } catch {
    return null;
  }
  const processes = gitProcessesIn(worktree);
  return {
    since: iso(at),
    ageSeconds: Math.max(0, Math.round((now - at) / 1000)),
    git: processes === null ? null : processes.length > 0,
    processes: processes ?? [],
  };
}

function markerOf(path, gitDir) {
  const marker = readMarker(path);
  if (!marker) return null;
  let at = null;
  try {
    at = iso(statSync(stateFileIn(gitDir, MARKER_FILE)).mtimeMs);
  } catch {}
  const text = (value) => (typeof value === 'string' && value ? value : null);
  return { lane: text(marker.lane), ticket: text(marker.ticket), walk: text(marker.walk), subject: text(marker.subject), at };
}

export function createFolderSizes({ measure = duOf } = {}) {
  const known = new Map();
  let queue = Promise.resolve();
  return {
    sizeOf(path, modified) {
      const seen = known.get(path);
      if (seen && seen.modified === modified) return seen.bytes;
      if (seen?.reading === modified) return undefined;
      const entry = { modified: null, bytes: null, reading: modified };
      known.set(path, entry);
      const settle = (bytes) => {
        if (known.get(path) === entry) known.set(path, { modified, bytes, reading: null });
      };
      queue = queue
        .then(() => (known.get(path) === entry ? measure(path).then(settle, () => settle(null)) : null))
        .catch(() => settle(null));
      return undefined;
    },
    keep(paths) {
      for (const path of known.keys()) if (!paths.includes(path)) known.delete(path);
    },
  };
}

function duOf(path) {
  return new Promise((resolve, reject) => {
    execFile('du', ['-sk', '--', path], { timeout: FOLDER_SIZE_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      const bytes = parseDu(String(stdout ?? ''));
      if (error && !bytes) reject(error);
      else resolve(bytes);
    });
  });
}

function lastCommitOf(out) {
  const [at, ...subject] = out.trim().split('\t');
  return at ? { at, subject: subject.join('\t') } : null;
}

export function masterRunOf(root, { lock = readMasterRunLock, state = readMasterRunState } = {}) {
  const held = lock(root);
  const last = state(root);
  return {
    path: masterRunWorktreeOf(root),
    running: Boolean(held),
    since: held?.at ?? null,
    lastAt: Number.isFinite(last.at) ? iso(last.at) : null,
    lastResult: last.result ?? null,
  };
}

function readRecord(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function leftoversOf(runtime, lanes) {
  let names = [];
  try {
    names = readdirSync(runtime);
  } catch {}
  const running = new Set(lanes.filter((lane) => lane.runs).map((lane) => lane.id));
  const read = new Set(lanes.filter((lane) => lane.session).map((lane) => lane.id));
  const pids = names
    .filter((name) => name.endsWith('.pid') && !running.has(name.slice(0, -'.pid'.length)))
    .map((name) => {
      const lane = name.slice(0, -'.pid'.length);
      const pid = Number(readRecord(join(runtime, name))?.split('\t')[0]) || null;
      return { lane, pid, why: `the pid file of ${lane} names process ${pid ?? '(none)'}, which runs no lane` };
    });
  const sessions = names
    .map((name) => laneOfFile(name, 'session'))
    .filter((lane) => lane && !read.has(lane))
    .map((lane) => {
      const record = readLaneFile(runtime, lane, 'session');
      const pane = record?.pane ?? null;
      return {
        lane,
        ticket: record?.ticket ?? null,
        pane,
        why: `the session record of ${lane} names the pane ${pane ?? '(none)'}, which is gone`,
      };
    });
  return { pids, sessions };
}

export function inboxesOf(runtime, { lanes, tickets, now = Date.now() }) {
  if (!lanes || !tickets) return null;
  const known = new Set([...listedLanes(runtime), ...lanes.filter((lane) => lane.runs).map((lane) => lane.id)]);
  const statusOf = statusReader(new Map(Object.entries(tickets).map(([id, ticket]) => [id, ticket?.status ?? null])));
  return listInboxes(runtime, { lanes: known, statusOf, now });
}

export function createBoard({ root, runtime, logs, log = () => {}, flowRoot = FLOW_ROOT, remoteEveryMs = REMOTE_EVERY_MS, localEveryMs = LOCAL_EVERY_MS }) {
  const tips = { base: null, [COORDINATION_BRANCH]: null };
  const done = { tickets: null, coordination: null };
  const remote = { at: null, ok: null, lastOk: null, error: null, branches: null };
  const local = { at: null, ms: null };
  const errors = {};
  const loops = [];
  const parts = {
    plan: null,
    tickets: null,
    coordination: null,
    lanes: null,
    pools: null,
    poolAssignments: null,
    leftovers: null,
    inboxes: null,
    worktrees: null,
    orphanFolders: null,
    masterRun: null,
    lines: null,
    progress: null,
    limits: null,
    workers: [],
  };
  const progress = createProgress({ logs, runtime });
  const readLimits = createLimitsReader({ root, runtime });
  const folderSizes = createFolderSizes();
  let commonDir = null;
  let tmux = null;
  let host = null;
  const flowRead = flowVersion(flowRoot);
  const flow = { ...flowRead, text: flowVersionText(flowRead) };
  let plan = null;
  let planStamp = null;
  let donePlan = null;
  let files = null;
  let scanning = null;
  let stateReadAt = null;
  const board = {};
  const events = createEvents({ state: () => board.state(), log });
  const commands = createCommands({
    folder: actionsDirOf(runtime),
    emit: (summary) => {
      events.command(summary);
      events.changed();
    },
    afterEach: () => scanNow(),
    hold: true,
    log,
  });

  const finishedTimes = new Map();
  const finishedKey = (ticket) => `${ticket.id}\0${ticket.status}\0${ticket.statusdate}`;

  async function addFinished(tickets, baseTip) {
    const old = Object.values(tickets).filter((ticket) => needsHistory(ticket) && !finishedTimes.has(finishedKey(ticket)));
    if (old.length) {
      const ids = old.map((ticket) => ticket.id);
      const versions = historyVersions(await git(root, historyArgs(baseTip, ids), { timeout: 120_000 }), ids);
      const objects = ids.flatMap((id) => versions.get(id) ?? []);
      const texts = new Map((await blobsOf(root, objects)).map((text, at) => [objects[at], text]));
      for (const ticket of old) {
        finishedTimes.set(finishedKey(ticket), finishedTime(ticket, (versions.get(ticket.id) ?? []).map((one) => texts.get(one))));
      }
    }
    for (const ticket of Object.values(tickets)) {
      const at = needsHistory(ticket) ? finishedTimes.get(finishedKey(ticket)) : finishedTime(ticket);
      if (at) ticket.finishedAt = new Date(at).toISOString();
    }
  }

  const attempt = async (part, work) => {
    try {
      await work();
      delete errors[part];
      return true;
    } catch (error) {
      errors[part] = firstLine(error);
      return false;
    }
  };

  async function readBase(baseTip) {
    if (baseTip !== done.tickets) {
      let unreadable = [];
      const read = await attempt('tickets', async () => {
        const result = await readTickets(root, baseTip);
        parts.tickets = result.tickets;
        unreadable = result.unreadable;
        done.tickets = baseTip;
      });
      if (read) {
        await attempt('finished', async () => {
          await addFinished(parts.tickets, baseTip);
          parts.tickets = { ...parts.tickets };
        });
      }
      if (read && unreadable.length) errors.tickets = `unreadable: ${unreadable.map((one) => one.path).join(', ')}`;
    }
  }

  function registry() {
    try {
      return registeredInstances(commonDir);
    } catch {
      return [];
    }
  }

  async function instanceOf(entry, main, registered) {
    const own = main ? null : registered.find((one) => comparablePath(one.root) === comparablePath(entry.path));
    const slot = main ? MAIN_SLOT : own?.slot;
    const project = main ? sandboxName(MAIN_SLOT, { root }) : (own?.project ?? null);
    if (slot === undefined) return { running: false, addresses: null, project };
    const ports = await sandboxPortsAsync(slot, { root });
    return ports
      ? { running: typeof ports.running === 'boolean' ? ports.running : null, addresses: ports.addresses ?? null, project }
      : { running: null, addresses: null, project };
  }

  async function worktreeState(entry, main, { registered, users, now }) {
    if (!entry.path || !existsSync(entry.path)) return { ...entry, main, missing: true };
    try {
      const [status, counts, unpushed, last, sandbox] = await Promise.all([
        git(entry.path, ['status', '--porcelain', '--untracked-files=normal']),
        tips.base ? git(entry.path, ['rev-list', '--left-right', '--count', `${tips.base}...HEAD`]) : '',
        entry.head ? git(entry.path, ['rev-list', '--count', 'HEAD', '--not', '--remotes']) : '',
        entry.head ? git(entry.path, ['log', '-1', '--format=%cI%x09%s']) : '',
        instanceOf(entry, main, registered),
      ]);
      const [behind = null, ahead = null] = counts.trim() ? counts.trim().split(/\s+/).map(Number) : [];
      const gitDir = gitDirOf(entry.path);
      return {
        ...entry,
        main,
        ahead,
        behind,
        changed: status.split('\n').filter(Boolean).length,
        unpushed: unpushed.trim() ? Number(unpushed.trim()) : null,
        lastCommit: lastCommitOf(last),
        marker: main ? null : markerOf(entry.path, gitDir),
        pull: main ? blockingPull(entry.path) : null,
        users: users ? (users.get(entry.path) ?? []) : null,
        instance: sandbox.running,
        project: sandbox.project,
        addresses: sandbox.addresses,
        indexLock: lockOf(gitDir, entry.path, now),
      };
    } catch (error) {
      return { ...entry, main, error: firstLine(error) };
    }
  }

  function orphanFolderOf(orphan, { registered, users }) {
    const modified = Number.isFinite(orphan.modified) ? orphan.modified : null;
    const bytes = modified === null ? null : folderSizes.sizeOf(orphan.path, modified);
    return {
      path: orphan.path,
      ticket: orphan.ticket,
      modified: modified === null ? null : iso(modified),
      bytes: bytes ?? null,
      sizing: bytes === undefined,
      users: users ? (users.get(orphan.path) ?? []) : null,
      registered: registered.some((one) => one.root && comparablePath(one.root) === comparablePath(orphan.path)),
    };
  }

  async function readWorktrees(now) {
    const listing = await git(root, ['worktree', 'list', '--porcelain', '-z']);
    const entries = worktreeEntries(listing);
    const orphans = orphanedWorktrees(root, { commonDir: commonDir ?? undefined }) ?? [];
    const trees = entries.map((entry) => entry.path).filter((path) => path && existsSync(path));
    const users = processesUnder([...trees, ...orphans.map((orphan) => orphan.path)]);
    const context = { registered: registry(), users, now };
    folderSizes.keep(orphans.map((orphan) => orphan.path));
    return {
      worktrees: await Promise.all(entries.map((entry, i) => worktreeState(entry, i === 0, context))),
      orphanFolders: orphans.map((orphan) => orphanFolderOf(orphan, context)),
    };
  }

  let driftRead = null;

  async function scanLocal() {
    const started = Date.now();
    if (tips.base) await readBase(tips.base);
    const coordination = tips[COORDINATION_BRANCH];
    const now = Date.now();
    await attempt('coordination', async () => {
      if (coordination && coordination !== done.coordination) {
        files = readCoordinationAt(root, coordination);
        done.coordination = coordination;
      }
      if (files) {
        parts.coordination = coordinationState(root, files, { tip: done.coordination, branches: remote.branches, now, tickets: parts.tickets });
      }
    });
    await attempt('plan', async () => {
      if (!files) return;
      if (donePlan !== done.coordination) {
        plan = parsePlanFile(files.planText);
        planStamp = planStampOf(plan);
        donePlan = done.coordination;
        host ??= machineHost(null, root);
      }
      parts.plan = planState(plan, parts.tickets, files.claims.filter(isClaim));
    });
    await attempt('who', async () => {
      if (!parts.coordination) return;
      parts.coordination = {
        ...parts.coordination,
        who: claimsOverview(parts.coordination.claims, { host, queue: parts.coordination.queue }),
      };
    });
    if (plan && files) {
      await attempt('lanes', async () => {
        const reading = laneReading({
          plan,
          claims: files.claims.filter(isClaim),
          queue: files.queue.filter((entry) => entry.lane !== null).map(({ lane, ticket }) => ({ lane, ticket })),
          host,
          runtime,
          logs,
          now,
        });
        parts.lanes = reading.lanes;
        parts.pools = reading.pools;
        parts.poolAssignments = laneLists(runtime);
      });
    }
    await attempt('tmux', async () => {
      parts.workers = await workerSessions(parts.lanes);
    });
    await attempt('leftovers', async () => {
      parts.leftovers = parts.lanes ? leftoversOf(runtime, parts.lanes) : null;
    });
    await attempt('inboxes', async () => {
      parts.inboxes = inboxesOf(runtime, { lanes: parts.lanes, tickets: parts.tickets });
    });
    await attempt('worktrees', async () => {
      ({ worktrees: parts.worktrees, orphanFolders: parts.orphanFolders } = await readWorktrees(now));
    });
    await attempt('base', async () => {
      const base = resolveBase(root);
      if (!driftRead || driftRead.name !== base.name || now - driftRead.at >= DRIFT_READ_MS) driftRead = { name: base.name, at: now, line: baseDriftLine(base, baseDrift(root, { base })) };
      parts.base = { name: base.name, source: base.source, drift: driftRead.line };
    });
    await attempt('masterRun', async () => {
      parts.masterRun = masterRunOf(root);
    });
    await attempt('edits', () => edits.scan());
    await attempt('resources', () => resources.scan(now));
    await attempt('limits', async () => {
      if (!host || !parts.lanes) return;
      parts.limits = await readLimits({
        host,
        runningText: files?.runningText ?? '',
        now,
      });
    });
    await attempt('lines', async () => {
      parts.lines =
        parts.coordination || parts.lanes ? lineStates({ queue: parts.coordination?.queue ?? [], lanes: parts.lanes ?? [], host }) : null;
    });
    await attempt('progress', async () => {
      parts.progress = await progress.read({
        tickets: parts.tickets,
        coordination: parts.coordination,
        lanes: parts.lanes,
        lines: parts.lines,
        worktrees: parts.worktrees,
        host,
        now,
      });
    });
    local.at = started;
    const asked = Date.now();
    if (usageWanted({ streams: events.count(), readAt: stateReadAt, now: asked })) resources.wanted(asked);
    local.ms = Date.now() - started;
  }

  const scan = () => {
    scanning ??= scanLocal().finally(() => {
      scanning = null;
      events.changed();
    });
    return scanning;
  };

  const scanNow = latest(async () => {
    await scanning?.catch(() => {});
    return scan();
  });

  const behind = () =>
    tips.base !== done.tickets || tips[COORDINATION_BRANCH] !== done.coordination;

  async function refreshRemote() {
    const at = Date.now();
    try {
      const { heads } = await remoteRefs(root);
      for (const [key, name] of tipsOf(root)) {
        const oid = heads.get(name) ?? null;
        if (oid) await pin(root, name, oid);
        tips[key] = oid ?? tips[key];
      }
      Object.assign(remote, { at, ok: true, lastOk: at, error: null, branches: [...heads.keys()] });
    } catch (error) {
      Object.assign(remote, { at, ok: false, error: firstLine(error) });
      log(`origin did not answer: ${remote.error}`);
    }
    if (behind()) await scan();
  }

  const refreshNow = latest(() =>
    refreshRemote().finally(() => {
      events.changed();
    }),
  );

  const edits = createEdits({
    root,
    tips: () => tips.base,
    rowsOid: () => done.tickets,
    rows: () => parts.tickets,
    host: () => host,
    queue: () =>
      files && remote.ok === true && done.coordination === tips[COORDINATION_BRANCH] ? files.queue.map((entry) => entry.lane) : null,
    claims: () => parts.coordination?.claims ?? [],
    refreshNow,
    commands,
    onChange: events.changed,
    log,
  });

  const sessions = createSessions({
    root,
    logs,
    lanes: () => parts.lanes,
    tickets: () => parts.tickets,
    claims: () => parts.coordination?.claims ?? null,
    host: () => host,
    commands,
    onChange: events.changed,
  });

  const resources = createResources({
    root,
    claims: () => parts.coordination?.claims ?? null,
    commonDir: () => commonDir,
    registered: () => registry(),
    worktrees: () => [...(parts.worktrees ?? []).map((tree) => tree.path), ...(parts.orphanFolders ?? []).map((folder) => folder.path)].filter(Boolean),
    trees: () =>
      (parts.worktrees ?? [])
        .filter((tree) => !tree.main && tree.path && tree.marker?.ticket)
        .map((tree) => ({ path: tree.path, ticket: tree.marker.ticket, lane: tree.marker.lane, project: tree.project })),
    sessions: () =>
      (parts.lanes ?? [])
        .filter((lane) => lane.session?.paneAlive && lane.session.pid && lane.session.ticket)
        .map((lane) => ({ ticket: lane.session.ticket, lane: lane.id, pid: lane.session.pid })),
    log,
  });

  async function readWorkNow() {
    await refreshNow();
    await scan();
    await resources.readDockerNow();
    await scan();
  }

  const actions = createActions({
    root,
    runtime,
    state: () => board.state(),
    commands,
    refreshNow,
    scanNow,
    readWork: readWorkNow,
    output: events.output,
  });

  const poolEdits = createPoolEdits({
    runtime,
    plan: () => plan,
    tickets: () => parts.tickets,
    lanes: () => parts.lanes,
    claims: () => parts.coordination?.claims ?? [],
    commands,
    log,
    onChange: ({ pools, assignments }) => {
      parts.pools = pools;
      parts.poolAssignments = assignments;
      for (const lane of parts.lanes ?? []) {
        if (lane.kind !== 'pool') continue;
        const row = assignments.find((one) => one.lane === lane.id);
        lane.poolName = row?.pool ?? null;
        lane.pool = pools.find((one) => one.name === lane.poolName) ?? null;
        lane.pools = row?.pools ?? [];
        lane.displayName = row ? row.name : null;
      }
      events.changed();
    },
  });

  const planning = createPlanning({
    root,
    coordinationTip: () => done.coordination,
    refreshNow,
    commands,
    onChange: events.changed,
    log,
  });

  function every(ms, work, first = ms) {
    const loop = { timer: null, stopped: false };
    const tick = async () => {
      try {
        await work();
      } catch (error) {
        log(firstLine(error));
      }
      if (!loop.stopped) loop.timer = setTimeout(tick, ms);
    };
    loop.timer = setTimeout(tick, first);
    loops.push(loop);
  }

  Object.assign(board, {
    async start() {
      commonDir = (await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
      tmux = await boardTmux();
      for (const [key, name] of tipsOf(root)) {
        tips[key] = (await oidOf(root, `${OWN_REFS}/${name}`)) ?? (await oidOf(root, `refs/remotes/origin/${name}`));
      }
      await scan();
      resources.start();
      every(remoteEveryMs, refreshNow, 0);
      every(localEveryMs, scan);
      await commands.load();
    },
    events,
    commands,
    noteStateRead() {
      stateReadAt = Date.now();
    },
    edits,
    sessions,
    actions,
    planning,
    pools: poolEdits,
    refreshNow,
    scanNow,
    readWorkNow,
    stop() {
      edits.stop();
      resources.stop();
      for (const loop of loops) {
        loop.stopped = true;
        clearTimeout(loop.timer);
      }
    },
    state() {
      const now = Date.now();
      return {
        machine: host,
        project: { name: projectNameOf(root) },
        flow,
        plan: parts.plan,
        planStamp: parts.plan ? planStamp : null,
        planning: planning.state(),
        statuses: { all: [...STATUS_VALUES], open: [...OPEN_STATUSES] },
        types: [...TYPE_VALUES],
        scopes: [...SCOPES],
        ticketPrefix: TASK_PREFIX,
        tickets: parts.tickets,
        coordination: parts.coordination,
        lanes: parts.lanes,
        pools: parts.pools,
        poolAssignments: parts.poolAssignments,
        poolsRevision: poolEdits.revision(),
        leftovers: parts.leftovers,
        inboxes: parts.inboxes,
        worktrees: parts.worktrees,
        orphanFolders: parts.orphanFolders,
        masterRun: parts.masterRun,
        base: parts.base ?? null,
        edits: edits.state(),
        board: { root, editsWorktree: boardWorktreeOf(root), lane: boardLaneOf(root), tmux: { session: tmux, workers: parts.workers } },
        actions: actions.state(),
        commands: commands.state(),
        phases: phaseList(),
        lines: parts.lines,
        progress: parts.progress,
        limits: parts.limits,
        usage: resources.usageState(),
        resources: resources.resourcesState(),
        loads: resources.loadsState(parts.limits?.warning?.inForce ?? null),
        refreshed: {
          remote: {
            at: iso(remote.at),
            ok: remote.ok,
            stale: remote.ok !== true,
            lastOk: iso(remote.lastOk),
            ageSeconds: remote.lastOk ? Math.round((now - remote.lastOk) / 1000) : null,
            error: remote.error,
            base: tips.base,
            coordination: tips[COORDINATION_BRANCH],
          },
          local: {
            at: iso(local.at),
            ms: local.ms,
            base: done.tickets,
            coordination: done.coordination,
            errors: { ...errors },
          },
        },
      };
    },
  });
  return board;
}
