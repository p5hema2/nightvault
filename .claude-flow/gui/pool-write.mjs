#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { POOLS_FILE, runGit, sleepSync } from '../scripts/lanes/coordination.mjs';
import { applySharedEdits } from '../scripts/lanes/pools.mjs';
import { rootOfRuntime } from '../scripts/lib/runtime.mjs';
import { scrubPaths } from './commands.mjs';

export const RETRY_WAITS_MS = [1000, 3000];
const MACHINE = /, on (\S+)$/;

const sameItems = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const firstLine = (error) => String(error?.message ?? error).split('\n')[0];

function machineOf(root, seen, upTo) {
  if (!seen || !upTo || seen === upTo) return null;
  try {
    const subjects = runGit(root, ['log', '--format=%s', `${seen}..${upTo}`, '--', POOLS_FILE]).split('\n');
    for (const subject of subjects) {
      const found = MACHINE.exec(subject.trim());
      if (found) return found[1];
    }
  } catch {}
  return null;
}

export function mergedNotes({ root, edits, before, seen, done }) {
  const notes = [];
  const upTo = done.changed ? `${done.tip}^` : done.tip;
  let machine;
  for (const pool of [...new Set(edits.map((edit) => edit.pool))]) {
    if (!Object.hasOwn(before ?? {}, pool)) continue;
    const now = done.base?.get(pool)?.items ?? null;
    if (sameItems(now, before[pool])) continue;
    machine ??= machineOf(root, seen, upTo) ?? '';
    notes.push({ pool, text: `merged with an edit from ${machine || 'another machine'}` });
  }
  return notes;
}

const MAY_HAVE_LANDED = /may still have landed/;
const lasting = (done) => done.store && !MAY_HAVE_LANDED.test(done.error);
const LANDED_WORDS = 'the push may have landed; the board shows the branch as it reads it next';

function failure(done) {
  const reason = scrubPaths(String(done.detail ?? done.error).split('\n')[0]);
  return MAY_HAVE_LANDED.test(done.error) ? `not saved: ${reason} -- ${LANDED_WORDS}` : `not saved: ${reason}`;
}

export function writeBatch(request, { apply = applySharedEdits, sleep = sleepSync } = {}) {
  const { runtime, edits, before = {}, seen = null } = request;
  const waits = Array.isArray(request.waits) ? request.waits : RETRY_WAITS_MS;
  let done = apply(runtime, edits);
  for (let tried = 0; done.error && lasting(done) && tried < waits.length; tried++) {
    sleep(waits[tried]);
    done = apply(runtime, edits);
  }
  if (done.error) return { ok: false, error: failure(done) };
  return {
    ok: true,
    changed: done.changed,
    tip: done.tip,
    text: done.text,
    results: done.results,
    notes: mergedNotes({ root: rootOfRuntime(runtime), edits, before, seen, done }),
  };
}

function main() {
  const say = (body) => process.stdout.write(`${JSON.stringify(body)}\n`);
  try {
    say(writeBatch(JSON.parse(readFileSync(0, 'utf8'))));
  } catch (error) {
    say({ ok: false, error: `not saved: ${scrubPaths(firstLine(error))}` });
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
