#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * The flow's entry point for git hooks: the marked line of every hook file runs it, and `check` says whether those
 * lines are in place. It also exports the flow's session hooks (FLOW_SESSION_HOOKS) and their checks, which the init
 * and worker.mjs use: sessionHookRegistered, sessionHookGaps, sessionHookProblems and flowRefusal, the start's refusal.
 *
 * flow-hook.mjs check [--root <dir>]
 *   Checks the checkout at --root (default: git's top level of the cwd, else the cwd). It names a checkout without
 *   .claude-flow/scripts/gate/flow-hook.mjs; each hook file of the project's hooks folder, for the flow's four events
 *   and every name of `git_hooks`, that is missing or whose marked line is missing or not first; .claude-flow/hooks/
 *   while git runs another folder; and each event whose file git runs (`git rev-parse --git-path hooks`) is missing or
 *   not executable. Exit 1 when it names any, else 0.
 *
 * flow-hook.mjs <git hook> [args]
 *   Takes any hook name git knows (GIT_HOOK_NAMES), works in the cwd, and reads stdin for the hooks git feeds it
 *   (STDIN_GIT_HOOKS). It runs the flow's steps of that event (pre-commit, prepare-commit-msg, post-commit, pre-push;
 *   none for any other), then, when they passed, the project's `git_hooks.<event>` command with the same arguments,
 *   the same stdin and FLOW_GIT_HOOK=<event>. The exit is the first non-zero one, else 0. The flow's part of
 *   prepare-commit-msg and post-commit never fails.
 *   pre-commit: the agent runs (the Agent Breakdown), touched, then the ticket check (check-tickets.mjs) and the check
 *   of the staged typed files against their schemas (check-typed.mjs --staged), both run, either red refuses;
 *   prepare-commit-msg: IDs; post-commit: runs
 *   kept.
 *   pre-push, in this order: an empty stdin passes; a push that deletes the base branch on any remote, or moves it on
 *   origin, is refused; deletions only pass; a push whose every tip changes, against origin's base branch, files in the
 *   tickets folder and nothing else is checked by the ticket check (check-tickets.mjs) on each tip's tickets and passes
 *   when it is green, else is refused; a push whose every tip is proven by a green gate (gate-proof.mjs check) passes;
 *   any other is refused, naming the gate. The project's `git_hooks.pre-push` is the gate's command, never run by this hook.
 *   Origin is the remote named `origin`, or a URL git hands the hook that equals one of
 *   `git remote get-url --all origin` or its `--push` form (so pushurl and pushInsteadOf count), ignoring a trailing
 *   `/` and `.git`. Another spelling of the same repository (`git@host:path` against `https://host/path`) is not
 *   recognised.
 *
 * Every `--` argument is dropped. Exit 2 on any other call. An error exits 1, or 0 for prepare-commit-msg and
 * post-commit.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FLOW_GIT_HOOKS, INIT_FIX, assertFlowHooks, hookFileChange, hookFileProblem, hookNamesOf, hookProblems, markedLine, withMarkedLine } from '../lib/flow-hooks.mjs';
import { FLOW_CONFIG_FILE, GIT_HOOK_NAMES, STDIN_GIT_HOOKS, commandEnv, hasFlowConfig, isSet, readFlowConfig, shellArgv } from '../lib/flow-config.mjs';
import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { SCRIPTS_FOLDER, TICKETS_PATH } from '../lib/flow-folder.mjs';
import { FLOW_ROOT, flowCommand } from '../lib/roots.mjs';

export { FLOW_GIT_HOOKS, assertFlowHooks, hookFileChange, hookFileProblem, hookProblems, markedLine, withMarkedLine };

export const FLOW_SESSION_HOOKS = Object.freeze([
  { event: 'SessionStart', script: `${SCRIPTS_FOLDER}/lanes/account-mark.mjs` },
  { event: 'PreToolUse', matcher: 'AskUserQuestion', script: `${SCRIPTS_FOLDER}/lanes/no-ask.mjs` },
  { event: 'PreToolUse', matcher: 'Bash', script: `${SCRIPTS_FOLDER}/lanes/no-glob-rm.mjs` },
]);

