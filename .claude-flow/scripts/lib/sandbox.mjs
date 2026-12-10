// managed by the flow -- an update replaces this file
/**
 * Runs the project's sandbox verbs and hooks. It reads `commands` of `config.project.yaml` in `root` and runs
 * each command as `sh -c '<shell_prelude><command> "$@"'`, its argument appended, with FLOW_ROOT and
 * FLOW_TICKET set (`commandEnv` in flow-config.mjs). Without the file a run throws a TargetError; a file
 * flow-config.mjs refuses throws its error.
 *
 * `root` is the checkout whose file is read. A verb runs in it; a hook runs in `cwd`, which defaults to `root`.
 * `checkSandbox`, `upSandbox`, `downSandbox` and `sandboxPorts` need `root`; the rest default to `startingRoot()`,
 * the main checkout of the current directory.
 *
 * The sandbox's verbs. Each gets the slot number `n`, `halt` and `remove` a sandbox's name. `check`, `up`, `ports` and
 * `down` unset run `exit 0`; `name`, `halt` and `remove` unset are absent. A run returns
 * `{ ok, status, line, stdout, command }`, `line` its first output line.
 *   checkSandbox(n, { root, env })      sandbox_check, 15 s. Exit 1 (CHECK_REFUSES) refuses the slot.
 *   upSandbox(n, { root, env })         sandbox_up, its output shown, no timeout.
 *   sandboxPorts(n, { root, env })      instance_ports, 20 s: stdout parsed as a JSON object, else null.
 *                                       sandboxPortsAsync is the same without blocking.
 *   downSandbox(n, { root, env })       sandbox_down. Exit 3 (FOREIGN_EXIT): another folder owns the sandbox.
 *   sandboxName(n, { root })            sandbox_name, 5 s: the first output line on exit 0, else null. Asked once per
 *                                       slot while the file's mtime holds, and again NAME_RETRY_MS (a minute) after
 *                                       an answer that named none.
 *   haltSandbox(name, { root, env })    sandbox_halt; unset throws VerbMissing.
 *   removeSandbox(name, { root, env })  sandbox_remove; unset throws VerbMissing.
 *
 * The hooks are HOOK_NAMES; another name throws HookMissing. `gate` runs the flow's `lanes/hook.mjs gate`, `teardown`
 * its `lanes/teardown.mjs`; every other hook runs its key of `commands`, and one unset passes without running.
 * `args` are appended.
 *   runHook(name, { root, cwd, args, env, quiet, input, timeout })
 *       Waits for the end. `quiet` captures the output, `input` goes to stdin, `timeout` is in ms. Returns
 *       `{ ok, status, signal, command, line, failure, stdout }`.
 *   runHookTail(name, { root, cwd, args, env, tail, out, err })
 *       Streams the output to `out` and `err` and keeps its last `tail` lines.
 *   hookText(name, { root, args })
 *       The command as a person is shown it.
 * isGateRun(argv) tells the flow's own gate: a `node` process whose argument `hook.mjs`, or a path ending in
 * `/lanes/hook.mjs`, relative or absolute, is followed by `gate`. A session's state (lanes/session.mjs), the loads
 * (lib/loads.mjs) and the board's slot-and-gate step read it.
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

import { TargetError, mainCheckoutRoot } from './slots.mjs';
import { flowCommand, flowScript } from './roots.mjs';
import { FLOW_CONFIG_FILE, commandEnv, commandOfHook, commandOfVerb, configFileOf, hasFlowConfig, isSet, readFlowConfig, shellArgv, shellText } from './flow-config.mjs';

export { FLOW_CONFIG_FILE, commandEnv };
export const REQUIRED_VERBS = Object.freeze(['check', 'up', 'ports', 'down']);
export const OPTIONAL_VERBS = Object.freeze(['name', 'halt', 'remove']);
export const FOREIGN_EXIT = 3;
export const CHECK_REFUSES = 1;
export const PORTS_TIMEOUT_MS = 20_000;
export const CHECK_TIMEOUT_MS = 15_000;

export const HOOK_NAMES = Object.freeze(['setup', 'up', 'down', 'gate', 'teardown', 'reset', 'fresh', 'rebuild', 'generate', 'renew', 'alive', 'sweep']);
export const HOOK_JOINER = ' && ';

export class HookMissing extends TargetError {}

const cmdQuote = (arg) => (/[\s"&|<>^%]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

export function spawnArguments(command, args, platform = process.platform) {
  if (platform === 'win32' && command === 'pnpm') {
    return { command, args: args.map(cmdQuote), shell: true };
  }
  return { command, args, shell: false };
}

const missing = (root) =>
  `${configFileOf(root)} is missing: the flow reads the project's commands from it -- merge the init's pull request from flow/init and git pull`;

const yamlOf = (root) => (hasFlowConfig(root) ? readFlowConfig(root) : null);

const GIT_HOOK_OF = Object.freeze({ gate: 'pre-push' });
export const FLOW_TEARDOWN = 'teardown';

function yamlSandbox(config) {
  const verbs = {};
  for (const verb of [...REQUIRED_VERBS, ...OPTIONAL_VERBS]) {
    const entry = commandOfVerb(verb);
    const command = config.commands[entry.key];
    if (OPTIONAL_VERBS.includes(verb) && !isSet(command)) continue;
    verbs[verb] = shellArgv(command, entry.key, config.shell_prelude);
  }
  return verbs;
}

export function readSandbox(root) {
  const yaml = yamlOf(root);
  if (!yaml) throw new TargetError(missing(root));
  return yamlSandbox(yaml);
}

const YAML_SETTING = Object.freeze({ composeDir: 'compose_dir' });

function readSetting(key, root, accept) {
  if (!hasFlowConfig(root)) return null;
  try {
    const named = readFlowConfig(root)?.[YAML_SETTING[key]];
    return accept(named) ? named : null;
  } catch {
    return null;
  }
}

const isText = (value) => typeof value === 'string' && value !== '';

const isFolder = (value) => isText(value) && tidyFolder(value) !== '';

const tidyFolder = (value) => value.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');

export const composeDir = (root = startingRoot()) => {
  const value = readSetting('composeDir', root, isFolder);
  return value === null ? null : tidyFolder(value);
};

export const COMPOSE_WORKING_DIR_LABEL = 'com.docker.compose.project.working_dir';

const GATE_SCRIPT = /^(?:hook\.mjs|.*\/lanes\/hook\.mjs)$/;

const NODE_NAME = process.execPath.replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '');

export function isGateRun(argv) {
  if (!Array.isArray(argv)) return false;
  const program = String(argv[0] ?? '').replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '');
  if (program !== 'node' && program !== NODE_NAME) return false;
  const at = argv.findIndex((word, index) => index > 0 && typeof word === 'string' && GATE_SCRIPT.test(word.replace(/\\/g, '/')));
  return at > 0 && argv[at + 1] === 'gate';
}

const startingRoots = new Map();

export function startingRoot(cwd = process.cwd()) {
  if (startingRoots.has(cwd)) return startingRoots.get(cwd);
  let root;
  try {
    root = mainCheckoutRoot(cwd);
  } catch {
    return cwd;
  }
  startingRoots.set(cwd, root);
  return root;
}

const hookKey = (name) => (GIT_HOOK_OF[name] ? `git_hooks.${GIT_HOOK_OF[name]}` : `commands.${commandOfHook(name)?.key}`);

function yamlCommand(config, name) {
  if (GIT_HOOK_OF[name]) return config.gitHooks[GIT_HOOK_OF[name]];
  const entry = commandOfHook(name);
  return entry ? config.commands[entry.key] : undefined;
}

export function hookCommands(name, { root = startingRoot(), args = [] } = {}) {
  const yaml = yamlOf(root);
  if (!yaml) throw new TargetError(missing(root));
  if (!HOOK_NAMES.includes(name)) throw new HookMissing(`${yaml.path} has no command for \`${name}\`: the flow's names are ${HOOK_NAMES.map((one) => `\`${one}\``).join(', ')}.`);
  if (name === 'gate') return [[process.execPath, flowScript('lanes/hook.mjs'), 'gate', ...args.map(String)]];
  if (name === FLOW_TEARDOWN) return [[process.execPath, flowScript('lanes/teardown.mjs'), ...args.map(String)]];
  const argv = shellArgv(yamlCommand(yaml, name), hookKey(name), yaml.shell_prelude);
  return [[...argv, ...args.map(String)]];
}

export const shown = (argv) => argv.map((arg) => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg)).join(' ');

export function hookText(name, { root, args = [] } = {}) {
  const fallback = [flowCommand('lanes/hook.mjs'), name, ...args.map(String)].join(' ');
  try {
    const yaml = yamlOf(root ?? startingRoot());
    if (!yaml || !HOOK_NAMES.includes(name)) return fallback;
    if (name === 'gate') return fallback;
    if (name === FLOW_TEARDOWN) return [flowCommand('lanes/teardown.mjs'), ...args.map(String)].join(' ');
    return shellText(yamlCommand(yaml, name), args);
  } catch {
    return fallback;
  }
}

export function runHook(name, { root = startingRoot(), cwd = root, args = [], env = process.env, quiet = false, input, timeout } = {}) {
  const commands = hookCommands(name, { root, args });
  const shownCommand = hookText(name, { root, args });
  const yaml = yamlOf(root);
  if (name !== 'gate' && name !== FLOW_TEARDOWN && !isSet(yamlCommand(yaml, name))) return { ok: true, status: 0, command: shownCommand, line: '', stdout: '' };
  let stdout = '';
  for (const argv of commands) {
    const [program, ...rest] = argv;
    const { command, args: spawnArgs, shell } = spawnArguments(program, rest);
    const run = spawnSync(command, spawnArgs, {
      cwd,
      env: commandEnv(env, cwd),
      shell,
      encoding: 'utf8',
      input,
      timeout,
      stdio: quiet ? ['pipe', 'pipe', 'pipe'] : input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
    });
    const named = commands.length === 1 ? shownCommand : shown(argv);
    if (run.error?.code === 'ETIMEDOUT') return { ok: false, status: null, signal: run.signal ?? null, command: named, line: '', failure: `was stopped after ${Math.round(timeout / 1000)} s`, stdout };
    const brokenPipe = run.error?.code === 'EPIPE' && (run.status !== null || run.signal !== null);
    if (run.error && !brokenPipe) return { ok: false, status: null, signal: null, command: named, line: run.error.message, failure: `could not start: ${run.error.message}`, stdout };
    stdout += run.stdout ?? '';
    if (run.status !== 0) {
      const failure = run.signal ? `killed by ${run.signal}` : `exited ${run.status}`;
      return { ok: false, status: run.status, signal: run.signal ?? null, command: named, line: firstLine(run.stdout) || firstLine(run.stderr), failure, stdout };
    }
  }
  return { ok: true, status: 0, command: commands.length === 1 ? shownCommand : commands.map(shown).join(HOOK_JOINER), line: firstLine(stdout), stdout };
}

export const TAIL_LINES = 20;
export const TAIL_LINE_CHARS = 400;

// Keeps the last lines of a command's output, both streams in the order their lines came. A part line waits per
// stream, so a stderr line never lands inside a stdout line; a line longer than TAIL_LINE_CHARS keeps its head and a
// count of the rest, so a huge line costs no more than a short one.
export function tailKeeper(count = TAIL_LINES) {
  const lines = [];
  const open = new Map();
  const blank = () => ({ head: '', more: 0 });
  const grow = (part, text) => {
    const fits = TAIL_LINE_CHARS - part.head.length;
    return fits >= text.length ? { head: part.head + text, more: part.more } : { head: part.head + text.slice(0, Math.max(fits, 0)), more: part.more + text.length - Math.max(fits, 0) };
  };
  const close = (part) => {
    const line = part.more ? `${part.head} … (${part.more} more characters)` : part.head.replace(/\r$/, '');
    if (!line.trim()) return;
    lines.push(line);
    if (lines.length > count) lines.splice(0, lines.length - count);
  };
  return {
    add(text, from = 'out') {
      const parts = String(text).split('\n');
      let part = open.get(from) ?? blank();
      parts.forEach((piece, i) => {
        part = grow(part, piece);
        if (i < parts.length - 1) {
          close(part);
          part = blank();
        }
      });
      open.set(from, part);
    },
    end() {
      for (const part of open.values()) if (part.head || part.more) close(part);
      open.clear();
    },
    lines() {
      const all = [...lines];
      for (const part of open.values()) if (part.more || part.head.trim()) all.push(part.more ? `${part.head} … (${part.more} more characters)` : part.head);
      return all.slice(-count);
    },
  };
}

// runHook's streaming sibling: the output passes through as it comes, no buffer bounds it, and the last lines of
// stdout and stderr together, in the order they came, are kept for naming a failure. Like runHook with its inherited
// output, a command counts as done when it exits: a process it left running in the background may hold the pipes
// open, so the rest of the output is waited for only CLOSE_GRACE_MS after the exit. The pipes are then unref'd, not
// closed: such a process keeps writing through them while the caller lives, and loses them when it ends.
export const CLOSE_GRACE_MS = 500;
export async function runHookTail(name, { root = startingRoot(), cwd = root, args = [], env = process.env, tail = TAIL_LINES, out = process.stdout, err = process.stderr } = {}) {
  const commands = hookCommands(name, { root, args });
  const shownCommand = hookText(name, { root, args });
  const yaml = yamlOf(root);
  if (name !== 'gate' && name !== FLOW_TEARDOWN && !isSet(yamlCommand(yaml, name))) return { ok: true, status: 0, command: shownCommand, tail: [] };
  const kept = tailKeeper(tail);
  for (const argv of commands) {
    const [program, ...rest] = argv;
    const { command, args: spawnArgs, shell } = spawnArguments(program, rest);
    const named = commands.length === 1 ? shownCommand : shown(argv);
    const run = await new Promise((settle) => {
      const child = spawn(command, spawnArgs, { cwd, env: commandEnv(env, cwd), shell, stdio: ['ignore', 'pipe', 'pipe'] });
      for (const [stream, to, from] of [[child.stdout, out, 'out'], [child.stderr, err, 'err']]) {
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          kept.add(chunk, from);
          to?.write(chunk);
        });
      }
      child.on('error', (error) => settle({ error }));
      child.on('close', (status, signal) => settle({ status, signal }));
      child.on('exit', (status, signal) => {
        setTimeout(() => {
          child.stdout.unref?.();
          child.stderr.unref?.();
          settle({ status, signal });
        }, CLOSE_GRACE_MS).unref();
      });
    });
    kept.end();
    if (run.error) return { ok: false, status: null, signal: null, command: named, failure: `could not start: ${run.error.message}`, tail: kept.lines() };
    if (run.status !== 0) {
      const failure = run.signal ? `killed by ${run.signal}` : `exited ${run.status}`;
      return { ok: false, status: run.status, signal: run.signal ?? null, command: named, failure, tail: kept.lines() };
    }
  }
  return { ok: true, status: 0, command: commands.length === 1 ? shownCommand : commands.map(shown).join(HOOK_JOINER), tail: kept.lines() };
}

export function sandboxText(verb, n, { root = startingRoot() } = {}) {
  try {
    const yaml = yamlOf(root);
    if (!yaml) throw new TargetError(missing(root));
    return shellText(yaml.commands[commandOfVerb(verb)?.key], [n]);
  } catch {
    return `the sandbox's \`${verb}\` verb for slot ${n}`;
  }
}

const firstLine = (text) =>
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? '';

export function runSandbox(verb, n, { root, env = process.env, quiet = true, timeout } = {}) {
  const [program, ...rest] = readSandbox(root)[verb];
  const { command, args, shell } = spawnArguments(program, [...rest, String(n)]);
  const run = spawnSync(command, args, {
    cwd: root,
    env: commandEnv(env, root),
    shell,
    encoding: 'utf8',
    timeout,
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  const named = sandboxText(verb, n, { root });
  if (run.error) return { ok: false, status: null, line: run.error.message, stdout: '', command: named };
  return {
    command: named,
    ok: run.status === 0,
    status: run.status,
    line: firstLine(run.stdout) || firstLine(run.stderr),
    stdout: run.stdout ?? '',
  };
}

export const checkSandbox = (n, { root, env } = {}) => runSandbox('check', n, { root, env, timeout: CHECK_TIMEOUT_MS });

export const upSandbox = (n, { root, env } = {}) => runSandbox('up', n, { root, env, quiet: false });

export const downSandbox = (n, { root, env } = {}) => runSandbox('down', n, { root, env });

export function sandboxPorts(n, { root, env } = {}) {
  try {
    const run = runSandbox('ports', n, { root, env, timeout: PORTS_TIMEOUT_MS });
    if (!run.ok) return null;
    const ports = JSON.parse(run.stdout);
    return ports && typeof ports === 'object' ? ports : null;
  } catch {
    return null;
  }
}

export function sandboxPortsAsync(n, { root, env = process.env } = {}) {
  return new Promise((done) => {
    let program;
    let rest;
    try {
      [program, ...rest] = readSandbox(root).ports;
    } catch {
      return done(null);
    }
    const { command, args, shell } = spawnArguments(program, [...rest, String(n)]);
    execFile(command, args, { cwd: root, env: commandEnv(env, root), shell, timeout: PORTS_TIMEOUT_MS }, (error, stdout) => {
      if (error) return done(null);
      try {
        const ports = JSON.parse(stdout);
        done(ports && typeof ports === 'object' ? ports : null);
      } catch {
        done(null);
      }
    });
  });
}

export class VerbMissing extends TargetError {}

export function haltSandbox(name, { root = startingRoot(), env } = {}) {
  return runNamed('halt', name, { root, env });
}

export function removeSandbox(name, { root = startingRoot(), env } = {}) {
  return runNamed('remove', name, { root, env });
}

function runNamed(verb, name, { root, env }) {
  if (!readSandbox(root)[verb]) {
    throw new VerbMissing(`${configFileOf(root)} names no \`${verb}\` verb`);
  }
  return runSandbox(verb, name, { root, env });
}

const nameCache = new Map();
const NAME_TIMEOUT_MS = 5_000;
export const NAME_RETRY_MS = 60_000;

export function sandboxName(n, { root = startingRoot() } = {}) {
  const path = configFileOf(root);
  let stamp;
  try {
    stamp = statSync(path).mtimeMs;
  } catch {
    return null;
  }
  const id = `${path}\0${n}`;
  const cached = nameCache.get(id);
  if (cached?.stamp === stamp && (cached.value !== null || Date.now() - cached.at < NAME_RETRY_MS)) return cached.value;
  let value = null;
  try {
    if (readSandbox(root).name) {
      const run = runSandbox('name', n, { root, timeout: NAME_TIMEOUT_MS });
      value = run.ok ? run.line || null : null;
    }
  } catch {
    value = null;
  }
  nameCache.set(id, { stamp, value, at: Date.now() });
  return value;
}
