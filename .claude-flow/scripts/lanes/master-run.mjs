#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Runs the full gate on the newest origin/<base> tip in a worktree of its own, and keeps the base-red mark
 * (RED_MARK_FILE) on the coordination branch in step with the result.
 *
 *   node .claude-flow/scripts/lanes/master-run.mjs run [--root <dir>]
 *   node .claude-flow/scripts/lanes/master-run.mjs status [--root <dir>]
 *
 * --root <dir>  the repository; default, the main checkout of the current folder.
 *
 * run    One run at a time per clone, by the lock flow-master-run.lock.json in the common git dir; the log goes to
 *        flow-master-run/<time>.log there, the last run to flow-master-run.json. Both are read and written through
 *        their schemas (flow-master-run-lock, flow-master-run). It fetches the base branch and
 *        works in the worktree <main checkout>-master-run, detached at the tip. It runs the hooks setup, fresh, up,
 *        reset and alive in that order, and down after the run. A failing setup or fresh ends the run as could not
 *        run; a failing up, reset or alive, or a gate log saying "nothing answers on :<port>", is a base that does
 *        not come up.
 *        The gate is hook.mjs gate --master; its exit status is the result. A red result runs it once more after
 *        the reset hook; a failing reset is tried once more after 30 s, and a second failure ends the run as could
 *        not run. A gate that is killed could not run either. A run that could not run writes no mark, unless the
 *        base did not come up three runs in a row on one tip: then the mark is written, the log saying "the base
 *        branch does not come up".
 *        Red twice writes the mark, one line: tip=<sha> base=<sha|-> at=<time> machine=<host> log=<path>, base
 *        being the last green tip when it is an ancestor of tip, so base..tip is the range tested. A green run clears
 *        it only after a fetch, and only when its tip has the mark's tip as ancestor; any error keeps it. The file is
 *        emptied, never deleted.
 *        Git calls and the down hook run with LC_ALL=C; the other hooks and the gate with the caller's environment.
 *
 * status Prints the base tip, the queue's length, the last run, the lock and the mark. It starts nothing.
 *
 * Exit codes: run 0 green, or the lock is held and nothing started; 1 red, could not run, or an error.
 * status 0. 2 an unknown verb, with the usage line.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { FILES, ensureStateDir } from '../lib/names.mjs';
import { readTypedOr, shapeProblem, typedJson, typedText, writeTyped } from '../lib/typed.mjs';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BASE_RED_FILE,
  QUEUE_FILE,
  gitChildEnv,
  gitCommonDir,
  baseRedDecision,
  parseBaseRed,
  parseQueue,
  readCoordination,
  runGit,
  writeCoordination,
} from './coordination.mjs';
import { hookCommands, runHook } from '../lib/sandbox.mjs';
import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { mainCheckoutRoot } from '../lib/slots.mjs';
import { masterRunFolderOf, sleepMs } from '../lib/worktrees.mjs';

export const LOCK_STALE_MS = 6 * 60 * 60 * 1000;
export const GATE_TIMEOUT_MS = 90 * 60 * 1000;
export const NO_COME_UP_RUNS = 3;
export const NO_COME_UP_REASON = 'the base branch does not come up';
export const UNPARSABLE_LOCK_STALE_MS = 60 * 1000;
export const RESEED_TRIES = 2;
export const RESEED_PAUSE_MS = 30 * 1000;

const SELF = fileURLToPath(import.meta.url);
const STATE_FILE = FILES.masterRunState;
const LOCK_FILE = FILES.masterRunLock;
const LOG_DIR = FILES.masterRunDir;
const NOTHING_ANSWERS = /ERROR: nothing answers on :\d+/;

const short = (sha) => String(sha).slice(0, 8);
const iso = (ms) => new Date(ms).toISOString();

export function classifyFailure(logText) {
  const down = NOTHING_ANSWERS.exec(logText);
  return down ? { runnable: false, comesUp: false, reason: down[0] } : { runnable: true };
}

const dirOf = (root) => join(gitCommonDir(root), LOG_DIR);

export const masterRunWorktreeOf = masterRunFolderOf;

// The last run, through the schema 'flow-master-run'; {} when it is missing or does not match.
export function readState(root) {
  try {
    return readTypedOr(join(gitCommonDir(root), STATE_FILE), 'flow-master-run', {});
  } catch {
    return {};
  }
}