const SCRIPTS = join(FLOW_ROOT, SCRIPTS_FOLDER);
const MAX_BUFFER = 64 * 1024 * 1024;
const TEMPORARY_SUFFIX = '.flow-hook';
const ALL_ZEROS = /^0+$/;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// An entry with no matcher, an empty one or `*` runs for every tool, so it holds a hook of any matcher.
const matchesEvery = (entry) => entry?.matcher === undefined || entry.matcher === '' || entry.matcher === '*';

/** Whether a settings object registers the session hook: an entry of its event, of its matcher where it has one, whose command runs its script. */
export function sessionHookRegistered(settings, { event, matcher, script }) {
  const entries = Array.isArray(settings?.hooks?.[event]) ? settings.hooks[event] : [];
  return entries.some((entry) => {
    if (matcher !== undefined && !matchesEvery(entry) && !String(entry?.matcher ?? '').split('|').includes(matcher)) return false;
    return (Array.isArray(entry?.hooks) ? entry.hooks : []).some((hook) => typeof hook?.command === 'string' && hook.command.includes(script));
  });
}

/** The command a session hook is registered with: its script in the project's own copy, wherever the session starts. */
export const sessionHookCommand = ({ script }) => `node "$CLAUDE_PROJECT_DIR"/${script}`;

export function flowRefusal(root, { home } = {}) {
  const problems = [...hookProblems(root), ...sessionHookProblems(root, { home })];
  if (!problems.length) return null;
  return `the flow's hooks are not in place in ${root}, so no worker starts: ${problems.join('; ')}. Fix: what each line says; a missing git hook file or line: ${INIT_FIX}; the session hooks go under "hooks" in .claude/settings.json. Nothing was changed.`;
}

/** What keeps the flow's session hooks from running in `root`: the settings files that set disableAllHooks (`off`), and the hooks no settings file of the project registers (`missing`). */
export function sessionHookGaps(root, { home = homedir() } = {}) {
  const files = [join(root, '.claude', 'settings.json'), join(root, '.claude', 'settings.local.json')];
  const settings = files.map(readJson);
  const off = [...files, join(home, '.claude', 'settings.json')].filter((path) => readJson(path)?.disableAllHooks === true);
  const missing = FLOW_SESSION_HOOKS.filter((hook) => !settings.some((one) => sessionHookRegistered(one, hook)));
  return { off, missing };
}

export const offWords = (path) => `${path}: disableAllHooks is true, so no Claude Code hook runs`;
export const missingWords = (hook) => `.claude/settings.json: the session hook ${hook.script} is not registered under ${hook.matcher === undefined ? hook.event : `${hook.event} (matcher ${hook.matcher})`}`;

export function sessionHookProblems(root, options = {}) {
  const { off, missing } = sessionHookGaps(root, options);
  return [...off.map(offWords), ...missing.map(missingWords)];
}

const say = (line) => process.stdout.write(`${line}\n`);

function git(args, { cwd, input, env } = {}) {
  const run = spawnSync('git', args, { cwd, input, env, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: ['pipe', 'pipe', 'pipe'] });
  return { ok: !run.error && run.status === 0, stdout: run.stdout ?? '' };
}

function node(script, args = [], { cwd, input, quiet = false, errors = 'ignore' } = {}) {
  const run = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: [input === undefined ? 'ignore' : 'pipe', quiet ? 'pipe' : 'inherit', quiet ? errors : 'inherit'],
  });
  return { status: run.error ? 1 : (run.status ?? 1), stdout: run.stdout ?? '' };
}

function preCommit(root) {
  delete process.env.GIT_DIR;
  if (node('tickets/record-agent-tokens.mjs', [], { cwd: root }).status !== 0) say('[agent-tokens] not recorded');
  if (node('tickets/touch-tickets.mjs', [], { cwd: root }).status !== 0) say('[touch-tickets] not touched');
  const tickets = node('tickets/check-tickets.mjs', [], { cwd: root }).status;
  const typed = node('gate/check-typed.mjs', ['--staged'], { cwd: root }).status;
  return tickets || typed;
}

