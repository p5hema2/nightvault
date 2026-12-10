// managed by the flow -- an update replaces this file
/**
 * The flow's half of the sandbox seam: it names worktrees, finds a checkout's git paths and hands out the port slot
 * each worktree's sandbox runs on. Slot 0 (`MAIN_SLOT`) is the main checkout's and is never registered; a worktree gets
 * the lowest free slot from 1 to `MAX_SLOT` (99) and keeps it while its entry stands. A library with no command line:
 * every refusal is a thrown `TargetError` with its reason, for the caller to report.
 *
 * The registry is `flow-local-instances.json` (`REGISTRY_FILE`) in the common git dir: one `{ slot, project, root,
 * gitDir }` per worktree, keyed by its git dir; an entry still being reserved carries a `token`. An entry whose git dir
 * is gone moves to `flow-local-instances.retired.json` (`RETIRED_FILE`) as `{ slot, root }` under its project, until a
 * new entry of that project clears it. Both files are read and written only through their schemas
 * (`flow-local-instances`, `flow-local-instances-retired`), and written only under the registry lock: a registry that
 * does not match refuses, naming the file and the field; a retired file that does not match is read as empty.
 *
 * Names
 * - `projectOf(mainRoot)`: the main checkout's folder name through `slugOf` (lower case, every run of other characters
 *   one `-`, at most 24 characters, else `repo`). `worktreeName(mainRoot, name)`, `projectNameFor(name, mainRoot)`:
 *   `<project>-<name>`.
 * - `suffixKind(name)`: `ticket` (`<prefix>-<n>`, the prefix from `prefix:` of `.claude-flow/config.tickets.yaml`, else
 *   `Task`, in lower case), `section-ticket` (`<block slug>-<prefix>-<n>`, the slug as `BLOCK_SLUG`, never `walk-…`)
 *   or `number` (its slot when at most 99); null for anything else.
 * - `worktreeSuffix(root, mainRoot)`: what follows `<project>-` in the name of a folder beside the main checkout whose
 *   `.git` is a link file, when it has a kind; else null. `namedSuffix` keeps ticket names only, `preferredSlot` a
 *   number's slot only; `ticketOfSuffix(suffix)` gives the ticket in a suffix.
 *
 * Git
 * - `gitPaths(dir, env)`: `{ root, gitDir, commonDir }`, absolute and canonical; null outside a repository.
 *   `mainCheckoutRoot(dir, env)`: the first entry of `git worktree list`. Both run git without the caller's
 *   `GIT_DIR`-style variables (`cleanGitEnvironment`). `isLinkedWorktree(paths)`: the git dir is not the common one.
 * - `canonical(path)`: the real path, else the resolved one. `comparablePath(path)`: forward slashes, `C:/` as
 *   `/mnt/c/`, lower case under `/mnt/`, no trailing slash.
 *
 * Slots
 * - `allocateSlot(paths, options)`: the worktree's entry with `created: false` when it has one; else it reserves a slot
 *   under the lock, runs `held` and `verify` outside it and writes the entry with `created: true`. The project is
 *   `<project>-<ticket name>` for a ticket's worktree, else `<project>-<slot>`. Options: `mainRoot` (default
 *   `paths.root`); `prefer`, the slot tried first, with `exact` the only one (taken or refused throws); `skip(slot)`,
 *   true passes a slot over; `held(slot, name)`, true releases the reservation and tries the next slot;
 *   `verify(entry)`, which throws to release it and give up.
 * - `moveSlot(paths, options)`: the same for a worktree that holds a slot: it takes a new one, returned with `from`.
 * - `nextFreeSlot(registry, skip)`, `peekFreeSlot(commonDir, skip)`: the lowest free slot, reserving nothing.
 * - `readSlot(paths)`: the worktree's entry, or null. `registeredInstances(commonDir)`: every entry.
 * - `retireInstance(commonDir, { gitDir, root, forget })`: removes the entries of that git dir or root and records them
 *   as retired, or with `forget` drops their record; it returns the first removed, or null.
 * - `removedInstances(commonDir)`: the retired records and the entries whose git dir is gone, by project.
 *
 * Locks
 * - `withFileLock(file, work, options)`: runs `work` holding `<file>.lock`, a directory with an `owner` token, removed
 *   after unless another process took it over. It retries every 25 ms and throws after `timeoutMs` (`LOCK_TIMEOUT_MS`,
 *   10 s); a lock older than `staleMs` (30 s) is taken over, after `beforeTakeOver(lock)`. `withRegistryLock(commonDir,
 *   work, options)`: the same on the registry.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';

import { FILES, NEW_FILES } from './names.mjs';
import { readTyped, readTypedOr, writeTyped } from './typed.mjs';

export const MAX_SLOT = 99;
export const MAIN_SLOT = 0;
export const REGISTRY_FILE = FILES.registry;
export const RETIRED_FILE = NEW_FILES.retiredInstances;

export const LOCK_TIMEOUT_MS = 10_000;
const LOCK_STALE_MS = 30_000;
const LOCK_OWNER_FILE = 'owner';
const GIT_VARIABLES = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|PREFIX|NAMESPACE|CEILING_DIRECTORIES)$/;

export class TargetError extends Error {}


export function comparablePath(path) {
  let value = path.replace(/\\/g, '/');
  const drive = /^([A-Za-z]):\//.exec(value);
  if (drive) value = `/mnt/${drive[1].toLowerCase()}/${value.slice(3)}`;
  value = value.replace(/\/+/g, '/').replace(/\/$/, '');
  return value.startsWith('/mnt/') ? value.toLowerCase() : value;
}

export const slugOf = (text, fallback) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '') || fallback;

export const projectOf = (mainRoot) => slugOf(basename(mainRoot), 'repo');

export const worktreeName = (mainRoot, name) => `${projectOf(mainRoot)}-${name}`;

export const projectNameFor = (name, mainRoot) => worktreeName(mainRoot, name);

// The ticket in a worktree's name: the prefix in lower case and the number. The prefix is read, not imported, from the
// project's config.tickets.yaml in .claude-flow/, which holds the scripts, its line `prefix: <prefix>` in every form
// the flow's YAML reader takes, so that this file also works copied with only the modules it imports: it takes Task when that file is missing or
// unreadable, or names no prefix in shape.
let ticketShape = null;
const ticket = () => {
  if (ticketShape !== null) return ticketShape;
  let prefix = 'Task';
  try {
    const text = readFileSync(new URL('../../../.claude-flow/config.tickets.yaml', import.meta.url), 'utf8');
    const named = /^\uFEFF?[ \t]*prefix[ \t]*:[ \t]+(['"]?)([A-Z][A-Za-z]+)\1(?:[ \t]+#.*)?[ \t]*\r?$/m.exec(text)?.[2];
    if (named) prefix = named;
  } catch {}
  ticketShape = `${prefix.toLowerCase()}-[1-9][0-9]*`;
  return ticketShape;
};

export const BLOCK_SLUG = '(?!walk-)[a-z0-9]+(?:-[a-z0-9]+)*';

export const ticketOfSuffix = (suffix) => new RegExp(`^(?:${BLOCK_SLUG}-)?(${ticket()})$`).exec(String(suffix))?.[1] ?? null;

export function suffixKind(name) {
  const text = String(name);
  if (new RegExp(`^${ticket()}$`).test(text)) return { kind: 'ticket', slot: null };
  const worked = new RegExp(`^${BLOCK_SLUG}-${ticket()}$`).exec(text);
  if (worked) return { kind: 'section-ticket', slot: null };
  if (/^[1-9][0-9]*$/.test(text)) {
    const n = Number(text);
    return { kind: 'number', slot: n <= MAX_SLOT ? n : null };
  }
  return null;
}

const hasGitLink = (root) => {
  try {
    return statSync(join(root, '.git')).isFile() && readFileSync(join(root, '.git'), 'utf8').startsWith('gitdir:');
  } catch {
    return false;
  }
};

export function worktreeSuffix(root, mainRoot) {
  const prefix = `${projectOf(mainRoot)}-`;
  const name = basename(root);
  if (!name.startsWith(prefix)) return null;
  if (comparablePath(canonical(dirname(root))) !== comparablePath(canonical(dirname(mainRoot)))) return null;
  if (!hasGitLink(root)) return null;
  const suffix = name.slice(prefix.length);
  return suffixKind(suffix) === null ? null : suffix;
}

const NAMED_KINDS = ['ticket', 'section-ticket'];

export function namedSuffix(root, mainRoot) {
  const suffix = worktreeSuffix(root, mainRoot);
  return suffix !== null && NAMED_KINDS.includes(suffixKind(suffix)?.kind) ? suffix : null;
}

export function preferredSlot(root, mainRoot) {
  const suffix = worktreeSuffix(root, mainRoot);
  return suffix === null ? null : (suffixKind(suffix)?.slot ?? null);
}

const keyOf = (path) => {
  const slashed = path.replace(/\\/g, '/');
  return process.platform === 'win32' ? slashed.toLowerCase() : slashed;
};

export const canonical = (path) => {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
};

export const cleanGitEnvironment = (env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !GIT_VARIABLES.test(name)));

export function gitPaths(dir, env = process.env) {
  const run = spawnSync(
    'git',
    ['-C', dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
    { encoding: 'utf8', env: cleanGitEnvironment(env) },
  );
  if (run.error) throw new TargetError(`git cannot be run: ${run.error.message}`);
  if (run.status !== 0) {
    if (/not a git repository/i.test(run.stderr)) return null;
    throw new TargetError(`git rev-parse failed in ${dir}: ${run.stderr.trim()}`);
  }
  const [root, gitDir, commonDir] = run.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => canonical(line));
  return { root, gitDir, commonDir };
}

export const isLinkedWorktree = (paths) => keyOf(paths.gitDir) !== keyOf(paths.commonDir);

export function mainCheckoutRoot(dir, env = process.env) {
  const run = spawnSync('git', ['-C', dir, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8',
    env: cleanGitEnvironment(env),
  });
  const first = run.status === 0 ? /^worktree (.+)$/m.exec(run.stdout) : null;
  if (!first) throw new TargetError(`the main checkout of ${dir} cannot be found: ${run.stderr.trim()}`);
  return canonical(first[1].trim());
}

const registryPath = (commonDir) => join(commonDir, REGISTRY_FILE);

function readRegistry(commonDir) {
  try {
    return readTyped(registryPath(commonDir), 'flow-local-instances');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new TargetError(`${registryPath(commonDir)} cannot be read: ${error.message}`);
  }
}

const writeRegistry = (commonDir, registry) => writeTyped(registryPath(commonDir), 'flow-local-instances', registry);

const sleep = (milliseconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);

export const withRegistryLock = (commonDir, work, options = {}) => withFileLock(registryPath(commonDir), work, options);

export function withFileLock(file, work, options = {}) {
  return lockOne(file, work, options);
}

function lockOne(file, work, options = {}) {
  const { timeoutMs = LOCK_TIMEOUT_MS, staleMs = LOCK_STALE_MS, beforeTakeOver = () => {} } = options;
  const lock = `${file}.lock`;
  const token = `${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}`;
  let tokenWritten = false;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      try {
        writeFileSync(join(lock, LOCK_OWNER_FILE), token);
        tokenWritten = true;
      } catch {}
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let age;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        continue;
      }
      if (age > staleMs) {
        beforeTakeOver(lock);
        const taken = `${lock}.stale.${process.pid}.${Date.now()}`;
        try {
          renameSync(lock, taken);
        } catch {
          continue;
        }
        if (Date.now() - statSync(taken).mtimeMs > staleMs) {
          rmSync(taken, { recursive: true, force: true });
        } else {
          try {
            renameSync(taken, lock);
          } catch {
            rmSync(taken, { recursive: true, force: true });
          }
        }
        continue;
      }
      if (Date.now() - started > timeoutMs) {
        throw new TargetError(`${lock} is held by another process; remove it when none runs`);
      }
      sleep(25);
    }
  }
  try {
    return work();
  } finally {
    if (!tokenWritten || lockOwner(lock) === token) rmSync(lock, { recursive: true, force: true });
  }
}

function lockOwner(lock) {
  try {
    return readFileSync(join(lock, LOCK_OWNER_FILE), 'utf8');
  } catch {
    return null;
  }
}

export function nextFreeSlot(registry, skip = () => false) {
  const taken = new Set(Object.values(registry).map((entry) => entry.slot));
  for (let slot = 1; slot <= MAX_SLOT; slot += 1) {
    if (!taken.has(slot) && !skip(slot)) return slot;
  }
  throw new TargetError(
    `all ${MAX_SLOT} sandbox slots are taken, or the project's check refuses the rest on this host; remove a worktree or stop what holds the ports`,
  );
}

const retiredPath = (commonDir) => join(commonDir, RETIRED_FILE);

const writeRetired = (commonDir, retired) => writeTyped(retiredPath(commonDir), 'flow-local-instances-retired', retired);

const readRetired = (commonDir) => readTypedOr(retiredPath(commonDir), 'flow-local-instances-retired', {});

export function removedInstances(commonDir) {
  const removed = { ...readRetired(commonDir) };
  for (const entry of Object.values(readRegistry(commonDir))) {
    if (!existsSync(entry.gitDir)) removed[entry.project] = { slot: entry.slot, root: entry.root };
  }
  return removed;
}

export function peekFreeSlot(commonDir, skip = () => false) {
  const registry = readRegistry(commonDir);
  for (const [key, entry] of Object.entries(registry)) if (!existsSync(entry.gitDir)) delete registry[key];
  return nextFreeSlot(registry, skip);
}

export function allocateSlot(
  paths,
  {
    mainRoot = paths.root,
    prefer = null,
    exact = false,
    skip = () => false,
    verify = () => {},
    held = () => false,
    move = false,
  } = {},
) {
  const refused = new Set();
  const suffix = namedSuffix(paths.root, mainRoot);
  const nameOf = (candidate) => (suffix !== null ? suffix : candidate);
  const key = keyOf(paths.gitDir);
  const reservationKey = move ? `${key}#move` : key;
  const token = randomBytes(8).toString('hex');
  const prepare = () => {
    const registry = readRegistry(paths.commonDir);
    const retired = readRetired(paths.commonDir);
    for (const [name, entry] of Object.entries(registry)) {
      if (existsSync(entry.gitDir)) continue;
      retired[entry.project] = { slot: entry.slot, root: entry.root };
      delete registry[name];
    }
    return { registry, retired };
  };
  const save = (registry, retired) => {
    writeRegistry(paths.commonDir, registry);
    writeRetired(paths.commonDir, retired);
  };
  const finished = (entry) => (entry && !entry.token ? entry : null);
  for (;;) {
    const reserved = withRegistryLock(paths.commonDir, () => {
      const { registry, retired } = prepare();
      const own = registry[key];
      if (move && !finished(own)) throw new TargetError(`${paths.root} has no slot to move from`);
      if (!move && finished(own)) {
        save(registry, retired);
        return { done: { ...own, created: false } };
      }
      let existing = registry[reservationKey];
      if (existing && refused.has(existing.slot)) {
        delete registry[reservationKey];
        existing = undefined;
      }
      let candidate;
      if (existing) {
        candidate = existing.slot;
      } else {
        const taken = new Set(Object.values(registry).map((entry) => entry.slot));
        const free = (slot) => slot >= 1 && slot <= MAX_SLOT && !taken.has(slot) && !skip(slot) && !refused.has(slot);
        if (exact && prefer) {
          if (!free(prefer)) {
            throw new TargetError(`slot ${prefer} is taken or refused, nothing was reserved: start again`);
          }
          candidate = prefer;
        } else {
          candidate = prefer && free(prefer) ? prefer : nextFreeSlot(registry, (slot) => !free(slot));
        }
      }
      const entry = {
        slot: candidate,
        project: existing?.project ?? projectNameFor(nameOf(candidate), mainRoot),
        root: paths.root,
        gitDir: paths.gitDir,
        token,
      };
      registry[reservationKey] = entry;
      save(registry, retired);
      return { entry, from: own?.slot };
    });
    if (reserved.done) return reserved.done;
    const { entry, from } = reserved;
    const release = () =>
      withRegistryLock(paths.commonDir, () => {
        const registry = readRegistry(paths.commonDir);
        if (registry[reservationKey]?.token !== token) return;
        delete registry[reservationKey];
        writeRegistry(paths.commonDir, registry);
      });
    let refusedHere;
    try {
      refusedHere = held(entry.slot, nameOf(entry.slot));
      if (!refusedHere) verify(entry);
    } catch (error) {
      try {
        release();
      } catch {}
      throw error;
    }
    if (refusedHere) {
      release();
      refused.add(entry.slot);
      continue;
    }
    const final = withRegistryLock(paths.commonDir, () => {
      const { registry, retired } = prepare();
      if (registry[reservationKey]?.token !== token) return null;
      const { token: _token, ...entryOnly } = registry[reservationKey];
      delete registry[reservationKey];
      registry[key] = entryOnly;
      delete retired[entryOnly.project];
      save(registry, retired);
      return { ...entryOnly, created: true, ...(move ? { from } : {}) };
    });
    if (final) return final;
    if (!existsSync(paths.gitDir)) throw new TargetError(`${paths.root} was removed while its slot was reserved: nothing is reserved`);
    const current = withRegistryLock(paths.commonDir, () => finished(readRegistry(paths.commonDir)[key]));
    if (current && (!move || current.slot !== from)) return { ...current, created: false };
  }
}

export const moveSlot = (paths, options = {}) => allocateSlot(paths, { ...options, move: true });

export function retireInstance(commonDir, { gitDir, root, forget = false }) {
  return withRegistryLock(commonDir, () => {
    const registry = readRegistry(commonDir);
    const retired = readRetired(commonDir);
    const wanted = (entry) =>
      (gitDir && keyOf(entry.gitDir) === keyOf(gitDir)) ||
      (root && comparablePath(entry.root) === comparablePath(root));
    const gone = [];
    for (const [key, entry] of Object.entries(registry)) {
      if (!wanted(entry)) continue;
      if (forget) delete retired[entry.project];
      else retired[entry.project] = { slot: entry.slot, root: entry.root };
      delete registry[key];
      gone.push(entry);
    }
    if (gone.length === 0) return null;
    writeRegistry(commonDir, registry);
    writeRetired(commonDir, retired);
    return gone[0];
  });
}

export const registeredInstances = (commonDir) => Object.values(readRegistry(commonDir));

export const readSlot = (paths) => readRegistry(paths.commonDir)[keyOf(paths.gitDir)] ?? null;
