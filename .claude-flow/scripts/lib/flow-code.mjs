// managed by the flow -- an update replaces this file
/**
 * The flow's code that a runner (lanes/lane.mjs) or a take (lanes/merge-slot.mjs) loaded, and how that process
 * follows newer code. This is a library: it has no command line and never exits the process.
 *
 * A stamp is the tree id of `.claude-flow/scripts` and the blob ids of `.claude-flow/config.project.yaml` and
 * `.claude-flow/config.flow.yaml` at a ref of a checkout (`HEAD` by default). `config.tickets.yaml` is no part of it.
 * An id that git cannot resolve is null.
 *
 * - stampAt(root, ref), startStamp(root): the stamp at ref, at HEAD.
 * - sameStamp(a, b), emptyStamp(stamp), stampKey(stamp), changeWords(from, to): compare two stamps, test for one that
 *   names nothing, key one, and name what changed.
 * - codeFollower({ kind, lane, ticket, stateRoot, codeRoot, baseRef }): takes the stamp at codeRoot's HEAD as
 *   `started`, writes its record under stateRoot and returns the follower:
 *   - disk(), base(ref): the stamp at codeRoot's HEAD, and at baseRef.
 *   - changed(): null while the disk holds `started`, or once a failure is keyed to this pair of disk and base stamps.
 *     Otherwise it returns the change, with `onBase` when the disk holds the base's code.
 *   - lagging(): true once per base stamp while the disk still holds `started` and the base differs. It records that
 *     as the problem and clears it once the base matches again or names nothing.
 *   - problem(why, key), clearProblem(): record or clear the problem. A key marks that stamp pair as failed.
 *   - restart({ extra, key, argv }): reexec with `started` in FLOW_CODE_STARTED, which the new process reads back as
 *     `previous`. On failure it records the problem.
 *   - stop(): removes the record.
 * - reexec({ script, argv, env }): replaces the process, same pid, through process.execve (Node 22.15+ or 23.11+).
 *   It first runs probeLoads(script), which imports the new script in a child with no argv[1], so its main does not
 *   run (30 s limit). It returns { ok: false, why } when it cannot.
 * - encodeCarry(value), decodeCarry(text), decodeStamp(text): the JSON a runner carries in FLOW_CODE_CARRY, and the
 *   stamp in FLOW_CODE_STARTED.
 * - followStep({ started, base, disk, failed }): 'idle' (the base names nothing), 'current', 'suppressed' (failed for
 *   this pair of stamps) or 'try'.
 * - restartVerdict({ started, base, disk, baseName }): restart only when the disk holds the base's code.
 * - followBlockedBy(state): the words for the first thing that keeps a runner from following, or null.
 * - endTakesAndWait(entries, { sleep, graceMs, killMs }): waits for the ended takes to exit, kills those left after
 *   the grace and returns the pids of all of them.
 *
 * Each follower keeps `.claude-flow/runtime/flow-code/<kind>-<lane>[-<ticket>].json` (recordFileOf, writeRecord,
 * removeRecord) with its kind, lane, ticket, pid, stamp, start time and problem, written and read through the schema
 * flow-code-record (lib/typed.mjs); a record that does not match is said on stderr, never written, and read as
 * unreadable: left in place and skipped. The file is removed at exit.
 * readRecords(root) prunes the file of a pid that is gone, so a killed take leaves its file until then, and
 * removeRecordsOfPids(root, pids) drops the files of the takes a runner ended. flowCodeBehind(records, base) and
 * flowCodeLines(records, base, baseName) name the live ones whose stamp differs from the base, for `worker.mjs status`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { baseRef as baseRefOf } from './base-branch.mjs';
import { FLOW_VOCABULARY_FILE, PROJECT_CONFIG_FILE, SCRIPTS_FOLDER } from './flow-folder.mjs';
import { runtimeOf } from './runtime.mjs';
import { cleanGitEnvironment } from './slots.mjs';
import { TypedError, readTypedOr, writeTyped } from './typed.mjs';

export const CODE_TREE = SCRIPTS_FOLDER;
export const CONFIG_BLOB = PROJECT_CONFIG_FILE;
// The flow's vocabulary sits beside the project's config, outside the code tree, and is the flow's code all the same.
export const VOCABULARY_BLOB = FLOW_VOCABULARY_FILE;
export const STARTED_ENV = 'FLOW_CODE_STARTED';
export const CARRY_ENV = 'FLOW_CODE_CARRY';
export const RECORD_FOLDER = 'flow-code';
const RECORD_SCHEMA = 'flow-code-record';

const GIT_TIMEOUT_MS = 30e3;
const PROBE_TIMEOUT_MS = 30e3;

function idOf(root, spec) {
  const run = spawnSync('git', ['--no-optional-locks', '-C', root, 'rev-parse', '--verify', '-q', spec], {
    encoding: 'utf8',
    env: cleanGitEnvironment(process.env),
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: GIT_TIMEOUT_MS,
  });
  const id = run.status === 0 ? String(run.stdout).trim() : '';
  return /^[0-9a-f]{40,64}$/.test(id) ? id : null;
}

export const stampAt = (root, ref = 'HEAD') => ({
  code: idOf(root, `${ref}:${CODE_TREE}`),
  config: idOf(root, `${ref}:${CONFIG_BLOB}`),
  vocabulary: idOf(root, `${ref}:${VOCABULARY_BLOB}`),
});

export const startStamp = (root) => stampAt(root, 'HEAD');

const STAMP_PARTS = ['code', 'config', 'vocabulary'];

export const sameStamp = (a, b) => STAMP_PARTS.every((part) => (a?.[part] ?? null) === (b?.[part] ?? null));

/** A stamp that names nothing: no code tree, no config and no vocabulary at its ref. */
export const emptyStamp = (stamp) => !stamp || STAMP_PARTS.every((part) => !stamp[part]);

