#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Runs the board's work verbs on one row of Live › Worktrees and sandboxes: it removes a worktree or a folder git no
 * longer knows, or stops or removes a sandbox. It runs inside the repository and acts for its main checkout. Each verb
 * checks before it acts and refuses with the reason. The board runs each verb for its button of the same name.
 *
 *   work-act.mjs remove-worktree <dir>
 *     <dir> is the path of a worktree git lists, never the main checkout or the master run's worktree. Refused while a
 *     worktree lies inside it, `git fetch --prune origin` fails, the processes of this machine cannot be read or one
 *     works in it, or it holds a commit no remote branch holds or what it holds cannot be read. `teardownWorktree`
 *     then refuses as the teardown does (uncommitted changes, a folder a Docker bind made as root, a sandbox it cannot
 *     take down), and takes down its sandbox, the worktree, its slot and its branch; a branch not merged into the base
 *     is kept, and the output says so. Once the folder is gone, the other compose projects whose working directory lay
 *     in it are removed too.
 *   work-act.mjs remove-folder <dir>
 *     <dir> is the absolute path of a folder git no longer knows, next to the main checkout and named like its
 *     worktrees (`leftoverRefusal`). Refused while it is gone already, a worktree lies inside it, the processes of
 *     this machine cannot be read or one works in it, the instance registry names it or its instance has containers.
 *     Then it is removed.
 *   work-act.mjs stop-sandbox <project>
 *     Runs the sandbox's `halt` verb for <project>; its data stays.
 *   work-act.mjs remove-sandbox <project>
 *     Runs the sandbox's `remove` verb for <project>, its data with it.
 *     <project> is a compose project whose name starts with `<repo>-`, <repo> being the main checkout's folder name as
 *     a slug. Both sandbox verbs are refused while a master run works with <project>, or the project names no
 *     `halt` or `remove` verb.
 *
 * Progress goes to stdout.
 * Exit 0: done. Exit 1: refused, the reason on stderr; or something left behind, each item a `left:` line on stderr.
 * Exit 2: a usage error, a working directory outside a repository, or a <project> not named for this repository.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { masterRunWorktreeOf, readLock } from '../scripts/lanes/master-run.mjs';
import { baseRef } from '../scripts/lib/base-branch.mjs';
import { BOARD_FOLDER } from '../scripts/lib/flow-folder.mjs';
import { flowCommand } from '../scripts/lib/roots.mjs';
import { COMPOSE_WORKING_DIR_LABEL, VerbMissing, composeDir, haltSandbox, hookText, removeSandbox } from '../scripts/lib/sandbox.mjs';
import { TargetError, canonical, comparablePath, gitPaths, mainCheckoutRoot, projectOf, registeredInstances } from '../scripts/lib/slots.mjs';
import {
  describeBytes,
  fetchOrigin,
  folderBytes,
  leftoverLine,
  leftoverRefusal,
  readMarker,
  removeLeftover,
  slotOfWorktree,
  teardownWorktree,
  worktreesOf,
} from '../scripts/lib/worktrees.mjs';
import { processesUnder } from './git.mjs';

const dockerLines = (args) => {
  const run = spawnSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (run.error || run.status !== 0) return [];
  return run.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
};

export const USAGE =
  `usage: ${flowCommand(`${BOARD_FOLDER}/work-act.mjs`)} remove-worktree <dir> | remove-folder <dir> | stop-sandbox <project> | remove-sandbox <project>`;

const say = (line) => process.stdout.write(`${line}\n`);
const same = (a, b) => comparablePath(a) === comparablePath(b);

class Refused extends Error {}

const composeDirOf = (root, dir) => {
  const rel = composeDir(root);
  return rel ? join(dir, rel) : null;
};

const projectsOf = (mainRoot, dir) => {
  const own = composeDirOf(mainRoot, dir);
  if (!own) return [];
  return [...new Set(dockerLines(['ps', '-a', '--filter', `label=${COMPOSE_WORKING_DIR_LABEL}=${own}`, '--format', '{{.Label "com.docker.compose.project"}}']))];
};