function prepareCommitMessage(root, [file, source]) {
  try {
    if (!file || ['message', 'merge', 'squash', 'commit'].includes(source)) return 0;
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      text = '';
    }
    if (/\S/.test(text.split('\n')[0])) return 0;
    const run = node('tickets/ticket-from-branch.mjs', [], { cwd: root, quiet: true });
    const suffix = run.status === 0 ? run.stdout.replace(/\n+$/, '') : '';
    if (!suffix) return 0;
    const temporary = `${file}${TEMPORARY_SUFFIX}`;
    writeFileSync(temporary, `${suffix}\n${text}`);
    renameSync(temporary, file);
  } catch {
  }
  return 0;
}

function postCommit(root) {
  node('tickets/record-agent-tokens.mjs', ['--post-commit'], { cwd: root });
  return 0;
}

const parseRefs = (text) =>
  text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[0] !== '')
    .map(([localRef, localOid = '', remoteRef = '', remoteOid = '']) => ({ localRef, localOid, remoteRef, remoteOid }));

const normalUrl = (url) => String(url).trim().replace(/\/+$/, '').replace(/\.git$/, '').replace(/\/+$/, '');

function pushesToOrigin(root, remote, url) {
  if (remote === 'origin') return true;
  if (!url) return false;
  const urls = ['get-url', 'get-url --push'].flatMap((verb) => {
    const run = git(['remote', ...verb.split(' '), '--all', 'origin'], { cwd: root });
    return run.ok ? run.stdout.split('\n').filter(Boolean) : [];
  });
  return urls.some((known) => normalUrl(known) === normalUrl(url));
}

function baseRefused(refs, remote, root, url = '') {
  const toOrigin = pushesToOrigin(root, remote, url);
  let base;
  for (const { localOid, remoteRef, remoteOid } of refs) {
    if (!remoteRef.startsWith('refs/heads/')) continue;
    try {
      base ??= baseBranch(root);
    } catch (error) {
      return `ERROR: the base branch cannot be read, so no push is let through -- ${error.message}`;
    }
    if (remoteRef !== `refs/heads/${base}`) continue;
    if (ALL_ZEROS.test(localOid)) return `ERROR: Deleting ${base} is not allowed!`;
    if (!toOrigin || ALL_ZEROS.test(remoteOid)) continue;
    return `ERROR: a push to ${base} on origin is refused: the base branch takes landings only, the merge of a pull request, never a push. A change lands as a ticket (.claude-flow/rules/flow/5-worker/18-merge.md); the flow's init brings its files by its pull request from flow/init.`;
  }
  return null;
}

// The tips a push sends when each changes, against origin's base branch, files in the tickets folder and nothing else; else null.
function ticketOnlyTips(root, refs) {
  let base;
  try {
    base = baseRef(root);
  } catch {
    return null;
  }
  const tips = [...new Set(refs.map(({ localOid }) => localOid).filter((oid) => !ALL_ZEROS.test(oid)))];
  for (const tip of tips) {
    const diff = git(['diff', '--name-only', '--no-renames', '--ignore-submodules=none', '-z', `refs/remotes/${base}...${tip}`], { cwd: root });
    const paths = diff.stdout.split('\0').filter(Boolean);
    if (!diff.ok || paths.length === 0 || !paths.every((path) => path.startsWith(`${TICKETS_PATH}/`))) return null;
  }
  return tips;
}

