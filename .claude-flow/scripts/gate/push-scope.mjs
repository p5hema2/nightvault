#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

import { baseRef } from '../lib/base-branch.mjs';
import { globRule, leftOut, matchesRule } from '../lib/globs.mjs';
import { FLOW_CONFIG_FILE, readFlowPaths } from '../lib/flow-config.mjs';
import { oneLine, runsAsMain } from './gate-proof.mjs';

const MAX_BUFFER = 64 * 1024 * 1024;
const CONFIG_NAME = basename(FLOW_CONFIG_FILE);

export function docsOnlyRule(root = repoToplevel()) {
  return globRule(readFlowPaths(root).docsOnly);
}

export const docsOnly = (path, rule) => matchesRule(path, rule);

export function classify(paths, rule = docsOnlyRule()) {
  const unique = [...new Set(paths)];
  if (unique.length === 0) return { scope: 'full', reason: 'nothing differs from the merge-base with the base branch' };
  for (const path of unique) {
    if (leftOut(path, rule)) return { scope: 'full', reason: `${path}, left out by ${CONFIG_NAME}'s paths.docs_only` };
    if (!docsOnly(path, rule)) return { scope: 'full', reason: `${path}, outside ${CONFIG_NAME}'s paths.docs_only` };
  }
  const count = `${unique.length} ${unique.length === 1 ? 'file' : 'files'}`;
  return {
    scope: 'docs',
    reason: `${count}, all inside ${CONFIG_NAME}'s paths.docs_only, none left out by it`,
  };
}

export function git(args, options) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

export function repoToplevel() {
  try {
    return git(['rev-parse', '--show-toplevel']).trim();
  } catch {
    throw new Error('not a git repository');
  }
}

export function mergeBase(cwd = repoToplevel()) {
  const ref = baseRef(cwd);
  try {
    git(['rev-parse', '--verify', '--quiet', `refs/remotes/${ref}`], { cwd });
  } catch {
    throw new Error(`no ${ref}`);
  }
  try {
    return git(['merge-base', 'HEAD', `refs/remotes/${ref}`], { cwd }).trim();
  } catch {
    throw new Error(`no merge-base with ${ref}`);
  }
}

export function currentPaths(cwd = repoToplevel()) {
  const base = mergeBase(cwd);
  const diff = git(['diff', '--name-only', '--no-renames', '-z', base], { cwd });
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--full-name', '-z'], { cwd });
  return [...diff.split('\0'), ...untracked.split('\0')].filter(Boolean);
}

function main() {
  let verdict;
  try {
    verdict = classify(currentPaths());
  } catch (err) {
    verdict = { scope: 'full', reason: err.message };
  }
  process.stdout.write(`${verdict.scope}\n`);
  process.stderr.write(`[push-scope] ${verdict.scope}: ${oneLine(verdict.reason)}\n`);
}

if (runsAsMain(import.meta.url)) main();