function masterRunGuard(mainRoot, project) {
  if (!readLock(mainRoot)) return;
  const run = masterRunWorktreeOf(mainRoot);
  const own = composeDirOf(mainRoot, run);
  const dirs = dockerLines(['ps', '-a', '--filter', `label=com.docker.compose.project=${project}`, '--format', `{{.Label "${COMPOSE_WORKING_DIR_LABEL}"}}`]);
  const registered = registeredInstances(gitPaths(mainRoot).commonDir).some((one) => one.project === project && same(one.root, run));
  if (registered || (own && dirs.some((dir) => same(dir, own)))) {
    throw new Refused(`a master run works with ${project} now -- nothing was changed`);
  }
}

const lines = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

function askSandbox(mainRoot, verb, project, purpose) {
  const run = verb === 'halt' ? haltSandbox : removeSandbox;
  let result;
  try {
    result = run(project, { root: mainRoot });
  } catch (error) {
    if (error instanceof VerbMissing) throw new Refused(`${error.message}, so the board cannot ${purpose}`);
    if (error instanceof TargetError) throw new Refused(error.message);
    throw error;
  }
  for (const line of lines(result.stdout)) say(line);
  if (result.ok) return [];
  return [result.line || `the sandbox's \`${verb}\` verb failed${result.status === null ? '' : ` (exit ${result.status})`}`];
}

