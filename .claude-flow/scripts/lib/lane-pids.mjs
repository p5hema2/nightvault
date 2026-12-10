// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { laneOfFile, readLaneFile } from './lane-files.mjs';

export const lanePidPath = (id, runtime) => join(runtime, `${id}.pid`);

export function readLanePid(id, runtime) {
  if (!existsSync(lanePidPath(id, runtime))) return null;
  let text;
  try {
    text = readFileSync(lanePidPath(id, runtime), 'utf8');
  } catch {
    return null;
  }
  const [pid, kind = '', what = ''] = text.trim().split('\t');
  const number = Number(pid);
  return Number.isInteger(number) && number > 0 ? { id, pid: number, kind, what } : null;
}

const PS_TIMEOUT_MS = 2_000;

export function isLaneProcess(pid, id) {
  const args = spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: PS_TIMEOUT_MS }).stdout ?? '';
  return args.includes('lane.mjs') && new RegExp(`--lane ${id}(\\s|$)`).test(args);
}

export function liveLaneRunners(runtime) {
  if (!existsSync(runtime)) return [];
  return readdirSync(runtime)
    .filter((name) => name.endsWith('.pid'))
    .map((name) => readLanePid(name.slice(0, -4), runtime))
    .filter((entry) => entry && isLaneProcess(entry.pid, entry.id));
}

export const STARTING_MS = 5 * 60e3;

export function startingIn(state, live, now = Date.now()) {
  if (!existsSync(state)) return [];
  return readdirSync(state)
    .map((name) => laneOfFile(name, 'starting'))
    .filter((id) => id && !live.includes(id) && now - (readLaneFile(state, id, 'starting')?.at ?? 0) < STARTING_MS);
}

export function machineLaneCount(runtime) {
  const live = liveLaneRunners(runtime).map((entry) => entry.id);
  return live.length + startingIn(runtime, live).length;
}
