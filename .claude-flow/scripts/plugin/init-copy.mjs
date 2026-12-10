// managed by the flow -- an update replaces this file
// The copy of the flow's files that the init's pull request carries: every file the managed.json of the flow it runs from
// lists, and that record, each copied with its mode; on an update (origin's base holds a managed.json) also the removal
// of every file the base's list holds and the new list lacks. A file the base holds with the same bytes and mode is left
// alone, and no path the project owns is ever written or removed (flowOwned).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { MANAGED_FILE } from '../lib/flow-folder.mjs';
import { FLOW_FOLDER_LINES, flowOwned } from '../lib/flow-owned.mjs';
import { flowVersionText } from '../lib/flow-version.mjs';

const EXECUTABLE = '100755';
const REGULAR = '100644';

const git = (cwd, args, input) => {
  const run = spawnSync('git', args, { cwd, input, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  return { ok: !run.error && run.status === 0, stdout: run.stdout ?? Buffer.alloc(0), stderr: String(run.stderr ?? run.error?.message ?? '').trim() };
};

const gitCommon = (cwd) => {
  const run = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
  return !run.error && run.status === 0 ? run.stdout.trim() : null;
};

const isTop = (dir) => {
  const run = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' });
  if (run.error || run.status !== 0) return false;
  try {
    return realpathSync(run.stdout.trim()) === realpathSync(dir);
  } catch {
    return false;
  }
};

/** The id git gives a blob of `bytes` in a repository of `format` (sha1 or sha256). */
export function blobId(bytes, format = 'sha1') {
  return createHash(format === 'sha256' ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

const listOf = (record) => (Array.isArray(record?.files) ? record.files : null);

/**
 * Where the copy comes from: `own` when the init runs from a checkout of the project itself (the flow's own repository,
 * or a project running its copy), which copies nothing; else the flow at `from` with its record, or `problem` when that
 * flow holds no record listing its files, or lists a path the flow does not own.
 */
export function copySource(root, from) {
  // a checkout (the main one, or a worktree) of the project's own repository; a payload unpacked inside it is no checkout
  const common = gitCommon(from);
  if (common !== null && common === gitCommon(root) && isTop(from)) return { own: true };
  let record = null;
  try {
    record = JSON.parse(readFileSync(join(from, MANAGED_FILE), 'utf8'));
  } catch {
    record = null;
  }
  const files = listOf(record);
  if (!files) {
    return { problem: `the flow it runs from (${from}) holds no ${MANAGED_FILE} that lists its files, so it has no copy to bring: run the init of a built plugin, its payload's .claude-flow/scripts/plugin/init.mjs` };
  }
  const foreign = files.filter((file) => !flowOwned(file));
  if (foreign.length) {
    return { problem: `the ${MANAGED_FILE} of the flow it runs from (${from}) lists ${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ` and ${foreign.length - 3} more` : ''}, which the flow does not own, so its copy is not brought` };
  }
  return { from, record, files: [...new Set(files)].filter((file) => file !== MANAGED_FILE).sort() };
}

function baseEntries(root, baseRef) {
  const listed = git(root, ['ls-tree', '-r', '-z', '--full-tree', baseRef, '--', ...FLOW_FOLDER_LINES]);
  if (!listed.ok) throw new Error(`git cannot list ${baseRef} (${listed.stderr.split('\n')[0]})`);
  const entries = new Map();
  for (const line of listed.stdout.toString('utf8').split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const [mode, , oid] = line.slice(0, tab).split(' ');
    entries.set(line.slice(tab + 1), { mode, oid });
  }
  return entries;
}

// The listed files whose attributes in `root` change what git stores of them (a clean filter such as git-lfs, ident, a
// working-tree encoding): their bytes are hashed as git would store them at their path, the rest by blobId alone.
const STORED_AS = ['filter', 'ident', 'working-tree-encoding'];
function transformed(root, files) {
  if (!files.length) return new Set();
  const run = spawnSync('git', ['check-attr', '-z', '--stdin', ...STORED_AS], { cwd: root, input: `${files.join('\0')}\0`, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error || run.status !== 0) return new Set();
  const fields = run.stdout.split('\0');
  const found = new Set();
  for (let at = 0; at + 2 < fields.length; at += 3) {
    if (fields[at + 2] !== 'unspecified' && fields[at + 2] !== 'unset') found.add(fields[at]);
  }
  return found;
}

const storedId = (root, file, data) => {
  const run = spawnSync('git', ['hash-object', `--path=${file}`, '--stdin'], { cwd: root, input: data, encoding: 'buffer' });
  if (run.error || run.status !== 0) throw new Error(`git cannot hash ${file} as it would store it (${String(run.stderr ?? run.error?.message ?? '').trim().split('\n')[0]})`);
  return run.stdout.toString('utf8').trim();
};

function objectFormat(root) {
  const run = spawnSync('git', ['rev-parse', '--show-object-format'], { cwd: root, encoding: 'utf8' });
  return !run.error && run.status === 0 && run.stdout.trim() === 'sha256' ? 'sha256' : 'sha1';
}

const recordOf = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The parts of the copy against `baseRef`: `{ kind: 'flow', file, data, mode }` for each listed file (and the record) the
 * base lacks or holds with other bytes or another mode, `{ kind: 'flow', file, remove: true }` for each file the base's
 * list holds, the new list lacks and the base still holds, and what the step says: `update` (the base holds a record),
 * `from` and `to` (the versions), `same` (files left alone), `kept` (paths of the base's list the project owns, never
 * removed). `read(file)` reads a file of the base as text, null when it lacks it.
 */
export function copyPlan(root, baseRef, source, read) {
  const entries = baseEntries(root, baseRef);
  const format = objectFormat(root);
  const held = read(MANAGED_FILE);
  const before = held === null ? null : recordOf(held);
  if (held !== null && !listOf(before)) {
    return { problem: `origin's base holds a ${MANAGED_FILE} that lists no files, so the init cannot tell which files an update removes` };
  }
  const parts = [];
  let same = 0;
  const viaGit = transformed(root, [...source.files, MANAGED_FILE]);
  for (const file of [...source.files, MANAGED_FILE]) {
    const path = join(source.from, file);
    let data;
    let mode;
    try {
      data = readFileSync(path);
      mode = statSync(path).mode & 0o100 ? EXECUTABLE : REGULAR;
    } catch (error) {
      return { problem: `the flow it runs from (${source.from}) lacks ${file}, which its ${MANAGED_FILE} lists (${error.code ?? error.message})` };
    }
    const there = entries.get(file);
    // a file with a carriage return may be normalized by the project's text attributes or core.autocrlf: hashed as git stores it too
    const asStored = viaGit.has(file) || data.includes(0x0d);
    if (there && there.mode === mode && there.oid === (asStored ? storedId(root, file, data) : blobId(data, format))) {
      same += 1;
      continue;
    }
    parts.push({ kind: 'flow', file, data, mode, added: !there });
  }
  const listed = new Set([...source.files, MANAGED_FILE]);
  const kept = [];
  for (const file of before ? new Set(listOf(before)) : []) {
    if (typeof file !== 'string' || listed.has(file)) continue;
    if (!flowOwned(file)) {
      kept.push(file);
      continue;
    }
    if (entries.has(file)) parts.push({ kind: 'flow', file, remove: true });
  }
  return {
    parts,
    update: before !== null,
    from: before ? flowVersionText({ version: typeof before.version === 'string' && before.version ? before.version : null }) : null,
    to: flowVersionText({ version: typeof source.record.version === 'string' && source.record.version ? source.record.version : null }),
    same,
    kept,
  };
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The counts of a copy's parts: added, replaced, removed. */
export function copyCounts(parts) {
  const flow = parts.filter((part) => part.kind === 'flow');
  return {
    added: flow.filter((part) => !part.remove && part.added).length,
    replaced: flow.filter((part) => !part.remove && !part.added).length,
    removed: flow.filter((part) => part.remove).length,
  };
}

/** The copy in words: "the flow's files of 1.2.0 (3 added, 1 replaced, 1 removed with git rm)". */
export function copyWords(copy) {
  const { added, replaced, removed } = copyCounts(copy.parts);
  const counts = [added && `${added} added`, replaced && `${replaced} replaced`, removed && `${removed} removed with git rm`].filter(Boolean).join(', ');
  const version = copy.update ? `from ${copy.from} to ${copy.to}` : `of ${copy.to}`;
  return `the flow's files ${version} (${counts || 'none changed'}${copy.same ? `; ${plural(copy.same, 'file')} the base holds alike left alone` : ''})`;
}
