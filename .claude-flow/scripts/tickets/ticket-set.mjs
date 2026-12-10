#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Changes target_version, covers or both on many tickets at once, in one commit on a filing branch.
 * It writes the tickets at todo, reopened, needs-input and deferred, and stamps `touched` on each; it names and leaves
 * one at wip, uat, done or dropped, and one a block lists that is not on this branch yet.
 *
 *   ticket-set.mjs <ID>… | --block '<name>'…  <change>… [--root <dir>]
 *
 * The tickets (IDs and blocks may be mixed):
 *   <ID>                              a ticket by its ID.
 *   --block '<name>'                  every ticket of a block, by its name or a unique prefix, read from the plan on
 *                                     origin's coordination branch.
 * The changes (at least one, at most one per field):
 *   --target-version '<V>'            sets target_version to <V>, taken verbatim.
 *   --no-target-version               empties target_version.
 *   --rename-version '<old>' '<new>'  gives <new> to every named ticket at <old>; with no ID and no --block, to every
 *                                     ticket of the board at <old>.
 *   --covers <ID>,<ID>                sets covers to these requirement IDs, replacing what it named.
 *   --add-covers <ID>,<ID>            adds them to covers, each once.
 *   --no-covers                       takes covers off.
 *   --root <dir>                      the checkout to work in; the project root otherwise.
 *
 * The commit subject is `docs(tasks): <change> on <IDs>`, with the first two IDs and `and <n> more` past three. Past
 * the recommended 100 characters (SUBJECT_LIMIT) it is `docs(tasks): set <fields> on <n> tickets`, and the change goes
 * to the body: the script's own wording, no check. The body always names the IDs.
 *
 * Exit 0: written, or nothing to write.
 * Exit 1: refused, nothing changed: on the base branch or a detached HEAD (it names filing-open.mjs <slug>); an ID
 *   named on its own that is no ticket; a block the plan does not hold, or a prefix that starts more than one; a plan
 *   that cannot be read; a ticket it would write whose file has uncommitted changes. Or the commit failed, and the
 *   tickets are back as they were.
 * Exit 2: a usage error.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ID_PATTERN, ROOT, readTickets } from '../lib/read-tickets.mjs';
import { RECORD_STATUSES } from '../lib/board-vocabulary.mjs';
import { baseBranch } from '../lib/base-branch.mjs';
import { PlanFileError, findBlock, readPlan } from '../lib/plan.mjs';
import { CoordinationRefusal } from '../lanes/coordination.mjs';
import { nowStamp, setStamp } from '../lib/ticket-time.mjs';
import {
  COVERS,
  TARGET_VERSION,
  coversLine,
  coversProblems,
  splitList,
  targetVersionLine,
  targetVersionProblem,
  withField,
} from '../lib/ticket-fields.mjs';
import { flowCommand } from '../lib/roots.mjs';
import { SUBJECT_LIMIT } from '../lib/commit-message.mjs';

const USAGE = `
  ticket-set.mjs <ID>… | --block '<name>'…   one or more of:
      --target-version '<V>'          the version the tickets are delivered in, taken verbatim
      --no-target-version             empties target_version: the tickets are not scheduled
      --rename-version '<old>' '<new>'  every ticket at '<old>' gets '<new>'; with no ID and no --block, every ticket of the board
      --covers <ID>,<ID>              the requirements the tickets cover, replacing what they named
      --add-covers <ID>,<ID>          adds requirements to what they name, each once
      --no-covers                     takes covers off
      [--root <dir>]
  It writes the tickets at todo, reopened, needs-input and deferred and commits them in one commit,
  names a wip ticket without writing it, and never writes one at uat, done or dropped.
  It runs on a filing branch, never on the base branch.`;

function usage(reason) {
  console.error(reason);
  console.error(USAGE);
  process.exit(2);
}

const argv = process.argv.slice(2);
let root = ROOT;
const ids = [];
const blocks = [];
const version = [];
const cover = [];
const isValue = (arg) => arg !== undefined && !arg.startsWith('--');
const valueAfter = (i, flag) => {
  if (!isValue(argv[i + 1])) usage(`${flag} needs a value as the next argument.`);
  return argv[i + 1];
};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--root') root = resolve(valueAfter(i++, a));
  else if (a === '--block') blocks.push(valueAfter(i++, a));
  else if (a === '--target-version') version.push({ set: valueAfter(i++, a) });
  else if (a === '--no-target-version') version.push({ set: null });
  else if (a === '--rename-version') {
    const from = valueAfter(i++, a);
    const to = valueAfter(i++, a);
    version.push({ from, to });
  } else if (a === '--covers') cover.push({ set: splitList(valueAfter(i++, a)) });
  else if (a === '--add-covers') cover.push({ add: splitList(valueAfter(i++, a)) });
  else if (a === '--no-covers') cover.push({ set: null });
  else if (a.startsWith('--')) usage(`unknown option "${a}".`);
  else ids.push(a);
}

