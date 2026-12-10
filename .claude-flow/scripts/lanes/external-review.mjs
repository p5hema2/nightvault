#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Asks the person's external reviewers for a second opinion on a prompt. The reviewers are the
 * `external_reviewers` of the project's `.claude-flow/config.local.yaml` in the main checkout of the
 * working directory, which lib/local-config.mjs reads; that file is the only one read.
 *
 *   external-review.mjs --list
 *     Prints the reviewers' names and the path of that file. It takes no --name.
 *
 *   external-review.mjs [--name <reviewer>]... [--timeout <minutes>] < prompt
 *     Reads the prompt on stdin and asks the reviewers one after the other, in the config's order:
 *     all of them, or only those named by --name.
 *     --timeout  minutes per reviewer: 30 by default, above 0, at most 1440, a fraction allowed.
 *
 * Each reviewer's command runs as `sh -c <command>` at the top of the git checkout of the working
 * directory, in a process group of its own, with the prompt on stdin and FLOW_ROOT, FLOW_TICKET (when
 * known) and FLOW_REVIEWER (its name) set. The run prints one section per reviewer on stdout:
 *   `=== <name>: answered ===` and the answer, or
 *   `=== <name>: failed (<why>) ===` and its stdout and the last 20 lines of its stderr.
 * A reviewer fails when its command cannot start, exits non-zero, is ended by a signal, prints nothing
 * on stdout, or gives no answer within the timeout. Past the timeout its group gets SIGTERM, then
 * SIGKILL at most 5 s later, and the run goes on to the next reviewer. After the command exits, what it
 * prints within 5 s more still counts; then what is left of its group is ended. SIGINT, SIGTERM or
 * SIGHUP to the run ends the group too.
 *
 * Exit codes:
 *   0  every reviewer asked answered, or --list found reviewers
 *   1  a reviewer failed (the other answers are still printed), or the config file is refused
 *   2  a wrong call: an unknown option, --name or --timeout without a valid value, --list with --name,
 *      an unknown reviewer name, or an empty prompt
 *   3  no external reviewer is set; one line on stdout says so and names the file it read
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { commandEnv } from '../lib/flow-config.mjs';
import { externalReviewers } from '../lib/local-config.mjs';
import { mainRoot } from '../lib/roots.mjs';
import { TargetError, mainCheckoutRoot } from '../lib/slots.mjs';

const USAGE = 'usage: external-review.mjs --list | external-review.mjs [--name <reviewer>]... [--timeout <minutes, at most 1440>] < prompt';

function parseArgs(argv) {
  const out = { list: false, names: [], timeoutMinutes: 30 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') out.list = true;
    else if (arg === '--name' && argv[i + 1]) out.names.push(argv[++i]);
    else if (arg === '--timeout' && /^\d+(\.\d+)?$/.test(argv[i + 1] ?? '') && Number(argv[i + 1]) > 0 && Number(argv[i + 1]) <= 1440) out.timeoutMinutes = Number(argv[++i]);
    else return { error: `${arg} is no option here. ${USAGE}` };
  }
  if (out.list && out.names.length) return { error: `--list takes no --name. ${USAGE}` };
  return out;
}

function projectRoot(cwd) {
  try {
    return mainCheckoutRoot(cwd);
  } catch {
    return mainRoot();
  }
}

function checkoutOf(cwd) {
  const run = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return !run.error && run.status === 0 && run.stdout.trim() ? run.stdout.trim() : cwd;
}

function noneLine({ source, looked }) {
  if (source) return `no external reviewer is set: ${source} sets \`external_reviewers\` to none.`;
  return `no external reviewer is set: ${looked} names none under \`external_reviewers\` (5-worker/11-review.md, "External reviewers").`;
}

const GRACE_MS = 5000;
const MAX_OUTPUT = 64 * 1024 * 1024;
let running = null;

const killGroup = (pid, signal) => {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
};

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    if (running) killGroup(running, 'SIGKILL');
    process.exit(code);
  });
}

function collector() {
  const chunks = [];
  let size = 0;
  return {
    push: (chunk) => {
      if (size >= MAX_OUTPUT) return;
      chunks.push(chunk);
      size += chunk.length;
    },
    text: () => Buffer.concat(chunks).toString('utf8').trim(),
  };
}

