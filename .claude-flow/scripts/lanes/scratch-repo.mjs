#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Builds a scratch repo to try the lane verbs in: a bare origin and clones of it, made from the main checkout's
 * objects and remote refs, with nothing fetched. Runs from any checkout of the project.
 *
 *   node .claude-flow/scripts/lanes/scratch-repo.mjs <dir> <clone>...
 *
 * <dir>             A new or empty folder. It gets `origin.git`, a bare repo that borrows the main checkout's objects
 *                   (alternates) and holds the base branch and `coordination` as the main checkout's
 *                   `refs/remotes/origin/*` stand, and `README.md`, which says where the ticket images are. The
 *                   script prints that note too.
 * <clone>...        One or more plain folder names, each once, neither `origin.git` nor `README.md`. Each is a
 *                   `git clone --shared` of `origin.git` on the base branch. Its sparse checkout leaves out the ticket
 *                   images (`.claude-flow/tickets/<ID>/assets/`); `node_modules` links to the main checkout's when that
 *                   exists, and `.ticket-assets` to the main checkout's `.claude-flow/tickets`. A clone sets no
 *                   `core.hooksPath` (a session start sets it only where a session starts), so a push there runs no
 *                   gate.
 *
 * Exit 0 when built. Exit 1 on a refusal, with the reason on stderr: bad arguments, a `<dir>` that is a file or not
 * empty, a main checkout without `origin/<its base branch>` or `origin/coordination`, or a failed git call.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { baseBranch } from '../lib/base-branch.mjs';
import { TICKETS_PATH, patternOf } from '../lib/flow-folder.mjs';
import { flowCommand, flowFile, mainRoot } from '../lib/roots.mjs';

const USAGE = `usage: ${flowCommand('lanes/scratch-repo.mjs')} <dir> <clone>...`;
const CLONE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SPARSE = ['/*', `!/${TICKETS_PATH}/*/assets/`];
const ASSET_PATH = new RegExp(`^${patternOf(TICKETS_PATH)}/([^/]+)/assets/(.+)$`);
const LINK_NAME = '.ticket-assets';
const COORDINATION = 'coordination';

class Refusal extends Error {}

const fail = (message) => {
  throw new Refusal(message);
};

function git(args, options = {}) {
  const run = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (run.status !== 0) fail(`git ${args.join(' ')} failed: ${(run.stderr || run.stdout).trim()}`);
  return run.stdout.trim();
}

function parse(argv) {
  const [dir, ...clones] = argv;
  if (!dir || !clones.length || argv.some((arg) => arg.startsWith('--'))) fail(USAGE);
  for (const name of clones) {
    if (!CLONE_NAME.test(name) || ['origin.git', 'README.md'].includes(name)) fail(`"${name}" is no clone name -- a plain folder name, not a path`);
  }
  if (new Set(clones).size !== clones.length) fail('a clone name is given twice');
  return { dir: resolve(dir), clones };
}