if (version.length > 1) usage('--target-version, --no-target-version and --rename-version change the same field -- name one.');
if (cover.length > 1) usage('--covers, --add-covers and --no-covers change the same field -- name one.');
const [versionChange] = version;
const [coverChange] = cover;
if (!versionChange && !coverChange) usage('nothing to set: name a change of target_version or of covers.');
for (const value of [versionChange?.set, versionChange?.from, versionChange?.to]) {
  if (value === undefined || value === null) continue;
  const message = value.trim() === '' ? 'it is empty -- --no-target-version empties the field' : targetVersionProblem(value);
  if (message) usage(`the version '${value}' is refused: ${message.replace(/^target_version /, 'it ')}.`);
}
if (versionChange?.from !== undefined && versionChange.from === versionChange.to) usage('--rename-version names the same version twice.');
const coverList = coverChange?.set ?? coverChange?.add;
if (coverList) {
  const [message] = coversProblems(coverList);
  if (message) usage(`the requirements are refused: ${message} -- name them comma-separated (R-1,R-2).`);
}
for (const id of ids) if (!ID_PATTERN.test(id)) usage(`"${id}" is no ticket ID.`);
const renameAll = versionChange?.from !== undefined && ids.length === 0 && blocks.length === 0;
if (ids.length === 0 && blocks.length === 0 && !renameAll) usage('name the tickets: their IDs, or --block with the name of a block.');

const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const gitOut = (...args) => {
  const run = git(...args);
  return run.error || run.status !== 0 ? null : run.stdout.trim();
};

function refuseOnBaseBranch() {
  let base;
  try {
    base = baseBranch(root);
  } catch {
    return;
  }
  const branch = gitOut('branch', '--show-current');
  if (branch === null || (branch !== '' && branch !== base)) return;
  console.error(
    branch === ''
      ? `refused: ${root} is on a detached HEAD, on no branch -- a change made here could never be landed.`
      : `refused: ${root} is on ${base}, the base branch, which takes landings only -- a change made here could never be pushed.`,
  );
  console.error(`Open a filing worktree and run it there: ${flowCommand('tickets/filing-open.mjs')} <slug>`);
  console.error('No ticket was changed.');
  process.exit(1);
}
refuseOnBaseBranch();

const { tickets } = readTickets(root);
const byId = new Map(tickets.map((t) => [t.id, t]));
const named = [];
const fromBlock = new Set();
const add = (id) => {
  if (!named.includes(id)) named.push(id);
};
for (const id of ids) add(id);
if (blocks.length > 0) {
  let plan;
  try {
    ({ plan } = readPlan(root));
  } catch (error) {
    if (!(error instanceof CoordinationRefusal || error instanceof PlanFileError)) throw error;
    console.error(`refused: the plan cannot be read -- ${error.message}`);
    console.error('No ticket was changed.');
    process.exit(1);
  }
  for (const wanted of blocks) {
    let block;
    try {
      block = findBlock(plan, wanted);
    } catch (error) {
      if (!(error instanceof PlanFileError)) throw error;
      console.error(`refused: ${error.message}`);
      console.error('No ticket was changed.');
      process.exit(1);
    }
    for (const id of block.tickets) {
      if (!ids.includes(id)) fromBlock.add(id);
      add(id);
    }
  }
}
if (renameAll) for (const t of tickets) if (t.target_version === versionChange.from) add(t.id);
const pending = named.filter((id) => !byId.has(id) && fromBlock.has(id));
const missing = named.filter((id) => !byId.has(id) && !fromBlock.has(id));
if (missing.length > 0) {
  console.error(`refused: ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} no ticket of ${root}.`);
  console.error('No ticket was changed.');
  process.exit(1);
}

function nextVersion(ticket) {
  const now = ticket.target_version;
  if (!versionChange) return now;
  if (versionChange.from !== undefined) return now === versionChange.from ? versionChange.to : now;
  return versionChange.set;
}

function nextCovers(ticket) {
  const now = Array.isArray(ticket.covers) ? ticket.covers : undefined;
  if (!coverChange) return ticket.covers;
  if (coverChange.add) return [...new Set([...(now ?? []), ...coverChange.add])];
  return coverChange.set ?? undefined;
}

