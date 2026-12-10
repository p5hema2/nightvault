// managed by the flow -- an update replaces this file
/**
 * A worktree's lifecycle: its creation, its marker, its slot, the fetch of `origin`, the check that its work is merged,
 * and its teardown. A library, imported and never run, so it has no exit codes. A function refuses by returning its
 * reason (`{ refusal }`, or a text where null means none) or by throwing a `TargetError`.
 *
 * Creation
 * - `planSteps({ mainRoot, slot, name, base, fetch, branch, onExistingBranch, instance, sandboxEnv })` -> `{ dir, steps }`:
 *   a fetch of `origin` (unless `fetch` is false); `git worktree add` next to the main
 *   checkout, detached at `base`, on a new untracked `branch` from it, or on the existing `branch`; the copy of
 *   `.claude/settings.local.json`; the `setup` hook; `sandbox up` when `instance` is set.
 *   `runPlanStep(step)` runs one -> `{ ok, status, refusal }`.
 * - `sandboxRefusal(mainRoot)`: the refusal when the starting checkout has no readable config.project.yaml, else null.
 * - `ticketWorktree(mainRoot, { id, block })` names a ticket's worktree `<block slug>-<id>` (`<id>` without a block or
 *   for a walk) and throws when that folder exists or git lists it.
 * - `writeMarker` and `readMarker` keep the worktree's ticket as JSON in its git dir (`MARKER_FILE`, flow-worktree.json),
 *   through its schema `flow-worktree`; a marker that does not match reads as none, said on stderr.
 * - `reserveSlot({ mainRoot, dir, slot, held })` writes the slot given, or else the lowest free one, to the registry;
 *   `chooseSlot` picks one without reserving it. A free slot is the lowest no registry entry holds, whose folder
 *   `<project>-<n>` does not exist and that the sandbox check does not refuse (`hostHeld`, which throws when the check
 *   itself fails); a slot given is taken or refused as it is.
 *
 * Fetch
 * - `retryFetch(attempt, { delays, passing })` calls `attempt()` (-> `{ status, stderr }`) until it passes -> null, or ->
 *   its last run with `tries`. A ref-lock collision (`isRefLockFailure`) is tried again silently after each of `delays`
 *   (100 to 800 ms, up to twice that with jitter); a lock failure that lasts (permissions, a full or read-only disk, a
 *   broken reference) is not. A passing failure (`isPassingFailure`: network, DNS, TLS, a hung-up remote, HTTP 5xx) is
 *   tried again after each of `passing` (2, 4, 8, 16 s), one line each through `say` (stderr by default):
 *   `git fetch --prune origin failed (<reason>) -- pause <k> of 4, try <n> in <s> s`. A lasting remote failure (denied,
 *   not found, authentication, HTTP 401/403/404, host key), even beside a passing word, and any other failure end it at
 *   once. Lines that name refs are not read, nor, for the lasting words, a single-quoted word, so a branch or
 *   repository name decides nothing. A lock file a killed git left reads as a collision and ends after the tries.
 * - `FETCH_SHORT` tries a passing failure once, for a reader with a view to fall back on.
 * - `fetchOrigin(root)` fetches every branch of `origin` with prune through `retryFetch`, in git's C locale -> null or
 *   git's error. `fetchCollided(text)`: the fetch refusal in `text` ended on a collision.
 *
 * Merge check and teardown
 * - `unmergedCommits(root, ref)` -> the commits of `ref` the base branch lacks, by ancestry and `git cherry`.
 * - `teardownWorktree({ mainRoot, commonDir, dir, branch, slot, force, verifyMerged, leftover })` -> `{ refusal }` or
 *   `{ done, left }`. It refuses on folders in it that are not the user's. Unless `force`, it refuses on uncommitted
 *   changes and, with `verifyMerged`, after a fetch, on a branch or head the base lacks, unless GitHub (`askGitHub`)
 *   names a pull request merged at that head whose merge commit the base holds. Then it takes the sandbox down, removes
 *   the worktree (or prunes a vanished one, or removes a `leftover` folder), retires the slot and deletes the branch.
 * - `orphanedWorktrees` and `findLeftover` find worktree folders git no longer knows; `removeLeftover` removes one.
 */
import { spawnSync } from 'node:child_process';
import { baseBranch, baseRef } from './base-branch.mjs';
import { FILES, stateFileIn } from './names.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { CHECK_REFUSES, FLOW_CONFIG_FILE, FOREIGN_EXIT, checkSandbox, downSandbox, hookText, readSandbox, runHook, sandboxPorts, spawnArguments, upSandbox } from './sandbox.mjs';
import {
  TargetError,
  allocateSlot,
  canonical,
  cleanGitEnvironment,
  comparablePath,
  gitPaths,
  mainCheckoutRoot,
  peekFreeSlot,
  projectOf,
  readSlot,
  retireInstance,
  BLOCK_SLUG,
  suffixKind,
  ticketOfSuffix,
  worktreeName,
} from './slots.mjs';
import { hasFlowConfig } from './flow-config.mjs';

