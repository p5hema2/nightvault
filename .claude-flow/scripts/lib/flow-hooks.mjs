// managed by the flow -- an update replaces this file
/**
 * The flow's git hooks: the flow-hook line each hook file starts with, the folder of those files, the problems the
 * checks name, and core.hooksPath, which a session start sets. A library with no command line and no exit code;
 * hooksPathOfGit throws HookLineError when git cannot name its hooks folder, and so do gitHooksDir, hookProblems,
 * hooksDirOutsideProblem and hooksDirPlace without its dir, which call it; assertFlowHooks throws HookLineError with
 * every problem.
 *
 * - FLOW_GIT_HOOKS, hookNamesOf(root): the flow's four events; those and each name of `git_hooks` in config.project.yaml.
 * - HOOK_ENTRY, markedLine(event): the script the flow-hook line runs; the line for one event.
 * - hookFileProblem(path, event, text): what is wrong when the line is missing or not the file's first step (the first
 *   line that is no shebang, blank or comment), else null.
 * - hookFileChange(shown, event, existing): what the init writes into a hook file, as { how, said, text }, `how` being
 *   created, right, moved or inserted; withMarkedLine(text, event): the text with the line first, after a shebang, and
 *   no other copy of it.
 * - hooksPathOfGit(root): the folder git runs its hooks from, `git rev-parse --git-path hooks`.
 * - strayHooks(root): the names of the hook files git runs from that folder, which setting core.hooksPath would stop:
 *   each executable file named as a git hook, no `.sample`, in the order of git's hook names. That includes another
 *   tool's (git-lfs, the pre-commit framework), the project's own, or one a person's init.templateDir lays into every
 *   clone. None where git cannot name the folder.
 * - hooksDirPlace(root[, dir]): where a hooks folder lies, the project's by default: 'git', 'tree' or 'outside';
 *   hooksDirOutsideProblem(root): what is wrong when the project's lies outside the repository, else null.
 * - copyProblem(root): what is wrong when the tree holds no HOOK_ENTRY, else null; hookProblems(root): every problem
 *   line, empty when none; assertFlowHooks(root): throws those lines with INIT_FIX, the remedy for a missing file or line.
 * - HOOKS_PATH_COMMAND: the command that points git at `.claude-flow/hooks`; displayed(root, path): a path as the lines
 *   show it.
 * - coreHooksPath, gitHooksDir, hooksPathBlocker, hooksPathWanted, setHooksPath: documented where each stands.
 */
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { HOOKS_FOLDER, PROJECT_CONFIG_FILE, SCRIPTS_FOLDER } from './flow-folder.mjs';
import { flowCommand, sameFolder } from './roots.mjs';
import { GIT_HOOK_NAMES, hasFlowConfig, readFlowConfig } from './flow-config.mjs';

export const FLOW_GIT_HOOKS = Object.freeze(['pre-commit', 'prepare-commit-msg', 'post-commit', 'pre-push']);
// What brings the hook files into a project: the init, whose pull request carries them.
export const INIT_FIX = `run the flow's init from the project's root (${flowCommand('plugin/init.mjs')}, or /flow:init) and merge its pull request, which carries the hook files`;
// The one command that points git at the flow's hooks folder, which a session start runs where core.hooksPath is unset.
export const HOOKS_PATH_COMMAND = `git config --local core.hooksPath ${HOOKS_FOLDER}`;

export class HookLineError extends Error {}

export const HOOK_ENTRY = `${SCRIPTS_FOLDER}/gate/flow-hook.mjs`;

export const markedLine = (event) => `node ${HOOK_ENTRY} ${event} "$@" || exit 1 # flow-hook: runs first; the project's steps follow`;

export function copyProblem(root) {
  if (existsSync(join(root, HOOK_ENTRY))) return null;
  return `${root} holds no ${HOOK_ENTRY}, which the flow-hook line runs: the project carries no copy of the flow in its tree -- run git pull where origin's base holds the copy already, else run the init of the flow's plugin from the project's root and merge its pull request, which carries it; a branch from before the copy takes the base branch`;
}

export function hooksPathOfGit(root) {
  const run = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, encoding: 'utf8' });
  if (run.error || run.status !== 0 || !run.stdout.trim()) {
    throw new HookLineError(`git cannot name the hooks folder of ${root}${run.stderr ? `: ${run.stderr.trim()}` : ''}`);
  }
  return resolve(root, run.stdout.trim());
}

export function hookNamesOf(root) {
  const own = hasFlowConfig(root) ? Object.keys(readFlowConfig(root).gitHooks) : [];
  return [...FLOW_GIT_HOOKS, ...own.filter((name) => !FLOW_GIT_HOOKS.includes(name))];
}

/** The value of core.hooksPath that git reads for `root`, from any of its config files; null when none sets it. */
export function coreHooksPath(root) {
  const run = spawnSync('git', ['config', '--get', 'core.hooksPath'], { cwd: root, encoding: 'utf8' });
  if (run.error || run.status !== 0) return null;
  return run.stdout.replace(/\n$/, '');
}

