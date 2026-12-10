#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Runs one hook of the project and exits with its exit code. The command is read from
 * .claude-flow/config.project.yaml of the starting checkout and runs in the current directory, the arguments appended
 * (the rules' setup/05-config.md, "Commands and hooks").
 *
 * hook.mjs <hook> [arg…]
 *   <hook> is a name of HOOK_NAMES (lib/sandbox.mjs) or the `commands` key tied to it (COMMANDS in
 *   lib/flow-config.mjs, which says when each one runs). A command left unset runs nothing.
 * hook.mjs --show <hook> [arg…]
 *   Prints the command with its arguments and runs nothing. --show comes first.
 * hook.mjs gate [arg…]
 *   Runs the flow's gate (gate/flow-gate.mjs) with the arguments in the top folder of the current checkout, from that
 *   folder's own config.project.yaml.
 * hook.mjs teardown <ID|N> [--force]
 *   Has no key: runs the flow's own lanes/teardown.mjs with the arguments, which takes the ticket's sandbox and
 *   worktree away. The rules run it from the starting checkout.
 * hook.mjs sweep
 *   Takes no argument. Runs instance_sweep in the starting checkout with the live worktrees on stdin; without
 *   config.project.yaml it runs nothing and exits 0.
 *
 * Exit codes: the command's own; 0 for --show and for an unset command; 2 on a usage error (no hook, a hook that
 * starts with `-`, an argument to sweep); 1 on a refusal (no starting checkout, no config.project.yaml there, a name
 * that is no hook, a gate in a top folder without config.project.yaml), when the command cannot start or is stopped,
 * and when the sweep is refused.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { FLOW_CONFIG_FILE, commandOfKey, hasFlowConfig } from '../lib/flow-config.mjs';
import { HOOK_NAMES, hookCommands, hookText, runHook } from '../lib/sandbox.mjs';
import { SWEEP_HOOK, sweepInstances } from '../lib/sweep.mjs';
import { TargetError, mainCheckoutRoot } from '../lib/slots.mjs';

export const USAGE = `usage: hook.mjs [--show] <${HOOK_NAMES.join('|')}> [arg…]  (or a command key of ${FLOW_CONFIG_FILE}, e.g. instance_up)`;

export const NO_FLOW_CONFIG_LINE = `the project has no ${FLOW_CONFIG_FILE} yet -- merge the init's pull request from flow/init and git pull, then run the gate again`;

const hookNameOf = (name) => commandOfKey(name)?.hook ?? name;

function topOf(cwd) {
  const run = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return run.error || run.status !== 0 ? cwd : run.stdout.trim();
}

export async function main(argv, { cwd = process.cwd(), root } = {}) {
  const show = argv[0] === '--show';
  const [given, ...args] = show ? argv.slice(1) : argv;
  if (!given || given.startsWith('-')) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const name = hookNameOf(given);
  try {
    const start = root ?? mainCheckoutRoot(cwd);
    if (show) {
      hookCommands(name, { root: start, args });
      process.stdout.write(`${hookText(name, { root: start, args })}\n`);
      return 0;
    }
    if (name === SWEEP_HOOK) {
      if (args.length) {
        process.stderr.write(`hook.mjs ${SWEEP_HOOK} takes no argument: the flow passes the live worktrees itself\n`);
        return 2;
      }
      return sweepInstances(start).code;
    }
    if (name === 'gate') {
      const top = topOf(cwd);
      if (hasFlowConfig(top)) {
        const { runFlowGate } = await import('../gate/flow-gate.mjs');
        return runFlowGate({ cwd: top, root: top, args });
      }
      process.stderr.write(hasFlowConfig(start)
        ? `${top} has no ${FLOW_CONFIG_FILE}, the starting checkout has one -- put the branch on the base branch (rebase.mjs); nothing was run\n`
        : `${NO_FLOW_CONFIG_LINE}\n`);
      return 1;
    }
    return runHook(name, { root: start, cwd, args }).status ?? 1;
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrateFlowState();
  process.exit(await main(process.argv.slice(2)));
}