export const MARKER_FILE = FILES.worktree;
const FETCH_ALL = ['fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*'];

export const targetDirFor = (mainRoot, name) => join(dirname(mainRoot), worktreeName(mainRoot, name));

export function sandboxRefusal(mainRoot) {
  try {
    readSandbox(mainRoot);
    return null;
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    return `${error.message} A worktree could not start a sandbox without it, and nothing was created. Start from a checkout that carries it.`;
  }
}

export function planSteps({
  mainRoot,
  slot,
  name = slot,
  base = baseRef(mainRoot),
  fetch = true,
  branch = null,
  onExistingBranch = false,
  instance = true,
  sandboxEnv = {},
}) {
  const dir = targetDirFor(mainRoot, name);
  let add = ['worktree', 'add', '--detach', dir, base];
  if (branch) add = onExistingBranch ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '--no-track', '-b', branch, dir, base];
  const steps = [];
  if (fetch) steps.push({ cwd: mainRoot, cmd: 'git', args: ['fetch', '--quiet', 'origin'] });
  steps.push(
    { cwd: mainRoot, cmd: 'git', args: add, creates: true },
    {
      copy: { from: join(mainRoot, '.claude', 'settings.local.json'), to: join(dir, '.claude', 'settings.local.json') },
    },
    { cwd: dir, root: mainRoot, cmd: 'hook', args: ['setup'], hook: 'setup' },
  );
  if (instance) steps.push({ cwd: dir, root: mainRoot, cmd: 'sandbox', args: ['up'], sandbox: 'up', env: sandboxEnv });
  return { dir, steps };
}

export function stepCommand(step, platform = process.platform) {
  return spawnArguments(step.cmd, step.args, platform);
}

export function runPlanStep(step, write = (text) => process.stdout.write(text)) {
  if (step.copy) {
    if (!existsSync(step.copy.from)) return { ok: true };
    mkdirSync(dirname(step.copy.to), { recursive: true });
    copyFileSync(step.copy.from, step.copy.to);
    return { ok: true };
  }
  if (step.hook) {
    write(`\n── hook ${step.hook}: ${hookText(step.hook, { root: step.root })}  (${step.cwd})\n`);
    const result = runHook(step.hook, { root: step.root, cwd: step.cwd, args: step.hookArgs ?? [] });
    return result.ok ? { ok: true } : { ok: false, status: result.status, refusal: step.refusal ?? null };
  }
  if (step.sandbox) {
    const entry = readSlot(gitPaths(step.cwd));
    if (!entry) {
      throw new TargetError(`${step.cwd} has no slot in the registry: the sandbox is built for a number the flow reserved first`);
    }
    write(`\n── sandbox ${step.sandbox} ${entry.slot}  (${step.cwd})\n`);
    const result = upSandbox(entry.slot, { root: step.root, env: { ...process.env, ...step.env } });
    return result.ok ? { ok: true } : { ok: false, status: result.status, refusal: null };
  }
  write(`\n── ${step.cmd} ${step.args.join(' ')}  (${step.cwd})\n`);
  const { command, args, shell } = stepCommand(step);
  const result = spawnSync(command, args, {
    cwd: step.cwd,
    stdio: step.refusal ? ['ignore', 'ignore', 'ignore'] : 'inherit',
    shell,
  });
  if (result.status === 0) return { ok: true };
  return { ok: false, status: result.status, refusal: step.refusal ?? null };
}

function git(cwd, args, extraEnv = {}) {
  const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...cleanGitEnvironment(process.env), ...extraEnv } });
  return { status: run.error ? 1 : run.status, stdout: run.stdout ?? '', stderr: (run.stderr ?? '').trim() };
}

export const worktreesOf = (root) => worktreeList(root) ?? [];

export function worktreeList(root) {
  const run = git(root, ['worktree', 'list', '--porcelain']);
  if (run.status !== 0) return null;
  return run.stdout
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const field = (name) =>
        lines
          .find((line) => line.startsWith(`${name} `))
          ?.slice(name.length + 1)
          .trim() ?? null;
      const ref = field('branch');
      return {
        path: field('worktree'),
        head: field('HEAD'),
        branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
        detached: lines.includes('detached'),
      };
    })
    .filter((entry) => entry.path);
}

const samePath = (a, b) => comparablePath(canonical(a)) === comparablePath(canonical(b));

export function listedWorktrees(mainRoot) {
  return worktreesOf(mainRoot).map((entry) => comparablePath(entry.path));
}

export function worktreeGitDir(dir) {
  const dot = join(dir, '.git');
  try {
    if (!statSync(dot).isFile()) return dot;
    const found = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
    return found ? resolve(dir, found[1].trim()) : null;
  } catch {
    return null;
  }
}