export function writeState(root, change) {
  return writeTyped(join(gitCommonDir(root), STATE_FILE), 'flow-master-run', { ...readState(root), ...change });
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

function liveLockAt(file) {
  let text;
  try {
    text = readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
  try {
    const lock = typedText(text, 'flow-master-run-lock', file);
    return alive(lock.pid) && Date.now() - Date.parse(lock.at) < LOCK_STALE_MS ? lock : null;
  } catch (error) {
    // A lock that is no JSON or does not match is said, and is stale once its file is older than a minute.
    const said = shapeProblem(error);
    if (said) process.stderr.write(`[master-run] ${said}\n`);
    try {
      return Date.now() - statSync(file).mtimeMs < UNPARSABLE_LOCK_STALE_MS ? { pid: 'unknown', at: 'just now', log: '-' } : null;
    } catch {
      return null;
    }
  }
}

// The lock an older flow named without .json counts while it lives: a run it started holds it.
const OLDER_LOCK_FILE = 'flow-master-run.lock';
export const readLock = (root) => liveLockAt(join(gitCommonDir(root), LOCK_FILE)) ?? liveLockAt(join(gitCommonDir(root), OLDER_LOCK_FILE));

export function acquire(root, info) {
  if (liveLockAt(join(gitCommonDir(root), OLDER_LOCK_FILE))) return false;
  const file = join(gitCommonDir(root), LOCK_FILE);
  const unique = `${process.pid}.${randomBytes(4).toString('hex')}`;
  const tmp = `${file}.${unique}.tmp`;
  writeFileSync(tmp, typedJson({ pid: process.pid, at: new Date().toISOString(), ...info }, 'flow-master-run-lock', file));
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(tmp, file);
        return true;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      if (liveLockAt(file)) return false;
      const aside = `${file}.${unique}.stale`;
      try {
        renameSync(file, aside);
      } catch (err) {
        if (err.code === 'ENOENT') continue;
        throw err;
      }
      if (liveLockAt(aside)) {
        try {
          linkSync(aside, file);
        } catch {
          rmSync(aside, { force: true });
          return false;
        }
        rmSync(aside, { force: true });
        return false;
      }
      rmSync(aside, { force: true });
    }
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

const release = (root) => rmSync(join(gitCommonDir(root), LOCK_FILE), { force: true });

function originBase(root) {
  try {
    runGit(root, ['fetch', '--quiet', 'origin', baseBranch(root)]);
    return runGit(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${baseRef(root)}^{commit}`]).trim() || null;
  } catch {
    return null;
  }
}

function isAncestor(root, ancestor, descendant) {
  try {
    runGit(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

export function assess(root) {
  const tip = originBase(root);
  const state = readState(root);
  let files = null;
  try {
    files = readCoordination(root, { strict: false }).files;
  } catch {
    files = null;
  }
  const mark = files ? parseBaseRed(files[BASE_RED_FILE]) : null;
  const queueLength = files ? parseQueue(files[QUEUE_FILE]).length : Number.POSITIVE_INFINITY;
  return { tip, state, mark, queueLength };
}

const writeMark = (root, { tip, base, log, reason }) =>
  writeCoordination(
    root,
    baseRedDecision((mark, now) =>
      mark?.tip === tip
        ? null
        : {
            mark: { tip, base: base ?? '-', at: iso(now), machine: hostname().replace(/\s+/g, '-') || 'unknown', log },
            message: `coordination: the base branch is red at ${short(tip)}${reason ? ` (${reason})` : ''}`,
          },
    ),
    { strict: [BASE_RED_FILE], label: 'the base-red mark' },
  );

function clearMark(root, { tip }) {
  try {
    runGit(root, ['fetch', '--quiet', 'origin', baseBranch(root)]);
  } catch {
    return false;
  }
  return writeCoordination(
    root,
    baseRedDecision((mark) =>
      mark?.tip && isAncestor(root, mark.tip, tip)
        ? { mark: null, message: `coordination: the base branch is green at ${short(tip)}` }
        : null,
    ),
    { strict: [BASE_RED_FILE], label: 'the base-red mark' },
  );
}

function option(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

export function run(argv, { say: sayTo = (text) => process.stdout.write(`${text}\n`) } = {}) {
  const root = resolve(option(argv, '--root') ?? mainCheckoutRoot(process.cwd()));
  const log = join(dirOf(root), `${iso(Date.now()).replace(/[:.]/g, '-')}.log`);
  migrateFlowState(root);
  ensureStateDir(dirOf(root));
  mkdirSync(dirname(log), { recursive: true });
  const say = (text) => {
    sayTo(text);
    appendFileSync(log, `${text}\n`);
  };
  const worktree = masterRunWorktreeOf(root);
  if (!acquire(root, { log })) {
    say('[master-run] another master run holds the lock on this machine; nothing started.');
    return 0;
  }
  let tip = null;
  let base = '-';
  const couldNotRun = (reason, comesUp) => {
    const prior = readState(root);
    const count = comesUp === false ? (prior.unrunnableTip === tip ? (prior.unrunnableCount ?? 0) : 0) + 1 : 0;
    writeState(root, { result: 'unrunnable', unrunnableAt: Date.now(), reason, unrunnableTip: tip, unrunnableCount: count, unrunnableLog: log });
    if (count >= NO_COME_UP_RUNS) {
      try {
        writeMark(root, { tip, base, log, reason: NO_COME_UP_REASON });
      } catch (err) {
        say(`[master-run] ${NO_COME_UP_REASON}, but the mark could not be written (${String(err?.message ?? err).split('\n')[0]}); a later run writes it.`);
        return;
      }
      writeState(root, { tested: tip, result: 'red', at: Date.now(), unrunnableAt: null, reason: NO_COME_UP_REASON, log });
      say(`[master-run] ${NO_COME_UP_REASON}: ${count} runs in a row on ${short(tip)} could not bring it up (${reason}); the base-red mark is written.`);
      return;
    }
    say(`[master-run] could not run: ${reason}${comesUp === false ? ` (${count} of ${NO_COME_UP_RUNS} runs in a row on ${short(tip)})` : ''}; no mark is written.`);
  };
  try {
    tip = originBase(root);
    if (!tip) throw new Error(`${baseRef(root)} cannot be read`);
    const before = readState(root);
    base = before.lastGreen && isAncestor(root, before.lastGreen, tip) ? before.lastGreen : '-';
    say(`[master-run] full run on ${baseRef(root)} ${tip} (range ${base === '-' ? 'no earlier green tip' : `${short(base)}..${short(tip)}`}), log ${log}`);
    const exec = (cmd, args, cwd, { quiet = false } = {}) => {
      say(`[master-run] $ ${cmd} ${args.join(' ')}  (${cwd})`);
      const fd = openSync(log, 'a');
      const result = spawnSync(cmd, args, {
        cwd,
        stdio: ['ignore', fd, fd],
        env: cmd === 'git' ? gitChildEnv() : process.env,
        timeout: GATE_TIMEOUT_MS,
      });
      closeSync(fd);
      if (!quiet && result.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${result.status ?? result.signal}`);
      return result.status;
    };
    prepare({ root, worktree, tip, exec, say });
    let verdict = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const offset = existsSync(log) ? statSync(log).size : 0;
      say(`[master-run] gate, attempt ${attempt}`);
      const status = execHook(exec, { root, worktree }, 'gate', ['--master'], { quiet: true });
      if (status === 0) {
        verdict = 'green';
        break;
      }
      const failure = classifyFailure(readFileSync(log, 'utf-8').slice(offset));
      if (status === null || !failure.runnable) {
        verdict = 'unrunnable';
        couldNotRun(failure.reason ?? 'the gate was killed', failure.comesUp);
        break;
      }
      verdict = 'red';
      if (attempt === 1) {
        say(`[master-run] red on the first attempt: one more run to rule out a flaky suite; no mark yet.`);
        const reseedFailure = reseed({ root, worktree }, exec, say);
        if (reseedFailure) {
          verdict = 'unrunnable';
          couldNotRun(reseedFailure);
          break;
        }
      } else {
        writeMark(root, { tip, base, log });
        say(`[master-run] red twice: the base-red mark is written for ${short(tip)}.`);
      }
    }
    if (verdict === 'green') {
      const cleared = clearMark(root, { tip });
      writeState(root, { tested: tip, lastGreen: tip, result: 'green', at: Date.now(), unrunnableAt: null, unrunnableCount: 0, reason: null, log });
      say(`[master-run] green on ${short(tip)}: ${cleared?.changed ? 'the base-red mark is clear' : 'no mark is cleared (none stands, or its tip is no ancestor of this one)'}.`);
    } else if (verdict === 'red') {
      writeState(root, { tested: tip, result: 'red', at: Date.now(), unrunnableAt: null, unrunnableCount: 0, reason: null, log });
      say(`[master-run] the base branch stays red at ${short(tip)}; merge-slot.mjs take takes only the landing that fixes it, with --fixes-base ${short(tip)}.`);
    }
    return verdict === 'green' ? 0 : 1;
  } catch (err) {
    couldNotRun(String(err?.message ?? err).split('\n').map((line) => line.trim()).filter(Boolean).join(' '), tip && err?.comesUp === false ? false : undefined);
    return 1;
  } finally {
    if (existsSync(worktree)) {
      try {
        runHook('down', { root, cwd: worktree, quiet: true, env: gitChildEnv() });
      } catch {
        say('[master-run] no `down` hook: the instance of the master-run worktree stays as it is.');
      }
    }
    release(root);
  }
}

