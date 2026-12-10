// managed by the flow -- an update replaces this file
/**
 * The board's ticket overlay and landing. It reads a ticket and its images, commits a ticket's edits on a board branch
 * in a worktree of its own, lands that branch through a pull request in the merge slot or discards it, and writes the
 * local lane limits. state.mjs makes it with createEdits; server.mjs sends each route below to it.
 *
 * Reads, answered at once:
 * - ticket(id), GET /api/ticket?id=<ID>: {id, path, tip, board, edits}. tip is {oid, blob, text} at the oid the rows
 *   were read at, board {head, blob, text} on the board branch (null when that branch leaves the ticket as it is),
 *   edits the number of board commits that touched it. A malformed ID is 400, an unknown one 404.
 * - file(id, path), GET /api/ticket-file?id=<ID>&path=<relative>: an image (png, jpg, jpeg, webp, gif, svg) under the
 *   ticket's own assets/ folder, read from the board branch, else from the base. Any other path, or one with a NUL, a
 *   backslash or '..', is 404.
 *
 * Changes are checked at once (400) and answered 202 with a command (commands.mjs). Saves, discards and landings then
 * run one at a time; limits run apart.
 * - save(body), POST /api/ticket/save {id, fields, body, base}. Steps: board worktree, rebase, check, commit. fields
 *   holds any of title (one non-empty line, at most 400 characters), prio (PRIO_VALUES), target_version and milestone
 *   (one line, at most 100 characters), released_in (a list of names), estimate (whole W or a number with M; sets
 *   effort from its band), depends (ticket IDs), touches (paths without '..', a leading './' or '/', a trailing '/', or
 *   any of , [ ] ' " \), type (TYPE_VALUES) and scope (SCOPE_PATTERN values, at least one, none repeated); an empty
 *   plan field empties it. base {tip, board} names the blobs the page read. The file is composed from the board
 *   branch's version: plan fields through withField, any other field on the line the ticket already has. Unchanged text
 *   is 400. Commit: 'docs(tasks): edit <ID> on the board (<ID>)'. It refuses changed blobs (409 stale, with current),
 *   a check-tickets.mjs finding that names the ticket or its file (422, with findings) and a freshening conflict (409,
 *   conflict names the files). A refused commit fails. A failure restores the worktree.
 * - discard(), POST /api/discard {}: 409 landing at once while a landing runs. Steps: worktree (git worktree remove
 *   --force), branch (git branch -D, and git push origin --delete when origin has it). Refused when a worktree that is
 *   not the board's is in the way, or there are no board edits. Result: discarded, the number of commits dropped.
 * - land(), POST /api/land {}: refused at its turn when the board branch has no commit of its own. Its progress is also
 *   in state().landing; the command ends 0 when landed, 1 when failed, with {result, pr, warning}. Steps:
 *   take     merge-slot.mjs take, in the main checkout.
 *   rebase   rebase.mjs in the board worktree; exit 3 runs the setup hook and goes on, any other failure aborts the
 *            rebase.
 *   gate     the gate hook.
 *   push     git push --force-with-lease --force-if-includes; once more when it fails or origin lacks the local commit.
 *   pr       the branch's open PR, else gh pr create against the base.
 *   check    rebase.mjs --check; the PR head must be the gated HEAD.
 *   merge    gh pr merge --rebase --delete-branch --match-head-commit from a detached HEAD. A failure whose PR reads
 *            MERGED counts as merged; OPEN or CLOSED fails and goes back to the branch; an unread state is unconfirmed.
 *   release  merge-slot.mjs release, retried once. Unconfirmed skips it, writes runtime/board-hold.json {lane, pr, at}
 *            and names the release command in the warning.
 *   clean    git worktree remove without --force (a refusal fails the step, the landing stands), git branch -D, the
 *            remote branch deleted, origin read again.
 *   tell     worker.mjs ticket-tell to each landed ticket that was wip or claimed when the landing started; a refusal
 *            is only noted.
 *   place    plan-edit.mjs landed with every ticket the board commits touched; a failure warns with the command.
 *   A failure from take to merge releases the slot (unless unconfirmed), skips the rest and keeps the branch, worktree
 *   and commits. A release that fails leaves a warning.
 * - limits(body), POST /api/limits/save {which: account|machine, name, lanes, expect} or {which: warning, field:
 *   memoryGb|cpuPercent, name, value, expect}. lanes is a whole number from 0 to 999; value is 1 to 9999, or empty to
 *   drop the key. A name other than the line the server chooses (the account type read, or this host) is stale; an
 *   unread account type or an unknown host is unavailable. expect is the value the page showed (null for an unset
 *   warning): another value in force is stale with current, the value already in force is 400. Its one step, write, has
 *   writeLocalLimits change the limits section of the local config, with no commit; a refusal there, or a section with
 *   a problem, is 422.
 *
 * A refusal's reason, unless it names one (stale, landing, coordination), follows its status: 400, 413, 415 and 422
 * invalid, 404 and 409 unavailable, 503 coordination. Inside a command its other fields go to params.
 *
 * The board worktree is <checkout>-board beside the checkout, made by git worktree add --force
 * -b board/edits-<UTC yyyymmdd-hhmmss> at the base tip read from origin. A detached one is the board's when a
 * board/edits-* branch exists, its stopped rebase names one, or its reflog shows the move from one; anything else there
 * is refused 409 and named in state().foreign. Before each save and landing, recover() aborts a stopped rebase, puts
 * a detached head back on a board branch, removes a leftover with no board branch and adds a missing one again. Then,
 * before a save, a worktree with no commits of its own is reset to the base tip, and one with commits is rebased
 * (driverConfigArgs, diff3) when the base changed the ticket since their merge base. The setup hook runs whenever HEAD
 * differs from the head stamped in the git dir's flow-setup-head; a commit carries the stamp forward.
 *
 * state(): lane, worktree, branch, commits, tickets, busy, waiting (each with its place), foreign, notice, landing. The
 * first scan after a start releases <host>/<board lane> from the merge queue (retried once) and says so in notice;
 * while runtime/board-hold.json (schema board-hold) exists the line stays and the notice names the PR and the release command. The hold
 * record goes when a landing releases the slot or a start finds the line gone from the queue. Every git, script, hook
 * and gh call but the plain reads of git.mjs runs with FLOW_LANE=<board lane>, GH_PROMPT_DISABLED=1 and
 * GIT_TERMINAL_PROMPT=0; one past its timeout gets SIGTERM on its process group and SIGKILL 10 s later, and stop()
 * kills every running group.
 *
 * Exports createEdits(deps), which gives scan, ticket, file, save, limits, land, discard, stop and state; Refusal, the
 * error every route refuses with; readBoardHold and writeBoardHold, the hold record's read and write; and composeTicket
 * and checkedFields for the specs.
 */
import { NEW_FILES, driverConfigArgs, flowAssignments, flowEnv } from '../scripts/lib/names.mjs';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';

import { flowCommand } from '../scripts/lib/roots.mjs';

