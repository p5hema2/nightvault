// managed by the flow -- an update replaces this file
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { laneFilePath, readLaneFile, writeLaneFile } from '../lib/lane-files.mjs';

export const REMOVING_SUFFIX = 'removing';

export const removingPath = (state, lane) => laneFilePath(state, lane, REMOVING_SUFFIX);

export const readRemoving = (state, lane) => readLaneFile(state, lane, REMOVING_SUFFIX);

export function markRemoving(state, lane, at = new Date().toISOString()) {
  writeLaneFile(state, lane, REMOVING_SUFFIX, { at });
}

const NUMBER = /^lane-[1-9]\d*$/;

export const isRemovableLane = (id) => NUMBER.test(String(id ?? ''));

export function laneFiles(state, lane) {
  if (!existsSync(state)) return [];
  const found = readdirSync(state).filter((name) => name.startsWith(`${lane}.`) || name === `finish-${lane}`);
  const tmp = join(state, 'tmp', lane);
  return [...found.map((name) => join(state, name)), ...(existsSync(tmp) ? [tmp] : [])];
}

export function removeLaneFiles(state, lane) {
  const files = laneFiles(state, lane);
  for (const path of files) rmSync(path, { recursive: true, force: true });
  return files.map((path) => path.slice(state.length + 1));
}

export function removingStart({ removing, holds, keepFinish }) {
  if (!removing || keepFinish) return { keepFinish, refuse: false };
  return holds ? { keepFinish: true, refuse: false } : { keepFinish: false, refuse: true };
}

export function removalOf({ runs, holds, held }) {
  if (held) return 'asks';
  return !runs && !holds ? 'gone' : 'finish';
}
