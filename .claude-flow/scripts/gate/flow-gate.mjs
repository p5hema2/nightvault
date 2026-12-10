// managed by the flow -- an update replaces this file
/**
 * The flow's gate: checks HEAD's tree with the ticket check and the project's git_hooks.pre-push and records a proof
 * for it. lanes/hook.mjs runs it in a checkout with config.project.yaml; the
 * pre-push hook and the init call runFlowGate directly, the init with loggedRunners so the output goes to its log.
 *
 *   node .claude-flow/scripts/lanes/hook.mjs gate [--master]
 *
 * gate, in this order:
 * - Exit 1 when FLOW_GATE_RUNS is set (the gate's command runs the gate again), when the flow's git hooks have a
 *   problem, or when the working tree differs from HEAD.
 * - A tree with a proof runs nothing and exits 0.
 * - push-scope.mjs names the path: docs when it says docs, else full. On the full path commands.instance_check runs
 *   first when set; a non-zero exit is the gate's exit, with no run counted.
 * - <git dir>/flow-gate-count counts the runs per worktree from 1: `<n>` while one runs, `<n> green|red` after.
 * - check-tickets.mjs runs over every ticket; a non-zero exit is red and the gate's exit.
 * - git_hooks.pre-push runs with the gate's own arguments, no stdin, no FLOW_GIT_HOOK, and FLOW_ROOT, FLOW_GATE_RUNS
 *   and FLOW_GATE_SCOPE=full|docs set; a non-zero exit is red and the gate's exit. Unset, the gate prints that every
 *   landing is unchecked, and the proof carries the path push-scope named. On the docs path FLOW_GATE_RAN names
 *   <git dir>/flow-gate-ran, removed before and after the run; a run that writes no `docs` there, or whose file
 *   cannot be removed first, counts as full.
 * - The proof (tree, path, HEAD, time) goes to <git dir>/flow-gate-proof.json, the 20 newest kept. A proof that
 *   cannot be recorded, as when HEAD moved during the run, is red and exit 1; otherwise green and exit 0.
 *
 * --master: runs git_hooks.pre-push alone, with the gate's arguments (--master among them) and FLOW_GATE_SCOPE=full,
 * and returns its exit; no hook or tree check, proof or count. Unset, it prints that every landing
 * is unchecked and exits 0.
 *
 * Exit: 0 green or proven; 1 nested, hook problem, dirty tree or no proof recorded; otherwise the exit of
 * instance_check, the ticket check or the project's command.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, openSync } from 'node:fs';
import { join } from 'node:path';

import { SCRIPTS_FOLDER } from '../lib/flow-folder.mjs';
import { INIT_FIX, hookProblems } from '../lib/flow-hooks.mjs';
import { FLOW_CONFIG_FILE, commandEnv, isSet, readFlowConfig, shellArgv } from '../lib/flow-config.mjs';
import { FILES, readStateFile, removeStateFile, writeStateFile } from '../lib/names.mjs';
import { FLOW_ROOT, flowCommand } from '../lib/roots.mjs';
import { ProofError, currentTree, describeProof, findProof, oneLine, recordProof } from './gate-proof.mjs';

export const NESTED_GATE = 'FLOW_GATE_RUNS';
export const MASTER_RUN_ARG = '--master';
export const GATE_SCOPE = 'FLOW_GATE_SCOPE';
export const TICKET_CHECK = 'tickets/check-tickets.mjs';
export const GATE_RAN = 'FLOW_GATE_RAN';
export const RAN_DOCS = 'docs';
const LABEL = '[gate]';
export const NO_GATE_LINE = `${LABEL} no gate: every landing is unchecked -- ${FLOW_CONFIG_FILE} sets no git_hooks.pre-push, so nothing of the project's runs.`;
const SCRIPTS = join(FLOW_ROOT, SCRIPTS_FOLDER);

export const ticketCheckArgv = (root) => [process.execPath, join(root, SCRIPTS_FOLDER, TICKET_CHECK)];

const defaults = {
  say: (line) => process.stdout.write(`${line}\n`),
  run: (argv, { cwd, env }) => {
    const done = spawnSync(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] });
    return done.error ? 1 : (done.status ?? 1);
  },
  node: (script, args, { cwd, input, timeout, quiet = true, env = process.env }) => {
    const done = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
      cwd,
      env,
      input,
      timeout,
      encoding: 'utf8',
      stdio: [input === undefined ? 'ignore' : 'pipe', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'],
    });
    return { status: done.error ? 1 : (done.status ?? 1), stdout: done.stdout ?? '' };
  },
};

// Runners that write the output into `file`. `scripts` is the folder of the flow's scripts they run: the flow's own by
// default; the init, run from a plugin's payload, passes the copy in the tree it gates.
export function loggedRunners(file, { scripts = SCRIPTS } = {}) {
  return {
    run: (argv, { cwd, env }) => {
      const out = openSync(file, 'a');
      try {
        const done = spawnSync(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', out, out] });
        return done.error ? 1 : (done.status ?? 1);
      } finally {
        closeSync(out);
      }
    },
    node: (script, args, { cwd, input, timeout, quiet = true, env = process.env }) => {
      const done = spawnSync(process.execPath, [join(scripts, script), ...args], { cwd, env, input, timeout, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
      const said = `${done.stdout ?? ''}${done.stderr ?? ''}`;
      if (!quiet && said) appendFileSync(file, said.endsWith('\n') ? said : `${said}\n`);
      return { status: done.error ? 1 : (done.status ?? 1), stdout: done.stdout ?? '' };
    },
  };
}

function readRan(file) {
  try {
    return readStateFile(file).trim();
  } catch {
    return '';
  }
}

function dropRan(file) {
  try {
    removeStateFile(file);
    return true;
  } catch {
    return false;
  }
}

function gitDirOf(cwd) {
  const run = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return run.error || run.status !== 0 ? null : run.stdout.trim();
}

export function nextGateRun(gitDir) {
  if (!gitDir) return null;
  const file = join(gitDir, FILES.gateCount);
  let last = 0;
  try {
    const named = /^([1-9]\d{0,8})(?: |$)/.exec(readStateFile(file).trim());
    last = named ? Number(named[1]) : 0;
  } catch {
    last = 0;
  }
  const run = last >= 999_999_999 ? 1 : last + 1;
  return writeCount(file, `${run}`) ? { file, run } : null;
}

function writeCount(file, text) {
  try {
    writeStateFile(file, `${text}\n`);
    return true;
  } catch {
    return false;
  }
}

// `flowRoot` is the tree whose flow the project's commands get as FLOW_ROOT: the flow's own by default; the init, run from a
// plugin's payload, passes the tree it gates, which holds the copy.
export function runFlowGate({ cwd, root = cwd, env = process.env, args = [], flowRoot = FLOW_ROOT, ...seams } = {}) {
  const { say, run, node } = { ...defaults, ...seams };
  if (env[NESTED_GATE]) {
    say(`${LABEL} ERROR: the gate's command runs the flow's gate again (${flowCommand('lanes/hook.mjs')} gate) -- git_hooks.pre-push of ${FLOW_CONFIG_FILE} names the project's own checks, never the flow's gate.`);
    return 1;
  }
  const config = readFlowConfig(root);
  const command = config?.gitHooks['pre-push'];
  const childEnv = (scope, ranFile) => {
    const out = { ...commandEnv(env, cwd), FLOW_ROOT: flowRoot, [NESTED_GATE]: '1' };
    delete out.FLOW_GIT_HOOK;
    delete out[GATE_SCOPE];
    delete out[GATE_RAN];
    if (scope) out[GATE_SCOPE] = scope;
    if (ranFile) out[GATE_RAN] = ranFile;
    return out;
  };
  const project = (extra, scope, ranFile) => run([...shellArgv(command, 'git_hooks.pre-push', config?.shell_prelude), ...extra.map(String)], { cwd, env: childEnv(scope, ranFile) });
  if (args.includes(MASTER_RUN_ARG)) {
    if (isSet(command)) return project(args, 'full');
    say(NO_GATE_LINE);
    return 0;
  }
  let tree;
  try {
    const problems = hookProblems(cwd);
    if (problems.length) throw new ProofError(`no gate is proven while the flow's git hooks are not in place: ${problems.join('; ')} -- fix: what each line says; a missing file or line: ${INIT_FIX}`);
    tree = currentTree(cwd);
  } catch (error) {
    say(`${LABEL} ERROR: ${oneLine(error.message ?? error)}`);
    return 1;
  }
  const proven = findProof(tree, cwd);
  if (proven) {
    say(`${LABEL} the gate has passed on this tree already -- ${describeProof(proven)}. Nothing to run.`);
    return 0;
  }
  const scoped = node('gate/push-scope.mjs', [], { cwd, input: '\n' });
  const scope = scoped.status === 0 && scoped.stdout.trim() === 'docs' ? 'docs' : 'full';
  const check = config?.commands.instance_check;
  if (scope === 'full' && isSet(check)) {
    const status = run(shellArgv(check, 'commands.instance_check', config?.shell_prelude), { cwd, env: childEnv() });
    if (status !== 0) {
      say(`${LABEL} the instance is not up: run ${flowCommand('lanes/hook.mjs')} up in this worktree, then the gate again (instance_check exited ${status}); no gate run is counted.`);
      return status;
    }
  }
  const gitDir = gitDirOf(cwd);
  const count = nextGateRun(gitDir);
  if (count) say(`${LABEL} gate run ${count.run} of this worktree`);
  const finish = (result) => {
    if (count) writeCount(count.file, `${count.run} ${result}`);
  };

  const tickets = run(ticketCheckArgv(root), { cwd, env: childEnv() });
  if (tickets !== 0) {
    say(`${LABEL} the ticket check is red: ${TICKET_CHECK.split('/').pop()} names each ticket and finding in the gate's output -- fix them, commit, and gate again; the project's command did not run.`);
    finish('red');
    return tickets;
  }

  let recorded = scope;
  if (isSet(command)) {
    const named = scope === 'docs' && gitDir ? join(gitDir, FILES.gateRan) : null;
    const ranFile = named && dropRan(named) ? named : null;
    const status = project(args, scope, ranFile);
    const ran = ranFile ? readRan(ranFile) : '';
    if (ranFile) dropRan(ranFile);
    if (status !== 0) {
      finish('red');
      return status;
    }
    if (scope === 'docs' && ran !== RAN_DOCS) {
      recorded = 'full';
      say(
        ranFile
          ? `${LABEL} the change takes the docs path, but the project's gate wrote no ${RAN_DOCS} into the file ${GATE_RAN} names: its run counts as full.`
          : `${LABEL} the change takes the docs path, but no file for ${GATE_RAN} could be laid in the git dir: the gate's run counts as full.`,
      );
    }
  } else {
    say(NO_GATE_LINE);
  }

  let proof;
  try {
    proof = recordProof(tree, recorded, { cwd });
  } catch (error) {
    say(`${LABEL} ERROR: every check passed, but no proof was recorded: ${oneLine(error.message ?? error)} -- run the gate again on a tree that stays put.`);
    finish('red');
    return 1;
  }
  say(`${LABEL} proof recorded for tree ${proof.tree.slice(0, 10)}, ${proof.scope}`);
  finish('green');
  return 0;
}
