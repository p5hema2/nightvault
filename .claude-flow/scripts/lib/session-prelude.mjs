// managed by the flow -- an update replaces this file
/**
 * Gives a lane or filing session the project's `shell_prelude` (config.project.yaml of the starting checkout) as
 * CLAUDE_ENV_FILE. Claude Code runs that file after its shell snapshot and before every Bash command of the session,
 * so what the prelude exports outlives the snapshot's PATH.
 *
 * sessionPreludeEnv({ root, state, lane, ticket, env = process.env })
 *   root    the starting checkout whose config.project.yaml is read.
 *   state   the runtime folder the file is written to.
 *   lane    the lane id. The file is `<state>/<lane>.<ticket>.shell-prelude.sh`, so the lane's removal deletes it
 *           with the lane's other files.
 *   ticket  the session's ticket.
 *   env     the session's environment. A CLAUDE_ENV_FILE it already names runs first, when it can be read, unless
 *           it lies in `state`: a lane's own file is never chained.
 *   Returns { CLAUDE_ENV_FILE: <file> }, the file written whole (a part file renamed into place). Returns {} and
 *   writes nothing when no shell_prelude is set, or config.project.yaml is missing or refused. Any other error,
 *   such as a failed write, is thrown.
 * sessionPreludePath(state, lane, ticket)  the file's path; SESSION_PRELUDE_SUFFIX is its suffix.
 *
 * lane.mjs calls it when a lane pane opens. Claude Code reads the file once
 * per session, so a changed prelude reaches the next session, and skips it for a command it runs with the
 * credentials scrubbed. What the file runs and prints comes from sessionPreludeText in flow-config.mjs.
 */
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import { TargetError } from './slots.mjs';
import { readFlowConfig, sessionPreludeText } from './flow-config.mjs';

export const SESSION_PRELUDE_SUFFIX = 'shell-prelude.sh';

export const sessionPreludePath = (state, lane, ticket) => join(state, `${lane}.${ticket}.${SESSION_PRELUDE_SUFFIX}`);

const preludeOf = (root) => {
  try {
    return readFlowConfig(root)?.shell_prelude ?? null;
  } catch (error) {
    if (error instanceof TargetError) return null;
    throw error;
  }
};

export function sessionPreludeEnv({ root, state, lane, ticket, env = process.env }) {
  const prelude = preludeOf(root);
  if (!prelude) return {};
  const to = sessionPreludePath(state, lane, ticket);
  const had = env.CLAUDE_ENV_FILE ? resolve(env.CLAUDE_ENV_FILE) : null;
  const own = had && (had === resolve(to) || had.startsWith(`${resolve(state)}${sep}`));
  const part = `${to}.${process.pid}`;
  try {
    writeFileSync(part, sessionPreludeText(prelude, { before: own ? null : had }));
    renameSync(part, to);
  } finally {
    rmSync(part, { force: true });
  }
  return { CLAUDE_ENV_FILE: to };
}