const sameList = (a, b) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.join(',') === b.join(','));
const shown = (value) => (value === undefined || value === null ? 'none' : Array.isArray(value) ? `[${value.join(', ')}]` : `'${value}'`);

const written = [];
const lines = [];
let left = 0;
for (const id of pending) {
  lines.push(`${id}: in the block, but not on this branch yet -- not written; set it once its filing has landed`);
  left++;
}
for (const id of named) {
  const t = byId.get(id);
  if (!t) continue;
  const version = nextVersion(t);
  const covers = nextCovers(t);
  const changes = [];
  if (version !== t.target_version) changes.push(`target_version ${shown(t.target_version)} -> ${shown(version)}`);
  if (!sameList(covers, t.covers)) changes.push(`covers ${shown(t.covers)} -> ${shown(covers)}`);
  if (changes.length === 0) {
    lines.push(`${id}: unchanged`);
    continue;
  }
  if (t.status === 'wip') {
    lines.push(`${id}: wip -- not written; its session sets it on its own branch (${changes.join('; ')})`);
    left++;
    continue;
  }
  if (RECORD_STATUSES.includes(t.status)) {
    lines.push(`${id}: ${t.status} -- never written; a delivered or closed ticket keeps the version it came with`);
    left++;
    continue;
  }
  const dirty = gitOut('status', '--porcelain', '--', t.file);
  if (dirty) {
    console.error(`refused: ${t.file} has changes that are not committed -- commit or drop them first.`);
    console.error('No ticket was changed.');
    process.exit(1);
  }
  written.push({ t, version, covers, changes });
}

if (written.length > 0) {
  const now = nowStamp();
  for (const { t, version, covers } of written) {
    const path = join(root, t.file);
    let content = readFileSync(path, 'utf8');
    if (version !== t.target_version) content = withField(content, TARGET_VERSION, targetVersionLine(version));
    if (!sameList(covers, t.covers)) content = withField(content, COVERS, covers === undefined ? null : coversLine(covers));
    content = setStamp(content, 'touched', now);
    writeFileSync(path, content);
  }
}
for (const line of lines) console.log(line);
for (const { t, changes } of written) console.log(`${t.id}: ${changes.join('; ')}`);
if (written.length === 0) {
  console.log(`Nothing written${left ? `: ${left} ticket${left > 1 ? 's' : ''} left as named above` : ''}; no commit.`);
  process.exit(0);
}

const what = [
  versionChange?.from !== undefined
    ? `target_version '${versionChange.from}' becomes '${versionChange.to}'`
    : versionChange
      ? versionChange.set === null
        ? 'no target_version'
        : `target_version '${versionChange.set}'`
      : null,
  coverChange ? (coverChange.add ? `covers + ${coverChange.add.join(', ')}` : coverChange.set === null ? 'no covers' : `covers ${coverChange.set.join(', ')}`) : null,
]
  .filter(Boolean)
  .join(', ');
const writtenIds = written.map(({ t }) => t.id);
const subjectIds = writtenIds.length <= 3 ? writtenIds.join(', ') : `${writtenIds.slice(0, 2).join(', ')} and ${writtenIds.length - 2} more`;
const full = `docs(tasks): ${what} on ${subjectIds}`;
const fieldNames = [versionChange ? TARGET_VERSION : null, coverChange ? COVERS : null].filter(Boolean).join(' and ');
const subject = full.length <= SUBJECT_LIMIT ? full : `docs(tasks): set ${fieldNames} on ${written.length} ticket${written.length > 1 ? 's' : ''}`;
const files = written.map(({ t }) => t.file);
const added = git('add', '--', ...files);
const wrapped = (text) => {
  const out = [];
  for (const word of text.split(' ')) {
    if (out.length && `${out.at(-1)} ${word}`.length <= SUBJECT_LIMIT) out[out.length - 1] += ` ${word}`;
    else out.push(word);
  }
  return out.join('\n');
};
const bodies = [...(subject === full ? [] : [wrapped(`${what}.`)]), wrapped(`Tickets: ${writtenIds.join(', ')}`)];
const committed = added.status === 0 ? git('commit', '-q', '-m', subject, ...bodies.flatMap((one) => ['-m', one]), '--', ...files) : added;
if (committed.status !== 0) {
  git('reset', '-q', '--', ...files);
  git('checkout', '-q', 'HEAD', '--', ...files);
  console.error(`the commit failed, so the tickets are back as they were:\n${(committed.stderr || committed.stdout).trim()}`);
  process.exit(1);
}
console.log(`committed: ${subject}`);
console.log(`${written.length} of ${named.length} tickets written${left ? `, ${left} left as named above` : ''}.`);