function execHook(exec, { root, worktree }, name, args = [], opts = {}) {
  let status = 0;
  for (const argv of hookCommands(name, { root, args })) {
    status = exec(argv[0], argv.slice(1), worktree, opts);
    if (status !== 0) return status;
  }
  return status;
}

function reseed({ root, worktree }, exec, say, pause = sleepMs) {
  let exit = null;
  for (let attempt = 1; attempt <= RESEED_TRIES; attempt++) {
    const status = execHook(exec, { root, worktree }, 'reset', [], { quiet: true });
    if (status === 0) return null;
    exit = status ?? 'by a signal or the timeout';
    const again = attempt < RESEED_TRIES;
    say(`[master-run] the reseed between the attempts, try ${attempt} of ${RESEED_TRIES}: the reset hook exited ${exit}${again ? `; one more try in ${RESEED_PAUSE_MS / 1000} s` : ''}.`);
    if (again) pause(RESEED_PAUSE_MS);
  }
  return `the reseed between the attempts failed ${RESEED_TRIES} times (the reset hook exited ${exit}); no second attempt on a half-reset database`;
}

export function prepare({ root, worktree, tip, exec, say }) {
  const listed = runGit(root, ['worktree', 'list', '--porcelain']);
  const known = listed.split('\n').some((line) => line.startsWith('worktree ') && resolve(line.slice(9)) === worktree);
  if (existsSync(worktree) && !known) throw new Error(`${worktree} exists but is no worktree of this repository; remove it by hand`);
  if (!known) exec('git', ['worktree', 'add', '--detach', worktree, tip], root);
  else {
    exec('git', ['checkout', '--force', '--detach', tip], worktree);
    exec('git', ['clean', '-fd'], worktree);
  }
  const at = { root, worktree };
  execHook(exec, at, 'setup');
  execHook(exec, at, 'fresh');
  const comeUp = (name) => {
    try {
      execHook(exec, at, name);
    } catch (err) {
      throw Object.assign(new Error(String(err?.message ?? err)), { comesUp: false });
    }
  };
  comeUp('up');
  comeUp('reset');
  comeUp('alive');
  say('[master-run] the instance of the master-run worktree is up and verified.');
}