export function writeMarker(dir, marker) {
  const gitDir = worktreeGitDir(dir);
  if (!gitDir) throw new TargetError(`${dir} has no git dir to keep its ticket in`);
  writeTyped(join(gitDir, MARKER_FILE), 'flow-worktree', marker);
}

export function readMarker(dir) {
  const gitDir = worktreeGitDir(dir);
  if (!gitDir) return null;
  return readTypedOr(stateFileIn(gitDir, MARKER_FILE), 'flow-worktree');
}

export const stackedOnOf = (marker) => marker?.stackedOn ?? null;

export function dropStackedOn(dir) {
  const marker = readMarker(dir);
  if (!marker || !('stackedOn' in marker)) return false;
  const rest = { ...marker };
  delete rest.stackedOn;
  writeMarker(dir, rest);
  return true;
}

export const branchCarries = (branch, idLower) =>
  Boolean(branch) && new RegExp(`^[^/]+/${idLower}(?:-|$)`).test(branch);

const blockSubject = (subject) => suffixKind(subject.toLowerCase())?.kind !== 'ticket';

export const walkAnswers = (marker, ticket) =>
  Boolean(marker?.walk) && (marker.subject === ticket || !marker.subject || blockSubject(String(marker.subject)));

export function localBranches(root) {
  const run = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  return run.status === 0
    ? run.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
}

export const localBranchExists = (root, branch) =>
  git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;

export function findWorktree(mainRoot, { id = null, slot = null }) {
  const others = worktreesOf(mainRoot).slice(1);
  if (slot !== null) {
    const dir = targetDirFor(mainRoot, slot);
    return others.find((entry) => samePath(entry.path, dir)) ?? null;
  }
  const idLower = id.toLowerCase();
  return others.find((entry) => readMarker(entry.path)?.ticket === id || branchCarries(entry.branch, idLower)) ?? null;
}

const LEFTOVER_SHOWN = 5;

export const masterRunFolderOf = (mainRoot) => join(dirname(mainRoot), `${basename(mainRoot)}-master-run`);

function dotGitOf(dir) {
  const dot = join(dir, '.git');
  let stat;
  try {
    stat = lstatSync(dot);
  } catch {
    return { kind: 'none' };
  }
  if (!stat.isFile()) return { kind: 'other' };
  try {
    const found = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
    return found ? { kind: 'link', gitDir: resolve(dir, found[1].trim()) } : { kind: 'other' };
  } catch {
    return { kind: 'other' };
  }
}

export function leftoverRefusal(mainRoot, dir, { commonDir = gitPaths(mainRoot)?.commonDir, bare = false, listed = undefined } = {}) {
  if (!dir || resolve(dir) !== dir) return `${dir} is not an absolute path`;
  const parent = comparablePath(canonical(dirname(mainRoot)));
  const name = basename(dir);
  if (comparablePath(canonical(dirname(dir))) !== parent) return `${dir} does not lie next to the main checkout ${mainRoot}`;
  if (!name.startsWith(`${projectOf(mainRoot)}-`)) return `${dir} is not named like a worktree of ${mainRoot}`;
  if (samePath(dir, mainRoot)) return `${dir} is the main checkout`;
  if (samePath(dir, masterRunFolderOf(mainRoot))) return `${dir} is the master run's worktree, which is kept`;
  const known = listed === undefined ? worktreeList(mainRoot)?.map((entry) => entry.path) : listed;
  if (!known) return `git cannot list the worktrees of ${mainRoot}`;
  if (known.some((path) => samePath(path, dir))) return `git still lists ${dir} as a worktree`;
  try {
    if (!lstatSync(dir).isDirectory()) return `${dir} is not a folder`;
  } catch {
    return `${dir} cannot be read`;
  }
  const dot = dotGitOf(dir);
  if (dot.kind === 'none') return bare ? null : `${dir} has no .git file`;
  if (dot.kind !== 'link') return `${dir} has a .git that is no worktree link`;
  if (!commonDir || !samePath(dirname(dirname(dot.gitDir)), commonDir)) {
    return `${dir} belongs to another repository (its .git names ${dot.gitDir})`;
  }
  if (existsSync(dot.gitDir)) return `${dir} is still known to git (${dot.gitDir} exists)`;
  return null;
}

