#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Parks a parked ticket at needs-input for its lane, with no session: the lane runs it when the merge-slot take of the
 * ticket was refused the same way after a fix, or a third time in a row (lib/take-refusal.mjs). It walks the route of
 * 5-worker/07-analyse.md ("The code kept at needs-input"), the refusal as the question:
 *
 *   park-at-needs-input.mjs --ticket <ID>
 *
 * The lane is FLOW_LANE; the ticket's record in `<lane>.parked.json` gives its worktree (`dir`), its branch and the refusal
 * (`refused.text`, `refused.cause`). It runs from any checkout of the repository, in this order, and every step looks
 * first whether it has run, so a run that was ended or failed goes on from where it stood:
 *
 *   1. question  In the worktree, onto the ticket's file as committed: `## Needs input` gets the refusal first, an
 *                action answered done or not yet, what stood there kept below it; the work log gets its line, the
 *                ticket the status needs-input (flip-task-status.mjs); one commit of the ticket's file. The folder above
 *                the main checkout is cut to `../` in the refusal, the home folder to `~`. Skipped when the ticket reads needs-input at the
 *                branch's tip.
 *   2. update    Only the ticket's update lands, unless origin/<base> reads needs-input for it already, and before the
 *                code is pushed, so no lane claims the ticket while its branch reads needs-input: the ticket's file as
 *                it stands at the branch's tip, committed on `docs/needs-input-<id>`, made afresh from origin/<base> in
 *                the worktree `../<checkout>-board-needs-input-<id>` on every run; the ticket's own line released, then
 *                from there merge-slot.mjs take --ticket <ID>, rebase.mjs, a check that the branch changes the ticket's
 *                file alone, the gate, the push (with a lease on what origin holds), the pull request, its rebase merge
 *                with --match-head-commit, and the release of the line. A failed step after the take releases the
 *                line too.
 *   3. push      The code to the ticket's own branch on origin: the one push that skips the gate, onto that branch
 *                only (keptOnOriginState of ticket-start.mjs names it). Skipped when origin holds the tip.
 *   4. teardown  hook.mjs teardown <ID> from the main checkout: the worktree, the instance, the local branch, the line
 *                and the claim go, the branch stays on origin; then the board worktree and its local branch. A rerun
 *                whose worktree is gone (a stale worktree entry pruned first) pushes what the local branch holds, tears
 *                down and deletes that local branch once origin holds its tip, as soon as origin/<base> reads
 *                needs-input.
 *
 * Exports parkAtNeedsInput (the steps, with run, say and now to replace in specs), needsInputText (the ticket's text
 * with the question and the work-log line, status untouched), needsInputQuestion, boardBranchOf, boardDirOf and
 * PARK_STEPS.
 *
 * A run takes `<lane>.park-<ID>.pid` in the runtime folder (created exclusively, takeLock of lib/park-runs.mjs); while
 * a live park of the same ticket holds it, or while it reads empty for less than a few seconds, another run does
 * nothing and exits 1; a lock of a dead pid, of a pid that is no park of the ticket, or an old empty one is taken over.
 * A SIGTERM ends a run at once and leaves its lock. The lane runs it in a process group of its own and, when it ends
 * that group, removes the lock and releases the ticket's merge-slot line itself, after a grace (ParkRuns of
 * lib/park-runs.mjs); a rerun goes on from the step it reached.
 *
 * Exit codes: 0 parked: the ticket reads needs-input on origin/<base> and the teardown ran. 1 a step failed, named on
 * stderr with its output; the lane runs it again after a backoff, and holds the record after the third failure in a
 * row while origin answers. 2 a usage error, no FLOW_LANE, or no record of the ticket in the lane's parked file.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { envOf } from '../lib/names.mjs';
import { readParked } from '../lib/parked.mjs';
import { dropLock, isParkProcess, parkLockOf, takeLock } from '../lib/park-runs.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { ID_PATTERN, readFrontmatter, ticketPathOf } from '../lib/read-tickets.mjs';
import { flowFile, flowScript, startRoot } from '../lib/roots.mjs';
import { comparablePath } from '../lib/slots.mjs';
import { appendWorkLogLine, localText, refusedLogLine } from '../lib/take-refusal.mjs';
import { worktreesOf } from '../lib/worktrees.mjs';
import { keptOnOriginState } from './ticket-start.mjs';

export const PARK_STEPS = ['question', 'update', 'push', 'teardown'];
const GH_TIMEOUT_MS = 90e3;
const GATE_TIMEOUT_MS = 60 * 60e3;
const SLOT_TIMEOUT_MS = 3 * 60 * 60e3;
const STEP_TIMEOUT_MS = 10 * 60e3;
const STATUS = 'needs-input';