const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * The folder of the project's git hook files: `git_hooks_dir` of config.project.yaml, else the one core.hooksPath names,
 * else the flow's own `.claude-flow/hooks/` where the checkout holds it, else the one git runs its hooks from.
 */
export function gitHooksDir(root) {
  const named = hasFlowConfig(root) ? readFlowConfig(root).git_hooks_dir : null;
  if (named) return resolve(root, named);
  if (coreHooksPath(root) === null && isFolder(join(root, HOOKS_FOLDER))) return join(root, HOOKS_FOLDER);
  return hooksPathOfGit(root);
}

const tracksAny = (root, folder) => {
  const run = spawnSync('git', ['ls-files', '-z', '--', folder], { cwd: root, encoding: 'utf8' });
  return !run.error && run.status === 0 && run.stdout !== '';
};

// The main checkout of the clone `root` belongs to: the first worktree git lists; null for a bare clone's worktrees,
// which have none.
const mainWorktree = (root) => {
  const run = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
  if (run.error || run.status !== 0) return root;
  const [first = ''] = run.stdout.split('\n\n');
  if (first.split('\n').includes('bare')) return null;
  return /^worktree (.+)$/m.exec(first)?.[1] ?? root;
};

// The hook files git runs from its own folder while core.hooksPath is unset, other than its samples: another tool's
// (git-lfs, the pre-commit framework) or the project's own, which a core.hooksPath would stop.
export function strayHooks(root) {
  let dir;
  try {
    dir = hooksPathOfGit(root);
  } catch {
    return [];
  }
  return GIT_HOOK_NAMES.filter((event) => fileExists(join(dir, event)) && executable(join(dir, event)));
}

/**
 * What keeps `root` from setting core.hooksPath to `.claude-flow/hooks`, as a text, or null when nothing does; undefined
 * when it has no reason to set it: a value set at any scope, a `git_hooks_dir`, or no tracked `.claude-flow/hooks/`.
 * The setting is the clone's, so the clone's main checkout must track that folder too, and no hook file of git's own
 * folder may run there, which the setting would silence.
 */
export function hooksPathBlocker(root) {
  if (coreHooksPath(root) !== null) return undefined;
  if (hasFlowConfig(root) && readFlowConfig(root).git_hooks_dir) return undefined;
  if (!tracksAny(root, HOOKS_FOLDER)) return undefined;
  const main = mainWorktree(root);
  if (main !== null && !sameFolder(main, root) && !tracksAny(main, HOOKS_FOLDER)) {
    return `the clone's main checkout (${main}) holds no ${HOOKS_FOLDER} yet, and core.hooksPath is the whole clone's: run git pull there, then a session start sets it`;
  }
  const stray = strayHooks(root);
  if (stray.length) {
    return `${displayed(root, hooksPathOfGit(root))} holds hook files git runs (${stray.join(', ')}), which core.hooksPath would stop -- another tool's (git-lfs, the pre-commit framework) or the project's own: move their steps into git_hooks of ${PROJECT_CONFIG_FILE} (or below the flow-hook line in ${HOOKS_FOLDER}), remove them, then a session start sets it, or run ${HOOKS_PATH_COMMAND} once they may stop`;
  }
  return null;
}

/** Whether `root` wants core.hooksPath set to `.claude-flow/hooks`, and nothing keeps it from it (hooksPathBlocker). */
export const hooksPathWanted = (root) => hooksPathBlocker(root) === null;

/**
 * What a session start sets in `root`: `core.hooksPath` to `.claude-flow/hooks`, with one line saying so, when no config
 * of git sets core.hooksPath, the project tracks that folder and config.project.yaml names no `git_hooks_dir`; one line
 * saying why it leaves it unset where hooksPathBlocker names a reason. null when it has nothing to say: a value already
 * set stays as it is. Throws only what git throws.
 */
export function setHooksPath(root) {
  const blocker = hooksPathBlocker(root);
  if (blocker === undefined) return null;
  if (blocker) return `[flow] core.hooksPath is left unset, so git runs none of the flow's hook files in this clone: ${blocker}`;
  const run = spawnSync('git', ['config', '--local', 'core.hooksPath', HOOKS_FOLDER], { cwd: root, encoding: 'utf8' });
  if (run.error || run.status !== 0) return `[flow] core.hooksPath is unset and could not be set to ${HOOKS_FOLDER} (${String(run.stderr || run.error?.message || '').trim().split('\n')[0]}), so git runs none of the flow's hooks in this clone -- run ${HOOKS_PATH_COMMAND}`;
  return `[flow] set core.hooksPath to ${HOOKS_FOLDER} in this clone (${HOOKS_PATH_COMMAND}), so git runs the flow's hook files`;
}

const isIgnorable = (line, index) => {
  const text = line.trim();
  return text === '' || text.startsWith('#') || (index === 0 && text.startsWith('#!'));
};

const firstStep = (lines) => lines.findIndex((line, index) => !isIgnorable(line, index));

export function hookFileProblem(path, event, text) {
  const lines = text.split('\n');
  const wanted = markedLine(event);
  const marked = lines.findIndex((line) => line.trim() === wanted);
  if (marked === -1) return `${path}: has no flow-hook line (${wanted})`;
  const first = firstStep(lines);
  if (first === marked) return null;
  return `${path}: the flow-hook line is not first (line ${marked + 1}; line ${first + 1} runs before it)`;
}

