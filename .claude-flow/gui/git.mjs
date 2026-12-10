// managed by the flow -- an update replaces this file
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { PROCESSES, runGit } from './places.mjs';

const MAX_BUFFER = 256 * 1024 * 1024;
const LOCKLESS = '--no-optional-locks';
const BATCH_SSH = 'ssh -o BatchMode=yes';

function sshConfigured(cwd) {
  if (process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) return true;
  try {
    return Boolean(execFileSync('git', [LOCKLESS, 'config', '--get', 'core.sshCommand'], { cwd, encoding: 'utf8' }).trim());
  } catch {
    return false;
  }
}

let quietSsh = null;

export const gitEnv = (cwd) => ({
  ...process.env,
  ...(quietSsh ??= sshConfigured(cwd) ? {} : { GIT_SSH_COMMAND: BATCH_SSH }),
  GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
  LANGUAGE: '',
});

export function git(cwd, args, { input, timeout = 60_000, buffer = false } = {}) {
  return new Promise((done, failed) => {
    const child = execFile(
      'git',
      [LOCKLESS, ...args],
      { cwd, env: gitEnv(cwd), maxBuffer: MAX_BUFFER, timeout, encoding: buffer ? 'buffer' : 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return done(stdout);
        error.stderr = String(stderr ?? '');
        failed(error);
      },
    );
    if (input === undefined) return;
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export const gitSync = (root, args, options) => runGit(root, [LOCKLESS, ...args], { ...options, env: gitEnv(root) });

export function gitDirOf(path) {
  const dotGit = join(path, '.git');
  if (statSync(dotGit).isDirectory()) return dotGit;
  const pointer = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
  if (!pointer) throw new Error(`${dotGit} names no git dir`);
  return resolve(path, pointer);
}

function realOr(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function gitProcessesIn(worktree, { procRoot = PROCESSES } = {}) {
  if (!existsSync(procRoot)) return null;
  const root = realOr(worktree);
  let pids;
  try {
    pids = readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
  const found = [];
  for (const pid of pids) {
    try {
      if (readFileSync(join(procRoot, pid, 'comm'), 'utf8').trim() !== 'git') continue;
      const cwd = realOr(readlinkSync(join(procRoot, pid, 'cwd')));
      if (cwd !== root && !cwd.startsWith(`${root}${sep}`)) continue;
      const args = readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').filter(Boolean).join(' ');
      found.push({ pid: Number(pid), args: args || 'git' });
    } catch {}
  }
  return found;
}

export function processesUnder(roots, { procRoot = PROCESSES, self = process.pid } = {}) {
  if (!existsSync(procRoot)) return null;
  const keys = roots.map((root) => [root, realOr(root)]).sort((a, b) => b[1].length - a[1].length);
  const found = new Map(roots.map((root) => [root, []]));
  let pids;
  try {
    pids = readdirSync(procRoot).filter((name) => /^\d+$/.test(name) && Number(name) !== self);
  } catch {
    return null;
  }
  for (const pid of pids) {
    let cwd;
    try {
      cwd = readlinkSync(join(procRoot, pid, 'cwd'));
    } catch {
      continue;
    }
    const hit = keys.find(([, key]) => cwd === key || cwd.startsWith(`${key}${sep}`));
    if (!hit) continue;
    let comm = '?';
    try {
      comm = readFileSync(join(procRoot, pid, 'comm'), 'utf8').trim() || '?';
    } catch {}
    found.get(hit[0]).push({ pid: Number(pid), comm });
  }
  return found;
}
