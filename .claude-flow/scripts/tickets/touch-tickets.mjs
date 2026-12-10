#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Pre-commit step, run by flow-hook.mjs after record-agent-tokens.mjs: sets `touched` to now on every staged ticket
 * the commit adds or changes.
 *
 *   node .claude-flow/scripts/tickets/touch-tickets.mjs
 *
 * Takes no arguments. It compares each staged ticket (`.claude-flow/tickets/<ID>/<ID>.md`, added or modified) with
 * HEAD, setting the `created`, `statusdate` and `touched` lines aside:
 * - Changed, or new: sets `touched` to now.
 * - Changed only in those three lines: left alone, so a commit that adds or corrects them keeps its values. When
 *   `touched` alone differs from HEAD, HEAD's value is put back.
 * It writes each result into the index and into the working-tree file. A partial commit (`git commit --only`, whose
 * temporary index git names `next-index-*`) is skipped, so the tools that change a ticket in one stamp `touched`
 * themselves.
 *
 * Prints `[touch-tickets] <n> tickets touched`. A ticket it cannot write is skipped with its reason. It exits 0
 * when it fails too, so it never blocks the commit.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TICKET_PATH_PATTERN } from '../lib/read-tickets.mjs';
import { nowStamp, readStamp, setStamp, withoutStamps } from '../lib/ticket-time.mjs';

const say = (message) => process.stdout.write(`[touch-tickets] ${message}\n`);

function gitIn(root) {
  const run = (args, input) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  const attempt = (args) => {
    try {
      return run(args);
    } catch {
      return null;
    }
  };
  return { run, attempt };
}

const toLf = (text) => text.replace(/\r\n/g, '\n');

function plan(inIndex, head, file, now) {
  const index = toLf(inIndex);
  if (head !== null && withoutStamps(toLf(head)) === withoutStamps(index)) {
    const same = ['created', 'statusdate'].every((name) => readStamp(head, name) === readStamp(inIndex, name));
    const headTouched = readStamp(head, 'touched');
    if (!same || headTouched === null || headTouched === readStamp(inIndex, 'touched')) return null;
    return {
      index: setStamp(inIndex, 'touched', headTouched),
      worktree: file && setStamp(file, 'touched', headTouched),
    };
  }
  return {
    index: setStamp(inIndex, 'touched', now),
    worktree: file && setStamp(file, 'touched', now),
  };
}

export function touch({ cwd = process.cwd(), now = nowStamp(), env = process.env } = {}) {
  if (env.GIT_INDEX_FILE && basename(env.GIT_INDEX_FILE).startsWith('next-index')) return [];
  const git = gitIn(cwd);
  const root = git.run(['rev-parse', '--show-toplevel']).trim();
  const staged = git
    .run(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AM', '-z'])
    .split('\0')
    .filter((path) => TICKET_PATH_PATTERN.test(path));
  const touched = [];

  for (const path of staged) {
    try {
      const inIndex = git.attempt(['show', `:${path}`]);
      if (inIndex === null) continue;
      const file = join(root, path);
      const written = plan(
        inIndex,
        git.attempt(['show', `HEAD:${path}`]),
        existsSync(file) ? readFileSync(file, 'utf8') : null,
        now,
      );
      if (written === null) continue;

      const listed = git.run(['ls-files', '-s', '--', path]).trim();
      const sha = git.run(['hash-object', '-w', '--stdin'], written.index).trim();
      git.run(['update-index', '--cacheinfo', `${listed.split(/\s+/)[0]},${sha},${path}`]);
      if (written.worktree !== null) writeFileSync(file, written.worktree);
      touched.push(path);
    } catch (err) {
      say(`${path} skipped (${err.message})`);
    }
  }
  return touched;
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    const touched = touch();
    if (touched.length) say(`${touched.length} tickets touched`);
  } catch (err) {
    say(`not touched: ${err.message}`);
  }
}
