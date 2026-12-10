#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

import { setHooksPath } from '../lib/flow-hooks.mjs';
import { RUNTIME_FOLDER } from '../lib/runtime.mjs';
import { noteAccount, readAccount } from './usage.mjs';

// The flow's SessionStart hook: it notes the account in the usage timeline, and points git at the flow's hooks folder
// where core.hooksPath is unset (setHooksPath), saying so in one line. It never fails the session's start.
const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

try {
  const line = setHooksPath(git(['rev-parse', '--show-toplevel']));
  if (line) process.stdout.write(`${line}\n`);
} catch {}
try {
  noteAccount(resolve(dirname(resolve(cwd, git(['rev-parse', '--git-common-dir']))), RUNTIME_FOLDER), readAccount());
} catch {}
process.exit(0);
