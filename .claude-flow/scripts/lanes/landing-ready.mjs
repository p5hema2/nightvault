// managed by the flow -- an update replaces this file
/**
 * Readies a parked ticket's landing before the lane wakes its session. It rebases the branch in the ticket's worktree,
 * reads the gate's scope and readies the instance, then gives the session what ran and where to go on (readyLines).
 * lane.mjs imports it as a library. It has no command line.
 *
 * readyLanding({ dir, lane, ticket, env, root, stateDir, say, halted, paused, pending, remember }) runs these steps in
 * `dir` with `env`, each one as its own process. `root` (default `dir`) is the checkout the shown hook commands are
 * read from:
 * - `rebase`: gate/rebase.mjs. Exit 0 gives the verdict keep, exit 3 (REBUILD_EXIT) gives rebuild, and any other exit
 *   fails. A rebuild stays open across readyings. remember('rebuild') records it, a pending() of 'rebuild' turns a
 *   later exit 0 into rebuild, and remember(null) clears it once `instance_renew` succeeds, or `setup` on the docs
 *   path.
 * - `scope`: gate/push-scope.mjs, an empty line on its input. Exit 0 with a line `docs` in the last lines of its output
 *   is the docs path. After keep nothing more runs there, and after rebuild only `setup` (hook.mjs setup) runs. Any
 *   other result, a failure or a timeout too, takes the instance path. It prints no progress line and is not listed in
 *   `steps`.
 * - `instance_renew`: hook.mjs renew <verdict>, then `instance_up`: hook.mjs up.
 * The bounds are in STEP_TIMEOUT_MS: scope 2, setup 30, rebase 15, renew 60 and up 30 minutes. A step past its bound
 * gets SIGTERM on its process group and SIGKILL 5 s later, and it fails with code 124. A failed step ends the readying.
 * A step ends when its process has exited and its pipes are closed. Pipes that a leftover process still holds are
 * closed 10 s after the exit, and that process is not killed unless the step was being stopped. Each step's output is
 * appended to `<stateDir>/ready-<lane>-<ticket>-<n>-<step>.log` (`n` counts the steps of this readying, scope
 * included; no log without stateDir), and `say` gets the progress lines.
 * halted() is checked before each step and every 3 s during one. When it is true, the step under way is killed as
 * above and the readying ends. paused() lets a running step finish. It waits before the next step and before a
 * success is handed over.
 * The result is one of { ok: true, verdict, scope?, steps }, { ok: false, verdict?, scope?, failed: { name, command,
 * code, tail, timedOut }, steps } or { stopped: true, verdict?, steps }. `tail` holds the last 20 non-blank lines of
 * the failed step's output. `steps` lists { name, command, code, ms } for each step that ran to its end, scope aside.
 * Tests use start, commands, sleep, now, watchMs and timeouts to replace the defaults.
 *
 * readyLines(ready, { hook, base, rebase, flowHook }) gives the wake prompt's lines for an ok or a failed result;
 * `hook(name)` words a hook command, `base` defaults to "the base branch".
 * startStep(argv, { cwd, env, logFile, timeoutMs, input, closeGraceMs }) runs one step in a process group of its own
 * and returns { done, kill }. kill sends SIGTERM to the group and SIGKILL 5 s later. done resolves to
 * { code, signal, tail, timedOut }. code is 1 when the step could not start and 128 when a signal ended it.
 * killLiveSteps() sends SIGKILL to every step still running. The lane calls it when it ends.
 * tailOf(text) keeps the last 20 non-blank lines; the bounds, the waits (WATCH_MS, KILL_GRACE_MS, EXIT_GRACE_MS) and
 * TAIL_LINES are exported as well.
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';

import { REBUILD_EXIT } from '../gate/rebase.mjs';
import { flowCommand, flowFile, flowScript } from '../lib/roots.mjs';
import { hookText } from '../lib/sandbox.mjs';

const SLOT_PAGE = () => flowFile('.claude-flow/rules/flow/5-worker/16-slot-and-gate.md');

export const STEP_TIMEOUT_MS = Object.freeze({ scope: 2 * 60e3, setup: 30 * 60e3, rebase: 15 * 60e3, renew: 60 * 60e3, up: 30 * 60e3 });
export const WATCH_MS = 3e3;
export const KILL_GRACE_MS = 5e3;
export const EXIT_GRACE_MS = 10e3;
export const TAIL_LINES = 20;
const TAIL_BYTES = 64 * 1024;

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const tailOf = (text, lines = TAIL_LINES) =>
  String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-lines)
    .join('\n');

const liveSteps = new Set();

export function killLiveSteps() {
  for (const hardKill of [...liveSteps]) hardKill();
  liveSteps.clear();
}

export function startStep(argv, { cwd, env, logFile, timeoutMs, input, closeGraceMs = EXIT_GRACE_MS }) {
  let tail = '';
  let timedOut = false;
  let killed = false;
  let logging = Boolean(logFile);
  const log = logFile ? createWriteStream(logFile, { flags: 'a' }) : null;
  log?.on('error', (error) => {
    logging = false;
    tail = `${tail}\n(the log file stopped: ${error.message})`.slice(-TAIL_BYTES);
  });
  const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  const signal = (name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      try {
        child.kill(name);
      } catch {}
    }
  };
  const hardKill = () => signal('SIGKILL');
  if (child.pid) liveSteps.add(hardKill);
  child.stdin?.on('error', () => {});
  if (input !== undefined) child.stdin.end(input);
  const take = (chunk) => {
    if (logging) log.write(chunk);
    tail = (tail + chunk.toString('utf8')).slice(-TAIL_BYTES);
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  let graceTimer = null;
  let killTimer = null;
  const kill = () => {
    if (killed) return;
    killed = true;
    signal('SIGTERM');
    killTimer = setTimeout(hardKill, KILL_GRACE_MS);
    killTimer.unref();
  };
  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, timeoutMs);
  const done = new Promise((resolve) => {
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      clearTimeout(killTimer);
      if (killed) hardKill();
      liveSteps.delete(hardKill);
      log?.end();
      resolve(result);
    };
    child.on('error', (error) => finish({ code: 1, tail: `could not start: ${error.message}`, timedOut: false }));
    child.on('exit', (code, sig) => {
      graceTimer = setTimeout(() => {
        if (killed) hardKill();
        child.stdout.destroy();
        child.stderr.destroy();
        finish({ code: code ?? (sig ? 128 : 1), signal: sig ?? null, tail, timedOut });
      }, closeGraceMs);
      graceTimer.unref();
    });
    child.on('close', (code, sig) => finish({ code: code ?? (sig ? 128 : 1), signal: sig ?? null, tail, timedOut }));
  });
  return { done, kill };
}

function defaultCommands(root) {
  return {
    rebase: { argv: [process.execPath, flowScript('gate/rebase.mjs')], text: flowCommand('gate/rebase.mjs') },
    scope: { argv: [process.execPath, flowScript('gate/push-scope.mjs')], text: `${flowCommand('gate/push-scope.mjs')} (the gate's scope)`, input: '\n' },
    hook: (name, args = []) => ({
      argv: [process.execPath, flowScript('lanes/hook.mjs'), name, ...args],
      text: hookText(name, { root, args }),
    }),
  };
}

export async function readyLanding({
  dir,
  lane,
  ticket,
  env,
  root = dir,
  stateDir,
  say = () => {},
  start = startStep,
  commands = defaultCommands(root),
  halted = () => false,
  paused = () => false,
  pending = () => null,
  remember = () => {},
  sleep = sleepMs,
  now = Date.now,
  watchMs = WATCH_MS,
  timeouts = STEP_TIMEOUT_MS,
}) {
  const steps = [];
  let number = 0;

  async function step(name, command, timeoutMs, { quiet = false } = {}) {
    for (;;) {
      if (halted()) return { stopped: true };
      if (!paused()) break;
      await sleep(watchMs);
    }
    number += 1;
    const logFile = stateDir ? join(stateDir, `ready-${lane}-${ticket}-${number}-${name}.log`) : null;
    if (!quiet) say(`${lane}: readying ${ticket}: ${name} -- ${command.text} (output in ${logFile ?? 'no file'})`);
    const began = now();
    const running = start(command.argv, { cwd: dir, env, logFile, timeoutMs, input: command.input });
    let result = null;
    let finished = false;
    running.done.then((one) => {
      result = one;
    });
    try {
      while (result === null) {
        await Promise.race([running.done, sleep(watchMs)]);
        if (result !== null) break;
        if (halted()) {
          running.kill();
          await running.done;
          finished = true;
          return { stopped: true };
        }
      }
      finished = true;
    } finally {
      if (!finished) running.kill();
    }
    const ms = now() - began;
    const code = result.timedOut ? 124 : result.code;
    return { name, command: command.text, code, ms, tail: tailOf(result.tail), timedOut: result.timedOut };
  }

  async function settled() {
    for (;;) {
      if (halted()) return false;
      if (!paused()) return true;
      await sleep(watchMs);
    }
  }

  const fail = (found, verdict, extra = {}) => {
    const detail = found.timedOut ? 'was stopped for taking too long' : `exited ${found.code}`;
    say(`${lane}: readying ${ticket}: ${found.name} ${detail} after ${Math.round(found.ms / 1000)} s -- handed over to the session`);
    return { ok: false, ...(verdict ? { verdict } : {}), ...extra, failed: { name: found.name, command: found.command, code: found.code, tail: found.tail, timedOut: found.timedOut }, steps };
  };
  const record = (found) => steps.push({ name: found.name, command: found.command, code: found.code, ms: found.ms });

  const handedOver = async (result) => ((await settled()) ? result : { stopped: true, verdict: result.verdict, steps });

  const rebased = await step('rebase', commands.rebase, timeouts.rebase);
  if (rebased.stopped) return { stopped: true, steps };
  record(rebased);
  if (rebased.code !== 0 && rebased.code !== REBUILD_EXIT) return fail(rebased);
  const carried = rebased.code !== REBUILD_EXIT && pending() === 'rebuild';
  const verdict = rebased.code === REBUILD_EXIT || carried ? 'rebuild' : 'keep';
  if (verdict === 'rebuild') remember('rebuild');
  say(`${lane}: readying ${ticket}: rebase exit ${rebased.code} -> ${verdict}${carried ? ' (an earlier readying left the rebuild open)' : ''} (${Math.round(rebased.ms / 1000)} s)`);

  const scoped = await step('scope', commands.scope, timeouts.scope, { quiet: true });
  if (scoped.stopped) return { stopped: true, steps };
  if (scoped.code === 0 && /^docs$/m.test(scoped.tail)) {
    if (verdict === 'keep') {
      say(`${lane}: readying ${ticket}: docs path: no instance -- nothing to renew or bring up`);
      return handedOver({ ok: true, verdict, scope: 'docs', steps });
    }
    say(`${lane}: readying ${ticket}: docs path: no instance -- the dependencies changed, so the setup hook runs instead`);
    const set = await step('setup', commands.hook('setup'), timeouts.setup);
    if (set.stopped) return { stopped: true, verdict, steps };
    record(set);
    if (set.code !== 0) return fail(set, verdict, { scope: 'docs' });
    remember(null);
    say(`${lane}: readying ${ticket}: setup ok (${Math.round(set.ms / 1000)} s) -- the session takes over at the gate`);
    return handedOver({ ok: true, verdict, scope: 'docs', steps });
  }

  const renewed = await step('instance_renew', commands.hook('renew', [verdict]), timeouts.renew);
  if (renewed.stopped) return { stopped: true, verdict, steps };
  record(renewed);
  if (renewed.code !== 0) return fail(renewed, verdict);
  remember(null);
  say(`${lane}: readying ${ticket}: instance_renew ${verdict} ok (${Math.round(renewed.ms / 1000)} s)`);

  const up = await step('instance_up', commands.hook('up'), timeouts.up);
  if (up.stopped) return { stopped: true, verdict, steps };
  record(up);
  if (up.code !== 0) return fail(up, verdict);
  say(`${lane}: readying ${ticket}: instance_up ok (${Math.round(up.ms / 1000)} s) -- the session takes over at the gate`);
  return handedOver({ ok: true, verdict, steps });
}

export function readyLines(ready, { hook, base = 'the base branch', rebase = flowCommand('gate/rebase.mjs'), flowHook = (name) => `${flowCommand('lanes/hook.mjs')} ${name}` } = {}) {
  const ran = (ready.steps ?? []).map((one) => `\`${one.command}\` (exit ${one.code})`).join(', ');
  if (ready.ok && ready.scope === 'docs') {
    return [
      `The lane has already done the first part of the landing (${SLOT_PAGE()}) for you, in your worktree: it rebased the branch onto ${base} (verdict \`${ready.verdict}\`). It ran: ${ran}.`,
      `This branch takes the docs path: no instance is brought up and none is needed${ready.verdict === 'rebuild' ? ' (the dependencies changed, so the setup hook ran instead)' : ''}.`,
      `Start at the gate: \`${hook('gate')}\`, the push, the pull request, the merge (with \`${rebase} --check --subject\` before it, as always), the release, the teardown, the end command.`,
      `Only if \`rebase.mjs --check\` says ${base} moved: run \`${rebase}\` again before the gate and, on its exit 3, \`${hook('setup')}\` (the dependencies changed); bring no instance up.`,
    ];
  }
  if (ready.ok) {
    return [
      `The lane has already done the first part of the landing (${SLOT_PAGE()}) for you, in your worktree: it rebased the branch onto ${base} and readied the`,
      `instance (verdict \`${ready.verdict}\`). It ran, in this order: ${ran}. Start at the gate: \`${hook('gate')}\`, the push, the pull request, the merge`,
      `(with \`${rebase} --check --subject\` before it, as always), \`merge-slot.mjs release\`, the teardown, the end command. Run no \`rebase.mjs\` and bring`,
      `no instance up now. Only if \`rebase.mjs --check\` says ${base} moved: run \`${rebase}\` again and then, as its exit code says (3: \`${flowHook('renew')} rebuild\`, 0: \`${flowHook('renew')} keep\`), the renewal and \`${hook('up')}\` yourself, before the gate.`,
    ];
  }
  const failed = ready.failed;
  const lead = [
    `The lane tried to ready the landing before it woke you and a step failed: \`${failed.command}\` ${failed.timedOut ? 'was stopped for taking too long' : `exited ${failed.code}`}.`,
    `What ran before it: ${ran || 'nothing'}. Its last lines:`,
    '',
    ...(failed.tail ? failed.tail.split('\n').map((line) => `    ${line}`) : ['    (no output)']),
    '',
  ];
  if (failed.name === 'rebase') {
    return [
      ...lead,
      `Go on with the landing of ${SLOT_PAGE()} from \`${rebase}\`: follow what it printed (a conflict: the path below; any other stop: its message), then,`,
      `unless the branch takes the docs path (the gate's scope), the renewal as its exit code says (3: \`${flowHook('renew')} rebuild\`, 0: \`${flowHook('renew')} keep\`)`,
      `and \`${hook('up')}\` -- on the docs path only \`${hook('setup')}\` after exit 3, no instance. Then the gate (\`${hook('gate')}\`), the push,`,
      'the pull request, the merge and the rest.',
    ];
  }
  if (failed.name === 'setup') {
    return [
      ...lead,
      `The rebase is done (verdict \`${ready.verdict}\`) and this branch takes the docs path: no instance. Fix the cause and run \`${hook('setup')}\` again, no \`up\`.`,
      `Then the gate (\`${hook('gate')}\`), the push, the pull request, the merge and the rest. Run no \`rebase.mjs\` again unless \`rebase.mjs --check\` says ${base} moved.`,
    ];
  }
  const renews = failed.name === 'instance_renew';
  return [
    ...lead,
    `The rebase is done (verdict \`${ready.verdict}\`). Fix the cause, then run what is left before the gate: ${renews ? `\`${flowHook('renew')} ${ready.verdict}\`, then ` : ''}\`${hook('up')}\`.`,
    `Then the gate (\`${hook('gate')}\`), the push, the pull request, the merge and the rest. Run no \`rebase.mjs\` again unless \`rebase.mjs --check\` says ${base} moved.`,
  ];
}
