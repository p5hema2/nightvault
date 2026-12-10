// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

import { FALLBACK_BASE, MARKER_BASE_BEFORE, REMOTE, isBranchName } from './base-name.mjs';
import { FLOW_CONFIG_FILE, configFileOf, readFlowConfig } from './flow-config.mjs';
import { FILES, stateFileIn } from './names.mjs';
import { TargetError, cleanGitEnvironment, mainCheckoutRoot } from './slots.mjs';
import { readTypedOr } from './typed.mjs';

export { FALLBACK_BASE, MARKER_BASE_BEFORE, REMOTE, isBranchName };

function git(dir, args, env) {
  const run = spawnSync('git', ['--no-optional-locks', '-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...cleanGitEnvironment(env), GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return run.error || run.status !== 0 ? null : run.stdout.trim();
}

const checkouts = new Map();

function checkoutOf(root, env) {
  const known = checkouts.get(root);
  if (known) return known;
  try {
    const checkout = mainCheckoutRoot(root, env);
    checkouts.set(root, checkout);
    return checkout;
  } catch {
    return root;
  }
}

function originHead(root, env) {
  const prefix = `refs/remotes/${REMOTE}/`;
  const ref = git(root, ['symbolic-ref', '-q', `${prefix}HEAD`], env);
  const name = ref?.startsWith(prefix) ? ref.slice(prefix.length) : null;
  return isBranchName(name) ? name : null;
}

const configuredBase = (checkout) => readFlowConfig(checkout)?.base_branch;

const cache = new Map();
const HEAD_READ_MS = 10e3;

function stampOf(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

export function resolveBase(root = process.cwd(), { env = process.env } = {}) {
  const checkout = checkoutOf(root, env);
  const config = configFileOf(checkout);
  const stamp = stampOf(config);
  const now = Date.now();
  const cached = cache.get(checkout);
  if (cached && cached.stamp === stamp && (cached.base.source === FLOW_CONFIG_FILE || now - cached.at < HEAD_READ_MS)) return cached.base;
  const set = stamp === null ? undefined : configuredBase(checkout);
  const fromHead = set ? null : originHead(checkout, env);
  const name = set ?? fromHead ?? FALLBACK_BASE;
  const source = set ? FLOW_CONFIG_FILE : fromHead ? `${REMOTE}/HEAD` : 'fallback';
  const base = Object.freeze({ name, ref: `${REMOTE}/${name}`, source, checkout });
  if (source !== 'fallback') cache.set(checkout, { stamp, at: now, base });
  return base;
}

export function baseSentence(base) {
  if (base.source !== 'fallback') return `${base.name} (from ${base.source})`;
  return `${base.name} (falls back to ${FALLBACK_BASE}: ${FLOW_CONFIG_FILE} sets no base_branch and ${REMOTE} names no HEAD -- set base_branch in ${FLOW_CONFIG_FILE} if ${FALLBACK_BASE} is not it)`;
}

export const baseBranch = (root, options) => resolveBase(root, options).name;
export const baseRef = (root, options) => resolveBase(root, options).ref;

const ORIGIN_TIMEOUT_MS = 20e3;

// Whether origin answers for the base branch now: a lane that cannot reach GitHub waits and tries again.
export function originAnswers(root) {
  const run = spawnSync('git', ['-C', root, 'ls-remote', REMOTE, `refs/heads/${baseBranch(root)}`], {
    encoding: 'utf8',
    env: { ...cleanGitEnvironment(process.env), GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: ORIGIN_TIMEOUT_MS,
  });
  return !run.error && run.status === 0;
}

export const markerBase = (marker) => (typeof marker?.base === 'string' && marker.base ? marker.base : MARKER_BASE_BEFORE);

function ticketMarkers(checkout, env) {
  const listed = git(checkout, ['worktree', 'list', '--porcelain'], env);
  if (!listed) return [];
  const out = [];
  for (const block of listed.split(/\r?\n\r?\n/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
    if (!path) continue;
    const gitDir = git(path, ['rev-parse', '--absolute-git-dir'], env);
    if (!gitDir) continue;
    const marker = readTypedOr(stateFileIn(gitDir, FILES.worktree), 'flow-worktree');
    if (marker?.ticket) out.push({ path, marker });
  }
  return out;
}

export function baseDrift(root = process.cwd(), { env = process.env, markers = null, base = resolveBase(root, { env }) } = {}) {
  const found = markers ?? ticketMarkers(base.checkout, env);
  return found
    .map(({ path, marker }) => ({ ticket: marker.ticket, base: markerBase(marker), path }))
    .filter((one) => one.base !== base.name);
}

export function baseDriftLine(base, drift) {
  if (!drift.length) return null;
  const by = new Map();
  for (const one of drift) by.set(one.base, [...(by.get(one.base) ?? []), one.ticket]);
  const started = [...by].map(([name, tickets]) => `${tickets.join(', ')} from ${name}`).join('; ');
  const back = by.size === 1 ? `set base_branch back to ${[...by.keys()][0]}` : 'set base_branch back to the branch they started from';
  return (
    `the base branch is ${base.name} (${base.source}), but tickets in work started from another: ${started}. ` +
    `A base branch changes only once they have landed -- ${back} in ${FLOW_CONFIG_FILE} until then (setup/05-config.md#base-branch).`
  );
}

export function assertBase(root = process.cwd(), options = {}) {
  const base = resolveBase(root, options);
  const line = baseDriftLine(base, baseDrift(root, { ...options, base }));
  if (line) throw new TargetError(line);
  return base;
}
