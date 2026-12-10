// managed by the flow -- an update replaces this file
/**
 * A lane's JSON files in `.claude-flow/runtime/` of the main checkout: `<lane>.<kind>.json`, each read and written
 * only through its schema in `.claude-flow/schemas/` (lib/typed.mjs). Which file holds what: the JSDoc of
 * lanes/lane.mjs. A landing session's marks are the kinds `landing-<mark>`, with the schema of `<mark>`.
 *
 * A lane whose runner an older flow runs, one that named these files without .json, keeps the names that flow reads,
 * `<lane>.<kind>`, until its runner follows this code and lib/flow-migrate.mjs renames them: its marks are the
 * `<lane>.under-way` and `<lane>.pools` that runner keeps. The rest mark was text then and keeps today's name. A kind
 * may carry a key, as `handback-<ID>` and `filing.<key>` do; those have no schema of their own here.
 *
 * LANE_FILES                              each kind with its schema's name.
 * laneFileName(lane, kind)                `<lane>.<kind>.json`; laneFilePath(state, lane, kind) the file in state, the
 *                                         older name for a lane an older runner runs or while only that stands; a
 *                                         kind with a key too.
 * olderLane(state, lane)                  whether an older runner runs the lane, by its mark.
 * laneOfFile(name, kind)                  the lane a file name of that kind names, by either name, or null.
 * readLaneFile(state, lane, kind)         its value; null when it is missing, no JSON or does not match, the last two
 *                                         said on stderr with the file and the field.
 * writeLaneFile(state, lane, kind, value) checks value and writes it, through a temporary file; returns it.
 * laneFileText(kind, value, where)        checks value and gives its text, for a write of its own (an exclusive one).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { readTypedOr, typedJson, writeTyped } from './typed.mjs';

export const LANE_FILES = Object.freeze({
  session: 'lane-session',
  landing: 'lane-session',
  reopen: 'lane-reopen',
  end: 'lane-end',
  'landing-end': 'lane-end',
  stop: 'lane-stop',
  'landing-stop': 'lane-stop',
  stopped: 'lane-stopped',
  'landing-stopped': 'lane-stopped',
  frozen: 'lane-frozen',
  'landing-frozen': 'lane-frozen',
  rest: 'lane-rest',
  'resume-pending': 'lane-resume-pending',
  wait: 'lane-wait',
  'parked-wait': 'lane-parked-wait',
  parked: 'lane-parked',
  skipped: 'lane-skipped',
  aborted: 'lane-aborted',
  pools: 'lane-pools',
  starting: 'lane-starting',
  'ticket-start': 'lane-ticket-start',
  'under-way': 'lane-under-way',
  'lane-ended': 'lane-ended',
  removing: 'lane-removing',
});

const schemaOfKind = (kind) => {
  if (!Object.hasOwn(LANE_FILES, kind)) throw new Error(`${kind} is no kind of a lane's file`);
  return LANE_FILES[kind];
};

// The files an older runner keeps while it lives: under-way once it worked a ticket, pools for a lane of pools.
const OLDER_MARKS = ['under-way', 'pools'];
const keepsName = (kind) => kind === 'rest';

export const laneFileName = (lane, kind) => `${lane}.${kind}.json`;
export const olderLane = (state, lane) => OLDER_MARKS.some((mark) => existsSync(join(state, `${lane}.${mark}`)));
export function laneFilePath(state, lane, kind) {
  const today = join(state, laneFileName(lane, kind));
  if (keepsName(kind)) return today;
  const older = join(state, `${lane}.${kind}`);
  return olderLane(state, lane) || (!existsSync(today) && existsSync(older)) ? older : today;
}

export function laneOfFile(name, kind) {
  for (const suffix of [`.${kind}.json`, ...(keepsName(kind) ? [] : [`.${kind}`])]) {
    if (name.endsWith(suffix) && name.length > suffix.length) return name.slice(0, -suffix.length);
  }
  return null;
}

export const readLaneFile = (state, lane, kind) => readTypedOr(laneFilePath(state, lane, kind), schemaOfKind(kind));
export const writeLaneFile = (state, lane, kind, value) => writeTyped(laneFilePath(state, lane, kind), schemaOfKind(kind), value);
export const laneFileText = (kind, value, where) => typedJson(value, schemaOfKind(kind), where);
