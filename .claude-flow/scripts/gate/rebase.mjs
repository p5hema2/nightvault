#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Rebases a ticket branch onto origin/<base> while its lane holds the merge slot, then regenerates the generated files
 * and commits them. `--check` judges, before the merge, whether the branch may be merged as it stands.
 *
 * rebase.mjs [--root <dir>]
 *   Runs in the ticket's worktree: --root names it, else the git top level of the working directory. Refused, exit 1:
 *   a ticket in work that started from another base branch than the configured one; the base branch or a detached
 *   HEAD; a stacked branch whose base ticket is not delivered (uat, done) on origin/<base>, before the slot is read,
 *   with the way to wait named for a base ticket at todo, reopened or needs-input; a slot that is not this lane's (its
 *   queue line first, for a ticket of the branch or for none); a dirty tree; a git fetch --prune origin
 *   that fails. It runs that fetch and rebases with the flow's merge driver, merge.conflictStyle=diff3 and
 *   merge.directoryRenames=true. A stacked branch goes --onto origin/<base> from its stackedOn tip; a tip that is no
 *   ancestor of HEAD is dropped from the marker first. Run during a rebase stopped onto the current origin/<base>, it
 *   resumes it; any other stopped rebase is refused. Stops on ticket frontmatter stamps and on a directory rename split
 *   are settled and continued. Any other conflict names each file with its hunks and the path out of the slot
 *   (conflictText): abort, release, the rebase outside the slot, take again at the end of the queue; exit 1.
 *   Once through, it drops stackedOn from the marker, runs the project's generate command (unset: none) and commits what it changed. When origin/<base>
 *   moved past the old base (kept in flow-rebase-base.json in the git dir until a run goes through), it pipes the changed
 *   paths to the rebuild command, adding --docs=<reason> when the branch's own change takes the docs path.
 *   Exit 0: through. Exit 3: through, and the rebuild command asks for a rebuild. Exit 1: refused or stopped.
 *
 * rebase.mjs --check [--subject "<subject>"] [--root <dir>]
 *   Rebases and commits nothing. Refused, exit 1: base drift, the base branch or a detached HEAD, as above; with
 *   --subject, a squash subject that is not one line `type(scope): … (ID)` (a `!` before the colon allowed), names no
 *   ticket of the branch, or fails the project's git_hooks.commit-msg where one is set (no length is refused); a slot
 *   that is not this lane's; a failed fetch; after the fetch, a missing upstream or one that differs from HEAD (push
 *   first); an origin/<base> that moved past the branch's base. Exit 0 when all of it holds.
 *
 * --subject is valid only with --check. Unknown flags, stray arguments and --flag=value are refused, exit 1.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { DRIVER_WORDS, FILES, driverConfigArgs, removeStateFile, stateFileIn } from '../lib/names.mjs';
import { readTypedOr, writeTyped } from '../lib/typed.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

import { ticketIdsFromBranch, ticketIdsOfSubject } from '../lib/branch-tickets.mjs';
import { flowCommand, flowFile, projectRoot } from '../lib/roots.mjs';
import {
  TASK_PREFIX,
  TICKET_PATH_PATTERN,
  ticketPathOf,
} from '../lib/read-tickets.mjs';
import { ticketsOnBase } from '../lib/plan.mjs';
import { resolveStampConflicts } from '../lib/ticket-time.mjs';
import { TargetError, gitPaths, mainCheckoutRoot } from '../lib/slots.mjs';
import { HookMissing, hookCommands, hookText, runHook, shown, spawnArguments } from '../lib/sandbox.mjs';
import { checkCommitMessage, commitMessageHook, hookProblems } from '../lib/commit-message.mjs';
import { commandEnv } from '../lib/flow-config.mjs';
import { assertBase, baseBranch, baseRef } from '../lib/base-branch.mjs';
import { dropStackedOn, readMarker, stackedOnOf } from '../lib/worktrees.mjs';
import { DELIVERED_STATUSES } from '../lib/board-vocabulary.mjs';
import { classify, currentPaths, docsOnlyRule } from './push-scope.mjs';
import {
  RefusalError as SlotRefusalError,
  callerCheckout,
  laneOf,
  slotRefusal,
  slotState,
} from '../lanes/merge-slot.mjs';