// The ticket check on the tickets folder of one tip, laid out in a temporary folder: its exit.
function ticketCheckOf(root, tip) {
  const folder = mkdtempSync(join(tmpdir(), 'flow-push-tickets-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    const laid =
      git(['read-tree', `${tip}:${TICKETS_PATH}`], { cwd: root, env }).ok &&
      git(['checkout-index', '-a', `--prefix=${join(folder, 'root', TICKETS_PATH)}/`], { cwd: root, env }).ok;
    if (!laid) {
      say(`[pre-push] the tickets of ${tip} cannot be read.`);
      return 1;
    }
    return node('tickets/check-tickets.mjs', ['--root', join(folder, 'root')], { cwd: root }).status;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function prePush(root, [remote, url], refsText) {
  delete process.env.GIT_DIR;
  const refs = parseRefs(refsText);

  if (refsText.trim() === '') {
    say('[pre-push] no ref to update -- nothing to check.');
    return 0;
  }

  const base = baseRefused(refs, remote, root, url);
  if (base) {
    say(base);
    return 1;
  }

  if (refs.every(({ localOid }) => ALL_ZEROS.test(localOid))) {
    say('[pre-push] deletion only -- nothing to check.');
    return 0;
  }

  const tips = ticketOnlyTips(root, refs);
  if (tips) {
    if (tips.every((tip) => ticketCheckOf(root, tip) === 0)) {
      say('[pre-push] only tickets change -- the ticket check passed on what this push sends; no gate needed.');
      return 0;
    }
    say('[pre-push] ERROR: only tickets change, and the ticket check is red on what this push sends -- fix the ticket it names, commit, then push again.');
    return 1;
  }

  const proof = node('gate/gate-proof.mjs', ['check'], { cwd: root, input: refsText, quiet: true, errors: 'inherit' });
  const shown = proof.stdout.replace(/\n+$/, '');
  if (shown) say(shown);
  if (proof.status === 0 && shown.includes('[gate-proof] every ref this push sends is proven')) {
    say('[pre-push] the gate passed on what this push sends.');
    return 0;
  }
  say(`[pre-push] ERROR: this push has no green gate -- run ${flowCommand('lanes/hook.mjs')} gate where it is checked out, then push again.`);
  return 1;
}

function readInput() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export async function runEvent(event, args, { root = process.cwd(), input } = {}) {
  switch (event) {
    case 'pre-commit':
      return preCommit(root);
    case 'prepare-commit-msg':
      return prepareCommitMessage(root, args);
    case 'post-commit':
      return postCommit(root);
    case 'pre-push':
      return await prePush(root, args, input ?? readInput());
    default:
      return null;
  }
}

export function runProjectHook(event, args, { root = process.cwd(), input, env = process.env, spawn = spawnSync } = {}) {
  if (!hasFlowConfig(root)) return 0;
  const config = readFlowConfig(root);
  const command = config.gitHooks[event];
  if (!isSet(command)) return 0;
  const [program, ...rest] = [...shellArgv(command, `git_hooks.${event}`, config.shell_prelude), ...args.map(String)];
  const run = spawn(program, rest, {
    cwd: root,
    env: { ...commandEnv(env, root), FLOW_GIT_HOOK: event },
    input,
    stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'],
  });
  if (run.error) {
    say(`[flow-hook] the ${event} command of ${FLOW_CONFIG_FILE} could not start: ${run.error.message}`);
    return 1;
  }
  return run.status ?? 1;
}

export async function runGitHook(event, args, { root = process.cwd() } = {}) {
  const input = STDIN_GIT_HOOKS.includes(event) ? readInput() : undefined;
  const flow = await runEvent(event, args, { root, input });
  if (flow !== null && flow !== 0) return flow;
  if (event === 'pre-push') return 0;
  return runProjectHook(event, args, { root, input });
}

function rootOf(args) {
  const at = args.indexOf('--root');
  if (at !== -1) return resolve(args[at + 1] ?? '.');
  const top = git(['rev-parse', '--show-toplevel'], { cwd: process.cwd() });
  return top.ok ? top.stdout.trim() : process.cwd();
}

async function main(argv) {
  const [command, ...args] = argv;
  if (command === 'check') {
    const root = rootOf(args);
    const problems = hookProblems(root);
    for (const line of problems) say(line);
    if (problems.length) return 1;
    say(`[flow-hook] the flow-hook line is first in every hook file the flow needs (${hookNamesOf(root).join(', ')}).`);
    return 0;
  }
  if (GIT_HOOK_NAMES.includes(command)) return await runGitHook(command, args);
  process.stderr.write(`usage: flow-hook.mjs check [--root <dir>] | <a git hook: ${FLOW_GIT_HOOKS.join(' | ')} | …> [args]\n`);
  return 2;
}

function runsAsMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runsAsMain()) {
  try {
    process.exitCode = await main(process.argv.slice(2).filter((arg) => arg !== '--'));
  } catch (error) {
    process.stderr.write(`[flow-hook] ${error.message}\n`);
    process.exitCode = process.argv[2] === 'prepare-commit-msg' || process.argv[2] === 'post-commit' ? 0 : 1;
  }
}
