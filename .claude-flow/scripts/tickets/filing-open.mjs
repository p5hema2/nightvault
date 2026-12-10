#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Opens a worktree for filing tickets beside the project's main checkout, and runs the project's setup hook in it so
 * the commit hooks there find what they need. It brings up no instance and reserves no slot.
 *
 *   filing-open.mjs <slug>
 *
 * <slug>  lower-case letters and digits joined by single hyphens. It names the folder <project>-board-<slug> and the
 *         branch docs/tasks-<slug>; <project> is the main checkout's folder name, made a slug.
 *
 * Run it from any checkout of the project. In order, it fetches origin (not while origin is marked unreachable), adds
 * the worktree on the new branch from origin/<base> with no upstream, copies .claude/settings.local.json in when it
 * exists, and runs the setup hook there. The setup's output passes through as it comes; the setup is done when it
 * exits, and a process it leaves in the background loses that output when this script ends.
 *
 * Exports openFiling(mainRoot, slug, { write, out, err }), which resolves to { dir, branch } or throws TargetError or
 * SetupFailed; SLUG, filingBranch(slug), filingFolder(slug) and TAIL_LINES.
 *
 * Exit codes:
 *   0  open; stdout names the worktree and its branch.
 *   1  refused: the slug is malformed, the folder or the branch exists already, no main checkout is found, or a step
 *      before the setup failed (the fetch, the worktree, the copy, reading the setup hook from the flow's config).
 *      A worktree it made is removed with its branch.
 *   2  usage: no slug, more than one argument, or a slug starting with -.
 *   3  the setup hook failed. stderr names its command and the last 20 lines of its output, both streams in the order
 *      their lines came (a line over 400 characters cut to its head, blank lines left out). The worktree and its
 *      branch stay with nothing committed, and the message says how to run the setup there again or remove both.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { flowCommand } from '../lib/roots.mjs';
import { TAIL_LINES, hookText, runHookTail } from '../lib/sandbox.mjs';
import { TargetError, mainCheckoutRoot } from '../lib/slots.mjs';
import { planSteps, runPlanStep } from '../lib/worktrees.mjs';

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export { TAIL_LINES };
export const filingBranch = (slug) => `docs/tasks-${slug}`;
export const filingFolder = (slug) => `board-${slug}`;
const USAGE = `usage: ${flowCommand('tickets/filing-open.mjs')} <slug>   (lower-case words joined by -, e.g. new-ticket)`;

export class SetupFailed extends Error {
  constructor(message, { dir, branch }) {
    super(message);
    this.dir = dir;
    this.branch = branch;
  }
}

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

function setupFailure(run, { dir, branch, mainRoot }) {
  const { tail } = run;
  return new SetupFailed(
    [
      `the setup hook failed in ${dir}: \`${run.command}\` ${run.failure ?? `exited ${run.status}`}${tail.length ? ' -- its last lines:' : ', and wrote nothing.'}`,
      ...tail.map((line) => `  ${line}`),
      `The worktree ${dir} stays for a look, on the branch ${branch}; nothing is committed there. Settle the cause, run the setup again there`,
      `(\`${hookText('setup', { root: mainRoot })}\`, or \`${flowCommand('lanes/hook.mjs')} setup\` in ${dir}), then file there with \`${flowCommand('tickets/tasks-new.mjs')}\`;`,
      `or take it away: git worktree remove --force ${dir} && git branch -D ${branch}`,
    ].join('\n'),
    { dir, branch },
  );
}

export async function openFiling(mainRoot, slug, { write = (text) => process.stdout.write(text), out = process.stdout, err = process.stderr } = {}) {
  if (!SLUG.test(slug ?? '')) throw new TargetError(`"${slug ?? ''}" is no slug.\n${USAGE}`);
  const branch = filingBranch(slug);
  const { dir, steps } = planSteps({ mainRoot, name: filingFolder(slug), branch, instance: false });
  if (existsSync(dir)) {
    throw new TargetError(`${dir} exists already -- a filing works there, or one was left there. File there, or take it away (git worktree remove ${dir}) and open it again.`);
  }
  if (git(mainRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0) {
    throw new TargetError(`the branch ${branch} exists already and no worktree stands at ${dir} -- name another slug, or delete the branch (git branch -D ${branch}).`);
  }
  let created = false;
  const undo = () => {
    if (!created) return;
    git(mainRoot, ['worktree', 'remove', '--force', dir]);
    git(mainRoot, ['branch', '-D', branch]);
    process.stderr.write(`removed the half-made worktree ${dir} and its branch ${branch}\n`);
  };
  for (const step of steps) {
    let outcome;
    try {
      if (step.hook === 'setup') {
        write(`\n── hook setup: ${hookText('setup', { root: step.root })}  (${step.cwd})\n`);
        const run = await runHookTail('setup', { root: step.root, cwd: step.cwd, out, err });
        if (!run.ok) throw setupFailure(run, { dir, branch, mainRoot });
        continue;
      }
      outcome = runPlanStep(step, write);
    } catch (error) {
      if (error instanceof SetupFailed) throw error;
      undo();
      if (error instanceof TargetError) throw error;
      throw new TargetError(`${step.copy ? `copying ${step.copy.from}` : `\`${step.cmd} ${step.args.join(' ')}\``} failed: ${error.message} -- nothing is left of the filing.`);
    }
    if (!outcome.ok) {
      undo();
      throw new TargetError(`\`${step.cmd} ${step.args.join(' ')}\` failed (exit ${outcome.status ?? 'without a status'}) -- nothing is left of the filing.`);
    }
    if (step.creates) created = true;
  }
  return { dir, branch };
}

async function main(argv) {
  const [slug, ...rest] = argv;
  if (!slug || rest.length || slug.startsWith('-')) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(2);
  }
  try {
    const { dir, branch } = await openFiling(mainCheckoutRoot(process.cwd()), slug);
    process.stdout.write(`\nthe filing worktree ${dir} is open on ${branch}, its setup done: file there with ${flowCommand('tickets/tasks-new.mjs')}\n`);
  } catch (error) {
    if (error instanceof SetupFailed) {
      process.stderr.write(`${error.message}\n`);
      process.exit(3);
    }
    if (error instanceof TargetError) {
      process.stderr.write(`refused: ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
