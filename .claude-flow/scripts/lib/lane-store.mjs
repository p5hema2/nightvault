// managed by the flow -- an update replaces this file
/* The lanes of the sessions and plain terminals of a clone: flow-lanes.json (LANES_FILE) in the common git dir, the host
   of each lane by its id, read and written only through its schema 'flow-lanes' and written only under its lock. A file
   that is no JSON or does not match refuses, naming the file and the field. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { FILES } from './names.mjs';
import { withFileLock } from './slots.mjs';
import { readTyped, writeTyped } from './typed.mjs';

export const LANES_FILE = FILES.lanes;
export const SESSION_VARIABLE = 'CLAUDE_CODE_SESSION_ID';

export function sessionIdOf(env = process.env) {
  const value = env[SESSION_VARIABLE];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export const laneIdForSession = (sessionId) =>
  `session-${createHash('sha256').update(`flow-lane:${sessionId}`).digest('hex').slice(0, 10)}`;

export const lanesPath = (commonDir) => join(commonDir, LANES_FILE);

export function readLanes(commonDir) {
  try {
    return readTyped(lanesPath(commonDir), 'flow-lanes');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(
      `${lanesPath(commonDir)} cannot be read (${error.message}) -- it holds the sessions' lanes; fix or remove it.`,
    );
  }
}

export function updateLane(commonDir, id, change) {
  return withFileLock(lanesPath(commonDir), () => {
    const lanes = readLanes(commonDir);
    const before = lanes[id] ?? null;
    const after = change(before);
    if (after === before) return before;
    lanes[id] = after;
    writeTyped(lanesPath(commonDir), 'flow-lanes', lanes);
    return after;
  });
}