export const boardBranchOf = (id) => `docs/needs-input-${id.toLowerCase()}`;
export const boardDirOf = (main, id) => join(dirname(main), `${basename(main)}-board-needs-input-${id.toLowerCase()}`);

const indent = (text) => String(text).trimEnd().split('\n').map((line) => (line.trim() ? `    ${line}` : '')).join('\n');

export function needsInputQuestion({ ticket, text, cause, branch }) {
  const first = String(text).split('\n').find((line) => line.trim())?.trim() ?? '';
  return [
    `**The question:** Settle what the merge slot refuses for ${ticket}, so that its take passes: ${first} (done / not yet)`,
    '',
    `The lane's \`merge-slot.mjs take --ticket ${ticket}\` was refused${cause ? ` (${cause})` : ''}, and the lane parked the ticket here`,
    "itself, as the flow's 5-worker/15-park.md says. The refusal, as the take wrote it:",
    '',
    indent(text),
    '',
    `The code is kept on \`${branch}\` on origin; the next claim takes it over.`,
  ].join('\n');
}

/**
 * The ticket's text with the question first in `## Needs input`, what stood there kept below it, and the work log its
 * line; null without either section.
 */
export function needsInputText(content, { ticket, text, cause, branch, at = new Date() }) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const heading = /^## Needs input[ \t]*\r?$/m.exec(content);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const next = /^## /m.exec(content.slice(start));
  const end = next ? start + next.index : content.length;
  const kept = content.slice(start, end).trim();
  const question = needsInputQuestion({ ticket, text, cause, branch }).split('\n').join(eol);
  const body = kept ? `${question}${eol}${eol}${kept}` : question;
  const asked = `${content.slice(0, start)}${eol}${eol}${body}${eol}${next ? eol : ''}${content.slice(end)}`;
  const first = String(text).split('\n').find((line) => line.trim())?.trim() ?? '';
  return appendWorkLogLine(asked, refusedLogLine({ line: first, cause: cause ?? 'the take was refused', at }));
}

const statusIn = (content) => {
  try {
    return readFrontmatter(String(content).replace(/^﻿/, '').replace(/\r\n/g, '\n'), 'the ticket').fields.status ?? null;
  } catch {
    return null;
  }
};