function status(argv, say) {
  const root = resolve(option(argv, '--root') ?? mainCheckoutRoot(process.cwd()));
  const { tip, state, mark, queueLength } = assess(root);
  say(`[master-run] ${baseRef(root)} ${tip ?? 'unknown'}; the queue holds ${Number.isFinite(queueLength) ? queueLength : 'an unknown number of'} line(s)`);
  const unrunnable = state.result === 'unrunnable';
  const ranTip = unrunnable ? state.unrunnableTip : state.tested;
  const ranAt = unrunnable ? state.unrunnableAt : state.at;
  const ranLog = unrunnable ? state.unrunnableLog : state.log;
  say(`[master-run] last run: ${state.result ?? 'none'}${unrunnable && state.reason ? ` (${state.reason})` : ''}${ranTip ? ` at ${short(ranTip)}` : ''}${Number.isFinite(ranAt) ? `, ${iso(ranAt)}` : ''}${ranLog ? `, log ${ranLog}` : ''}`);
  const lock = readLock(root);
  if (lock) say(`[master-run] a run holds the lock: process ${lock.pid} since ${lock.at}, log ${lock.log}`);
  say(`[master-run] mark: ${mark?.tip ? `red at ${short(mark.tip)} since ${mark.at}` : mark ? 'unreadable' : 'none'}`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const say = (text) => process.stdout.write(`${text}\n`);
  if (command === 'run') {
    process.exitCode = run(rest);
  } else if (command === 'status') {
    status(rest, say);
  } else {
    process.stderr.write('usage: master-run.mjs run [--root <dir>] | status\n');
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === SELF) await main();