export function orphanedWorktrees(mainRoot, { commonDir = gitPaths(mainRoot)?.commonDir } = {}) {
  const parent = dirname(mainRoot);
  const prefix = `${projectOf(mainRoot)}-`;
  const listed = worktreeList(mainRoot)?.map((entry) => entry.path);
  if (!listed) return null;
  let entries;
  try {
    entries = readdirSync(parent, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => join(parent, entry.name))
    .filter((dir) => leftoverRefusal(mainRoot, dir, { commonDir, listed }) === null)
    .map((dir) => {
      const suffix = basename(dir).slice(prefix.length);
      const ticket = ticketOfSuffix(suffix);
      let modified = null;
      try {
        modified = statSync(dir).mtimeMs;
      } catch {}
      return { path: dir, ticket, gitDir: dotGitOf(dir).gitDir, modified };
    });
}

export function findLeftover(mainRoot, { id = null, slot = null }, { commonDir = gitPaths(mainRoot)?.commonDir } = {}) {
  const parent = dirname(mainRoot);
  const prefix = `${projectOf(mainRoot)}-`;
  let names;
  if (slot !== null) names = [basename(targetDirFor(mainRoot, slot))];
  else {
    const own = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:${BLOCK_SLUG}-)?${id.toLowerCase()}$`);
    try {
      names = readdirSync(parent, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && own.test(entry.name))
        .map((entry) => entry.name);
    } catch {
      names = [];
    }
  }
  for (const dir of names.map((name) => join(parent, name))) {
    if (!existsSync(dir)) continue;
    if (leftoverRefusal(mainRoot, dir, { commonDir }) === null) return { path: dir, leftover: true };
    if (leftoverRefusal(mainRoot, dir, { commonDir, bare: true }) === null) return { path: dir, leftover: true, bare: true };
  }
  return null;
}

export function folderBytes(dir) {
  const seen = new Set();
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const path = stack.pop();
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      continue;
    }
    if (stat.nlink > 1 && !stat.isDirectory()) {
      const key = `${stat.dev}:${stat.ino}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    bytes += stat.blocks ? stat.blocks * 512 : stat.size;
    if (!stat.isDirectory()) continue;
    try {
      for (const name of readdirSync(path)) stack.push(join(path, name));
    } catch {}
  }
  return bytes;
}

export const describeBytes = (bytes) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : bytes >= 1024 ** 2
      ? `${Math.round(bytes / 1024 ** 2)} MB`
      : `${Math.ceil(bytes / 1024)} kB`;

function linkTextOf(dir) {
  try {
    const dot = join(dir, '.git');
    return lstatSync(dot).isFile() ? readFileSync(dot, 'utf8') : null;
  } catch {
    return null;
  }
}

function restoreLink(dir, link) {
  if (link === null || !existsSync(dir) || dotGitOf(dir).kind !== 'none') return;
  try {
    writeFileSync(join(dir, '.git'), link);
  } catch {}
}

export function removeFolder(dir) {
  const failed = [];
  const remove = (path) => {
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      failed.push({ path, code: error.code, uid: null });
      return false;
    }
    if (stat.isDirectory()) {
      let names;
      try {
        names = readdirSync(path);
      } catch (error) {
        failed.push({ path, code: error.code, uid: stat.uid });
        return false;
      }
      const link = path === dir && names.includes('.git');
      let emptied = true;
      for (const name of names) if (!link || name !== '.git') emptied = remove(join(path, name)) && emptied;
      if (!emptied) return false;
      if (link && !remove(join(path, '.git'))) return false;
      try {
        rmdirSync(path);
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return true;
        failed.push({ path, code: error.code, uid: stat.uid });
        return false;
      }
    }
    try {
      unlinkSync(path);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      failed.push({ path, code: error.code, uid: stat.uid });
      return false;
    }
  };
  remove(dir);
  return { removed: !existsSync(dir), failed };
}

export function leftoverLine(dir, failed = []) {
  const shown = failed.slice(0, LEFTOVER_SHOWN).map((one) => `${one.path} (${one.code ?? 'error'})`);
  const more = failed.length > LEFTOVER_SHOWN ? ` and ${failed.length - LEFTOVER_SHOWN} more` : '';
  const foreign = failed.some((one) => one.uid !== null && one.uid !== process.getuid?.());
  const size = existsSync(dir) ? ` (${describeBytes(folderBytes(dir))})` : '';
  return (
    `${dir} is still there${size}` +
    (shown.length ? ` -- could not delete ${shown.join(', ')}${more}` : '') +
    (foreign ? ` -- a folder in it is not yours (a Docker bind made it as root): \`sudo rm -rf ${dir}\`` : '')
  );
}

export function foreignRefusal(dir, foreign, { known = false } = {}) {
  return [
    `${dir} holds folders that are not yours -- a Docker bind made them as root, and no removal gets past them; nothing was removed${known ? ', and git still knows the worktree' : ''}:`,
    ...foreign.map((path) => `  ${path}`),
    `Remove them by hand (\`sudo rm -rf ${foreign[0]}\`${foreign.length > 1 ? ', and the others' : ''}), then run it again.`,
  ].join('\n');
}

export function removeLeftover(mainRoot, dir, { commonDir = gitPaths(mainRoot)?.commonDir, bare = false, uid = process.getuid?.() } = {}) {
  const refusal = leftoverRefusal(mainRoot, dir, { commonDir, bare });
  if (refusal) return { removed: false, refusal, failed: [] };
  const foreign = foreignFolders(dir, { uid });
  if (foreign.length) return { removed: false, refusal: foreignRefusal(dir, foreign), failed: [] };
  return { ...removeFolder(dir), refusal: null };
}