function unpushedIn(dir) {
  const run = spawnSync('git', ['-C', dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes'], { encoding: 'utf8' });
  return run.status === 0 ? Number(run.stdout.trim()) : null;
}

export function removeWorktree(mainRoot, dir) {
  const paths = gitPaths(mainRoot);
  const listed = worktreesOf(mainRoot);
  const entry = listed.find((one) => same(one.path, dir));
  if (!entry) throw new Refused(`${dir} is no worktree of this repository any more -- nothing was removed`);
  if (same(entry.path, listed[0]?.path ?? mainRoot)) throw new Refused('the main checkout is never removed');
  if (same(dir, masterRunWorktreeOf(mainRoot))) throw new Refused("the master run's worktree is not removed from the board; its instance can be stopped");
  const inner = listed.find((one) => comparablePath(one.path).startsWith(`${comparablePath(dir)}/`));
  if (inner) throw new Refused(`the worktree ${inner.path} lies inside ${dir} -- nothing was removed`);
  const failed = fetchOrigin(mainRoot);
  if (failed) throw new Refused(`git fetch --prune origin failed (${String(failed).split('\n')[0]}), so what origin holds is unknown -- nothing was removed`);
  const unused = () => {
    if (!existsSync(dir)) return;
    const users = processesUnder([dir])?.get(dir);
    if (!users) throw new Refused('the processes of this machine cannot be read, so nothing proves the worktree unused -- nothing was removed');
    if (users.length) {
      throw new Refused(`processes work in ${dir} -- nothing was removed:\n${users.map((one) => `  pid ${one.pid}: ${one.comm}`).join('\n')}`);
    }
    const unpushed = unpushedIn(dir);
    if (unpushed !== 0) {
      throw new Refused(
        unpushed === null
          ? `what ${dir} holds cannot be read -- nothing was removed`
          : `${dir} has ${unpushed} commit(s) no branch on origin holds -- nothing was removed`,
      );
    }
  };
  unused();
  const projects = projectsOf(mainRoot, dir);
  const marker = readMarker(dir);
  const branch = marker?.branch ?? entry.branch ?? null;
  const slot = existsSync(dir) ? slotOfWorktree(gitPaths(dir)) : null;
  const slotProject = slot === null ? null : (registeredInstances(paths.commonDir).find((one) => one.slot === slot)?.project ?? null);
  const base = { mainRoot, commonDir: paths.commonDir, dir, slot, log: say };
  const kept = [];
  let result = teardownWorktree({ ...base, branch });
  if (result.refusal && /is not merged into/.test(result.refusal)) {
    kept.push(
      branch
        ? `kept the branch ${branch}: it is not merged into ${baseRef(mainRoot)} (its commits are on a branch of origin)`
        : `the worktree's commit is not merged into ${baseRef(mainRoot)}; a branch of origin holds it`,
      ...result.refusal
        .split('\n')
        .slice(1, -1)
        .map((line) => `  ${line.trim()}`),
    );
    unused();
    result = teardownWorktree({ ...base, branch: null, verifyMerged: false });
  }
  if (result.refusal) throw new Refused(result.refusal);
  for (const line of kept) say(line);
  if (existsSync(dir)) {
    const others = projects.filter((project) => project !== slotProject);
    if (others.length) result.left.push(`the other instances of ${dir} (${others.join(', ')}) are left as they are, since the worktree stays`);
    if (result.left.some((line) => /Permission denied/i.test(line))) {
      result.left.push(
        `a folder in ${dir} is not yours -- a Docker bind made it as root: remove ${dir} by hand (\`sudo rm -rf ${dir}\`), then run \`git worktree prune\` in ${mainRoot}; the board does not use sudo`,
      );
    }
    return result.left;
  }
  for (const project of projects) {
    try {
      result.left.push(...askSandbox(mainRoot, 'remove', project, 'remove a sandbox'));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      result.left.push(`the sandbox ${project} of the removed worktree stays: ${error.message}`);
    }
  }
  return result.left;
}

export function removeForgottenFolder(mainRoot, dir) {
  const commonDir = gitPaths(mainRoot)?.commonDir;
  if (!existsSync(dir)) throw new Refused(`${dir} is gone already -- nothing was removed`);
  const refusal = leftoverRefusal(mainRoot, dir, { commonDir });
  if (refusal) throw new Refused(`${refusal} -- nothing was removed`);
  const real = canonical(dir);
  const inner = worktreesOf(mainRoot).find((one) => comparablePath(canonical(one.path)).startsWith(`${comparablePath(real)}/`));
  if (inner) throw new Refused(`the worktree ${inner.path} lies inside ${dir} -- nothing was removed`);
  const users = processesUnder([dir])?.get(dir);
  if (!users) throw new Refused('the processes of this machine cannot be read, so nothing proves the folder unused -- nothing was removed');
  if (users.length) {
    throw new Refused(`processes work in ${dir} -- nothing was removed:\n${users.map((one) => `  pid ${one.pid}: ${one.comm}`).join('\n')}`);
  }
  const registered = registeredInstances(commonDir).find((one) => one.root && same(canonical(one.root), real));
  if (registered) {
    throw new Refused(`the instance registry still names ${dir} (slot ${registered.slot}) -- nothing was removed; \`${hookText('teardown', { args: ['<its ticket>'] })}\` takes its instance down with it`);
  }
  const projects = [...new Set([...projectsOf(mainRoot, dir), ...projectsOf(mainRoot, real)])];
  if (projects.length) {
    throw new Refused(`the instance ${projects.join(', ')} of ${dir} has containers -- nothing was removed; Remove sandbox first, so its volumes go with it`);
  }
  const bytes = folderBytes(dir);
  const result = removeLeftover(mainRoot, dir, { commonDir });
  if (result.refusal) throw new Refused(result.refusal);
  if (!result.removed) return [leftoverLine(dir, result.failed)];
  say(`removed ${dir} (${describeBytes(bytes)})`);
  return [];
}

export function stopInstance(mainRoot, project) {
  masterRunGuard(mainRoot, project);
  return askSandbox(mainRoot, 'halt', project, 'stop a sandbox');
}

export function removeInstance(mainRoot, project) {
  masterRunGuard(mainRoot, project);
  return askSandbox(mainRoot, 'remove', project, 'remove a sandbox');
}

function main(argv) {
  const [command, subject, ...rest] = argv;
  const fail = (message, code = 2) => {
    process.stderr.write(`${message}\n`);
    process.exit(code);
  };
  if (!subject || rest.length) fail(USAGE);
  if (!gitPaths(process.cwd())) fail('work-act.mjs runs inside the repository');
  const mainRoot = mainCheckoutRoot(process.cwd());
  const prefix = `${projectOf(mainRoot)}-`;
  if (!['remove-worktree', 'remove-folder'].includes(command) && !subject.startsWith(prefix)) fail(`${subject} is no compose project of this repository (${prefix}*)`);
  let left;
  try {
    if (command === 'remove-worktree') left = removeWorktree(mainRoot, subject);
    else if (command === 'remove-folder') left = removeForgottenFolder(mainRoot, subject);
    else if (command === 'stop-sandbox') left = stopInstance(mainRoot, subject);
    else if (command === 'remove-sandbox') left = removeInstance(mainRoot, subject);
    else fail(USAGE);
  } catch (error) {
    if (error instanceof Refused) fail(error.message, 1);
    throw error;
  }
  for (const line of left) process.stderr.write(`left: ${line}\n`);
  process.exit(left.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
