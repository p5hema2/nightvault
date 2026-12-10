// managed by the flow -- an update replaces this file
/**
 * Keeps the main checkout on the newest tip of the base branch: the lanes run the flow's scripts from it and copy its
 * lane-shell.sh into each ticket session (lane.mjs copies it again after 2 s when a copy fails, is empty or differs from
 * the file read right after, three times at most).
 *
 * fastForwardMain(from, { env }) finds the main checkout as the first entry of `git worktree list`, whichever
 * checkout calls it. Its callers: merge-slot.mjs release when the released first line landed (not a release without a
 * landing, a stolen line or --all), releaseAfterLanding of the teardown under the same condition, end.mjs on a merged
 * outcome, and the lane before it opens a ticket session or follows new flow code. Only `git fetch origin <base>` and
 * `git merge --ff-only` to the commit origin/<base> names right after that fetch change the checkout; every other git
 * call only reads, with --no-optional-locks so it takes no index lock. No reset, stash, checkout, switch or clean. It
 * leaves the checkout as it is off the base branch (checked again right before the merge), with a tracked or staged
 * change (untracked files do not count), after a failed fetch, and when the base branch cannot
 * be fast-forwarded or holds commits origin/<base> lacks. The merge is stopped after 5 minutes, every other command
 * after 1. It returns { moved, main, reason, line }; line is one of `[main] fast-forwarded to <base> (<sha>)`,
 * `[main] already at <base> (<sha>)` or `[main] left alone: <why>`, and it never throws for a git failure.
 *
 * When untracked files block the merge, the line names each one as identical to or differing from the target commit's
 * copy (git hash-object, read-only), and nothing is removed. The last result (time, line, files, target) stands in
 * flow-main-pull.json of the common git dir (NEW_FILES.mainPull, readPull); while its files block, blockingPull feeds
 * `worker.mjs status` (mainPull in --json) and the board's Main checkout row.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

import { baseBranch, baseRef } from './base-branch.mjs';
import { NEW_FILES } from './names.mjs';
import { cleanGitEnvironment, mainCheckoutRoot } from './slots.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';

const mains = new Map();

// The main checkout of root, the folder above its common git dir; root itself when git cannot tell.
export function mainCheckoutOf(root) {
  if (mains.has(root)) return mains.get(root);
  let main = root;
  try {
    const common = execFileSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    main = dirname(common);
  } catch {
    main = root;
  }
  mains.set(root, main);
  return main;
}

const GIT_TIMEOUT_MS = 60e3;
const MERGE_TIMEOUT_MS = 5 * 60e3;
const PREFIX = '[main]';

const firstLine = (text) => {
  const lines = String(text ?? '').trim().split('\n');
  return lines.find((line) => line.startsWith('fatal:')) ?? lines[0];
};

function gitIn(dir, args, env, timeout = GIT_TIMEOUT_MS) {
  const run = spawnSync('git', ['--no-optional-locks', '-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...cleanGitEnvironment(env), GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  });
  const failed = Boolean(run.error) || run.status !== 0;
  const stderr = firstLine(run.stderr);
  const why = run.error?.code === 'ETIMEDOUT' ? `no answer within ${timeout / 1000} s` : stderr || run.error?.message;
  return {
    ok: !failed,
    out: (run.stdout ?? '').trim(),
    stderr: String(run.stderr ?? ''),
    silent: !run.error && run.status === 1 && !stderr,
    why: why || `git ${args[0]} exited ${run.status}`,
  };
}

const MOST_FILES_NAMED = 5;

export function overwrittenFiles(stderr) {
  const lines = String(stderr ?? '').split('\n');
  const at = lines.findIndex((line) => /untracked working tree files would be overwritten by merge/.test(line));
  if (at === -1) return [];
  const files = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith('\t')) break;
    files.push(line.slice(1));
  }
  return files;
}

function judgeFiles(main, target, files, env) {
  return files.map((path) => {
    const here = gitIn(main, ['hash-object', '--no-filters', '--', path], env);
    const there = gitIn(main, ['rev-parse', '--verify', '-q', `${target}:${path}`], env);
    return { path, identical: here.ok && there.ok && here.out !== '' && here.out === there.out };
  });
}

export function blockedWords(files, base = baseBranch()) {
  if (!files.length) return null;
  if (files.length === 1) return `untracked ${files[0].path} would be overwritten -- ${files[0].identical ? 'identical to' : 'differs from'} ${base}`;
  const shown = files.slice(0, MOST_FILES_NAMED);
  const more = files.length - shown.length;
  const names = `${shown.map((one) => one.path).join(', ')}${more ? ` and ${more} more` : ''}`;
  const same = files.filter((one) => one.identical).length;
  const verdict =
    same === files.length
      ? `all identical to ${base}`
      : same === 0
        ? `all differ from ${base}`
        : shown.map((one) => `${one.path} ${one.identical ? 'identical to' : 'differs from'} ${base}`).join(', ') + (more ? ', the rest not listed' : '');
  return `untracked ${names} would be overwritten -- ${verdict}`;
}

const left = (main, reason, { files = [], target = null } = {}) => ({
  moved: false,
  main,
  reason,
  line: `${PREFIX} left alone: ${reason}`,
  files,
  target,
});

export const pullPath = (commonDir) => join(commonDir, NEW_FILES.mainPull);

// The last pull, through the schema 'flow-main-pull'; null when it is missing or does not match.
export const readPull = (commonDir) => readTypedOr(pullPath(commonDir), 'flow-main-pull');

function keepPull(result, env) {
  try {
    if (!result.main) return result;
    if (!result.moved && !result.files?.length && !/ already at /.test(result.line)) return result;
    const common = gitIn(result.main, ['rev-parse', '--path-format=absolute', '--git-common-dir'], env);
    if (!common.ok) return result;
    const record = { at: new Date().toISOString(), line: result.line, moved: result.moved, files: result.files ?? [], target: result.target ?? null };
    writeTyped(pullPath(common.out), 'flow-main-pull', record);
  } catch {}
  return result;
}

export function blockingPull(main, { env = process.env } = {}) {
  const common = gitIn(main, ['rev-parse', '--path-format=absolute', '--git-common-dir'], env);
  const record = common.ok ? readPull(common.out) : null;
  if (!record?.files.length || record.moved || !record.target) return null;
  const head = gitIn(main, ['rev-parse', '--verify', '-q', 'HEAD'], env);
  return head.ok && head.out !== record.target ? record : null;
}

function branchRefusal(main, env) {
  const branch = gitIn(main, ['symbolic-ref', '-q', '--short', 'HEAD'], env);
  const base = baseBranch(main, { env });
  if (branch.ok && branch.out === base) return null;
  if (branch.ok) return `on ${branch.out}, a branch other than ${base}`;
  return branch.silent ? 'not on a branch (detached HEAD)' : `its branch cannot be read (${branch.why})`;
}

export function fastForwardMain(from, { env = process.env } = {}) {
  const result = fastForward(from, { env });
  return keepPull(result, env);
}

function fastForward(from, { env }) {
  let main;
  try {
    main = mainCheckoutRoot(from, env);
  } catch (error) {
    return left(null, `the main checkout cannot be found (${firstLine(error.message)})`);
  }
  const offBranch = branchRefusal(main, env);
  if (offBranch) return left(main, offBranch);
  const status = gitIn(main, ['status', '--porcelain', '--untracked-files=no'], env);
  if (!status.ok) return left(main, `its status cannot be read (${status.why})`);
  if (status.out) return left(main, `dirty (${status.out.split('\n').length} tracked or staged change(s))`);
  const name = baseBranch(main, { env });
  const ref = baseRef(main, { env });
  const fetched = gitIn(main, ['fetch', '-q', 'origin', name], env);
  if (!fetched.ok) return left(main, `git fetch origin ${name} failed (${fetched.why})`);
  const target = gitIn(main, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], env);
  const before = gitIn(main, ['rev-parse', '--verify', '-q', 'HEAD'], env);
  if (!target.ok || !target.out || !before.ok || !before.out) {
    return left(main, `${ref} or HEAD cannot be read (${target.ok ? before.why : target.why})`);
  }
  const short = target.out.slice(0, 9);
  if (before.out === target.out) return { moved: false, main, reason: null, line: `${PREFIX} already at ${name} (${short})` };
  const movedAway = branchRefusal(main, env);
  if (movedAway) return left(main, movedAway);
  const merged = gitIn(main, ['merge', '--ff-only', '-q', target.out], env, MERGE_TIMEOUT_MS);
  if (!merged.ok) {
    const files = judgeFiles(main, target.out, overwrittenFiles(merged.stderr), env);
    const said = blockedWords(files, name);
    return left(main, said ?? `no fast-forward to ${ref} (${merged.why})`, { files, target: target.out });
  }
  const after = gitIn(main, ['rev-parse', '--verify', '-q', 'HEAD'], env);
  if (!after.ok || after.out !== target.out) {
    return left(main, `${name} holds commits that ${ref} does not (${(after.out || '?').slice(0, 9)})`);
  }
  return { moved: true, main, reason: null, line: `${PREFIX} fast-forwarded to ${name} (${short})` };
}
