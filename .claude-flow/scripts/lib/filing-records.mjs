// managed by the flow -- an update replaces this file
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { realProcesses, startOf } from './queue-owners.mjs';
import { laneFilePath } from './lane-files.mjs';
import { withFileLock } from './slots.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';

export const filingKey = (worktree) =>
  `${basename(worktree).replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 40)}-${createHash('sha1').update(resolve(worktree)).digest('hex').slice(0, 6)}`;

// A filing session's record and its end mark, each read and written through its schema; the prompt is text.
export const recordPath = (state, lane, worktree) => laneFilePath(state, lane, `filing.${filingKey(worktree)}`);
export const endMarkPath = (state, lane, worktree) => laneFilePath(state, lane, `filing-end.${filingKey(worktree)}`);
export const promptPath = (state, lane, worktree) => join(state, `${lane}.filing-prompt.${filingKey(worktree)}`);

export function writeRecord(state, lane, record) {
  mkdirSync(state, { recursive: true });
  const whole = { pid: process.pid, start: startOf(process.pid), ...record };
  writeTyped(recordPath(state, lane, whole.dir), 'lane-filing', whole);
  return whole;
}

export function claimRecord(state, lane, record) {
  mkdirSync(state, { recursive: true });
  return withFileLock(join(state, `${lane}.filing-lock`), () => {
    const held = readRecords(state, lane).find((one) => resolve(one.dir) === resolve(record.dir) && one.pid !== process.pid && recordLives(one));
    if (held) return { ok: false, held };
    return { ok: true, record: writeRecord(state, lane, record) };
  });
}

export function readRecords(state, lane) {
  let names = [];
  try {
    // Today's name or the older one without .json, which a lane an older runner runs keeps (lib/lane-files.mjs).
    const record = new RegExp(`^${lane}\\.filing\\.[A-Za-z0-9-]+(?:\\.json)?$`);
    names = readdirSync(state).filter((name) => record.test(name));
  } catch {
    return [];
  }
  return names.flatMap((name) => readTypedOr(join(state, name), 'lane-filing') ?? []);
}

export const recordLives = (record, procs = realProcesses()) => Number.isInteger(record?.pid) && procs.pidLives(record.pid, record.start);

export function removeRecord(state, lane, worktree, { pid = process.pid } = {}) {
  const own = readRecords(state, lane).find((record) => resolve(record.dir) === resolve(worktree));
  if (own && own.pid !== pid) return false;
  rmSync(recordPath(state, lane, worktree), { force: true });
  return true;
}

export function markOf(state, lane, worktree, session) {
  const mark = readTypedOr(endMarkPath(state, lane, worktree), 'lane-filing-end');
  return mark?.session === session ? mark : null;
}

export const writeMark = (state, lane, worktree, mark) => writeTyped(endMarkPath(state, lane, worktree), 'lane-filing-end', mark);