export function foreignFolders(dir, { uid = process.getuid?.(), limit = LEFTOVER_SHOWN } = {}) {
  if (uid === undefined || !existsSync(dir)) return [];
  const run = spawnSync('find', [dir, '-type', 'd', '!', '-uid', String(uid), '-prune', '-print'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const found = (run.stdout ?? '').split('\n').filter(Boolean);
  return found
    .filter((path) => {
      try {
        return readdirSync(path).length > 0;
      } catch {
        return true;
      }
    })
    .slice(0, limit);
}

export function sweepVerdict({ ticket, status, branchOnOrigin, claimed, running, registered = false }) {
  if (!ticket) return 'its name names no ticket';
  if (!status) return `${ticket} is not on the base branch`;
  if (!['uat', 'done', 'dropped'].includes(status)) return `${ticket} is at ${status}, not finished`;
  if (branchOnOrigin) return `the branch ${branchOnOrigin} of ${ticket} is still on origin`;
  if (claimed) return `${ticket} is claimed${claimed === true ? '' : ` by ${claimed}`}`;
  if (running) return `a session of ${ticket} runs`;
  if (registered) return `the instance registry still names it -- \`${hookText('teardown', { args: [ticket] })}\` takes its instance down with it`;
  return null;
}

export function hostHeld({ mainRoot, say = (line) => process.stdout.write(`${line}\n`) }) {
  const seen = new Map();
  return (slot) => {
    if (!seen.has(slot)) {
      const check = checkSandbox(slot, { root: mainRoot });
      if (!check.ok && check.status !== CHECK_REFUSES) {
        throw new TargetError(
          `the sandbox check \`${check.command}\` failed (${check.status === null ? 'no exit status: a signal, a timeout or no program' : `exit ${check.status}`})${check.line ? `: ${check.line}` : ''}`,
        );
      }
      if (!check.ok) say(`slot ${slot} passed over: ${check.line || 'the sandbox check refuses it'}`);
      seen.set(slot, !check.ok);
    }
    return seen.get(slot);
  };
}

export function chooseSlot(paths, mainRoot, { held = hostHeld({ mainRoot }) } = {}) {
  return peekFreeSlot(
    paths.commonDir,
    (candidate) => existsSync(targetDirFor(mainRoot, candidate)) || held(candidate),
  );
}

export const blockSlug = (name) =>
  String(name ?? '')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function ticketWorktree(mainRoot, { id, block = null, section = block }) {
  const ticket = id.toLowerCase();
  if (suffixKind(ticket)?.kind !== 'ticket') {
    throw new TargetError(`${id} is not a ticket id a worktree can be named by`);
  }
  const slug = blockSlug(section);
  const name = slug && slug !== 'walk' && !slug.startsWith('walk-') ? `${slug}-${ticket}` : ticket;
  const dir = targetDirFor(mainRoot, name);
  if (existsSync(dir) || listedWorktrees(mainRoot).includes(comparablePath(dir))) {
    throw new TargetError(
      `${dir} exists already -- nothing was created. Remove it when its worker is gone, or adopt the ticket there.`,
    );
  }
  return { name };
}

export const FETCH_RETRY_DELAYS_MS = [100, 200, 400, 800];
export const FETCH_REFUSED = 'git fetch --prune origin failed';
const REF_COLLISION = /cannot lock ref|reference already exists|\.lock\b|incorrect old value/i;
const LASTING_FAILURE = /permission denied|no space left|read-only file system|reference broken|exists; cannot create/i;
export const isRefLockFailure = (text) => REF_COLLISION.test(text) && !LASTING_FAILURE.test(text);
export const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const FETCH_PASSING_DELAYS_MS = [2000, 4000, 8000, 16000];
const PASSING_FAILURE =
  /could not read from remote repository|connection (?:was )?(?:reset|refused|timed out|closed)|closed by remote host|operation timed out|timed out after|could not resolve host|temporary failure in name resolution|name or service not known|network is unreachable|no route to host|failed to connect to|couldn't connect to server|the remote end hung up unexpectedly|early eof|unexpected disconnect|kex_exchange_identification|rpc failed|returned error: 5\d\d|gnutls_handshake|ssl_error_syscall|tls connection was non-properly terminated/i;
const LASTING_REMOTE =
  /denied|forbidden|(?<!domain name |host )not found|could not be found|does not exist|authentication failed|invalid username or password|could not read (?:username|password)|terminal prompts disabled|does not appear to be a git repository|no such remote|host key verification failed|returned error: 40[134]|no space left|read-only file system/i;
export const FETCH_SHORT = { passing: [] };
const messageLines = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^From /.test(line) && !/ -> /.test(line));
export const isPassingFailure = (text) => {
  const said = messageLines(text).join('\n');
  return PASSING_FAILURE.test(said) && !LASTING_REMOTE.test(said.replace(/'[^'\s]*'/g, "''"));
};
const passingReason = (text) => messageLines(text).find((line) => PASSING_FAILURE.test(line)) ?? '';
const sayStderr = (line) => process.stderr.write(`${line}\n`);

export function retryFetch(
  attempt,
  { delays = FETCH_RETRY_DELAYS_MS, passing = FETCH_PASSING_DELAYS_MS, pause = sleepMs, jitter = Math.random, say = sayStderr } = {},
) {
  let collided = 0;
  let passed = 0;
  for (let tries = 1; ; tries += 1) {
    const run = attempt();
    if (run.status === 0) return null;
    if (isRefLockFailure(run.stderr) && collided < delays.length) {
      pause(Math.round(delays[collided++] * (1 + jitter())));
    } else if (isPassingFailure(run.stderr) && passed < passing.length) {
      const ms = passing[passed++];
      say(
        `git fetch --prune origin failed (${passingReason(run.stderr)}) -- pause ${passed} of ${passing.length}, try ${tries + 1} in ${ms / 1000} s`,
      );
      pause(ms);
    } else {
      return { ...run, tries };
    }
  }
}

export function fetchCollided(text) {
  const all = String(text ?? '');
  const at = all.indexOf(FETCH_REFUSED);
  return at >= 0 && isRefLockFailure(all.slice(at));
}

export function fetchOrigin(root) {
  const failed = retryFetch(() => git(root, FETCH_ALL, { LC_ALL: 'C', LANGUAGE: '' }));
  return failed ? failed.stderr || `git fetch exited ${failed.status}` : null;
}

export function unmergedCommits(root, ref) {
  const base = baseRef(root);
  if (git(root, ['merge-base', '--is-ancestor', ref, base]).status === 0) return [];
  const cherry = git(root, ['cherry', '-v', base, ref]);
  if (cherry.status !== 0) return [`${ref} cannot be compared with ${base}: ${cherry.stderr}`];
  return cherry.stdout
    .split('\n')
    .filter((line) => line.startsWith('+'))
    .map((line) => line.slice(1).trim());
}

const unmergedLines = (commits) => commits.slice(0, 10).map((line) => `  ${line}`);

const GH_FIELDS = 'number,state,headRefOid,baseRefName,mergeCommit,mergedAt,url';
const GH_TIMEOUT_MS = 30_000;
const firstLine = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? '';

export function askGitHub(root, branch, { gh = 'gh' } = {}) {
  const run = spawnSync(
    gh,
    ['pr', 'list', '--head', branch, '--base', baseBranch(root), '--state', 'merged', '--limit', '30', '--json', GH_FIELDS],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: GH_TIMEOUT_MS,
      env: { ...cleanGitEnvironment(process.env), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
    },
  );
  if (run.error) {
    return {
      unavailable: run.error.code === 'ENOENT' ? 'gh is not installed' : `gh did not run: ${run.error.message}`,
    };
  }
  if (run.status !== 0) return { unavailable: `gh exited ${run.status}: ${firstLine(run.stderr) || 'no message'}` };
  try {
    const pulls = JSON.parse(run.stdout);
    if (Array.isArray(pulls)) return { pulls };
  } catch {}
  return { unavailable: 'gh answered with something other than a list of pull requests' };
}

const mergedTime = (pull) => Date.parse(pull.mergedAt ?? '') || 0;
const mergedPulls = (pulls) =>
  pulls.filter((pull) => pull.state === 'MERGED').sort((a, b) => mergedTime(b) - mergedTime(a));

export function deleteBranchIfExists(root, branch) {
  const result = { done: [], left: [] };
  if (!localBranchExists(root, branch)) return result;
  const deleted = git(root, ['branch', '-D', branch]);
  if (deleted.status === 0) result.done.push(`deleted the branch ${branch}`);
  else result.left.push(`the branch ${branch} could not be deleted (${deleted.stderr}): \`git branch -D ${branch}\``);
  return result;
}

export function reserveSlot({ mainRoot, dir, slot = null, held = () => false }) {
  const paths = gitPaths(dir);
  const skip = slot == null ? (candidate) => existsSync(targetDirFor(mainRoot, candidate)) : undefined;
  return allocateSlot(paths, { mainRoot, prefer: slot, exact: slot != null, skip, held });
}

export function slotOfWorktree(wtPaths) {
  const entry = wtPaths ? readSlot(wtPaths) : null;
  return entry ? entry.slot : null;
}

export function addressesOfWorktree(dir) {
  const slot = existsSync(dir) ? slotOfWorktree(gitPaths(dir)) : null;
  if (slot === null) return null;
  const ports = sandboxPorts(slot, { root: mainCheckoutRoot(dir) });
  return ports?.addresses ? { slot, running: typeof ports.running === 'boolean' ? ports.running : null, addresses: ports.addresses } : null;
}

export const describeAddresses = (addresses) =>
  Object.entries(addresses ?? {})
    .filter(([, address]) => address)
    .map(([name, address]) => `${name} ${address}`)
    .join(', ');

export function teardownWorktree({
  mainRoot,
  commonDir,
  dir,
  branch = null,
  slot = null,
  force = false,
  verifyMerged = true,
  leftover = false,
  uid = process.getuid?.(),
  env = process.env,
  gh = 'gh',
  log = () => {},
}) {
  const listed = worktreesOf(mainRoot).find((entry) => samePath(entry.path, dir)) ?? null;
  const present = listed !== null && existsSync(dir);
  const foreign = present || leftover ? foreignFolders(dir, { uid }) : [];
  if (foreign.length) return { refusal: foreignRefusal(dir, foreign, { known: present }) };
  const wtPaths = present ? gitPaths(dir) : null;
  const hasBranch = Boolean(branch) && localBranchExists(mainRoot, branch);

  if (!force) {
    if (present) {
      const dirty = git(dir, ['status', '--porcelain', '--untracked-files=all']).stdout.split('\n').filter(Boolean);
      if (dirty.length) {
        return {
          refusal: [
            `${dir} has uncommitted changes -- nothing was removed:`,
            ...dirty.slice(0, 10).map((line) => `  ${line}`),
            'Commit or drop them, or run it again with --force to discard them.',
          ].join('\n'),
        };
      }
    }
    if (verifyMerged) {
      const notes = [];
      const baseTo = baseRef(mainRoot);
      const baseName = baseBranch(mainRoot);
      const failed = fetchOrigin(mainRoot);
      if (failed) {
        notes.push(
          `git fetch --prune origin failed (${firstLine(failed)}) -- ${baseTo} is judged as this checkout last saw it.`,
        );
        log(notes[0]);
      }
      const pullBranch = branch ?? listed?.branch ?? null;
      let answer = null;
      const pullsOfBranch = () => {
        answer ??= askGitHub(mainRoot, pullBranch, { gh });
        return answer;
      };
      const lateBy = (pull, sha) => {
        const count = git(mainRoot, ['rev-list', '--count', `${pull.headRefOid}..${sha}`]);
        const late = count.status === 0 ? Number(count.stdout.trim()) : 0;
        return late > 0 ? `${late} commit${late === 1 ? '' : 's'} after it` : 'not at that commit';
      };
      const mergeVerdict = (pulls, sha) => {
        const lines = [];
        for (const pull of pulls.filter((candidate) => candidate.headRefOid === sha)) {
          if (pull.baseRefName !== baseName) {
            lines.push(`pull request #${pull.number} was merged into ${pull.baseRefName}, not ${baseName}.`);
            continue;
          }
          const merge = pull.mergeCommit?.oid ?? null;
          if (!merge) {
            lines.push(`GitHub names no merge commit for pull request #${pull.number}.`);
            continue;
          }
          const contained = git(mainRoot, ['merge-base', '--is-ancestor', merge, baseTo]);
          if (contained.status === 0) return { proof: pull };
          lines.push(
            contained.status === 1
              ? `pull request #${pull.number} was merged at ${merge.slice(0, 8)}, which ${baseTo} does not contain.`
              : `pull request #${pull.number} was merged at ${merge.slice(0, 8)}, a commit this checkout does not know${failed ? ' (the fetch failed)' : ''}, so ${baseTo} cannot be compared with it.`,
          );
        }
        return { lines };
      };
      const githubLines = (what, sha, reply) => {
        if (reply.unavailable) {
          return [
            `could not ask GitHub (${reply.unavailable}) -- judged by ancestry and git cherry alone, and neither sees a squash merge.`,
          ];
        }
        const merged = mergedPulls(reply.pulls);
        if (merged.length === 0) return [`GitHub knows no merged pull request of ${pullBranch} into ${baseName}.`];
        const verdict = mergeVerdict(merged, sha);
        if (verdict.lines?.length) return verdict.lines;
        const newest = merged[0];
        return [
          `pull request #${newest.number} of ${pullBranch} was merged at ${String(newest.headRefOid).slice(0, 8)}; ${what} is ${lateBy(newest, sha)}.`,
        ];
      };
      const judge = (what, ref) => {
        const commits = unmergedCommits(mainRoot, ref);
        if (commits.length === 0) return null;
        const resolved = git(mainRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
        const sha = resolved.status === 0 ? resolved.stdout.trim() : null;
        const reply = sha && pullBranch ? pullsOfBranch() : null;
        if (reply && !reply.unavailable) {
          const { proof } = mergeVerdict(mergedPulls(reply.pulls), sha);
          if (proof) {
            log(
              `pull request #${proof.number} (${proof.url}) is MERGED at ${sha.slice(0, 8)}, the head of ${what} -- counted as merged`,
            );
            return null;
          }
        }
        return {
          refusal: [
            `${what} is not merged into ${baseTo} -- commits it has that ${baseTo} lacks, nothing was removed:`,
            ...unmergedLines(commits),
            ...notes,
            ...(reply ? githubLines(what, sha, reply) : []),
            'Merge it, or run it again with --force to discard it.',
          ].join('\n'),
        };
      };
      const branchRefusal = hasBranch ? judge(branch, branch) : null;
      if (branchRefusal) return branchRefusal;
      if (listed?.head && !(hasBranch && listed.branch === branch)) {
        const headRefusal = judge(`the worktree ${dir} (${listed.head.slice(0, 8)})`, listed.head);
        if (headRefusal) return headRefusal;
      }
    }
  }

  const result = { done: [], left: [] };
  const did = (line) => {
    result.done.push(line);
    log(line);
  };
  const removeRest = (line) => {
    const rest = removeLeftover(mainRoot, dir, { commonDir, bare: true, uid });
    if (rest.removed) did(line);
    else result.left.push(rest.refusal ? `${dir} is left: ${rest.refusal}` : leftoverLine(dir, rest.failed));
  };

  let otherFolder = null;
  const baseTo = baseRef(mainRoot);
  const hasSandboxHere =
    slot !== null &&
    slot !== undefined &&
    (hasFlowConfig(mainRoot) || git(mainRoot, ['cat-file', '-e', `${baseTo}:${FLOW_CONFIG_FILE}`]).status === 0);
  if (slot !== null && slot !== undefined && !hasSandboxHere) {
    log(`no ${FLOW_CONFIG_FILE} in ${mainRoot} or ${baseTo}: no sandbox to take down for slot ${slot}`);
  }
  if (hasSandboxHere) {
    let down;
    try {
      down = downSandbox(slot, { root: mainRoot, env });
    } catch (error) {
      if (!(error instanceof TargetError)) throw error;
      down = { ok: false, status: null, line: error.message };
    }
    if (down.ok) {
      did(`took the sandbox of slot ${slot} down`);
    } else if (down.status === FOREIGN_EXIT) {
      otherFolder = `the sandbox of slot ${slot} belongs to another folder, not to ${dir}${down.line ? ` (${down.line})` : ''}`;
    } else if (force) {
      result.left.push(
        `the sandbox of slot ${slot} could not be taken down (${down.line || `exit ${down.status ?? 'without a status'}`}): \`down ${slot}\` (sandbox_down of ${FLOW_CONFIG_FILE}) in ${mainRoot}`,
      );
    } else {
      return {
        refusal: `the sandbox of slot ${slot} could not be taken down (${down.line || `exit ${down.status ?? 'without a status'}`}) -- the worktree and the branch are untouched.`,
      };
    }
  }
  if (otherFolder && !force) {
    return {
      refusal: `${otherFolder}: a second clone with the same directory name runs it, or this worktree was moved. Nothing was taken down; the worktree and the branch are untouched. \`--force\` removes the worktree and leaves that sandbox standing, and forgets its slot here.`,
    };
  }
  if (otherFolder) result.left.push(`${otherFolder}: left standing, and forgotten here`);

  if (listed) {
    if (present) {
      const link = linkTextOf(dir);
      const removed = git(mainRoot, ['worktree', 'remove', ...(force ? ['--force'] : []), dir]);
      if (removed.status !== 0) {
        const after = worktreeList(mainRoot);
        if (after === null || after.some((entry) => samePath(entry.path, dir))) {
          result.left.push(
            `the worktree ${dir} could not be removed (${removed.stderr}): \`git worktree remove --force ${dir}\``,
          );
          return result;
        }
        log(`git worktree remove failed (${firstLine(removed.stderr)}) and git forgot ${dir} anyway -- removing what is left of it`);
        restoreLink(dir, link);
        removeRest(`removed the worktree ${dir}, the rest of it after git's failed removal`);
      } else did(`removed the worktree ${dir}`);
    } else {
      git(mainRoot, ['worktree', 'prune']);
      did(`pruned the vanished worktree ${dir}`);
    }
  } else if (leftover && existsSync(dir)) {
    removeRest(`removed the folder ${dir}, which git no longer knew`);
  }

  try {
    const retired = retireInstance(commonDir, { gitDir: wtPaths?.gitDir ?? null, root: dir, forget: Boolean(otherFolder) });
    if (retired) did(`retired slot ${retired.slot} (${retired.project})`);
  } catch (error) {
    result.left.push(`the slot of ${dir} could not be retired (${error.message})`);
  }

  if (hasBranch) {
    const deleted = git(mainRoot, ['branch', '-D', branch]);
    if (deleted.status === 0) did(`deleted the branch ${branch}`);
    else result.left.push(`the branch ${branch} could not be deleted (${deleted.stderr}): \`git branch -D ${branch}\``);
  }
  return result;
}
