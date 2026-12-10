// managed by the flow -- an update replaces this file
/**
 * The ticket folders under `.claude-flow/tickets/`: which images a ticket links, and whether the branch changes files
 * that need a screenshot. A library: no command line and no exit codes of its own.
 *
 * linkedTicketImages(root, ticket)
 *   The images in the ticket's `assets/` that its Work log or UAT links and that exist, relative to its folder, sorted.
 *
 * screenshotChanges(root, id)
 *   The files that `paths.ui` of config.project.yaml names and the branch changes:
 *   { state: 'changed', files }, { state: 'unchanged', files: [] } or { state: 'skipped', reason }.
 *   With no `paths.ui` glob it is unchanged. It diffs the working tree, untracked files included and ignored ones
 *   not, against the ticket's start commit (`docs(tasks): start <id in lower case> (<ID>)`); without one, against
 *   the newest commit that names another ticket below every commit naming this one (the tip of an unlanded ticket it
 *   is stacked on); else against the merge-base with `origin/<base>`, or with the local base branch. It reads only
 *   the first-parent commits after the merge-base. Skipped when config.project.yaml cannot be read, `root` is not the
 *   top of a git repository, HEAD is detached, the branch is the base branch or `main`, the branch does not name
 *   the ticket, there is no base to measure against, or git fails.
 *
 * screenshotRule(root), isScreenshotPath(path, rule)
 *   The `paths.ui` globs, and whether a path matches them.
 * relativeLinks(text)
 *   The relative link targets of a Markdown page, without anchor or query.
 * ticketAssetsRelative(ticket)
 *   The ticket's `assets/` path, with its trailing slash.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

import { ASSETS_FOLDER, assetsPathOf, ticketSection, ticketsDirOf } from './read-tickets.mjs';
import { baseBranch, baseRef } from './base-branch.mjs';
import { FLOW_CONFIG_FILE, readFlowPaths } from './flow-config.mjs';
import { globRule, matchesRule } from './globs.mjs';
import { ticketIdsFromBranch, ticketIdsOfSubject } from './branch-tickets.mjs';

export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

const LINK = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

export function relativeLinks(text) {
  const out = [];
  let fence = false;
  for (const raw of String(text).split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const line = raw.replace(/(`+).+?\1/g, '');
    for (const m of line.matchAll(LINK)) {
      let target = m[1].replace(/^<|>$/g, '').split('#')[0].split('?')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
      try {
        target = decodeURI(target);
      } catch {}
      out.push(target);
    }
  }
  return out;
}

export function linkedTicketImages(root, ticket) {
  const folder = join(ticketsDirOf(root), ticket.id);
  const assets = join(folder, ASSETS_FOLDER);
  const text = ['Work log', 'UAT'].map((name) => ticketSection(ticket.body, name)).join('\n');
  const found = new Set();
  for (const target of relativeLinks(text)) {
    const path = resolve(folder, target);
    const inside = path.startsWith(`${assets}${sep}`);
    if (!inside || !IMAGE_EXTENSIONS.includes(extname(path).toLowerCase())) continue;
    if (existsSync(path) && statSync(path).isFile()) found.add(relative(folder, path).split(sep).join('/'));
  }
  return [...found].sort();
}

export const screenshotRule = (root) => globRule(readFlowPaths(root).ui);

export const isScreenshotPath = (path, rule) => matchesRule(path, rule);

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
}

const nulList = (text) => text.split('\0').filter(Boolean);

function ticketStartOf(root, mergeBase, id) {
  const start = `docs(tasks): start ${id.toLowerCase()} (${id})`;
  const commits = nulList(git(root, ['log', '--first-parent', '-z', '--format=%H %s', `${mergeBase}..HEAD`])).map((line) => {
    const at = line.indexOf(' ');
    return { sha: line.slice(0, at), subject: line.slice(at + 1).trim() };
  });
  const own = commits.find((c) => c.subject === start);
  if (own) return own.sha;
  let parent = null;
  for (const c of commits.toReversed()) {
    const named = ticketIdsOfSubject(c.subject);
    if (named.includes(id)) break;
    if (named.length > 0) parent = c.sha;
  }
  return parent;
}

export function screenshotChanges(root, id) {
  const skipped = (reason) => ({ state: 'skipped', reason });
  let rule;
  try {
    rule = screenshotRule(root);
  } catch (error) {
    return skipped(`${FLOW_CONFIG_FILE} cannot be read (${String(error.message).split('\n').map((line) => line.trim()).join(' ')})`);
  }
  if (rule.include.length === 0) return { state: 'unchanged', files: [] };
  let top;
  try {
    top = git(root, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    return skipped('not inside a git repository');
  }
  if (realpathSync(top) !== realpathSync(root)) return skipped('not the top of a git repository');

  let branch;
  try {
    branch = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).trim();
  } catch {
    return skipped('HEAD is detached, so there is no claim branch');
  }
  if (branch === baseBranch(root) || branch === 'main') return skipped(`on ${branch}, which is no claim branch`);
  if (!ticketIdsFromBranch(branch).includes(id)) return skipped(`the branch ${branch} does not name ${id}`);

  let base = null;
  for (const ref of [baseRef(root), baseBranch(root)]) {
    try {
      base = git(root, ['merge-base', 'HEAD', ref]).trim();
      break;
    } catch {}
  }
  if (!base) return skipped(`there is no ${baseRef(root)} or ${baseBranch(root)} to measure the branch against`);
  try {
    base = ticketStartOf(root, base, id) ?? base;
  } catch {
    return skipped('git could not read the commits of the branch');
  }

  let changed;
  try {
    changed = [
      ...nulList(git(root, ['diff', '--name-only', '-z', base])),
      ...nulList(git(root, ['ls-files', '-z', '--others', '--exclude-standard'])),
    ];
  } catch {
    return skipped('git could not list what the branch changed');
  }
  const files = [...new Set(changed.filter((path) => isScreenshotPath(path, rule)))].sort();
  return files.length > 0 ? { state: 'changed', files } : { state: 'unchanged', files: [] };
}

export const ticketAssetsRelative = (ticket) => `${assetsPathOf(ticket.id)}/`;