const short = (id) => (id ? id.slice(0, 7) : 'none');

export function changeWords(from, to) {
  const code =
    from?.code === to?.code
      ? from?.code
        ? `${CODE_TREE} unchanged`
        : null
      : `${CODE_TREE} ${short(from?.code)} → ${short(to?.code)}`;
  const config = from?.config === to?.config ? `${CONFIG_BLOB} unchanged` : `${CONFIG_BLOB} ${short(from?.config)} → ${short(to?.config)}`;
  const vocabulary =
    (from?.vocabulary ?? null) === (to?.vocabulary ?? null)
      ? from?.vocabulary
        ? `${VOCABULARY_BLOB} unchanged`
        : null
      : `${VOCABULARY_BLOB} ${short(from?.vocabulary)} → ${short(to?.vocabulary)}`;
  return [code, config, vocabulary].filter(Boolean).join('; ');
}

export function probeLoads(script, { timeoutMs = PROBE_TIMEOUT_MS, env = process.env } = {}) {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(script).href)})`], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: timeoutMs,
  });
  if (run.error) return { ok: false, why: run.error.code === 'ETIMEDOUT' ? `no answer within ${timeoutMs / 1000} s` : run.error.message };
  if (run.status === 0) return { ok: true, why: null };
  const lines = String(run.stderr).split('\n').map((line) => line.trim()).filter(Boolean);
  const said = lines.find((line) => /^(?:\w*Error|SyntaxError)\b|Cannot find|does not provide/.test(line)) ?? lines[0];
  return { ok: false, why: said ?? `exit ${run.status}` };
}

export function reexec({ script, argv = [], env = process.env, probe = probeLoads, execve = process.execve } = {}) {
  if (typeof execve !== 'function') return { ok: false, why: `this Node (${process.version}) has no process.execve` };
  const loaded = probe(script);
  if (!loaded.ok) return { ok: false, why: `the new code does not load: ${loaded.why}` };
  try {
    execve.call(process, process.execPath, [process.execPath, ...process.execArgv, script, ...argv], env);
  } catch (error) {
    return { ok: false, why: `execve failed: ${error.message}` };
  }
  return { ok: true, why: null };
}

export const encodeCarry = (value) => JSON.stringify(value);

export function decodeCarry(text) {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function decodeStamp(text) {
  const value = decodeCarry(text);
  return value && STAMP_PARTS.some((part) => part in value) ? Object.fromEntries(STAMP_PARTS.map((part) => [part, value[part] ?? null])) : null;
}

const safe = (text) => String(text).replace(/[^A-Za-z0-9._-]+/g, '_');
export const recordDirOf = (root) => join(runtimeOf(root), RECORD_FOLDER);
export const recordFileOf = (root, { kind, lane, ticket = '' }) => join(recordDirOf(root), `${safe(kind)}-${safe(lane)}${ticket ? `-${safe(ticket)}` : ''}.json`);

export function writeRecord(root, record) {
  try {
    mkdirSync(recordDirOf(root), { recursive: true });
    writeTyped(recordFileOf(root, record), RECORD_SCHEMA, record);
  } catch (error) {
    if (error instanceof TypedError) process.stderr.write(`[flow] ${error.message}\n`);
  }
}

export function removeRecord(root, record) {
  try {
    rmSync(recordFileOf(root, record), { force: true });
  } catch {}
}

const zombie = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z';
  } catch {
    return false;
  }
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return error.code === 'EPERM';
  }
  return !zombie(pid);
};

export function removeRecordsOfPids(root, pids) {
  let names;
  try {
    names = readdirSync(recordDirOf(root));
  } catch {
    return;
  }
  for (const name of names.filter((one) => one.endsWith('.json'))) {
    const path = join(recordDirOf(root), name);
    if (pids.includes(readTypedOr(path, RECORD_SCHEMA)?.pid)) rmSync(path, { force: true });
  }
}

export function readRecords(root, { isAlive = alive } = {}) {
  let names;
  try {
    names = readdirSync(recordDirOf(root));
  } catch {
    return [];
  }
  const records = [];
  for (const name of names.filter((one) => one.endsWith('.json'))) {
    const path = join(recordDirOf(root), name);
    const record = readTypedOr(path, RECORD_SCHEMA);
    if (!record) continue;
    if (!isAlive(record.pid)) {
      rmSync(path, { force: true });
      continue;
    }
    records.push(record);
  }
  return records.sort((a, b) => `${a.kind}${a.lane}${a.ticket ?? ''}`.localeCompare(`${b.kind}${b.lane}${b.ticket ?? ''}`));
}

const behindWords = (record, base, baseName) =>
  [
    record.code === base.code ? null : `${CODE_TREE} ${short(record.code)}, ${baseName} has ${short(base.code)}`,
    record.config === base.config ? null : `${CONFIG_BLOB} ${short(record.config)}, ${baseName} has ${short(base.config)}`,
    (record.vocabulary ?? null) === (base.vocabulary ?? null) ? null : `${VOCABULARY_BLOB} ${short(record.vocabulary)}, ${baseName} has ${short(base.vocabulary)}`,
  ]
    .filter(Boolean)
    .join('; ');

export function flowCodeLines(records, base, baseName = 'the base branch') {
  return flowCodeBehind(records, base).map((record) => {
    const who = `${record.ticket ? `${record.lane}, ${record.ticket}` : record.lane} (${record.kind === 'take' ? 'take' : 'runner'}, pid ${record.pid})`;
    return `flow code: ${who} runs ${behindWords(record, base, baseName)}${record.problem ? ` -- cannot re-execute: ${record.problem}` : ''}`;
  });
}

export const flowCodeBehind = (records, base) =>
  records.filter((record) => !sameStamp({ code: record.code, config: record.config, vocabulary: record.vocabulary }, base));

export function followBlockedBy({ only = false, running = false, pending = 0, landing = false, busy = false, stopAfter = null, limitUntil = 0, now = Date.now(), noting = 0, filings = 0 } = {}) {
  if (only) return 'its ticket ends';
  if (running) return 'its ticket session ends';
  if (pending > 0) return 'the waiting filing is landed';
  if (landing) return 'the landing ends';
  if (busy) return 'the parked tickets are looked after';
  if (stopAfter) return 'the pending stop is carried out';
  if (limitUntil > now) return 'the usage limit lifts';
  if (noting > 0) return 'the note commit ends';
  if (filings > 0) return 'the filing session ends';
  return null;
}

export const stampKey = (stamp) => STAMP_PARTS.map((part) => `${stamp?.[part] ?? null}`).join('|');

export async function endTakesAndWait(entries, { sleep, now = Date.now, graceMs = 5e3, killMs = 2e3 }) {
  const children = entries.filter((entry) => entry.child);
  const waiting = () => children.some((entry) => !entry.exited);
  for (const until of [now() + graceMs, null]) {
    if (until === null) {
      for (const entry of children.filter((one) => !one.exited)) entry.child.kill('SIGKILL');
    }
    const limit = until ?? now() + killMs;
    while (waiting() && now() < limit) await sleep(100);
  }
  return children.map((entry) => entry.child.pid).filter(Number.isInteger);
}

export function followStep({ started, base, disk, failed = null }) {
  if (emptyStamp(base)) return 'idle';
  if (sameStamp(base, started)) return 'current';
  if (failed && sameStamp(failed.base, base) && sameStamp(failed.disk, disk)) return 'suppressed';
  return 'try';
}

export function restartVerdict({ started, base, disk, baseName = 'the base branch' }) {
  if (sameStamp(disk, base)) return { restart: true, why: null };
  if (sameStamp(disk, started)) return { restart: false, why: "the main checkout could not take the base branch's code" };
  return { restart: false, why: `the checkout holds code other than ${baseName}` };
}

export function codeFollower({
  kind,
  lane,
  ticket = '',
  stateRoot,
  codeRoot,
  script = process.argv[1],
  argv = process.argv.slice(2),
  env = process.env,
  pid = process.pid,
  now = () => new Date().toISOString(),
  probe = probeLoads,
  execve = process.execve,
  stampOf = (root, ref) => stampAt(root, ref),
  baseRef = baseRefOf(codeRoot),
}) {
  const started = stampOf(codeRoot, 'HEAD');
  const previous = decodeStamp(env[STARTED_ENV]);
  const record = { kind, lane, ticket, pid, code: started.code, config: started.config, vocabulary: started.vocabulary, startedAt: now() };
  let failedFor = null;
  let laggedFor = null;
  writeRecord(stateRoot, record);
  const remove = () => removeRecord(stateRoot, record);
  process.on('exit', remove);
  return {
    started,
    baseRef,
    previous,
    record,
    argv,
    disk: () => stampOf(codeRoot, 'HEAD'),
    base: (ref = baseRef) => stampOf(codeRoot, ref),
    changed() {
      const disk = this.disk();
      if (sameStamp(disk, started)) return null;
      const base = this.base();
      const key = `${stampKey(disk)}|${stampKey(base)}`;
      if (failedFor === key) return null;
      return { from: started, to: disk, base, key, onBase: sameStamp(disk, base), words: changeWords(started, disk) };
    },
    lagging() {
      const disk = this.disk();
      if (!sameStamp(disk, started)) return false;
      const base = this.base();
      if (emptyStamp(base) || sameStamp(base, started)) {
        if (laggedFor !== null) {
          laggedFor = null;
          this.clearProblem();
        }
        return false;
      }
      const key = stampKey(base);
      if (laggedFor === key) return false;
      laggedFor = key;
      this.problem(`the checkout has not taken ${baseRef}'s code yet`);
      return true;
    },
    problem(why, key = null) {
      if (key) failedFor = key;
      record.problem = why;
      writeRecord(stateRoot, record);
    },
    clearProblem() {
      if (!record.problem) return;
      delete record.problem;
      writeRecord(stateRoot, record);
    },
    restart({ extra = {}, key = null, argv: next = argv } = {}) {
      const result = reexec({
        script,
        argv: next,
        env: { ...env, [STARTED_ENV]: JSON.stringify(started), ...extra },
        probe,
        execve,
      });
      if (!result.ok) this.problem(result.why, key);
      return result;
    },
    stop: remove,
  };
}