import { hookCommands } from '../scripts/lib/sandbox.mjs';
import { readTypedOr, writeTyped } from '../scripts/lib/typed.mjs';
import { baseBranch, baseRef } from '../scripts/lib/base-branch.mjs';
import { git } from './git.mjs';
import { WARNING_CELLS, cachedAccount, checkedLanes, checkedWarning, lineName, limitsFor } from './limits.mjs';
import { readLimits, writeLocalLimits } from '../scripts/lanes/limits.mjs';
import {
  ASSETS_FOLDER,
  BOARD_BRANCH_PREFIX,
  CHECK_TICKETS_SCRIPT,
  ID_PATTERN,
  MERGE_SLOT_SCRIPT,
  PLAN_EDIT_SCRIPT,
  PRIO_VALUES,
  REBASE_SCRIPT,
  SCOPE_PATTERN,
  TICKETS_PATH,
  TYPE_VALUES,
  WORKER_SCRIPT,
  bandOf,
  boardLaneOf,
  boardHoldPath,
  boardWorktreeOf,
  isTicketPath,
  parseEstimate,
  readFrontmatter,
  runtimeOf,
} from './places.mjs';
import { isCommandId } from './commands.mjs';
import { PLAN_FIELDS, RELEASED_IN, planFieldLine, releasedInProblems, textFieldProblem, unset, withField } from '../scripts/lib/ticket-fields.mjs';

const OUTPUT_KEPT = 16 * 1024;
const CAPTURE_KEPT = 1024 * 1024;
const COMMIT_TIMEOUT_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const GATE_TIMEOUT_MS = 60 * 60_000;
const SLOT_TIMEOUT_MS = 3 * 60 * 60_000;
const GH_TIMEOUT_MS = 90_000;
const PUSH_TIMEOUT_MS = 5 * 60_000;
const SCRIPT_TIMEOUT_MS = 2 * 60_000;
const EDITABLE = ['title', 'prio', 'target_version', 'milestone', 'released_in', 'estimate', 'depends', 'touches', 'type', 'scope'];
const IMAGES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};
const landingSteps = (root) => [
  ['take', 'Wait for the merge slot'],
  ['rebase', `Rebase onto ${baseBranch(root)}`],
  ['gate', 'Run the gate'],
  ['push', 'Push the branch'],
  ['pr', 'Open the pull request'],
  ['check', 'Check the rebase merge'],
  ['merge', 'Merge the pull request'],
  ['release', 'Release the merge slot'],
  ['clean', 'Remove the board worktree and branch'],
  ['tell', 'Tell the workers'],
  ['place', "Move finished tickets behind their block's finished ones"],
];

const REASON_OF = { 400: 'invalid', 404: 'unavailable', 409: 'unavailable', 413: 'invalid', 415: 'invalid', 422: 'invalid', 503: 'coordination' };

export class Refusal extends Error {
  constructor(status, body) {
    super(body.error);
    this.status = status;
    this.body = { ...body, reason: body.reason ?? REASON_OF[status] ?? 'failed' };
  }
}

const iso = () => new Date().toISOString();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const tail = (text, size) => (text.length > size ? text.slice(-size) : text);
const realOr = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

function childEnv(lane) {
  const { GIT_OPTIONAL_LOCKS: _locks, ...rest } = process.env;
  return { ...rest, ...flowEnv({ LANE: lane }), GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
}

const KILL_GRACE_MS = 10_000;
const CLOSE_GRACE_MS = 5_000;

function spawnRun(command, args, { cwd, timeout = SCRIPT_TIMEOUT_MS, onData, lane, children } = {}) {
  return new Promise((done) => {
    let out = '';
    let err = '';
    let output = '';
    let timedOut = false;
    let settled = false;
    let child;
    try {
      child = spawn(command, args, { cwd, env: childEnv(lane), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (error) {
      return done({ code: null, out, err: error.message, output: error.message });
    }
    const group = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {}
      }
    };
    child.killGroup = group;
    children?.add(child);
    const timers = [];
    const settle = (code, extra = '') => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      if (timedOut) setTimeout(() => group('SIGKILL'), KILL_GRACE_MS).unref();
      children?.delete(child);
      const note = timedOut ? `\n[board] killed after ${Math.round(timeout / 1000)} s\n` : '';
      done({ code: timedOut ? null : code, out, err: err + extra, output: output + extra + note });
    };
    timers.push(
      setTimeout(() => {
        timedOut = true;
        group('SIGTERM');
      }, timeout),
    );
    const collect = (isErr) => (chunk) => {
      const text = chunk.toString('utf8');
      if (isErr) err = tail(err + text, CAPTURE_KEPT);
      else out = tail(out + text, CAPTURE_KEPT);
      output = tail(output + text, CAPTURE_KEPT);
      onData?.(text);
    };
    child.stdout.on('data', collect(false));
    child.stderr.on('data', collect(true));
    child.on('error', (error) => settle(null, `${error.message}\n`));
    child.on('exit', (code) => {
      timers.push(setTimeout(() => settle(code), CLOSE_GRACE_MS));
    });
    child.on('close', (code) => settle(code));
  });
}

async function blobAt(root, spec) {
  const blob = (await git(root, ['rev-parse', '--verify', spec])).trim();
  return { blob, text: await git(root, ['cat-file', 'blob', blob]) };
}

function worktreeBlocks(out) {
  return out
    .split('\n\n')
    .map((block) => block.split('\n').filter(Boolean))
    .filter((lines) => lines[0]?.startsWith('worktree '))
    .map((lines) => {
      const value = (name) => lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? null;
      return {
        path: value('worktree'),
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        detached: lines.includes('detached'),
        prunable: lines.some((line) => line === 'prunable' || line.startsWith('prunable ')),
      };
    });
}

function ticketTouches(log) {
  const counts = {};
  for (const chunk of log.split('\x01')) {
    const files = new Set(
      chunk
        .split('\n')
        .map((line) => line.trim())
        .filter(isTicketPath),
    );
    for (const file of files) {
      const id = posix.basename(file, '.md');
      counts[id] = (counts[id] ?? 0) + 1;
    }
  }
  return counts;
}

function fieldLine(name, value) {
  if (name === 'title') return `title: '${value.replaceAll("'", "''")}'`;
  if (Array.isArray(value)) return `${name}: [${value.join(', ')}]`;
  return `${name}: ${value}`;
}

// The plan fields, free text: an empty one is written as the bare key, and one a ticket lacks is put at its place in the
// field order by withField.
const asValue = (value) => (unset(value) ? null : value);

const sameValue = (current, value) =>
  Array.isArray(value) ? Array.isArray(current) && current.join('\n') === value.join('\n') : current === value;

export function composeTicket(text, fields, body) {
  const lines = text.split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end < 1) throw new Refusal(500, { error: 'the ticket has no frontmatter' });
  const current = readFrontmatter(text, 'ticket').fields;
  let head = lines.slice(0, end + 1);
  for (const [name, value] of Object.entries(fields)) {
    if (PLAN_FIELDS.includes(name)) {
      if (!sameValue(asValue(current[name]), value)) head = withField(head.join('\n'), name, planFieldLine(name, value)).split('\n');
      continue;
    }
    if (sameValue(current[name], value)) continue;
    const at = head.slice(1, -1).findIndex((line) => line.startsWith(`${name}:`));
    if (at === -1) {
      if (Array.isArray(value) && !value.length) continue;
      throw new Refusal(400, { error: `the ticket has no ${name} field, and the board adds none` });
    }
    head[at + 1] = fieldLine(name, value);
  }
  return `${head.join('\n')}\n${body}`;
}