export const displayed = (root, path) => relative(root, path).split('\\').join('/') || path;

function executable(path) {
  if (process.platform === 'win32') return true;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function fileExists(path) {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}

export function hookProblems(root) {
  const dir = gitHooksDir(root);
  const runs = hooksPathOfGit(root);
  const problems = [copyProblem(root)].filter(Boolean);
  // The flow's own hooks folder, read where no git_hooks_dir names a folder, which git runs only once core.hooksPath
  // names it: one line for every event.
  const named = hasFlowConfig(root) && Boolean(readFlowConfig(root).git_hooks_dir);
  const unset = coreHooksPath(root) === null;
  const unpointed = !named && unset && dir === join(root, HOOKS_FOLDER) && dir !== runs;
  if (unpointed) {
    const blocker = hooksPathBlocker(root);
    problems.push(`${HOOKS_FOLDER}: git runs no hook file of it while core.hooksPath is unset (it runs ${displayed(root, runs)}) -- ${blocker || `a session start sets it, or run ${HOOKS_PATH_COMMAND}`}`);
  }
  // a named folder's files reach git through the project's hook manager (a link or copy into git's own folder, or its
  // core.hooksPath): the files git runs are checked as they stand
  const from = unset ? `here, core.hooksPath being unset` : 'here (core.hooksPath)';
  for (const event of hookNamesOf(root)) {
    const path = join(dir, event);
    let declared = true;
    try {
      const problem = hookFileProblem(displayed(root, path), event, readFileSync(path, 'utf8'));
      if (problem) problems.push(problem);
    } catch {
      declared = false;
      problems.push(`${displayed(root, path)}: missing`);
    }
    const ran = join(runs, event);
    if (unpointed || (ran === path && !declared)) continue;
    if (!fileExists(ran)) problems.push(`${displayed(root, ran)}: git runs its ${event} hook from ${from}, and the file is missing -- the project's hook manager installs it (its \`setup\` hook), not the flow's init${unset && named ? `, or point git at ${displayed(root, dir)} (git config --local core.hooksPath ${displayed(root, dir)})` : ''}`);
    else if (!executable(ran)) problems.push(`${displayed(root, ran)}: git runs its ${event} hook from here, and the file is not executable -- chmod +x it, or reinstall the project's hook manager`);
  }
  return problems;
}

const SAID = Object.freeze({
  created: 'created with the flow-hook line',
  right: 'the flow-hook line is first already',
  moved: 'the flow-hook line moved to the first place',
  inserted: 'the flow-hook line inserted first',
});

export function hookFileChange(shown, event, existing) {
  if (existing === null) return { how: 'created', said: SAID.created, text: `#!/usr/bin/env sh\n\n${markedLine(event)}\n` };
  if (hookFileProblem(shown, event, existing) === null) return { how: 'right', said: SAID.right, text: existing };
  const had = existing.split('\n').some((line) => line.trim() === markedLine(event));
  const how = had ? 'moved' : 'inserted';
  return { how, said: SAID[how], text: withMarkedLine(existing, event) };
}

export function assertFlowHooks(root) {
  const problems = hookProblems(root);
  if (!problems.length) return;
  throw new HookLineError(
    [`the flow's git hooks are not in place in ${root}:`, ...problems.map((line) => `  ${line}`), `Fix: what each line says; a missing file or line: ${INIT_FIX}`].join('\n'),
  );
}

export function withMarkedLine(text, event) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const wanted = markedLine(event);
  const kept = text.split('\n').filter((line) => line.trim() !== wanted);
  const at = kept[0]?.startsWith('#!') ? 1 : 0;
  kept.splice(at, 0, eol === '\r\n' ? `${wanted}\r` : wanted);
  return kept.join('\n');
}

function realOf(path) {
  let here = resolve(path);
  const rest = [];
  for (;;) {
    try {
      return join(realpathSync(here), ...rest);
    } catch {
      const up = dirname(here);
      if (up === here) return resolve(path);
      rest.unshift(here.slice(up.length).replace(/^[\\/]+/, ''));
      here = up;
    }
  }
}

const within = (dir, parent) => {
  const path = relative(realOf(parent), realOf(dir));
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

export function hooksDirOutsideProblem(root) {
  const dir = gitHooksDir(root);
  const run = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  const common = run.error || run.status !== 0 ? join(root, '.git') : run.stdout.trim();
  if (within(dir, root) || within(dir, common)) return null;
  return `the hooks folder ${dir} lies outside this repository (${root}; a global core.hooksPath is shared by every repository), so the flow-hook line is written there by no init -- point core.hooksPath at a folder of this repository (git config --local core.hooksPath <folder>), then run the init again`;
}

export function hooksDirPlace(root, dir = gitHooksDir(root)) {
  const run = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  const common = run.error || run.status !== 0 ? join(root, '.git') : run.stdout.trim();
  if (within(dir, common)) return 'git';
  if (within(dir, root)) return 'tree';
  return 'outside';
}
