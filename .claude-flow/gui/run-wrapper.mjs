#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Runs a command and writes how it ended to a file, so a run that ends while the board is down keeps its exit.
 *
 * node .claude-flow/gui/run-wrapper.mjs <exit file> <command> [args…]
 *
 * <exit file>  `<id>.exit.json`, written when the command ends through its schema board-action-exit, by a draft
 *              renamed into place: `{code, signal}`, or `{code: null, signal: null, error}` when the command could not
 *              start.
 * <command>    Run with `args`, each one argument, without a shell, on the wrapper's stdin, stdout and stderr.
 *
 * The wrapper ignores SIGTERM, SIGINT and SIGHUP, so a signal to the process group ends the command and the
 * exit file is still written.
 *
 * Exit: the command's code; 1 when it ended by a signal or could not start; 2, with a usage line on stderr,
 * when <exit file> or <command> is missing.
 */
import { spawn } from 'node:child_process';

import { writeTyped } from '../scripts/lib/typed.mjs';

const [exitFile, command, ...args] = process.argv.slice(2);
if (!exitFile || !command) {
  process.stderr.write('usage: node .claude-flow/gui/run-wrapper.mjs <exit file> <command> [args...]\n');
  process.exit(2);
}

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {});

function record(code, signal, error = null) {
  writeTyped(exitFile, 'board-action-exit', { code, signal, ...(error ? { error } : {}) });
}

let child;
try {
  child = spawn(command, args, { stdio: 'inherit' });
} catch (error) {
  record(null, null, error.message);
  process.exit(1);
}
child.on('error', (error) => {
  record(null, null, error.message);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  record(code, signal);
  process.exit(code ?? 1);
});