function checkTarget(main, dir) {
  const heads = [baseBranch(main), COORDINATION];
  if (existsSync(dir) && !statSync(dir).isDirectory()) fail(`${dir} is a file -- name a new folder`);
  if (existsSync(dir) && readdirSync(dir).length) fail(`${dir} exists and is not empty -- name a new folder`);
  for (const head of heads) {
    if (spawnSync('git', ['-C', main, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${head}`]).status !== 0) {
      fail(`the main checkout has no origin/${head} -- fetch it first (git fetch origin ${head})`);
    }
  }
}

function makeOrigin(main, dir, base) {
  const origin = join(dir, 'origin.git');
  const objects = join(git(['-C', main, 'rev-parse', '--git-common-dir']).replace(/^(?!\/)/, `${main}/`), 'objects');
  git(['init', '-q', '--bare', '-b', base, origin]);
  writeFileSync(join(origin, 'objects', 'info', 'alternates'), `${objects}\n`);
  for (const head of [base, COORDINATION]) {
    const sha = git(['-C', main, 'rev-parse', '--verify', `refs/remotes/origin/${head}`]);
    git(['-C', origin, 'update-ref', `refs/heads/${head}`, sha]);
  }
  return origin;
}

function assetFolders(origin, base) {
  const names = git(['-C', origin, 'ls-tree', '-r', '--name-only', base, '--', TICKETS_PATH]).split('\n');
  const found = new Map();
  for (const name of names) {
    const hit = ASSET_PATH.exec(name);
    if (hit) found.set(hit[1], [...(found.get(hit[1]) ?? []), hit[2]]);
  }
  return found;
}

function makeClone(main, origin, dir, name, base) {
  const clone = join(dir, name);
  git(['clone', '-q', '--shared', '--no-checkout', origin, clone]);
  git(['-C', clone, 'sparse-checkout', 'set', '--no-cone', ...SPARSE]);
  git(['-C', clone, 'checkout', '-q', base]);
  const exclude = join(clone, '.git', 'info', 'exclude');
  if (existsSync(join(main, 'node_modules'))) {
    symlinkSync(join(main, 'node_modules'), join(clone, 'node_modules'));
    appendFileSync(exclude, '/node_modules\n');
  }
  symlinkSync(join(main, TICKETS_PATH), join(clone, LINK_NAME));
  appendFileSync(exclude, `/${LINK_NAME}\n`);
  return clone;
}

function noteOf({ main, dir, assets, base }) {
  const [id, files] = [...assets.entries()][0] ?? ['<ID>', ['<file>']];
  return [
    '# Scratch repo',
    '',
    `Built by ${flowFile('lanes/scratch-repo.mjs')} from ${main}.`,
    '',
    '- `origin.git` is a bare repo that borrows the objects of the main checkout (alternates) and holds `' + base + '` and `coordination` as they',
    '  stand in the main checkout at `refs/remotes/origin/*`. Nothing is fetched. The clones are `git clone --shared` of it.',
    `- Left out of every clone: the ticket images, \`${TICKETS_PATH}/*/assets/\` (sparse checkout, non-cone). \`node_modules\` is a symlink to`,
    `  the main checkout's (listed in \`.git/info/exclude\`, as the coordination branch does not ignore it). A fresh clone has no \`core.hooksPath\`, so a push there runs no gate.`,
    `- \`${LINK_NAME}\` in each clone is a symlink to the main checkout's \`${TICKETS_PATH}\` (listed in \`.git/info/exclude\`), so the images are at \`${LINK_NAME}/<ID>/assets/<file>\`. A symlink at the tracked path \`${TICKETS_PATH}/<ID>/assets\` does not work: git lists its skipped files as deleted and a branch switch refuses.`,
    `- The images: ${main}/${TICKETS_PATH}/${id}/assets/${files[0]}`,
    `  or from git: \`git show origin/${base}:${TICKETS_PATH}/${id}/assets/${files[0]}\``,
    '',
    `This folder (${dir}) goes with the ticket's scratch after the merge when it lies in the session's scratchpad`,
    '(`CLAUDE_CODE_TMPDIR`): the lane removes that folder once it closes the pane of a merged ticket.',
    '',
    `Both links lead into the main checkout: run no install in a clone and write nothing through \`${LINK_NAME}\`,`,
    "or the main checkout's `node_modules` and tickets change.",
    '',
  ].join('\n');
}

function run(argv) {
  const { dir, clones } = parse(argv);
  const main = mainRoot();
  const base = baseBranch(main);
  checkTarget(main, dir);
  mkdirSync(dir, { recursive: true });
  const origin = makeOrigin(main, dir, base);
  const assets = assetFolders(origin, base);
  for (const name of clones) makeClone(main, origin, dir, name, base);
  const note = noteOf({ main, dir, assets, base });
  writeFileSync(join(dir, 'README.md'), note);
  process.stdout.write(`${dir}: origin.git and ${clones.join(', ')}\n\n${note}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv.slice(2).filter((arg) => arg !== '--'));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    process.stderr.write(`[scratch-repo] ${error.message}\n`);
    process.exit(1);
  }
}