function ask(reviewer, prompt, { cwd, timeoutMs }) {
  return new Promise((done) => {
    let child;
    try {
      child = spawn('sh', ['-c', reviewer.command], {
        cwd,
        env: { ...commandEnv(process.env, cwd), FLOW_REVIEWER: reviewer.name },
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      done({ ok: false, why: `could not run: ${error.message}`, answer: '', stderr: '' });
      return;
    }
    if (!child.stdout || !child.stderr || !child.stdin) {
      done({ ok: false, why: 'could not run: no pipes to the command', answer: '', stderr: '' });
      return;
    }
    running = child.pid;
    const out = collector();
    const err = collector();
    let timedOut = false;
    let exited = null;
    let finished = false;
    const timers = [];
    const later = (ms, run) => timers.push(setTimeout(run, ms));
    const finish = (failure) => {
      if (finished) return;
      finished = true;
      for (const timer of timers) clearTimeout(timer);
      if (child.pid) killGroup(child.pid, 'SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      running = null;
      if (failure) {
        done({ ok: false, why: failure, answer: '', stderr: '' });
        return;
      }
      const answer = out.text();
      const stderr = err.text();
      const [status, signal] = exited ?? [null, null];
      if (timedOut) done({ ok: false, why: `no answer within ${timeoutMs / 60000} minutes`, answer, stderr });
      else if (signal) done({ ok: false, why: `ended by ${signal}`, answer, stderr });
      else if (status !== 0) done({ ok: false, why: `exit ${status}`, answer, stderr });
      else if (!answer) done({ ok: false, why: 'exit 0 with no answer on stdout', answer, stderr });
      else done({ ok: true, answer });
    };
    later(timeoutMs, () => {
      timedOut = true;
      killGroup(child.pid, 'SIGTERM');
      later(GRACE_MS, () => finish());
    });
    child.stdout.on('data', out.push);
    child.stderr.on('data', err.push);
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(`could not run: ${error.message}`));
    child.on('exit', (status, signal) => {
      exited = [status, signal];
      if (!timedOut) later(GRACE_MS, () => finish());
    });
    child.on('close', () => finish());
    child.stdin.end(prompt);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    process.stderr.write(`${args.error}\n`);
    return 2;
  }
  const cwd = process.cwd();
  let found;
  try {
    found = externalReviewers({ root: projectRoot(cwd) });
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  if (found.reviewers.length === 0) {
    process.stdout.write(`${noneLine(found)}\n`);
    return 3;
  }
  if (args.list) {
    process.stdout.write(`external reviewers, from ${found.source}:\n${found.reviewers.map((one) => `  ${one.name}`).join('\n')}\n`);
    return 0;
  }
  const unknown = args.names.filter((name) => !found.reviewers.some((one) => one.name === name));
  if (unknown.length) {
    process.stderr.write(`no external reviewer ${unknown.map((name) => `\`${name}\``).join(', ')} in ${found.source}; it names ${found.reviewers.map((one) => `\`${one.name}\``).join(', ')}.\n`);
    return 2;
  }
  const prompt = readFileSync(0, 'utf8');
  if (!prompt.trim()) {
    process.stderr.write(`the prompt comes on stdin, and it was empty. ${USAGE}\n`);
    return 2;
  }
  const asked = args.names.length ? found.reviewers.filter((one) => args.names.includes(one.name)) : found.reviewers;
  const where = checkoutOf(cwd);
  let failed = 0;
  for (const reviewer of asked) {
    const result = await ask(reviewer, prompt, { cwd: where, timeoutMs: args.timeoutMinutes * 60000 });
    if (result.ok) {
      process.stdout.write(`=== ${reviewer.name}: answered ===\n${result.answer}\n\n`);
      continue;
    }
    failed++;
    const tail = [result.answer && `stdout:\n${result.answer}`, result.stderr && `stderr:\n${result.stderr.split('\n').slice(-20).join('\n')}`].filter(Boolean).join('\n');
    process.stdout.write(`=== ${reviewer.name}: failed (${result.why}) ===\n${tail ? `${tail}\n` : ''}\n`);
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