const MAX_BUFFER = 64 * 1024 * 1024;

const DRIVER_ARGS = [
  ...driverConfigArgs(),
  '-c',
  'merge.conflictStyle=diff3',
  '-c',
  'merge.directoryRenames=true',
];
const DRIVER_CONTINUE =
  `git ${DRIVER_WORDS} -c merge.conflictStyle=diff3 -c merge.directoryRenames=true rebase --continue`;
const PUSH = 'git push --force-with-lease --force-if-includes -u origin HEAD';

export const REBUILD_EXIT = 3;
const BASE_FILE = FILES.rebaseBase;
const MAX_REPLAYED_STOPS = 1000;
const UNMERGED_CODES = /^(DD|AU|UD|UA|DU|AA|UU) /;

export class RefusalError extends Error {}

export function gitChildEnv() {
  return { ...process.env, LC_ALL: 'C', LANGUAGE: '' };
}

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: MAX_BUFFER,
    env: gitChildEnv(),
  });
}

function toText(v) {
  return Buffer.isBuffer(v) ? v.toString('utf-8') : typeof v === 'string' ? v : '';
}

function detail(errLike) {
  const text = `${toText(errLike?.stdout)}\n${toText(errLike?.stderr)}`;
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const reasonLine = lines.find((l) => /^(error:|fatal:|hint:|CONFLICT)/i.test(l));
  if (reasonLine) return reasonLine;
  if (lines.length) return lines[lines.length - 1];
  return String(errLike?.message ?? errLike).trim();
}

export function resolveRoot(argv) {
  const at = argv.indexOf('--root');
  if (at !== -1) return resolve(argv[at + 1]);
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitChildEnv(),
    }).trim();
  } catch {
    return process.cwd();
  }
}