const bad = (error) => new Refusal(400, { error });

function checkedList(name, value, valid) {
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string' && valid(one))) {
    throw bad(`${name} is no list of valid entries`);
  }
  return value;
}

const validTouch = (path) =>
  path.length > 0 &&
  path === path.trim() &&
  !/[,[\]'"\\\0\n\r]/.test(path) &&
  !path.startsWith('./') &&
  !path.startsWith('/') &&
  !path.endsWith('/') &&
  !path.split('/').includes('..');

export function checkedFields(fields) {
  if (!isObject(fields)) throw bad('fields is no object');
  const out = {};
  for (const [name, value] of Object.entries(fields)) {
    if (!EDITABLE.includes(name)) throw bad(`${name} is no field the board edits`);
    if (name === 'title') {
      if (typeof value !== 'string' || !value.trim() || /[\0\n\r]/.test(value) || value.length > 400) {
        throw bad('the title is one non-empty line');
      }
      out.title = value.trim();
    } else if (name === RELEASED_IN) {
      out[name] = checkedReleases(value);
    } else if (PLAN_FIELDS.includes(name)) {
      out[name] = checkedLine(name, value);
    } else if (name === 'prio') {
      if (!PRIO_VALUES.includes(value)) throw bad(`prio is one of ${PRIO_VALUES.join(', ')}`);
      out.prio = value;
    } else if (name === 'estimate') {
      const estimate = typeof value === 'string' || typeof value === 'number' ? parseEstimate(value) : null;
      if (estimate === null) throw bad('the estimate is a positive whole number of weighted tokens, or a number with M');
      out.estimate = String(estimate);
      out.effort = bandOf(estimate);
    } else if (name === 'type') {
      if (!TYPE_VALUES.includes(value)) throw bad(`type is one of ${TYPE_VALUES.join(', ')}`);
      out.type = value;
    } else if (name === 'depends') {
      out.depends = checkedList(name, value, (one) => ID_PATTERN.test(one));
    } else if (name === 'scope') {
      out.scope = checkedList(name, value, (one) => SCOPE_PATTERN.test(one));
      if (!out.scope.length) throw bad('scope holds at least one value');
      if (new Set(out.scope).size !== out.scope.length) throw bad('scope repeats a value');
    } else {
      out.touches = checkedList(name, value, validTouch);
    }
  }
  return out;
}

// A plan field as one line of text: trimmed, null when empty (the save empties the field), refused in another shape.
function checkedLine(name, value) {
  if (value !== null && typeof value !== 'string') throw bad(`${name} is one line of text, or empty`);
  const line = value === null ? '' : value.trim();
  if (line === '') return null;
  const problem = textFieldProblem(name, line);
  if (problem || line.length > 100) throw bad(problem ?? `${name} is at most 100 characters`);
  return line;
}

// released_in as a list of names: each trimmed, the empty ones dropped, null when none is left (the save empties it).
function checkedReleases(value) {
  if (value !== null && !(Array.isArray(value) && value.every((one) => typeof one === 'string'))) throw bad(`${RELEASED_IN} is a list of names, or empty`);
  const list = (value ?? []).map((one) => one.trim()).filter(Boolean);
  if (!list.length) return null;
  const [problem] = releasedInProblems(list);
  if (problem || list.some((one) => one.length > 100)) throw bad(problem ?? `each name of ${RELEASED_IN} is at most 100 characters`);
  return list;
}

function checkedBase(base) {
  const ok = (value) => value === null || (typeof value === 'string' && /^[0-9a-f]{40,64}$/.test(value));
  if (!isObject(base) || typeof base.tip !== 'string' || !ok(base.tip) || !ok(base.board ?? null)) {
    throw bad('base names the blobs the panel read');
  }
  return { tip: base.tip, board: base.board ?? null };
}

function checkedId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw bad('the id is no ticket ID');
  return id;
}

const stampedBranch = () => `${BOARD_BRANCH_PREFIX}${iso().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}`;

// runtime/board-hold.json, through its schema board-hold: null when it is missing or does not match.
export const readBoardHold = (path) => readTypedOr(path, 'board-hold');
export function writeBoardHold(path, hold) {
  mkdirSync(dirname(path), { recursive: true });
  return writeTyped(path, 'board-hold', hold);
}