function defaultRun(command, args, { cwd, env, timeout = STEP_TIMEOUT_MS, input } = {}) {
  const done = spawnSync(command, args, { cwd, env, timeout, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: done.error ? null : done.status, out: done.stdout ?? '', err: `${done.stderr ?? ''}${done.error ? done.error.message : ''}` };
}

class StepFailed extends Error {
  constructor(step, message) {
    super(`${step}: ${message}`);
    this.code = 1;
  }
}

/**
 * Runs the four steps for `rec`, the lane's parked record. Returns { code, error }: 0 parked, 1 a step failed (its
 * message in `error`).
 */
export function parkAtNeedsInput({ main, lane, rec, env = process.env, run = defaultRun, say = () => {}, now = () => new Date(), keptState = keptOnOriginState }) {
  const id = rec.ticket;
  const path = ticketPathOf(id);
  const git = (cwd, args, opts = {}) => run('git', ['-C', cwd, ...args], { env, ...opts });
  const must = (step, result, what) => {
    if (result.code !== 0) throw new StepFailed(step, `${what} failed (${result.code === null ? 'did not finish' : `exit ${result.code}`}): ${(result.err || result.out).trim().split('\n').slice(-8).join('\n')}`);
    return result.out.trim();
  };
  const script = (cwd, file, args, opts = {}) => run(process.execPath, [flowScript(file), ...args], { cwd, env, ...opts });
  const text = localText(rec.refused?.text ?? rec.refused?.line ?? 'the take was refused', main);
  const cause = rec.refused?.cause ?? null;

  try {
    const branch = rec.branch;
    if (!branch || !rec.dir) throw new StepFailed('question', `the record of ${id} names no ${branch ? 'worktree' : 'branch'}`);
    const tipRef = `refs/heads/${branch}`;
    const tipStatus = () => statusIn(git(main, ['show', `${tipRef}:${path}`]).out);
    const base = baseBranch(main);
    const baseReads = () => {
      must('update', git(main, ['fetch', '-q', 'origin', base], { timeout: STEP_TIMEOUT_MS }), `git fetch origin ${base}`);
      return statusIn(git(main, ['show', `${baseRef(main)}:${path}`]).out) === STATUS;
    };
    git(main, ['worktree', 'prune']);
    const torn = !existsSync(rec.dir);
    if (torn) {
      if (!baseReads()) throw new StepFailed('question', `the worktree ${rec.dir} is gone, and ${baseRef(main)} does not read needs-input for ${id}`);
      say(`teardown: ${id}'s worktree is gone, ${baseRef(main)} reads needs-input`);
    }

    // 1. question, written onto the ticket's file as committed, so a rerun writes it once
    if (!torn && tipStatus() !== STATUS) {
      const on = git(rec.dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']).out.trim();
      if (on !== branch) throw new StepFailed('question', `the worktree ${rec.dir} stands on ${on || 'a detached HEAD'}, not on ${branch}`);
      const committed = must('question', git(rec.dir, ['show', `HEAD:${path}`]), `git show HEAD:${path}`);
      const written = needsInputText(`${committed}\n`, { ticket: id, text, cause, branch, at: now() });
      if (written === null) throw new StepFailed('question', `${path} has no "## Needs input" or no "## Work log" section`);
      writeFileSync(join(rec.dir, path), written);
      must('question', script(rec.dir, 'tickets/flip-task-status.mjs', [STATUS, id, '--root', rec.dir]), 'flip-task-status.mjs');
      must('question', git(rec.dir, ['add', '--', path]), 'git add');
      must('question', git(rec.dir, ['commit', '-q', '-m', `docs(tasks): the lane parks ${id} at needs-input, its take refused (${id})`, '--', path]), 'git commit');
      say(`question: ${id} is at needs-input on ${branch}, the refusal its question`);
    }

    // 2. update: the question on the base branch first, so no lane claims the ticket while its branch reads needs-input
    if (!torn && !baseReads()) landUpdate({ main, id, path, tipRef, git, must, script, run, env, say });
    else if (!torn) say(`update: ${baseRef(main)} reads needs-input for ${id} already`);

    // 3. push, while the local branch stands, the worktree gone or not
    if (git(main, ['rev-parse', '--verify', '--quiet', tipRef]).code === 0) {
      const tip = must('push', git(main, ['rev-parse', '--verify', tipRef]), 'git rev-parse');
      const state = keptState(main, branch, id, tip);
      if (!state.held) {
        if (!state.push) throw new StepFailed('push', state.moved ?? state.unknown ?? `origin's ${branch} cannot be read`);
        const words = state.push.split(' ').slice(1);
        must('push', git(main, words, { timeout: STEP_TIMEOUT_MS }), state.push);
        say(`push: ${branch} on origin keeps the code at ${tip.slice(0, 9)}`);
      }
    }

    // 4. teardown; with the worktree gone the hook leaves the local branch, which goes here once origin holds its tip
    must('teardown', script(main, 'lanes/hook.mjs', ['teardown', id], { timeout: STEP_TIMEOUT_MS }), `hook.mjs teardown ${id}`);
    if (torn && git(main, ['rev-parse', '--verify', '--quiet', tipRef]).code === 0) {
      const tip = must('teardown', git(main, ['rev-parse', '--verify', tipRef]), 'git rev-parse');
      if (!keptState(main, branch, id, tip).held) throw new StepFailed('teardown', `origin does not hold ${branch} at ${tip.slice(0, 9)} -- the local branch stays`);
      must('teardown', git(main, ['branch', '-D', branch]), `git branch -D ${branch}`);
    }
    const board = boardDirOf(main, id);
    if (worktreesOf(main).some((entry) => comparablePath(entry.path) === comparablePath(board))) {
      must('teardown', git(main, ['worktree', 'remove', '--force', board]), `git worktree remove ${board}`);
    }
    if (git(main, ['rev-parse', '--verify', '--quiet', `refs/heads/${boardBranchOf(id)}`]).code === 0) {
      must('teardown', git(main, ['branch', '-D', boardBranchOf(id)]), `git branch -D ${boardBranchOf(id)}`);
    }
    say(`teardown: ${id}'s worktree is gone, ${branch} stays on origin`);
    return { code: 0 };
  } catch (error) {
    if (!(error instanceof StepFailed)) return { code: 1, error: error?.stack ?? String(error) };
    return { code: error.code, error: error.message };
  }
}

function landUpdate({ main, id, path, tipRef, git, must, script, run, env, say }) {
  const branch = boardBranchOf(id);
  const dir = boardDirOf(main, id);
  const listed = worktreesOf(main).find((entry) => comparablePath(entry.path) === comparablePath(dir));
  if (!listed) {
    if (existsSync(dir)) throw new StepFailed('update', `${dir} exists but is no worktree of this repository`);
    must('update', git(main, ['worktree', 'add', '-q', '-B', branch, dir, baseRef(main)]), `git worktree add ${dir}`);
  } else {
    must('update', git(dir, ['reset', '-q', '--hard']), 'git reset --hard');
    must('update', git(dir, ['checkout', '-q', '-B', branch, baseRef(main)]), `git checkout -B ${branch} ${baseRef(main)}`);
  }
  const wanted = must('update', git(main, ['show', `${tipRef}:${path}`]), `git show ${tipRef}:${path}`);
  writeFileSync(join(dir, path), `${wanted}\n`);
  must('update', git(dir, ['add', '--', path]), 'git add');
  must('update', git(dir, ['commit', '-q', '-m', `docs(tasks): ${id} is at needs-input, its take refused (${id})`, '--', path]), 'git commit');
  script(main, 'lanes/merge-slot.mjs', ['release', '--ticket', id]);
  const taken = script(dir, 'lanes/merge-slot.mjs', ['take', '--ticket', id], { timeout: SLOT_TIMEOUT_MS });
  must('update', taken, `merge-slot.mjs take --ticket ${id}`);
  try {
    const rebased = script(dir, 'gate/rebase.mjs', []);
    if (rebased.code !== 0 && rebased.code !== 3) {
      git(dir, ['rebase', '--abort']);
      must('update', rebased, 'rebase.mjs');
    }
    const changed = must('update', git(dir, ['diff', '--name-only', `${baseRef(main)}...HEAD`]), 'git diff --name-only').split('\n').filter(Boolean);
    if (changed.length !== 1 || changed[0] !== path) throw new StepFailed('update', `${branch} changes ${changed.join(', ') || 'nothing'}, not ${path} alone`);
    must('update', script(dir, 'lanes/hook.mjs', ['gate'], { timeout: GATE_TIMEOUT_MS }), 'the gate (hook.mjs gate)');
    const remote = git(dir, ['ls-remote', 'origin', `refs/heads/${branch}`], { timeout: GH_TIMEOUT_MS }).out.split(/\s/)[0] ?? '';
    must('update', git(dir, ['push', `--force-with-lease=refs/heads/${branch}:${remote}`, '-u', 'origin', `HEAD:refs/heads/${branch}`], { timeout: STEP_TIMEOUT_MS }), `git push of ${branch}`);
    const gh = (args) => run('gh', args, { cwd: dir, env, timeout: GH_TIMEOUT_MS });
    const open = () => {
      try {
        return JSON.parse(gh(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number']).out)[0]?.number ?? null;
      } catch {
        return null;
      }
    };
    let number = open();
    if (number === null) {
      const subject = `docs(tasks): ${id} is at needs-input, its take refused (${id})`;
      gh(['pr', 'create', '--base', baseBranch(main), '--head', branch, '--title', subject, '--body', `The lane parks ${id} at needs-input: only its ticket's update lands, its code is kept on its own branch.`]);
      number = open();
    }
    if (number === null) throw new StepFailed('update', `no pull request of ${branch} could be opened or read`);
    const sha = must('update', git(dir, ['rev-parse', 'HEAD']), 'git rev-parse HEAD');
    must('update', git(dir, ['switch', '--detach']), 'git switch --detach');
    const merged = gh(['pr', 'merge', String(number), '--rebase', '--delete-branch', '--match-head-commit', sha]);
    if (merged.code !== 0) {
      const state = /"state"\s*:\s*"(\w+)"/.exec(gh(['pr', 'view', String(number), '--json', 'state']).out)?.[1] ?? null;
      git(dir, ['switch', branch]);
      if (state !== 'MERGED') must('update', merged, `gh pr merge ${number}`);
    }
    say(`update: pull request #${number} landed ${id}'s update on ${baseBranch(main)}`);
  } finally {
    script(dir, 'lanes/merge-slot.mjs', ['release', '--ticket', id]);
  }
}

function main(argv) {
  const at = argv.indexOf('--ticket');
  const id = at === -1 ? null : argv[at + 1];
  const usage = `usage: park-at-needs-input.mjs --ticket <ID>   (FLOW_LANE names the lane; see ${flowFile('.claude-flow/rules/flow/5-worker/15-park.md')})`;
  if (!id || !ID_PATTERN.test(id) || argv.length !== 2) {
    process.stderr.write(`${usage}\n`);
    return 2;
  }
  const lane = envOf('LANE');
  if (!lane) {
    process.stderr.write(`FLOW_LANE is not set: only a lane parks its ticket at needs-input.\n${usage}\n`);
    return 2;
  }
  const root = startRoot();
  const rec = readParked(root, lane).find((one) => one.ticket === id);
  if (!rec) {
    process.stderr.write(`${lane} has no parked record of ${id} -- nothing to park.\n`);
    return 2;
  }
  const lock = parkLockOf(runtimeOf(root), lane, id);
  if (!takeLock(lock, { holds: (holder) => isParkProcess(holder, id) })) {
    process.stderr.write(`[park] another park of ${id} runs -- nothing was done\n`);
    return 1;
  }
  try {
    const result = parkAtNeedsInput({ main: root, lane, rec, say: (line) => process.stdout.write(`[park] ${line}\n`) });
    if (result.error) process.stderr.write(`[park] ${result.error}\n`);
    return result.code;
  } finally {
    dropLock(lock, process.pid);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