function statusLines(root) {
  return git(root, ['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean);
}

export function workingTreeDirty(root) {
  return statusLines(root);
}

export function fetchPrune(root) {
  try {
    git(root, ['fetch', '--prune', 'origin']);
  } catch (err) {
    throw new RefusalError(`git fetch --prune origin failed -- no rebase without a current view.\n${detail(err)}`);
  }
}

export function listUnmerged(root) {
  return git(root, ['status', '--porcelain=v1', '--untracked-files=no'])
    .split('\n')
    .filter((line) => UNMERGED_CODES.test(line))
    .map((line) => line.slice(3));
}

const headName = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();

function rebasedBranch(root) {
  try {
    const name = readFileSync(join(gitPaths(root).gitDir, 'rebase-merge', 'head-name'), 'utf-8').trim();
    return name.startsWith('refs/heads/') ? name.slice('refs/heads/'.length) : null;
  } catch {
    return null;
  }
}

function rebasedOnto(root) {
  try {
    return readFileSync(join(gitPaths(root).gitDir, 'rebase-merge', 'onto'), 'utf-8').trim();
  } catch {
    return null;
  }
}

function currentBranch(root) {
  const name = headName(root);
  return name === 'HEAD' ? (rebasedBranch(root) ?? name) : name;
}

function stoppedRebase(root) {
  try {
    const { gitDir } = gitPaths(root);
    return ['rebase-merge', 'rebase-apply'].find((name) => existsSync(join(gitDir, name))) ?? null;
  } catch {
    return null;
  }
}

function refuseOffBranch(root) {
  const branch = headName(root);
  const stopped = branch === 'HEAD' ? stoppedRebase(root) : null;
  if (stopped) {
    throw new RefusalError(
      [
        `a rebase is stopped here (${stopped} is in the git dir) -- HEAD is detached because of it, not because the branch was left.`,
        'Holding the slot, abort it (`git rebase --abort`) and leave the slot: a conflict in a hand-written file always leaves it (release).',
        'Outside the slot, resolve the conflicts, `git add` the result, then continue WITH the driver flag --',
        `  ${DRIVER_CONTINUE}`,
        '-- and queue again with take --ticket <ID>.',
      ].join('\n'),
    );
  }
  if (branch === baseBranch(root) || branch === 'HEAD') {
    throw new RefusalError(
      `${branch === 'HEAD' ? 'a detached HEAD' : branch} is not a branch to rebase and force-push -- switch to the ticket's branch first.`,
    );
  }
}

function branchTickets(root) {
  try {
    return ticketIdsFromBranch(currentBranch(root));
  } catch {
    return [];
  }
}

function commitSubject(root) {
  const base = 'docs(tasks): regenerate the generated files after a rebase';
  const ids = branchTickets(root);
  return ids.length ? `${base} (${ids.join(', ')})` : base;
}

function slotRefusalFor(root, doing) {
  try {
    const lane = laneOf(callerCheckout(root));
    const tickets = branchTickets(root);
    return slotRefusal(slotState(root, lane, { tickets }), { lane, tickets, doing });
  } catch (err) {
    if (err instanceof SlotRefusalError) throw new RefusalError(err.message);
    throw err;
  }
}

const FAILURE_LINES = 12;

function failureTail(run) {
  const lines = (text) => toText(text).split('\n').map((line) => line.trimEnd()).filter((line) => line.trim());
  const err = lines(run.stderr);
  return (err.length ? err : lines(run.stdout)).slice(-FAILURE_LINES).join('\n');
}

function runGenerate(root) {
  let commands;
  try {
    commands = hookCommands('generate', { root });
  } catch (err) {
    if (err instanceof HookMissing) return;
    if (err instanceof TargetError) throw new RefusalError(`the \`generate\` command cannot be read -- ${err.message}`);
    throw err;
  }
  for (const argv of commands) {
    const [program, ...rest] = argv;
    const { command, args, shell } = spawnArguments(program, rest);
    const run = spawnSync(command, args, { cwd: root, env: commandEnv(process.env, root), shell, encoding: 'utf-8', maxBuffer: MAX_BUFFER });
    if (!run.error && run.status === 0) continue;
    const failure = run.error ? `${run.error.code === 'ENOENT' ? 'could not start' : 'failed'}: ${run.error.message}` : run.signal ? `killed by ${run.signal}` : `exited ${run.status}`;
    const named = commands.length === 1 ? hookText('generate', { root }) : shown(argv);
    throw new RefusalError(`the \`generate\` command failed after the rebase (${failure}) -- ${named}\n${failureTail(run)}`);
  }
}

export function regenerate(root) {
  runGenerate(root);
  return statusLines(root).map((line) => line.slice(3));
}

function settleBoardConflicts(root) {
  const unmerged = listUnmerged(root);
  const merged = new Map();
  for (const path of unmerged.filter((own) => TICKET_PATH_PATTERN.test(own))) {
    const text = resolveStampConflicts(readFileSync(join(root, path), 'utf-8'));
    if (text !== null) merged.set(path, text);
  }
  if (merged.size === 0) return null;
  for (const [path, text] of merged) {
    writeFileSync(join(root, path), text);
    git(root, ['add', '--', path]);
  }
  if (!unmerged.every((path) => merged.has(path))) return null;
  return continueRebase(root);
}

function continueRebase(root) {
  return spawnSync('git', [...DRIVER_ARGS, 'rebase', '--continue'], {
    cwd: root,
    encoding: 'utf-8',
    env: { ...gitChildEnv(), GIT_EDITOR: 'true' },
  });
}

const STILL_STOPPED = { status: 1, stdout: '', stderr: '' };

function resumeStoppedRebase(root) {
  if (listUnmerged(root).length === 0) return continueRebase(root);
  return settleBoardConflicts(root) ?? STILL_STOPPED;
}

function continueSplitStop(root, stop) {
  if (!stoppedRebase(root) || listUnmerged(root).length) return null;
  if (!/CONFLICT \(directory rename split\)/.test(`${stop.stdout ?? ''}${stop.stderr ?? ''}`)) return null;
  return continueRebase(root);
}

function branchScope(root) {
  try {
    return classify(currentPaths(root), docsOnlyRule(root));
  } catch (err) {
    throw new RefusalError(`the rebase is through, but the branch's own change cannot be classified -- ${detail(err)}`);
  }
}

function commitExists(root, sha) {
  try {
    git(root, ['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function isAncestor(root, ancestor, descendant) {
  try {
    git(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}


export function recordOldBase(root) {
  let file;
  try {
    file = stateFileIn(gitPaths(root).gitDir, BASE_FILE);
  } catch {
    return { file: null, base: null };
  }
  const branch = currentBranch(root);
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const stored = readTypedOr(file, 'flow-rebase-base');
  if (stored) {
    const current =
      stored.branch === branch &&
      stored.orig !== head &&
      commitExists(root, stored.base) &&
      isAncestor(root, stored.base, head);
    if (current) return { file, base: stored.base };
  }
  removeStateFile(file);
  let base;
  try {
    base = git(root, ['merge-base', 'HEAD', baseRef(root)]).trim();
  } catch {
    return { file, base: null };
  }
  writeTyped(file, 'flow-rebase-base', { base, orig: head, branch });
  return { file, base };
}

function rebuildHook(root) {
  let start;
  try {
    start = mainCheckoutRoot(root);
  } catch {
    start = root;
  }
  try {
    hookCommands('rebuild', { root: start });
    return { start };
  } catch (err) {
    if (!(err instanceof TargetError)) throw err;
    throw new RefusalError(`the rebase is through, but the base branch's changes cannot be checked -- ${err.message}`);
  }
}

export function reportRebuild(root, { file, base }) {
  let paths = [];
  if (base) {
    try {
      const head = git(root, ['rev-parse', baseRef(root)]).trim();
      if (head !== base) paths = git(root, ['diff', '--name-only', '--no-renames', base, head]).split('\n').filter(Boolean);
    } catch (err) {
      throw new RefusalError(
        `the rebase is through, but the old and the new base cannot be compared -- ${detail(err)}`,
      );
    }
  }
  const hook = paths.length ? rebuildHook(root) : null;
  const start = hook?.start ?? null;
  let exit = 0;
  if (start) {
    const args = [];
    const branch = branchScope(root);
    if (branch.scope === 'docs') args.push(`--docs=${branch.reason}`);
    const run = runHook('rebuild', { root: start, cwd: root, args, input: `${paths.join('\n')}\n` });
    if (run.status === REBUILD_EXIT) exit = REBUILD_EXIT;
    else if (!run.ok) {
      throw new RefusalError(`the rebase is through, but the \`rebuild\` hook failed (${run.failure}) -- ${run.command}`);
    }
  }
  if (file) removeStateFile(file);
  return exit;
}

function stackedBase(root) {
  const stacked = stackedOnOf(readMarker(root));
  if (!stacked) return null;
  if (!commitExists(root, stacked.tip) || !isAncestor(root, stacked.tip, 'HEAD')) {
    dropStackedOn(root);
    return null;
  }
  return stacked;
}

export const WAITING_STATUSES = ['todo', 'reopened', 'needs-input'];

/** The way to wait for a stacked base ticket that is still to be built: none for any other status. */
export function waitingAdvice({ me, stacked, status, ref }) {
  if (!WAITING_STATUSES.includes(status ?? '')) return [];
  return [
    `${stacked.ticket} is \`${status}\`: ${me} waits until ${stacked.ticket} lands, or is rebased by hand onto ${ref} without ${stacked.ticket}'s commits`,
    `(\`git rebase --onto ${ref} ${stacked.tip}\`, then resolve) and its marker's stackedOn dropped.`,
  ];
}

function refuseUnlandedBase(root, stacked) {
  let status;
  try {
    status = ticketsOnBase(root).get(stacked.ticket)?.status;
  } catch (err) {
    throw new RefusalError(`could not read ${stacked.ticket} on ${baseRef(root)} -- ${detail(err)}`);
  }
  if (DELIVERED_STATUSES.includes(status)) return;
  const me = branchTickets(root)[0] ?? 'this ticket';
  const way = waitingAdvice({ me, stacked, status, ref: baseRef(root) });
  throw new RefusalError(
    [
      `${me} is stacked on ${stacked.ticket} (${stacked.branch}), which has not landed -- it is \`${status ?? 'unknown'}\` on ${baseRef(root)}, not \`uat\` or \`done\`.`,
      `Nothing was rebased: a stacked branch moves onto ${baseRef(root)} only after ${stacked.ticket} is merged.`,
      `Release your line (\`${flowCommand('lanes/merge-slot.mjs')} release --ticket ${me}\`) and queue again behind ${stacked.ticket}: \`${flowCommand('lanes/merge-slot.mjs')} take --ticket ${me}\`.`,
      ...way,
    ].join('\n'),
  );
}

const SLOT_CMD = flowCommand('lanes/merge-slot.mjs');

export function hunksOf(root, path) {
  try {
    return Math.max(1, readFileSync(join(root, path), 'utf-8').split('\n').filter((line) => line.startsWith('<<<<<<< ')).length);
  } catch {
    return 1;
  }
}

function conflictRefusal(root, unmerged) {
  return conflictText({
    files: unmerged.map((path) => ({ path, hunks: hunksOf(root, path) })),
    id: branchTickets(root)[0],
    base: baseRef(root),
  });
}

/**
 * The stop on a conflict in a hand-written file: the files with their hunks, and the path out of the slot alone --
 * abort, release, the rebase outside the slot, take again. It offers no way to settle the conflict inside.
 */
export function conflictText({ files, id, base }) {
  const total = files.reduce((sum, { hunks }) => sum + hunks, 0);
  const release = id ? `${SLOT_CMD} release --ticket ${id}` : `${SLOT_CMD} release`;
  const take = `${SLOT_CMD} take --ticket ${id ?? '<ID>'}`;
  return [
    'the rebase stopped -- conflicts outside the generated files:',
    ...files.map(({ path, hunks }) => `  ${path} (${hunks} ${hunks === 1 ? 'hunk' : 'hunks'})`),
    `  ${total} ${total === 1 ? 'hunk' : 'hunks'} in ${files.length} ${files.length === 1 ? 'file' : 'files'}`,
    '',
    'A conflict in a hand-written file always leaves the slot, so the line behind you lands first. At once, in this order:',
    `  1. \`git rebase --abort\`, then \`${release}\``,
    `  2. outside the slot, in this worktree: \`git ${DRIVER_WORDS} -c merge.conflictStyle=diff3 -c merge.directoryRenames=true rebase ${base}\`;`,
    '     resolve, run the targeted suites of the touched area, no full gate yet',
    `  3. \`${take}\` again, at the end of the queue -- the landing then needs only a clean \`rebase.mjs\` and the gate`,
  ].join('\n');
}

function refuseChangedBase(root) {
  try {
    assertBase(root);
  } catch (err) {
    if (err instanceof TargetError) throw new RefusalError(err.message);
    throw err;
  }
}

export function runRebase(root) {
  refuseChangedBase(root);
  const resumed =
    headName(root) === 'HEAD' &&
    rebasedBranch(root) !== null &&
    rebasedOnto(root) === git(root, ['rev-parse', baseRef(root)]).trim();
  if (!resumed) refuseOffBranch(root);
  if (!resumed) fetchPrune(root);
  const stacked = resumed ? null : stackedBase(root);
  if (stacked) refuseUnlandedBase(root, stacked);
  const unheld = slotRefusalFor(root, 'rebase a ticket branch');
  if (unheld) throw new RefusalError(unheld);
  const dirty = resumed ? [] : workingTreeDirty(root);
  if (dirty.length) {
    throw new RefusalError(
      [
        'the working tree has changes -- rebase refuses to run over them:',
        ...dirty.map((l) => `  ${l}`),
        '',
        'Commit or stash them first.',
      ].join('\n'),
    );
  }

  const oldBase = recordOldBase(root);

  let result = resumed
    ? resumeStoppedRebase(root)
    : spawnSync('git', [...DRIVER_ARGS, 'rebase', ...(stacked ? ['--onto', baseRef(root), stacked.tip] : [baseRef(root)])], {
        cwd: root,
        encoding: 'utf-8',
        env: gitChildEnv(),
      });

  for (let stops = 0; result.status !== 0 && stops < MAX_REPLAYED_STOPS; stops++) {
    const next = settleBoardConflicts(root) ?? continueSplitStop(root, result);
    if (!next) break;
    result = next;
  }

  if (result.status !== 0) {
    const unmerged = listUnmerged(root);
    if (unmerged.length) throw new RefusalError(conflictRefusal(root, unmerged));
    throw new RefusalError(`git rebase ${baseRef(root)} failed.\n${detail(result)}`);
  }
  if (dropStackedOn(root) || stacked) {
    console.log(
      `[rebase] ${stacked ? `${stacked.ticket} has landed -- the branch moved from ${stacked.tip.slice(0, 9)} onto ${baseRef(root)}, ` : 'the stacked base is through, '}its commits only.`,
    );
  }

  const changed = regenerate(root);
  if (changed.length === 0) {
    console.log(`[rebase] rebased onto ${baseRef(root)} -- the generated files already matched, nothing to commit.`);
    return reportRebuild(root, oldBase);
  }

  git(root, ['add', '-A', '--', ...changed]);
  const subject = commitSubject(root);
  try {
    git(root, ['commit', '-m', subject]);
  } catch (err) {
    throw new RefusalError(`could not commit the regenerated files -- ${detail(err)}`);
  }
  console.log(`[rebase] rebased onto ${baseRef(root)} -- regenerated and committed: ${changed.join(', ')}`);
  return reportRebuild(root, oldBase);
}

function resolveUpstream(root) {
  try {
    return git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
  } catch {
    const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    return `origin/${branch}`;
  }
}

const REPO_ROOT = projectRoot();
const SUBJECT_SHAPE = /^[a-z]+\([^()\s]+\)!?: \S/;

export function subjectProblems(subject, { tickets = [], root = REPO_ROOT } = {}) {
  if (/[\r\n]/.test(subject))
    return ["the subject is one line: the body stays the list of the branch's commit messages."];
  if (!subject.trim()) return ['the subject is empty: `--subject "<type(scope): … (ID)>"` takes the squash subject.'];
  const problems = [];
  if (!SUBJECT_SHAPE.test(subject))
    problems.push(
      'the subject has the form `type(scope): what the change does (Ticket-ID)`: no type(scope) before the colon.',
    );
  const named = ticketIdsOfSubject(subject);
  if (!named.length) {
    problems.push(`the subject ends with no ticket ID in parentheses, like \`(${TASK_PREFIX}-12)\`.`);
  } else if (tickets.length && !named.some((id) => tickets.includes(id))) {
    problems.push(`the subject names ${named.join(', ')}, and the branch names ${tickets.join(', ')}.`);
  }
  const verdict = checkCommitMessage(root, subject);
  if (verdict.failed) problems.push(verdict.output);
  else if (!verdict.ok) problems.push("the project's commit-msg hook refuses it:", ...hookProblems(verdict.output));
  return problems;
}

function checkSubject(root, subject) {
  const problems = subjectProblems(subject, { tickets: branchTickets(root), root });
  if (problems.length) {
    console.error('[rebase --check] the squash subject is refused:');
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('Fix the subject, and check again before the merge.');
    return 1;
  }
  console.log(
    commitMessageHook(root) !== null
      ? "[rebase --check] the squash subject passes the project's commit-msg hook and names a ticket of the branch."
      : '[rebase --check] the squash subject has the form `type(scope): … (ID)` and names a ticket of the branch.',
  );
  return 0;
}

export function runCheck(root, { subject = null } = {}) {
  refuseChangedBase(root);
  refuseOffBranch(root);
  if (subject !== null) {
    const refused = checkSubject(root, subject);
    if (refused) return refused;
  }
  const unheld = slotRefusalFor(root, 'merge');
  if (unheld) {
    console.error(`[rebase --check] the merge slot is not this lane's:\n${unheld}`);
    console.error(
      'If its line was removed, take the slot again, then rebase, push and check again.',
    );
    return 1;
  }
  fetchPrune(root);

  const upstream = resolveUpstream(root);
  let upstreamSha;
  try {
    upstreamSha = git(root, ['rev-parse', '--verify', '--quiet', upstream]).trim();
  } catch {
    console.error(`[rebase --check] ${upstream} does not exist -- push first: ${PUSH}`);
    return 1;
  }
  const headSha = git(root, ['rev-parse', 'HEAD']).trim();
  if (upstreamSha !== headSha) {
    console.error(`[rebase --check] HEAD is not what ${upstream} holds -- push first: ${PUSH}`);
    return 1;
  }

  const r = spawnSync('git', ['merge-base', '--is-ancestor', baseRef(root), upstream], {
    cwd: root,
    env: gitChildEnv(),
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf-8',
  });
  if (r.status === 0) {
    console.log(`[rebase --check] ${baseRef(root)} is still the branch's base.`);
    return 0;
  }
  if (r.status !== 1) {
    throw new RefusalError(`git merge-base --is-ancestor ${baseRef(root)} ${upstream} failed.\n${detail(r)}`);
  }
  let count = '?';
  try {
    count = git(root, ['rev-list', '--count', `${upstream}..${baseRef(root)}`]).trim();
  } catch {}
  console.error(
    `[rebase --check] ${baseRef(root)} has moved ${count} commit(s) ahead of the branch's base -- ` +
      `run ${flowFile('gate/rebase.mjs')} again, push, and check again.`,
  );
  return 1;
}

function reportRefusal(err) {
  console.error('');
  console.error(`  ${err.message}`);
  console.error('');
}

const USAGE = `usage: ${flowCommand('gate/rebase.mjs')} [--check [--subject "<subject>"]] [--root <dir>]`;

export function parseArguments(argv) {
  const parsed = { check: false, subject: null, problems: [] };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--check') {
      parsed.check = true;
    } else if (arg === '--subject') {
      const value = argv[at + 1];
      if (value === undefined || value.startsWith('--')) {
        parsed.subject = '';
      } else {
        parsed.subject = value;
        at += 1;
      }
    } else if (arg === '--root') {
      if (argv[at + 1] === undefined) parsed.problems.push('--root needs a directory.');
      at += 1;
    } else if (/^--(subject|root)=/.test(arg)) {
      const flag = arg.slice(0, arg.indexOf('='));
      parsed.problems.push(`${flag}=… is not understood: write ${flag} "<value>", the value after a space.`);
    } else {
      parsed.problems.push(arg.startsWith('-') ? `unknown flag ${arg}.` : `unexpected argument ${arg}.`);
    }
  }
  return parsed;
}

function main() {
  migrateFlowState();
  const argv = process.argv.slice(2);
  const parsed = parseArguments(argv);
  if (parsed.problems.length) {
    console.error(['', ...parsed.problems.map((problem) => `  ${problem}`), `  ${USAGE}`, ''].join('\n'));
    process.exit(1);
  }
  const root = resolveRoot(argv);
  const { subject } = parsed;
  if (subject !== null && !parsed.check) {
    console.error(`\n  --subject belongs to --check: \`${flowCommand('gate/rebase.mjs')} --check --subject "<subject>"\`.\n`);
    process.exit(1);
  }

  if (parsed.check) {
    try {
      process.exit(runCheck(root, { subject }));
    } catch (err) {
      if (!(err instanceof RefusalError)) throw err;
      reportRefusal(err);
      process.exit(1);
    }
    return;
  }

  try {
    const code = runRebase(root);
    if (code) process.exit(code);
  } catch (err) {
    if (!(err instanceof RefusalError)) throw err;
    reportRefusal(err);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