export function createEdits({ root, tips, rowsOid, rows, claims, refreshNow, commands, onChange = () => {}, host = () => null, queue = () => null, log = () => {} }) {
  const path = boardWorktreeOf(root);
  const lane = boardLaneOf(root);
  const st = {
    lane,
    worktree: null,
    branch: null,
    commits: 0,
    tickets: {},
    busy: null,
    foreign: null,
    notice: null,
    landing: null,
  };
  const children = new Set();
  let tailOfQueue = Promise.resolve();
  let scanKey = null;
  let restartChecked = false;
  let frozen = false;
  let stepping = null;

  const spawned = (command, args, options = {}) => spawnRun(command, args, { ...options, lane, children });
  const wgit = (cwd, args, options) => spawned('git', args, { cwd, ...options });
  const hooked = async (name, options, run = spawned) => {
    let result = { code: 0, output: '' };
    for (const [command, ...args] of hookCommands(name, { root })) {
      result = await run(command, args, options);
      if (result.code !== 0) return result;
    }
    return result;
  };
  const slotLine = () => `${host() ?? '?'}/${lane}`;
  const releaseCommand = `${flowAssignments({ LANE: lane })}${flowCommand(MERGE_SLOT_SCRIPT)} release`;
  const holdPath = boardHoldPath(runtimeOf(root));
  const readHold = () => readBoardHold(holdPath);

  const setBusy = (label) => {
    if (st.busy === label) return;
    st.busy = label;
    onChange();
  };

  const fifo = [];
  const acquire = (label, command = null) => {
    const previous = tailOfQueue;
    let release;
    tailOfQueue = new Promise((done) => {
      release = done;
    });
    const entry = { command, label };
    fifo.push(entry);
    if (fifo.length > 1 || st.busy) onChange();
    return previous.then(() => {
      fifo.splice(fifo.indexOf(entry), 1);
      setBusy(label);
      return () => {
        setBusy(null);
        release();
      };
    });
  };

  const labelOf = (record) => {
    if (record.kind === 'land') return 'landing';
    if (record.kind === 'discard') return 'discarding the board edits';
    if (record.kind === 'limits-save') return record.target?.which === 'warning' ? 'saving the load warning' : 'saving the lane limits';
    return `saving ${record.target?.id ?? 'a ticket'}`;
  };

  const waiting = () => [
    ...fifo.map((entry, index) => ({ command: entry.command, label: entry.label, place: index + (st.busy ? 2 : 1) })),
    ...commands
      .state()
      .open.filter((record) => record.key === 'board-branch' && record.phase === 'waits')
      .map((record) => ({ command: record.id, label: labelOf(record), place: record.place ?? 2 })),
  ];

  const tip = () => {
    const oid = tips();
    if (!oid) throw new Refusal(409, { error: `${baseRef(root)} has not been read yet`, reason: 'coordination' });
    return oid;
  };

  const gitPathIn = async (cwd, name) => (await wgit(cwd, ['rev-parse', '--path-format=absolute', '--git-path', name])).out.trim();

  async function boardBranches() {
    const out = await git(root, ['for-each-ref', '--sort=-refname', '--format=%(refname:short)', `refs/heads/${BOARD_BRANCH_PREFIX}*`]).catch(() => '');
    return out.split('\n').filter(Boolean);
  }

  async function newestWithCommits(branches) {
    const baseTip = tips();
    for (const branch of branches) {
      const count = baseTip ? (await wgit(root, ['rev-list', '--count', `${baseTip}..refs/heads/${branch}`])).out.trim() : '1';
      if (Number(count) > 0) return branch;
    }
    return null;
  }

  async function findWorktree() {
    const listed = worktreeBlocks(await git(root, ['worktree', 'list', '--porcelain']));
    const wanted = realOr(path);
    const entry = listed.find((one) => one.path && realOr(one.path) === wanted);
    if (entry && (entry.prunable || !existsSync(path))) return { missing: entry };
    if (entry) {
      if (entry.branch?.startsWith(BOARD_BRANCH_PREFIX)) return { own: entry };
      if (!entry.branch) {
        const stopped = await rebaseStopped(path);
        const named = stopped?.replace(/^refs\/heads\//, '') ?? null;
        const branches = await boardBranches();
        const reflog = (await wgit(path, ['reflog', 'show', '-n', '100', 'HEAD'])).out;
        if (named?.startsWith(BOARD_BRANCH_PREFIX) || branches.length || reflog.includes(`moving from ${BOARD_BRANCH_PREFIX}`)) {
          return { own: { ...entry, branch: null, detached: true, rebasing: Boolean(stopped), named: named?.startsWith(BOARD_BRANCH_PREFIX) ? named : null } };
        }
      }
      return {
        foreign: `${path} is a worktree of ${entry.branch ?? 'a detached head'}, not of the board's branch ${BOARD_BRANCH_PREFIX}*`,
      };
    }
    if (existsSync(path)) return { foreign: `${path} exists and is no worktree of this repository` };
    return {};
  }

  async function rebaseStopped(cwd) {
    for (const name of ['rebase-merge', 'rebase-apply']) {
      const dir = await gitPathIn(cwd, name);
      if (dir && existsSync(dir)) {
        try {
          return readFileSync(join(dir, 'head-name'), 'utf8').trim() || '';
        } catch {
          return '';
        }
      }
    }
    return null;
  }

  async function scan() {
    if (frozen) return;
    const found = await findWorktree();
    st.foreign = found.foreign ?? null;
    if (!found.own) {
      Object.assign(st, { worktree: null, branch: null, commits: 0, tickets: {} });
      scanKey = null;
    } else {
      const branch = found.own.branch ?? found.own.named ?? (await boardBranches())[0] ?? null;
      const baseTip = tips();
      const head = branch ? (await git(root, ['rev-parse', '--verify', `refs/heads/${branch}`]).catch(() => '')).trim() : '';
      st.worktree = path;
      st.branch = branch;
      if (!head) Object.assign(st, { commits: 0, tickets: {} });
      if (baseTip && head) {
        const key = `${baseTip}:${head}`;
        if (key !== scanKey) {
          const range = `${baseTip}..refs/heads/${branch}`;
          const [count, touched] = await Promise.all([
            git(root, ['rev-list', '--count', range]),
            git(root, ['log', '--name-only', '--format=%x01', range, '--', TICKETS_PATH]),
          ]);
          st.commits = Number(count.trim());
          st.tickets = ticketTouches(touched);
          scanKey = key;
        }
      }
    }
    await releaseLeftover();
  }

  const rescan = async () => {
    scanKey = null;
    await scan();
  };

  async function releaseLeftover() {
    if (restartChecked) return;
    const lines = queue();
    if (lines === null || st.busy) return;
    restartChecked = true;
    if (st.landing) return;
    const hold = readHold();
    if (!lines.includes(slotLine())) {
      if (hold) rmSync(holdPath, { force: true });
      return;
    }
    if (hold) {
      st.notice = `${slotLine()} is kept in the merge queue on purpose: the merge of PR #${hold.pr} could not be confirmed (${hold.at}); look at the PR, then release with ${releaseCommand}.`;
      return;
    }
    const release = await acquire('releasing a slot left by a restart');
    try {
      const result = await releasing();
      st.notice = `${slotLine()} was left in the merge queue by an earlier board; released it${result.code === 0 ? '' : ` (failed, exit ${result.code}: ${tail(result.output, 400).trim()})`}.`;
      log(st.notice);
    } finally {
      release();
    }
  }

  async function releasing() {
    let result = await spawned('node', [MERGE_SLOT_SCRIPT, 'release'], { cwd: root, timeout: SCRIPT_TIMEOUT_MS });
    if (result.code !== 0) result = await spawned('node', [MERGE_SLOT_SCRIPT, 'release'], { cwd: root, timeout: SCRIPT_TIMEOUT_MS });
    return result;
  }

  async function ticketPath(id) {
    const ticket = rows()?.[id];
    if (!ticket) throw new Refusal(404, { error: `${id} is no ticket of the board` });
    return ticket.path;
  }

  async function answer(id, oid) {
    const file = await ticketPath(id);
    const landed = await blobAt(root, `${oid}:${file}`);
    const edits = st.tickets[id] ?? 0;
    let board = null;
    if (edits && st.branch) {
      const spec = `refs/heads/${st.branch}`;
      const there = await blobAt(root, `${spec}:${file}`).catch(() => null);
      if (there && there.blob !== landed.blob) {
        board = { head: (await git(root, ['rev-parse', '--verify', spec])).trim(), ...there };
      }
    }
    return { id, path: file, tip: { oid, ...landed }, board, edits };
  }

  async function ticket(id) {
    checkedId(id);
    return { status: 200, body: await answer(id, rowsOid() ?? tip()) };
  }

  async function file(id, relative) {
    checkedId(id);
    const ticketFile = await ticketPath(id);
    const folder = posix.join(posix.dirname(ticketFile), ASSETS_FOLDER);
    const target = posix.join(posix.dirname(ticketFile), String(relative ?? ''));
    const type = IMAGES[extname(target).toLowerCase()];
    if (
      !type ||
      /[\0\\]/.test(String(relative)) ||
      String(relative).split('/').includes('..') ||
      !target.startsWith(`${folder}/`)
    ) {
      throw new Refusal(404, { error: 'not found' });
    }
    const refs = [st.branch && `refs/heads/${st.branch}`, rowsOid() ?? tips()].filter(Boolean);
    for (const ref of refs) {
      try {
        const body = await git(root, ['cat-file', 'blob', `${ref}:${target}`], { buffer: true });
        return { status: 200, type, buffer: body };
      } catch {}
    }
    throw new Refusal(404, { error: 'not found' });
  }

  async function restore(cwd) {
    await wgit(cwd, ['restore', '--staged', '--worktree', '--', ':/']);
  }

  async function setupStamp(cwd) {
    const where = (await wgit(cwd, ['rev-parse', '--git-path', NEW_FILES.setupHead])).out.trim();
    return where ? resolve(cwd, where) : null;
  }

  async function install(cwd) {
    const result = await hooked('setup', { cwd, timeout: INSTALL_TIMEOUT_MS });
    if (result.code !== 0) {
      throw new Refusal(500, { error: 'the setup hook failed in the board worktree', output: tail(result.output, OUTPUT_KEPT), exit: result.code });
    }
    const stamp = await setupStamp(cwd);
    const head = (await wgit(cwd, ['rev-parse', 'HEAD'])).out.trim();
    if (stamp && head) writeFileSync(stamp, `${head}\n`);
  }

  async function stamped(cwd) {
    const stamp = await setupStamp(cwd);
    try {
      return { stamp, done: stamp ? readFileSync(stamp, 'utf8').trim() : '' };
    } catch {
      return { stamp, done: '' };
    }
  }

  async function settle(cwd) {
    const { done } = await stamped(cwd);
    const head = (await wgit(cwd, ['rev-parse', 'HEAD'])).out.trim();
    if (!head || done !== head) await install(cwd);
  }

  async function carryStamp(cwd, before, after) {
    const { stamp, done } = await stamped(cwd);
    if (stamp && before && after && done === before) writeFileSync(stamp, `${after}\n`);
  }

  async function recover() {
    const found = await findWorktree();
    if (found.missing) {
      const branch = await newestWithCommits(await boardBranches());
      if (branch) {
        const added = await wgit(root, ['worktree', 'add', '--force', path, branch], { timeout: 5 * 60_000 });
        if (added.code !== 0) throw new Refusal(500, { error: 'the board worktree could not be made again', output: tail(added.output, OUTPUT_KEPT), exit: added.code });
        await install(path);
        log(`recovered the board worktree on ${branch}`);
      }
      return;
    }
    if (!found.own || found.own.branch) {
      if (found.own && (await rebaseStopped(path)) !== null) await wgit(path, ['rebase', '--abort']);
      return;
    }
    if (found.own.rebasing) await wgit(path, ['rebase', '--abort']);
    const branches = await boardBranches();
    const branch = found.own.named && branches.includes(found.own.named) ? found.own.named : ((await newestWithCommits(branches)) ?? branches[0]);
    if (branch) {
      const back = await wgit(path, ['switch', branch]);
      if (back.code !== 0) throw new Refusal(500, { error: `the board worktree could not return to ${branch}`, output: tail(back.output, OUTPUT_KEPT), exit: back.code });
      log(`recovered the board worktree: back on ${branch}`);
    } else {
      const removed = await wgit(root, ['worktree', 'remove', '--force', path]);
      if (removed.code !== 0) throw new Refusal(500, { error: 'the leftover board worktree could not be removed', output: tail(removed.output, OUTPUT_KEPT), exit: removed.code });
      log('removed a leftover board worktree');
    }
  }

  async function ensureWorktree() {
    await recover();
    const found = await findWorktree();
    if (found.foreign) throw new Refusal(409, { error: 'a worktree that is not the board\'s is in the way', foreign: found.foreign });
    const baseTip = tip();
    if (found.own) {
      const cwd = path;
      const head = (await wgit(cwd, ['rev-parse', 'HEAD'])).out.trim();
      const own = (await wgit(cwd, ['rev-list', '--count', `${baseTip}..HEAD`])).out.trim();
      if (own === '0' && head !== baseTip) {
        const moved = await wgit(cwd, ['reset', '--hard', baseTip]);
        if (moved.code !== 0) throw new Refusal(500, { error: `the board worktree could not move to ${baseRef(root)}`, output: tail(moved.output, OUTPUT_KEPT), exit: moved.code });
      }
      await settle(cwd);
      return found.own.branch;
    }
    const branch = stampedBranch();
    setBusy('preparing the board worktree');
    const made = await wgit(root, ['worktree', 'add', '--force', '-b', branch, path, baseTip], { timeout: 5 * 60_000 });
    if (made.code !== 0) {
      throw new Refusal(500, { error: 'the board worktree could not be made', output: tail(made.output, OUTPUT_KEPT), exit: made.code });
    }
    await install(path);
    return branch;
  }

  async function freshen(file_) {
    const baseTip = tip();
    const own = (await wgit(path, ['rev-list', '--count', `${baseTip}..HEAD`])).out.trim();
    if (own === '0') return;
    const base = (await wgit(path, ['merge-base', 'HEAD', baseTip])).out.trim();
    if (!base || base === baseTip) return;
    const changed = await wgit(path, ['diff', '--quiet', base, baseTip, '--', file_]);
    if (changed.code === 0) return;
    const rebased = await wgit(
      path,
      [...driverConfigArgs(), '-c', 'merge.conflictStyle=diff3', 'rebase', baseTip],
      { timeout: COMMIT_TIMEOUT_MS },
    );
    if (rebased.code !== 0) {
      const unmerged = (await wgit(path, ['diff', '--name-only', '--diff-filter=U'])).out.split('\n').filter(Boolean);
      await wgit(path, ['rebase', '--abort']);
      throw new Refusal(409, {
        error: `the board's unlanded edits conflict with ${baseBranch(root)}: land them, or discard them`,
        conflict: unmerged,
      });
    }
    await settle(path);
    await rescan();
  }

  async function findings(cwd, id, file_) {
    const checked = await spawned('node', [CHECK_TICKETS_SCRIPT], { cwd });
    if (checked.code === 0) return { lines: [], exit: 0 };
    const lines = checked.output
      .split('\n')
      .filter((line) => /^\s+\S/.test(line) && (line.includes(id) || line.includes(file_)))
      .map((line) => line.trim());
    return { lines, exit: checked.code };
  }

  async function currentBase(id, base) {
    const baseTip = tip();
    await rescan();
    const now = await answer(id, baseTip);
    if (now.tip.blob !== base.tip || (now.board?.blob ?? null) !== base.board) {
      throw new Refusal(409, { error: 'the ticket changed since the panel read it', reason: 'stale', current: now });
    }
    return now;
  }

  async function committed(id, message, add) {
    const before = (await wgit(path, ['rev-parse', 'HEAD'])).out.trim();
    const added = await wgit(path, add);
    const made = added.code === 0 ? await wgit(path, ['commit', '-m', message], { timeout: COMMIT_TIMEOUT_MS }) : added;
    if (made.code !== 0) {
      await restore(path);
      throw new Refusal(500, { error: 'the commit was refused', output: tail(made.output, 8 * 1024), exit: made.code });
    }
    const commit = (await wgit(path, ['rev-parse', 'HEAD'])).out.trim();
    await carryStamp(path, before, commit);
    await rescan();
    return { ok: true, commit, ticket: await answer(id, tip()) };
  }

  async function refuseFindings(id, file_) {
    const found = await findings(path, id, file_);
    if (!found.lines.length) return;
    await restore(path);
    throw new Refusal(422, { error: 'check-tickets refuses the ticket', findings: found.lines, exit: found.exit });
  }

  function give(spec, meta) {
    const run = async (record, ctx) => {
      try {
        return await spec.run(record, ctx);
      } catch (error) {
        if (error instanceof Refusal && error.status >= 500) {
          const { error: _words, reason: _reason, ...params } = error.body;
          if (Object.keys(params).length) ctx.update({ params });
        }
        throw error;
      }
    };
    return { status: 202, body: { command: commands.give({ key: 'board-branch', ...spec, run }, meta) } };
  }

  async function prepared(id, ctx) {
    ctx.step('board worktree');
    await ensureWorktree();
    ctx.step('rebase');
    await rescan();
    await freshen(await ticketPath(id));
  }

  function limits(body, meta) {
    if (!isObject(body) || !['account', 'machine', 'warning'].includes(body.which)) throw bad('which is account, machine or warning');
    if (body.which === 'warning') return loadWarning(body, meta);
    const checked = checkedLanes(body.lanes);
    if (checked.error) throw bad(checked.error);
    const { which } = body;
    const expect = Number.isInteger(body.expect) ? body.expect : null;
    return give({ kind: 'limits-save', key: 'limits', target: { which }, steps: ['write'], run: (record, ctx) => saveLimit(body, checked, which, expect, record, ctx) }, meta);
  }

  const limitsRead = () => readLimits(root, { host: host() });

  function writeLimits(change) {
    try {
      return writeLocalLimits(root, change, { host: host() });
    } catch (error) {
      throw new Refusal(422, { error: error.message });
    }
  }

  async function saveLimit(body, checked, which, expect, record, ctx) {
    ctx.step('write');
    const before = limitsRead();
    if (before.problem) throw new Refusal(422, { error: before.problem });
    const facts = limitsFor({ limits: before, account: cachedAccount(), host: host() });
    if (which === 'account' && !facts.typeRead) {
      throw new Refusal(409, { error: `the account type is not read (${facts.why}): its line cannot be chosen`, reason: 'unavailable' });
    }
    if (which === 'machine' && !host()) throw new Refusal(409, { error: 'the board does not know its machine name yet', reason: 'unavailable' });
    const name = lineName(which, facts, host());
    if (typeof body.name === 'string' && body.name !== name) {
      throw new Refusal(409, { error: `the line is ${name} now, not ${body.name}: read the header again`, reason: 'stale' });
    }
    const current = facts[which].lanes;
    if (expect !== current) throw new Refusal(409, { error: 'the limit changed since the page read it', reason: 'stale', current });
    if (checked.lanes === current) throw new Refusal(400, { error: 'nothing changed' });
    writeLimits(which === 'account' ? { account: { type: name, lanes: checked.lanes } } : { machine: { lanes: checked.lanes } });
    return { exit: 0, result: { ok: true, limit: { which, name, value: checked.lanes } } };
  }

  function loadWarning(body, meta) {
    if (!Object.hasOwn(WARNING_CELLS, body.field)) throw bad('field is memoryGb or cpuPercent');
    const checked = checkedWarning(body.value);
    if (checked.error) throw bad(checked.error);
    if (body.expect !== null && !Number.isInteger(body.expect)) throw bad('expect is the value the page read, or null');
    const { field, expect } = body;
    return give({ kind: 'limits-save', key: 'limits', target: { which: 'warning', field }, steps: ['write'], run: (record, ctx) => saveWarning(body, checked, field, expect, record, ctx) }, meta);
  }

  async function saveWarning(body, checked, field, expect, record, ctx) {
    ctx.step('write');
    const before = limitsRead();
    if (before.problem) throw new Refusal(422, { error: before.problem });
    const name = host();
    if (!name) throw new Refusal(409, { error: 'the board does not know its machine name yet', reason: 'unavailable' });
    if (typeof body.name === 'string' && body.name !== name) {
      throw new Refusal(409, { error: `the line is ${name} now, not ${body.name}: read the header again`, reason: 'stale' });
    }
    const facts = limitsFor({ limits: before, account: cachedAccount(), host: name });
    const current = facts.warning[field];
    if (expect !== current) throw new Refusal(409, { error: 'the load warning changed since the page read it', reason: 'stale', current: current ?? '' });
    if (checked.value === current) throw new Refusal(400, { error: 'nothing changed' });
    writeLimits({ warning: { field, value: checked.value } });
    return { exit: 0, result: { ok: true, warning: { field, name, value: checked.value } } };
  }

  function save(body, meta) {
    checkedId(body.id);
    const fields = checkedFields(body.fields);
    const base = checkedBase(body.base);
    if (typeof body.body !== 'string' || body.body.includes('\0')) throw bad('body is the text after the frontmatter');
    return give(
      { kind: 'ticket-save', target: { id: body.id }, steps: ['board worktree', 'rebase', 'check', 'commit'], run: (record, ctx) => saveTicket(body, fields, base, record, ctx) },
      meta,
    );
  }

  async function saveTicket(body, fields, base, record, ctx) {
    const release = await acquire(`saving ${body.id}`, record.id);
    try {
      await prepared(body.id, ctx);
      const now = await currentBase(body.id, base);
      const target = join(path, now.path);
      const from = readFileSync(target, 'utf8');
      const text = composeTicket(from, fields, body.body);
      if (text === from) throw new Refusal(400, { error: 'nothing changed' });
      try {
        writeFileSync(target, text);
        ctx.step('check');
        await refuseFindings(body.id, now.path);
      } catch (error) {
        await restore(path);
        throw error;
      }
      ctx.step('commit');
      return { exit: 0, result: await committed(body.id, `docs(tasks): edit ${body.id} on the board (${body.id})`, ['add', '--', now.path]) };
    } finally {
      release();
    }
  }

  const landingRuns = () =>
    st.landing?.result === 'running' || commands.state().open.some((record) => record.kind === 'land' && record.phase === 'running');

  function discard(meta) {
    const known = isCommandId(meta?.id) ? commands.get(meta.id) : null;
    if (known) return { status: 202, body: { command: known } };
    if (landingRuns()) throw new Refusal(409, { error: 'a landing runs', reason: 'landing' });
    return give({ kind: 'discard', target: {}, steps: ['worktree', 'branch'], run: (record, ctx) => discardEdits(record, ctx) }, meta);
  }

  async function discardEdits(record, ctx) {
    const release = await acquire('discarding the board edits', record.id);
    try {
      ctx.step('worktree');
      if ((await findWorktree()).missing) await wgit(root, ['worktree', 'remove', '--force', path]);
      else await recover();
      const found = await findWorktree();
      if (found.foreign) throw new Refusal(409, { error: 'a worktree that is not the board\'s is in the way', foreign: found.foreign });
      const branches = await boardBranches();
      const branch = found.own?.branch ?? found.own?.named ?? branches[0] ?? null;
      if (!found.own && !branch) throw new Refusal(409, { error: 'there are no board edits to discard' });
      const baseTip = tips();
      const count = branch && baseTip ? Number((await wgit(root, ['rev-list', '--count', `${baseTip}..refs/heads/${branch}`])).out.trim()) || 0 : 0;
      if (found.own) {
        const removed = await wgit(root, ['worktree', 'remove', '--force', path]);
        if (removed.code !== 0) throw new Refusal(500, { error: 'the board worktree could not be removed', output: tail(removed.output, OUTPUT_KEPT), exit: removed.code });
      }
      if (branch) {
        ctx.step('branch');
        const deleted = await wgit(root, ['branch', '-D', branch]);
        if (deleted.code !== 0 && !/not found/.test(deleted.output)) {
          throw new Refusal(500, { error: `the branch ${branch} could not be deleted`, output: tail(deleted.output, OUTPUT_KEPT), exit: deleted.code });
        }
        const remote = await wgit(root, ['ls-remote', 'origin', `refs/heads/${branch}`], { timeout: GH_TIMEOUT_MS });
        if (remote.out.trim()) {
          const gone = await wgit(root, ['push', 'origin', '--delete', branch], { timeout: PUSH_TIMEOUT_MS });
          if (gone.code !== 0) {
            throw new Refusal(500, { error: `the branch ${branch} could not be deleted on origin`, output: tail(gone.output, OUTPUT_KEPT), exit: gone.code });
          }
        }
      }
      await rescan();
      log(`discarded ${count} board commit(s) of ${branch}`);
      return { exit: 0, result: { ok: true, discarded: count } };
    } finally {
      release();
    }
  }

  function stepsOf() {
    return landingSteps(root).map(([id, label]) => ({ id, label, state: 'pending', started: null, ended: null, exit: null, output: '' }));
  }

  function land(meta) {
    return give({ kind: 'land', target: {}, steps: landingSteps(root).map(([id]) => id), run: (record, ctx) => landBranch(record, ctx) }, meta);
  }

  async function landBranch(record, ctx) {
    const landing = { started: iso(), ended: null, result: 'running', steps: stepsOf(), pr: null, warning: null };
    const before = st.landing;
    st.landing = landing;
    onChange();
    let release = null;
    try {
      release = await acquire('landing', record.id);
      await recover();
      await rescan();
      if (!st.worktree || !st.branch || st.commits < 1) throw new Refusal(409, { error: 'the board branch has no commit to land', reason: 'unavailable' });
    } catch (error) {
      st.landing = before;
      if (release) release();
      else setBusy(null);
      onChange();
      throw error;
    }
    const rowsNow = rows() ?? {};
    const claimed = new Set(claims().map((claim) => claim.id));
    const job = {
      branch: st.branch,
      tell: Object.keys(st.tickets).filter((id) => rowsNow[id]?.status === 'wip' || claimed.has(id)),
      landed: Object.keys(st.tickets),
    };
    frozen = true;
    stepping = (id) => ctx.step(id);
    try {
      await runLanding(job);
    } finally {
      stepping = null;
      frozen = false;
      release();
      onChange();
    }
    const result = { result: landing.result, pr: landing.pr, warning: landing.warning };
    if (landing.result === 'landed') return { exit: 0, result };
    const failed = landing.steps.find((one) => one.state === 'failed');
    return { exit: 1, result, error: failed ? `the landing failed at "${failed.label}"` : 'the landing failed' };
  }

  async function execute(step, command, args, options = {}) {
    step.output = step.output ? `${step.output}\n` : '';
    const result = await spawned(command, args, {
      ...options,
      onData: (text) => {
        step.output = tail(step.output + text, OUTPUT_KEPT);
      },
    });
    step.exit = result.code;
    if (result.code === null) step.output = tail(result.output, OUTPUT_KEPT);
    return result;
  }

  const say = (step, text) => {
    step.output = tail(`${step.output}${text}\n`, OUTPUT_KEPT);
  };

  const attempted = async (step, work) => {
    Object.assign(step, { state: 'running', started: iso() });
    stepping?.(step.id);
    onChange();
    let good = false;
    try {
      good = await work(step);
    } catch (error) {
      say(step, String(error?.message ?? error));
    }
    Object.assign(step, { state: good ? 'ok' : 'failed', ended: iso() });
    onChange();
    return good;
  };

  async function pushed(step, cwd, branch) {
    const args = ['push', '--force-with-lease', '--force-if-includes', '-u', 'origin', 'HEAD'];
    for (let round = 0; round < 2; round += 1) {
      const result = await execute(step, 'git', args, { cwd, timeout: PUSH_TIMEOUT_MS });
      const local = (await wgit(cwd, ['rev-parse', 'HEAD'])).out.trim();
      const remote = (await wgit(cwd, ['ls-remote', 'origin', `refs/heads/${branch}`], { timeout: GH_TIMEOUT_MS })).out.split('\t')[0];
      if (result.code === 0 && remote === local) return true;
      say(step, `[board] origin has ${remote || 'no such branch'}, the branch is at ${local}${round ? '' : '; pushing once more'}`);
    }
    return false;
  }

  async function openPullRequest(step, cwd, job) {
    const listed = async () => {
      const result = await execute(step, 'gh', ['pr', 'list', '--head', job.branch, '--state', 'open', '--json', 'number'], { cwd, timeout: GH_TIMEOUT_MS });
      try {
        return JSON.parse(result.out)[0]?.number ?? null;
      } catch {
        return null;
      }
    };
    if ((await listed()) === null) {
      const subjects = (await wgit(cwd, ['log', '--format=- %s', `${tips()}..HEAD`])).out.trim();
      const created = await execute(
        step,
        'gh',
        ['pr', 'create', '--base', baseBranch(root), '--head', job.branch, '--title', 'docs(tasks): edits from the board', '--body', subjects || 'edits from the board'],
        { cwd, timeout: GH_TIMEOUT_MS },
      );
      if (created.code !== 0 && (await listed()) === null) return false;
    }
    const viewed = await execute(step, 'gh', ['pr', 'view', job.branch, '--json', 'number,headRefOid,url'], { cwd, timeout: GH_TIMEOUT_MS });
    try {
      const { number, headRefOid, url } = JSON.parse(viewed.out);
      st.landing.pr = { number, url };
      Object.assign(job, { prSha: headRefOid, number });
      return Number.isInteger(number) && typeof headRefOid === 'string';
    } catch {
      return false;
    }
  }

  async function checked(step, cwd, job) {
    const result = await execute(step, 'node', [REBASE_SCRIPT, '--check'], { cwd });
    if (result.code !== 0) return false;
    job.sha = (await wgit(cwd, ['rev-parse', 'HEAD'])).out.trim();
    for (let round = 0; round < 3 && job.prSha !== job.sha; round += 1) {
      await sleep(5000);
      const viewed = await spawned('gh', ['pr', 'view', String(job.number), '--json', 'headRefOid'], { cwd, timeout: GH_TIMEOUT_MS });
      job.prSha = /"headRefOid"\s*:\s*"(\w+)"/.exec(viewed.out)?.[1] ?? job.prSha;
    }
    if (job.prSha !== job.sha) {
      say(step, `[board] the pull request is at ${job.prSha}, the gated branch at ${job.sha}`);
      return false;
    }
    return true;
  }

  async function merged(step, cwd, job) {
    const detached = await execute(step, 'git', ['switch', '--detach'], { cwd });
    if (detached.code !== 0) return false;
    const result = await execute(
      step,
      'gh',
      ['pr', 'merge', String(job.number), '--rebase', '--delete-branch', '--match-head-commit', job.sha],
      { cwd, timeout: GH_TIMEOUT_MS },
    );
    if (result.code === 0) return true;
    for (let round = 0; round < 3; round += 1) {
      const viewed = await spawned('gh', ['pr', 'view', String(job.number), '--json', 'state'], { cwd, timeout: GH_TIMEOUT_MS });
      const state = /"state"\s*:\s*"(\w+)"/.exec(viewed.out)?.[1] ?? null;
      if (state === 'MERGED') {
        say(step, '[board] the pull request is merged');
        return true;
      }
      if (state === 'OPEN' || state === 'CLOSED') {
        await wgit(cwd, ['switch', job.branch]);
        return false;
      }
      if (round < 2) await sleep(10_000);
    }
    job.unconfirmed = true;
    say(step, `[board] the state of PR #${job.number} could not be read`);
    return false;
  }

  async function cleaned(step, branch) {
    let good = true;
    const removed = await execute(step, 'git', ['worktree', 'remove', path], { cwd: root });
    if (removed.code !== 0) good = false;
    const deleted = await execute(step, 'git', ['branch', '-D', branch], { cwd: root });
    if (deleted.code !== 0 && !/not found/.test(deleted.output)) good = false;
    const remote = await wgit(root, ['ls-remote', 'origin', `refs/heads/${branch}`], { timeout: GH_TIMEOUT_MS });
    if (remote.out.trim()) {
      const gone = await execute(step, 'git', ['push', 'origin', '--delete', branch], { cwd: root, timeout: PUSH_TIMEOUT_MS });
      if (gone.code !== 0) good = false;
    }
    const before = tips();
    for (let round = 0; round < 3; round += 1) {
      await refreshNow();
      if (tips() !== before) break;
      await sleep(2000);
    }
    return good;
  }

  async function told(step, job) {
    for (const id of job.tell) {
      const text = `${id} changed on ${baseBranch(root)} through the board: rebase onto ${baseRef(root)} to see it.`;
      const result = await execute(step, 'node', [WORKER_SCRIPT, 'ticket-tell', id, text], { cwd: root });
      if (result.code !== 0) say(step, `[board] ${id}: not told (exit ${result.code})`);
    }
    return true;
  }

  async function placedInSections(step, job) {
    if (!job.landed.length) return true;
    const result = await execute(step, 'node', [PLAN_EDIT_SCRIPT, 'landed', ...job.landed], { cwd: root, timeout: SCRIPT_TIMEOUT_MS });
    return result.code === 0;
  }

  async function runLanding(job) {
    const { landing } = st;
    const step = Object.fromEntries(landing.steps.map((one) => [one.id, one]));
    let taken = false;
    const slot = (command) => (s) => execute(s, process.execPath, [MERGE_SLOT_SCRIPT, command], { cwd: root, timeout: SLOT_TIMEOUT_MS }).then((r) => r.code === 0);
    const rebased = async (s) => {
      const result = await execute(s, 'node', [REBASE_SCRIPT], { cwd: path });
      if (result.code === 3) {
        const installed = await hooked('setup', { cwd: path, timeout: INSTALL_TIMEOUT_MS }, (command, args, options) => execute(s, command, args, options));
        return installed.code === 0;
      }
      if (result.code !== 0) await wgit(path, ['rebase', '--abort']);
      return result.code === 0;
    };
    const before = [
      [
        'take',
        (s) => {
          taken = true;
          return slot('take')(s);
        },
      ],
      ['rebase', rebased],
      ['gate', (s) => hooked('gate', { cwd: path, timeout: GATE_TIMEOUT_MS }, (command, args, options) => execute(s, command, args, options)).then((r) => r.code === 0)],
      ['push', (s) => pushed(s, path, job.branch)],
      ['pr', (s) => openPullRequest(s, path, job)],
      ['check', (s) => checked(s, path, job)],
      ['merge', (s) => merged(s, path, job)],
    ];
    let good = true;
    for (const [id, work] of before) {
      if (!(await attempted(step[id], work))) {
        good = false;
        break;
      }
    }
    const held = `the slot stays held by ${slotLine()}; release it with ${releaseCommand}`;
    let released = false;
    if (taken && !job.unconfirmed) {
      released = await attempted(step.release, (s) => releasing().then((r) => {
        s.output = tail(`${s.output}${r.output}`, OUTPUT_KEPT);
        s.exit = r.code;
        return r.code === 0;
      }));
    }
    if (job.unconfirmed) {
      landing.warning = `the merge of PR #${job.number} could not be confirmed: ${held}; look at the PR first.`;
      writeBoardHold(holdPath, { lane, pr: job.number, at: iso() });
    } else if (released) rmSync(holdPath, { force: true });
    if (!good) {
      for (const one of landing.steps) if (one.state === 'pending') one.state = 'skipped';
      Object.assign(landing, { ended: iso(), result: 'failed' });
      st.landing = landing;
      if (taken && !job.unconfirmed && !released) landing.warning = `the slot could not be released: ${held}.`;
      frozen = false;
      await rescan().catch(() => {});
      return;
    }
    if (!released) landing.warning = `the pull request is merged, but the slot could not be released: ${held}.`;
    await attempted(step.clean, (s) => cleaned(s, job.branch));
    await attempted(step.tell, (s) => told(s, job));
    const placed = await attempted(step.place, (s) => placedInSections(s, job));
    if (!placed) {
      const again = `${flowCommand(PLAN_EDIT_SCRIPT)} landed ${job.landed.join(' ')}`;
      landing.warning = [landing.warning, `finished tickets did not move behind their block's finished ones; repeat with ${again}`]
        .filter(Boolean)
        .join(' ');
    }
    Object.assign(landing, { ended: iso(), result: 'landed' });
    st.landing = landing;
    frozen = false;
      await rescan().catch(() => {});
    log(`landed ${job.branch}`);
  }

  return {
    scan,
    ticket,
    file,
    save,
    limits,
    land,
    discard,
    stop() {
      for (const child of children) child.killGroup?.('SIGKILL');
    },
    state: () => ({ ...st, tickets: { ...st.tickets }, waiting: waiting() }),
  };
}
