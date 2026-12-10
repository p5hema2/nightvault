// managed by the flow -- an update replaces this file
/**
 * Reads and writes the files that machines share on origin's `coordination` branch: QUEUE.json, RESERVED.json,
 * TICKET-CLAIMS.json, PLAN.json, POOLS.json, RUNNING-LANES.json, the base-red mark (BASE_RED_FILE) and USAGE.json. A
 * library with no command line: it never exits, and throws a CoordinationRefusal for its caller to report.
 *
 * Every file is JSON with its schema in .claude-flow/schemas/<name>.schema.json, <name> its own name in lower case
 * without `.json`; it names it as `"$schema": "./schemas/<name>.schema.json"`, and every commit of the branch carries
 * those schemas in its folder `schemas/`, so an IDE checks a file opened from any checkout of the branch. A file is read
 * and written only through lib/typed.mjs (coordinationValue, coordinationText); a file that is empty or missing holds
 * nothing.
 *
 * - readCoordination(root, { strict, push }) fetches the branch. It refuses when the branch is gone, rewound, or has
 *   lost QUEUE.json, RESERVED.json, TICKET-CLAIMS.json, PLAN.json or POOLS.json since the tip last seen, and when a
 *   checked file does not match its schema or repeats an entry. strict checks every file (true, the default), the
 *   files it names (an array) or none (false).
 * - The switch: a tip that still holds the text files of older versions (coordination-switch.mjs) is switched by the
 *   first read, in one leased commit `coordination: the files become JSON, each with its schema`, which writes their
 *   JSON files and deletes them, pushed by push (pushCoordination; writeCoordination passes its own). A read that
 *   loses the race reads again and finds the branch switched. filesAt and readCachedCoordination give such a tip's
 *   files switched, without writing.
 * - writeCoordination(root, decide, options) reads, asks decide(files, now) for { files, message }, commits only
 *   the changed files with git plumbing (no checkout, index or working tree) and pushes with a lease on the tip it
 *   read, with --no-verify: the branch never lands on the base. A lost race reads and decides again, up to 30 times.
 *   It refuses a written file that does not read. On a branch with no tip yet every file the decision names counts as
 *   changed: the init's start of the branch writes an empty QUEUE.json.
 * - queueDecision, reservedDecision, claimsDecision, runningDecision and baseRedDecision turn a change of one
 *   file's entries into such a decision.
 * - parseX(text) gives a file's entries; a file that does not match its schema gives one entry that stands for it,
 *   with `raw` the problem, which every reader skips and the refusal of a strict read names.
 *
 * QUEUE.json holds one entry per lane and ticket, { lane, ticket, since }; the first holds the slot. enqueue adds an
 * entry at the end; dequeue and dequeueAll take entries out, and the next first entry gets the time it became first.
 *
 * RESERVED.json holds one entry per reserved number, { id, lane, at }, the time in ISO form (UTC).
 * - reserveId reserves one above the highest of the floor and the file: `coordination: <lane> reserves <ID>`.
 * - pruneReserved takes out an entry whose ticket is on origin/<base>, and a drop mark that is no longer the
 *   highest. Each reservation runs it; withReservedSweep runs it with another decision and ends that commit's
 *   message with `; RESERVED lets go of <IDs>`; sweepReservedText is the sweep on its own. Both leave a file that
 *   does not read alone. An entry's age takes nothing out.
 * - dropReserved removes an entry; the highest becomes the mark { id, lane: "(dropped)", at } instead, which keeps
 *   its number spent.
 * - strayEntries names an entry at least 2 days old whose ticket is neither landed nor carried, as
 *   `reserved <date>, no ticket: <ID>`; the caller judges what is carried. strayReservations judges by the
 *   ticket's file at the tips of origin's branches (branchesCarrying).
 *
 * TICKET-CLAIMS.json holds one entry per open claim: ticket, lane, user, block, since, branch, size, status, pull
 * request, title, with `-` where nothing is known. Every field but the title is one word. A held claim adds the hold's
 * reason and the time since it holds.
 * - claimRecord builds an entry: tabs and line breaks in the title and the reason flattened and control characters
 *   taken out, spaces in the block name made `_`, any other field that is no word made `-`.
 * - keepClaim adds or rewrites the ticket's entry. A rewrite without a hold keeps a standing one for the same lane
 *   and drops it for another lane. holdClaim sets a hold or, given none, lifts it. dropClaim removes the entry.
 * - A file that does not match its schema, or a ticket in two entries, refuses (ClaimsFormatError), naming the
 *   problem. It is fixed by hand in a commit that changes only that file, pushed with --no-verify as every write of
 *   this branch is; QUEUE.json and RESERVED.json refuse the same way.
 * - userSlug folds a git user name to lower-case ASCII words joined by hyphens (`Jörg Weiß` becomes
 *   `joerg-weiss`, `user` when nothing is left), so no space or umlaut reaches a claim's user or a
 *   `Claimed-by:` trailer.
 *
 * USAGE.json holds one entry per host and account: { host, account, weekAt, point: { t, u }, tickets, total, totalAt }
 * (usage-record.mjs says what they mean); parseUsage and formatUsage read and write it.
 */
import { FILES, SEEN_JSON_RETIRED_REF, SEEN_REF } from '../lib/names.mjs';
import { TypedError, readTypedOr, schemaPathOf, schemaRefOf, typedJson, typedText } from '../lib/typed.mjs';
import { TEXT_FILES, switchedEntries } from './coordination-switch.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  PLAN_FILE,
  blockNameProblems,
  formatPlanFile,
  holdsControlCharacter,
  parsePlanFile,
  planProblems,
} from '../lib/plan-file.mjs';
import {
  ID_PATTERN,
  TASK_PREFIX,
  TICKETS_PATH,
  TICKET_PATH_PATTERN,
  ticketPathOf,
} from '../lib/read-tickets.mjs';
import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { RED_MARK_FILE } from '../lib/base-name.mjs';

export { PLAN_FILE };

export const COORDINATION_BRANCH = 'coordination';
export const COORDINATION_REF = `refs/heads/${COORDINATION_BRANCH}`;
export const QUEUE_FILE = 'QUEUE.json';
export const RESERVED_FILE = 'RESERVED.json';
export const TICKET_CLAIMS_FILE = 'TICKET-CLAIMS.json';
export const RUNNING_LANES_FILE = 'RUNNING-LANES.json';
export const BASE_RED_FILE = RED_MARK_FILE;
export const USAGE_FILE = 'USAGE.json';
export const POOLS_FILE = 'POOLS.json';
export const SCHEMAS_FOLDER_ON_BRANCH = 'schemas';
const COORDINATION_FILES = Object.freeze([
  QUEUE_FILE,
  RESERVED_FILE,
  TICKET_CLAIMS_FILE,
  PLAN_FILE,
  POOLS_FILE,
  RUNNING_LANES_FILE,
  BASE_RED_FILE,
  USAGE_FILE,
]);
export { SEEN_JSON_RETIRED_REF, SEEN_REF };
export const LEGACY_SEEN_FILE = FILES.mergeSlotSeen;
export const NO_TICKET = '-';
export const TICKET_PATTERN = ID_PATTERN;
export const RESERVATION_REPORT_MS = 2 * 24 * 60 * 60 * 1000;
export const DROPPED_LANE = '(dropped)';

const MAX_BUFFER = 64 * 1024 * 1024;
const MAX_ATTEMPTS = 30;
const FETCH_ATTEMPTS = 3;
const SEEN_ATTEMPTS = 5;
const TIME_PATTERN = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
const UNPRINTABLE = /[\p{C}\u2028\u2029]/u;
const REGULAR_BLOB = /^100(644|755) blob /;
export const CLAIM_UNKNOWN = '-';
export const CLAIM_STALE_MS = 24 * 60 * 60 * 1000;
export const CLAIM_FIELDS = Object.freeze(['id', 'lane', 'user', 'section', 'since', 'branch', 'size', 'status', 'pr', 'title']);
export const CLAIM_HOLD_FIELDS = Object.freeze(['held', 'heldSince']);

export class CoordinationRefusal extends Error {}

export class CoordinationStateError extends CoordinationRefusal {}

export class CoordinationGoneError extends CoordinationStateError {}

export class CoordinationRewoundError extends CoordinationStateError {}

export class CoordinationDeletedError extends CoordinationStateError {}

export class CoordinationFileError extends CoordinationStateError {}

export class QueueFormatError extends CoordinationStateError {}

export class ReservedFormatError extends CoordinationStateError {}

export class ClaimsFormatError extends CoordinationStateError {}

export class PlanFormatError extends CoordinationStateError {}

export class PoolsFormatError extends CoordinationStateError {}

export function gitChildEnv() {
  return { ...process.env, LC_ALL: 'C', LANGUAGE: '', GIT_TERMINAL_PROMPT: '0' };
}

function toText(v) {
  return Buffer.isBuffer(v) ? v.toString('utf-8') : typeof v === 'string' ? v : '';
}

export function gitDetail(errLike) {
  const text = `${toText(errLike?.stdout)}\n${toText(errLike?.stderr)}`;
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const reasonLine = lines.find((l) => /^(error:|fatal:|hint:|remote: error|! \[)/i.test(l));
  if (reasonLine) return reasonLine;
  if (lines.length) return lines[lines.length - 1];
  return String(errLike?.message ?? errLike).trim();
}

export function runGit(root, args, { input, env, buffer = false } = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: buffer ? 'buffer' : 'utf-8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    maxBuffer: MAX_BUFFER,
    env: env ?? gitChildEnv(),
  });
}

export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export const gitCommonDir = (root) => runGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();

const isoOf = (now) => new Date(now).toISOString();

const timeIsReadable = (text) => TIME_PATTERN.test(text) && !Number.isNaN(Date.parse(text));

export const schemaNameOf = (file) => file.replace(/\.json$/, '').toLowerCase();

const isShapeError = (err) => err instanceof TypedError || err instanceof SyntaxError;


/** A file's value, checked against its schema through lib/typed.mjs; null for an empty or missing file. */
export function coordinationValue(file, text) {
  if (String(text ?? '').trim() === '') return null;
  return typedText(text, schemaNameOf(file), file);
}

/** A file's text: the value with its $schema first, checked against its schema through lib/typed.mjs. */
export function coordinationText(file, value) {
  const { $schema: _, ...rest } = value;
  return typedJson({ $schema: schemaRefOf(schemaNameOf(file)), ...rest }, schemaNameOf(file), file);
}

// The entries of a file's list; a file that does not match its schema gives one entry standing for it, with the problem.
function entriesOf(file, key, text, unreadable) {
  try {
    return coordinationValue(file, text)?.[key] ?? [];
  } catch (err) {
    if (!isShapeError(err)) throw err;
    return [{ ...unreadable, raw: err.message.replace(/\n\s*/g, ' ') }];
  }
}

const fixByHand = (file) =>
  `Fix the file ${file} on origin's ${COORDINATION_BRANCH} branch by hand -- a commit that changes only that file, pushed with --no-verify -- then run the command again.`;

function refuseShape(file, text, Refusal) {
  try {
    coordinationValue(file, text);
  } catch (err) {
    if (!isShapeError(err)) throw err;
    throw new Refusal([err.message, fixByHand(file)].join('\n'));
  }
}

function refuseRepeats(file, problems, Refusal) {
  if (!problems.length) return;
  throw new Refusal([`${file} on origin's ${COORDINATION_BRANCH} branch cannot be used: ${problems.map(describeProblem).join('; ')}.`, fixByHand(file)].join('\n'));
}

export const parseQueue = (text) => entriesOf(QUEUE_FILE, 'queue', text, { lane: null, ticket: null, since: null });

export const formatEntry = (entry) => entry.raw ?? [entry.lane, entry.ticket, entry.since].join(' ');

export const formatQueue = (entries) =>
  coordinationText(QUEUE_FILE, { queue: entries.map(({ lane, ticket, since }) => ({ lane, ticket, since })) });

export function queueProblems(entries) {
  const problems = [];
  const firstLineOf = new Map();
  entries.forEach((entry, i) => {
    const number = i + 1;
    if (entry.lane === null) {
      problems.push({ number: null, text: entry.raw, reason: null });
      return;
    }
    const key = `${entry.lane} ${entry.ticket}`;
    if (firstLineOf.has(key)) {
      problems.push({
        number,
        text: formatEntry(entry),
        reason: `repeats the lane and ticket of entry ${firstLineOf.get(key)}`,
      });
      return;
    }
    firstLineOf.set(key, number);
  });
  return problems;
}

export const describeProblem = (problem) =>
  problem.number === null ? String(problem.text) : `entry ${problem.number} "${problem.text}" ${problem.reason}`;

export const positionOf = (entries, lane) => entries.findIndex((entry) => entry.lane === lane);

export const lineOf = (entries, lane, ticket = NO_TICKET) =>
  entries.findIndex((entry) => entry.lane === lane && entry.ticket === ticket);

const placeOf = (entries, lane, ticket) => (ticket === undefined ? positionOf(entries, lane) : lineOf(entries, lane, ticket));

function promote(entries, now) {
  if (!entries.length || entries[0].lane === null) return entries;
  return [{ ...entries[0], since: isoOf(now) }, ...entries.slice(1)];
}

export function enqueue(entries, { lane, ticket = NO_TICKET, now }) {
  if (lineOf(entries, lane, ticket) !== -1) return { entries, changed: false };
  return { entries: [...entries, { lane, ticket, since: isoOf(now) }], changed: true };
}

export function dequeue(entries, lane, now, ticket) {
  const at = placeOf(entries, lane, ticket);
  if (at === -1) return { entries, removed: null, wasFirst: false };
  const rest = entries.filter((_, i) => i !== at);
  return { entries: at === 0 ? promote(rest, now) : rest, removed: entries[at], wasFirst: at === 0 };
}

export function dequeueAll(entries, lane, now) {
  const removed = entries.filter((entry) => entry.lane === lane);
  if (!removed.length) return { entries, removed, wasFirst: false };
  const wasFirst = entries[0].lane === lane;
  const rest = entries.filter((entry) => entry.lane !== lane);
  return { entries: wasFirst ? promote(rest, now) : rest, removed, wasFirst };
}

const NOTHING = '—';

const sinceOf = (date) => {
  const at = Date.parse(date);
  return Number.isNaN(at) ? String(date ?? NOTHING) : new Date(at).toISOString().replace(/\.000Z$/, 'Z');
};

function openClaimsOf(claims) {
  const byId = new Map();
  for (const claim of Array.isArray(claims) ? claims : []) {
    if (isClaim(claim) && !byId.has(claim.id)) byId.set(claim.id, claim);
  }
  return [...byId.values()].sort(
    (a, b) => (Date.parse(a.since) || 0) - (Date.parse(b.since) || 0) || a.id.localeCompare(b.id),
  );
}

const AGES = [
  [7 * 24 * 60 * 60 * 1000, 'week'],
  [24 * 60 * 60 * 1000, 'day'],
  [60 * 60 * 1000, 'hour'],
];

function ageText(ms) {
  for (const [unit, name] of AGES) {
    const many = Math.floor(ms / unit);
    if (many >= 1) return `${many} ${name}${many === 1 ? '' : 's'}`;
  }
  return 'less than an hour';
}

export const branchGone = (claim, branches) => Array.isArray(branches) && !branches.includes(claim.branch);

export function claimState(claim, { branches = null, now = Date.now() } = {}) {
  if (branchGone(claim, branches)) {
    return 'stale: its branch is gone from origin';
  }
  const age = now - Date.parse(claim.since);
  return Number.isFinite(age) && age > CLAIM_STALE_MS ? `stale: open for ${ageText(age)}` : 'working';
}

const FOLDED = {
  '\u00e4': 'ae',
  '\u00f6': 'oe',
  '\u00fc': 'ue',
  '\u00df': 'ss',
  '\u00e6': 'ae',
  '\u00f8': 'o',
  '\u00e5': 'a',
};

export const userSlug = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/[\u00e4\u00f6\u00fc\u00df\u00e6\u00f8\u00e5]/g, (ch) => FOLDED[ch])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'user';

const laneIdOf = (lane) =>
  String(lane ?? '')
    .split('/')
    .slice(1)
    .join('/') || '';

const SINGLE_TICKET_LANE = new RegExp(`^ticket-${TASK_PREFIX.toLowerCase()}-[1-9][0-9]*$`);
export const isSingleTicketLane = (lane) => SINGLE_TICKET_LANE.test(laneIdOf(lane));

function fetchOrigin(root) {
  for (let attempt = 1; ; attempt++) {
    try {
      runGit(root, ['fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*']);
      return;
    } catch (err) {
      if (attempt >= FETCH_ATTEMPTS) {
        throw new CoordinationRefusal(`git fetch --prune origin failed -- ${gitDetail(err)}`);
      }
      sleepSync(200 * attempt);
    }
  }
}

const isReserved = (entry) => typeof entry?.id === 'string';

export const parseReserved = (text) => entriesOf(RESERVED_FILE, 'reserved', text, { id: null, lane: null, at: null });

export const formatReserved = (entries) =>
  coordinationText(RESERVED_FILE, { reserved: entries.map(({ id, lane, at }) => ({ id, lane, at })) });

export const reservedProblems = (entries) =>
  entries.flatMap((entry) => (isReserved(entry) ? [] : [{ number: null, text: entry.raw, reason: null }]));

const numberOf = (id) => Number(id.slice(id.lastIndexOf('-') + 1));

const highestOf = (entries) => Math.max(0, ...entries.filter(isReserved).map((entry) => numberOf(entry.id)));

export const isDropMark = (entry) => isReserved(entry) && entry.lane === DROPPED_LANE;

export const pruneReserved = (entries, { landed }) =>
  entries.filter((entry) => {
    if (!isReserved(entry)) return true;
    if (landed.has(entry.id)) return false;
    return !isDropMark(entry) || numberOf(entry.id) >= highestOf(entries);
  });

export function sweepReservedText(text, landed) {
  const entries = parseReserved(text);
  if (!landed || reservedProblems(entries).length) return null;
  const kept = pruneReserved(entries, { landed });
  if (kept.length === entries.length) return null;
  return { text: formatReserved(kept), removed: entries.filter((entry) => !kept.includes(entry)).map((entry) => entry.id) };
}

export const withReservedSweep = (decide, landedOf) => (files, now) => {
  const outcome = decide(files, now) ?? null;
  if (!outcome?.files || typeof outcome.message !== 'string') return outcome;
  let swept = null;
  try {
    swept = sweepReservedText(outcome.files[RESERVED_FILE] ?? files[RESERVED_FILE], landedOf());
  } catch {
    swept = null;
  }
  if (!swept) return outcome;
  return {
    ...outcome,
    files: { ...outcome.files, [RESERVED_FILE]: swept.text },
    message: `${outcome.message}; RESERVED lets go of ${swept.removed.join(', ')}`,
  };
};

export function dropReserved(entries, id, now) {
  const at = entries.findIndex((entry) => entry.id === id);
  if (at === -1) return { status: 'absent', entries };
  if (isDropMark(entries[at])) return { status: 'mark', entries };
  const highest = numberOf(id) === highestOf(entries);
  const next = highest
    ? entries.map((entry, i) => (i === at ? { id, lane: DROPPED_LANE, at: isoOf(now) } : entry))
    : entries.filter((_, i) => i !== at);
  return { status: highest ? 'marked' : 'dropped', entries: next };
}

export function ticketIdsOnBase(root, { fetch = false } = {}) {
  try {
    let tip = `refs/remotes/${baseRef(root)}`;
    if (fetch) {
      tip = fetchBranch(root, baseBranch(root));
      if (tip === null) return null;
    }
    return new Set(
      runGit(root, ['ls-tree', '-r', '--name-only', tip, '--', TICKETS_PATH])
        .split('\n')
        .map((path) => TICKET_PATH_PATTERN.exec(path)?.[1])
        .filter(Boolean),
    );
  } catch {
    return null;
  }
}

export const refreshOrigin = (root) => fetchOrigin(root);

export function branchesCarrying(root, ids) {
  const found = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return found;
  const tips = runGit(root, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes/origin'])
    .split('\n')
    .map((line) => line.trim().split(' '))
    .filter(([sha, ref]) => sha && ref && !ref.endsWith('/HEAD'))
    .map(([sha, ref]) => ({ sha, branch: ref.replace(/^refs\/remotes\/origin\//, '') }));
  const probes = tips.flatMap((tip) => ids.map((id) => ({ id, branch: tip.branch, object: `${tip.sha}:${ticketPathOf(id)}` })));
  if (!probes.length) return found;
  const out = runGit(root, ['cat-file', '--batch-check'], { input: `${probes.map((probe) => probe.object).join('\n')}\n` }).split('\n');
  probes.forEach((probe, i) => {
    if (out[i] && !out[i].endsWith(' missing')) found.get(probe.id).push(probe.branch);
  });
  return found;
}

const strayCandidates = (entries, { now, landed }) =>
  entries.filter(
    (entry) =>
      isReserved(entry) && !isDropMark(entry) && !landed.has(entry.id) && now - Date.parse(entry.at) >= RESERVATION_REPORT_MS,
  );

const strayOf = (entry) => ({
  id: entry.id,
  at: entry.at,
  text: `reserved ${entry.at.slice(0, 10)}, no ticket: ${entry.id}`,
});

export function strayEntries(entries, { now = Date.now(), landed, carried }) {
  if (!landed) return [];
  const candidates = strayCandidates(entries, { now, landed });
  if (!candidates.length) return [];
  let held;
  try {
    held = carried(candidates.map((entry) => entry.id));
  } catch {
    return [];
  }
  return candidates.filter((entry) => !held.has(entry.id)).map(strayOf);
}

export function strayReservations(root, text, { now = Date.now(), landed = ticketIdsOnBase(root) } = {}) {
  return strayEntries(parseReserved(text), {
    now,
    landed,
    carried: (ids) => new Set([...branchesCarrying(root, ids)].filter(([, branches]) => branches.length).map(([id]) => id)),
  });
}

export function reserveNumber(entries, { floor, lane, now, landed }) {
  const id = `${TASK_PREFIX}-${Math.max(floor, highestOf(entries)) + 1}`;
  const reserved = [...entries, { id, lane, at: isoOf(now) }];
  return { entries: pruneReserved(reserved, { landed, now }), changed: true, id };
}

const changesEntries = (outcome) => Array.isArray(outcome?.entries) && outcome.changed !== false;

export const queueDecision = (change) => (files, now) => {
  const outcome = change(parseQueue(files[QUEUE_FILE]), now) ?? null;
  return changesEntries(outcome) ? { ...outcome, files: { [QUEUE_FILE]: formatQueue(outcome.entries) } } : outcome;
};

export const reservedDecision = (change) => (files, now) => {
  const outcome = change(parseReserved(files[RESERVED_FILE]), now) ?? null;
  return changesEntries(outcome)
    ? { ...outcome, files: { [RESERVED_FILE]: formatReserved(outcome.entries) } }
    : outcome;
};

function refuseQueueProblems(text) {
  refuseShape(QUEUE_FILE, text, QueueFormatError);
  refuseRepeats(QUEUE_FILE, queueProblems(parseQueue(text)), QueueFormatError);
}

function refuseReservedProblems(text) {
  refuseShape(RESERVED_FILE, text, ReservedFormatError);
}

export const isClaim = (entry) => typeof entry?.id === 'string';

export const parseClaims = (text) => entriesOf(TICKET_CLAIMS_FILE, 'claims', text, { id: null });

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const hostOfLane = (lane) => (String(lane).includes('/') ? String(lane).slice(0, String(lane).lastIndexOf('/')) : String(lane));
const laneOfLane = (lane) => String(lane).slice(String(lane).lastIndexOf('/') + 1);

export const heldWords = (row) => `held by ${row.lane} on ${row.machine}: ${row.held.reason}, since ${sinceOf(row.held.since)}`;

export function claimsOverview(claims, { host = null, queue = [] } = {}) {
  const lines = Array.isArray(queue) ? queue : [];
  const rows = openClaimsOf(claims).map((claim) => {
    const index = lines.findIndex((line) => !line.ticketless && line.ticket !== NO_TICKET && line.ticket === claim.id);
    return {
      id: claim.id,
      title: claim.title === CLAIM_UNKNOWN ? null : claim.title,
      person: claim.user,
      machine: hostOfLane(claim.lane),
      lane: laneOfLane(claim.lane),
      laneRef: claim.lane,
      status: claim.status === CLAIM_UNKNOWN ? 'claimed' : claim.status,
      state: claim.state ?? null,
      since: claim.since,
      held: claim.held ? { reason: claim.held, since: claim.heldSince } : null,
      place: index < 0 ? null : index + 1,
      pr: claim.pr === CLAIM_UNKNOWN ? null : claim.pr,
      mine: Boolean(host) && hostOfLane(claim.lane) === host,
    };
  }).map((row) => ({ ...row, heldText: row.held ? heldWords(row) : null, tip: `${row.person} · ${row.machine}/${row.lane} · ${row.status} · since ${sinceOf(row.since)}` }));
  const people = [...new Set(rows.map((row) => row.person))]
    .sort((a, b) => a.localeCompare(b))
    .map((person) => {
      const own = rows.filter((row) => row.person === person);
      return {
        person,
        count: own.length,
        head: `${person} · ${plural(own.length, 'ticket')}`,
        machines: [...new Set(own.map((row) => row.machine))]
          .sort((a, b) => a.localeCompare(b))
          .map((machine) => {
            const held = own.filter((row) => row.machine === machine);
            return { machine, mine: held[0].mine, count: held.length, rows: held };
          }),
      };
    });
  const counts = {
    claims: rows.length,
    people: people.length,
    machines: new Set(rows.map((row) => row.machine)).size,
  };
  return {
    counts,
    summary: `${plural(counts.claims, 'claim')} by ${counts.people === 1 ? '1 person' : `${counts.people} people`} on ${plural(counts.machines, 'machine')}`,
    people,
    rows,
    byTicket: Object.fromEntries(rows.map((row) => [row.id, row])),
  };
}

export function claimsLines(overview) {
  if (!overview.rows.length) return ['claims: none'];
  const out = [`claims: ${overview.summary}`];
  for (const { person, machines, count } of overview.people) {
    out.push(`  ${person} · ${plural(count, 'ticket')}`);
    for (const { rows } of machines) {
      for (const row of rows) {
        out.push(
          `    ${row.machine}/${row.lane}  ${row.id}  ${row.status}  since ${sinceOf(row.since)}${row.mine ? '  (this machine)' : ''}`,
        );
        if (row.held) out.push(`      ${row.heldText}`);
      }
    }
  }
  return out;
}

const heldOf = (entry) => (typeof entry.held === 'string' && entry.held !== '' ? [entry.held, entry.heldSince] : []);

const claimOf = (entry) =>
  Object.fromEntries([...CLAIM_FIELDS, ...(heldOf(entry).length ? CLAIM_HOLD_FIELDS : [])].map((name) => [name, entry[name]]));

export const formatClaims = (entries) => coordinationText(TICKET_CLAIMS_FILE, { claims: entries.map(claimOf) });

export function claimsProblems(entries) {
  const problems = [];
  const lineOfTicket = new Map();
  entries.forEach((entry, i) => {
    const number = i + 1;
    if (!isClaim(entry)) {
      problems.push({ number: null, text: entry.raw, reason: null });
      return;
    }
    if (lineOfTicket.has(entry.id)) {
      problems.push({ number, text: entry.id, reason: `repeats the ticket of entry ${lineOfTicket.get(entry.id)}` });
      return;
    }
    lineOfTicket.set(entry.id, number);
  });
  return problems;
}

function readableTime(value) {
  if (typeof value === 'number') return isoOf(value);
  const at = Date.parse(String(value ?? ''));
  return Number.isNaN(at) ? String(value ?? '') : isoOf(at);
}

const flatReason = (value) =>
  String(value ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(new RegExp(UNPRINTABLE.source, 'gu'), '')
    .trim();

export function claimRecord({ id, lane, user, section, since, branch, size, status, pr, title, held, heldSince }) {
  const word = (value) => {
    const text = String(value ?? '').trim();
    return text === '' || /\s/.test(text) || UNPRINTABLE.test(text) ? CLAIM_UNKNOWN : text;
  };
  const line = flatReason(title);
  const record = {
    id,
    lane: word(lane),
    user: word(user),
    section: word(String(section ?? '').trim().replace(/\s+/g, '_')),
    since: readableTime(since),
    branch: word(branch),
    size: word(size),
    status: word(status),
    pr: word(pr),
    title: line === '' ? CLAIM_UNKNOWN : line,
  };
  const reason = flatReason(held);
  if (reason !== '') {
    record.held = reason;
    record.heldSince = readableTime(heldSince ?? Date.now());
    if (!timeIsReadable(record.heldSince)) record.heldSince = isoOf(Date.now());
  }
  if (!TICKET_PATTERN.test(String(record.id))) {
    throw new TypeError(`${JSON.stringify(id)} is no ticket ID, so it cannot be a line of ${TICKET_CLAIMS_FILE}.`);
  }
  if (!timeIsReadable(record.since)) {
    throw new TypeError(`${JSON.stringify(since)} is no readable time, so it cannot be a line of ${TICKET_CLAIMS_FILE}.`);
  }
  return record;
}

const sameClaim = (a, b) =>
  [...CLAIM_FIELDS, ...CLAIM_HOLD_FIELDS].every((name) => (a[name] ?? null) === (b[name] ?? null));

export function keepClaim(entries, claim) {
  const record = claimRecord(claim);
  const at = entries.findIndex((entry) => isClaim(entry) && entry.id === record.id);
  if (at === -1) return { entries: [...entries, record], changed: true };
  if (record.held === undefined && entries[at].held && entries[at].lane === record.lane) {
    record.held = entries[at].held;
    record.heldSince = entries[at].heldSince;
  }
  if (sameClaim(entries[at], record)) return { entries, changed: false };
  const next = [...entries];
  next[at] = record;
  return { entries: next, changed: true };
}

export function holdClaim(entries, id, hold) {
  const at = entries.findIndex((entry) => isClaim(entry) && entry.id === id);
  if (at === -1) return { entries, changed: false };
  const { held, heldSince, ...rest } = entries[at];
  const next = hold ? claimRecord({ ...rest, held: hold.reason, heldSince: hold.since }) : claimRecord(rest);
  if (sameClaim(entries[at], next)) return { entries, changed: false };
  const out = [...entries];
  out[at] = next;
  return { entries: out, changed: true };
}

export function dropClaim(entries, id) {
  const next = entries.filter((entry) => !(isClaim(entry) && entry.id === id));
  return { entries: next, changed: next.length !== entries.length };
}

export const claimsDecision = (change) => (files, now) => {
  const outcome = change(parseClaims(files[TICKET_CLAIMS_FILE]), now) ?? null;
  return changesEntries(outcome) ? { ...outcome, files: { [TICKET_CLAIMS_FILE]: formatClaims(outcome.entries) } } : outcome;
};

export function refuseClaimsProblems(text) {
  refuseShape(TICKET_CLAIMS_FILE, text, ClaimsFormatError);
  refuseRepeats(TICKET_CLAIMS_FILE, claimsProblems(parseClaims(text)), ClaimsFormatError);
}

export function refusePlanProblems(text) {
  let problems;
  try {
    problems = planProblems(parsePlanFile(text));
  } catch (err) {
    problems = [String(err?.message ?? err)];
  }
  if (!problems.length) return;
  throw new PlanFormatError(
    [
      `the plan file cannot be used: ${problems.join('; ')}.`,
      `Fix the file ${PLAN_FILE} on origin's ${COORDINATION_BRANCH} branch by hand -- a commit that changes only that file, pushed with --no-verify -- then run the command again.`,
    ].join('\n'),
  );
}

export function poolNameProblem(name) {
  if (typeof name !== 'string' || name.trim() === '') return 'a pool name is empty';
  if (holdsControlCharacter(name)) return `the pool name ${JSON.stringify(name)} holds a control character -- it stands on one line, so it holds none`;
  return null;
}

function poolEntryProblem(entry) {
  const keys = Object.keys(entry);
  if (keys.length !== 1) return `an entry names exactly one of ticket and block (${JSON.stringify(entry)})`;
  if (keys[0] === 'block' && blockNameProblems(entry.block).length) return `"${entry.block}" is no block name`;
  return null;
}

export function poolsProblems(text) {
  let value;
  try {
    value = coordinationValue(POOLS_FILE, text);
  } catch (err) {
    if (!isShapeError(err)) throw err;
    return [err.message.replace(/\n\s*/g, ' ')];
  }
  const problems = [];
  for (const [name, one] of Object.entries(value?.pools ?? {})) {
    const named = poolNameProblem(name);
    if (named) problems.push(named);
    for (const entry of one.items) {
      const wrong = poolEntryProblem(entry);
      if (wrong) problems.push(`${name}: ${wrong}`);
    }
  }
  return problems;
}

export function parsePools(text) {
  const problems = poolsProblems(text);
  if (problems.length) throw new PoolsFormatError(`the pools file cannot be used: ${problems.join('; ')}.`);
  const pools = new Map();
  for (const [name, one] of Object.entries(coordinationValue(POOLS_FILE, text)?.pools ?? {})) {
    pools.set(name, { items: one.items.map((entry) => ({ ...entry })) });
  }
  return pools;
}

export const formatPools = (pools) =>
  coordinationText(POOLS_FILE, { pools: Object.fromEntries([...pools].map(([name, one]) => [name, { items: one.items }])) });

export function refusePoolsProblems(text) {
  const problems = poolsProblems(text);
  if (!problems.length) return;
  throw new PoolsFormatError(
    [
      `the pools file cannot be used: ${problems.join('; ')}.`,
      `Fix the file ${POOLS_FILE} on origin's ${COORDINATION_BRANCH} branch by hand, keeping the order of its pools -- a commit that changes only that file, pushed with --no-verify -- then run the command again.`,
    ].join('\n'),
  );
}

export const parseRunning = (text) =>
  entriesOf(RUNNING_LANES_FILE, 'machines', text, {}).map((entry) =>
    entry.host === undefined ? entry : { ...entry, accountLanes: entry.accountLanes ?? null },
  );

export const formatRunning = (entries) =>
  coordinationText(RUNNING_LANES_FILE, {
    machines: entries
      .filter((entry) => entry.host !== undefined)
      .map(({ host, account, at, lanes, accountLanes }) => ({ host, account, at, lanes, ...(accountLanes ? { accountLanes } : {}) })),
  });

export function runningProblems(entries) {
  const problems = [];
  const lineOfHost = new Map();
  entries.forEach((entry, i) => {
    const number = i + 1;
    if (entry.host === undefined) {
      problems.push({ number: null, text: entry.raw, reason: null });
      return;
    }
    if (lineOfHost.has(entry.host)) {
      problems.push({ number, text: entry.host, reason: `repeats the host of entry ${lineOfHost.get(entry.host)}` });
      return;
    }
    lineOfHost.set(entry.host, number);
  });
  return problems;
}

export function refuseRunningProblems(text) {
  refuseShape(RUNNING_LANES_FILE, text, CoordinationFileError);
  refuseRepeats(RUNNING_LANES_FILE, runningProblems(parseRunning(text)), CoordinationFileError);
}

export const runningDecision = (change) => (files, now) => {
  const outcome = change(parseRunning(files[RUNNING_LANES_FILE]), now) ?? null;
  return changesEntries(outcome)
    ? { ...outcome, files: { [RUNNING_LANES_FILE]: formatRunning(outcome.entries) } }
    : outcome;
};

export function parseBaseRed(text) {
  try {
    return coordinationValue(BASE_RED_FILE, text)?.red ?? null;
  } catch (err) {
    if (!isShapeError(err)) throw err;
    return { raw: err.message.replace(/\n\s*/g, ' ') };
  }
}

export const formatBaseRed = (mark) =>
  coordinationText(BASE_RED_FILE, {
    red: mark ? { tip: mark.tip, base: mark.base ?? '-', at: mark.at, machine: mark.machine, log: mark.log } : null,
  });

export function refuseBaseRedProblems(text) {
  refuseShape(BASE_RED_FILE, text, CoordinationFileError);
}

export const baseRedDecision = (change) => (files, now) => {
  const outcome = change(parseBaseRed(files[BASE_RED_FILE]), now) ?? null;
  return outcome && Object.hasOwn(outcome, 'mark') && outcome.changed !== false
    ? { ...outcome, files: { [BASE_RED_FILE]: formatBaseRed(outcome.mark) } }
    : outcome;
};

export const parseUsage = (text) => entriesOf(USAGE_FILE, 'usage', text, {});

const usageTickets = (tickets) =>
  Object.fromEntries(
    Object.entries(tickets)
      .filter(([, w]) => w > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, w]) => [id, Math.round(w)]),
  );

/** USAGE.json of the entries that read; one that stands for a file that did not read is left out. */
export const formatUsage = (entries) =>
  coordinationText(USAGE_FILE, {
    usage: entries
      .filter((entry) => entry.host !== undefined)
      .map(({ host, account, weekAt, point, tickets, total, totalAt }) => ({
        host,
        account,
        weekAt,
        point: { t: point.t, u: point.u },
        tickets: usageTickets(tickets),
        total: Math.round(total),
        totalAt: totalAt ?? 0,
      })),
  });

const CHECKS = {
  [QUEUE_FILE]: refuseQueueProblems,
  [RESERVED_FILE]: refuseReservedProblems,
  [TICKET_CLAIMS_FILE]: refuseClaimsProblems,
  [PLAN_FILE]: refusePlanProblems,
  [POOLS_FILE]: refusePoolsProblems,
  [RUNNING_LANES_FILE]: refuseRunningProblems,
  [BASE_RED_FILE]: refuseBaseRedProblems,
  [USAGE_FILE]: () => {},
};

const checkedFiles = (strict) => {
  if (strict === false) return [];
  return Array.isArray(strict) ? strict : Object.keys(CHECKS);
};

function refuseProblems(files, strict) {
  for (const name of checkedFiles(strict)) CHECKS[name]?.(files[name]);
}

function splitNul(buffer) {
  const parts = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 0) {
      if (i > start) parts.push(buffer.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < buffer.length) parts.push(buffer.subarray(start));
  return parts;
}

const nameOfTreeEntry = (entry) => entry.subarray(entry.indexOf(0x09) + 1).toString('latin1');

const refValue = (root, ref) => {
  try {
    return runGit(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim() || null;
  } catch {
    return null;
  }
};

function hasCommit(root, sha, git = runGit) {
  try {
    git(root, ['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export function isAncestor(root, ancestor, descendant) {
  try {
    runGit(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch (err) {
    if (err.status === 1) return false;
    throw new CoordinationRefusal(
      `the commits ${ancestor} and ${descendant} cannot be compared here -- ${gitDetail(err)}`,
    );
  }
}

function legacySeenFile(root) {
  try {
    return join(gitCommonDir(root), LEGACY_SEEN_FILE);
  } catch {
    return null;
  }
}

function legacySeenTip(root) {
  const file = legacySeenFile(root);
  if (!file) return null;
  const tip = readTypedOr(file, 'flow-merge-slot-seen')?.coordination;
  return tip && hasCommit(root, tip) ? tip : null;
}

function createRef(root, ref, value) {
  try {
    runGit(root, ['update-ref', ref, value, '']);
  } catch {
    return;
  }
}

function retireLegacySeenTip(root, tip) {
  if (!refValue(root, SEEN_JSON_RETIRED_REF)) createRef(root, SEEN_JSON_RETIRED_REF, tip);
}

function seenTip(root, { keep }) {
  const seen = refValue(root, SEEN_REF);
  if (seen) return seen;
  if (refValue(root, SEEN_JSON_RETIRED_REF)) return null;
  const legacy = legacySeenTip(root);
  if (!legacy || !keep) return legacy;
  createRef(root, SEEN_REF, legacy);
  const kept = refValue(root, SEEN_REF);
  if (kept) retireLegacySeenTip(root, kept);
  return kept ?? legacy;
}

export const seenCoordinationTip = (root) => seenTip(root, { keep: false });

function advanceSeen(root, tip) {
  try {
    for (let attempt = 1; attempt <= SEEN_ATTEMPTS; attempt++) {
      const current = refValue(root, SEEN_REF);
      if (current === tip) break;
      if (current && !isAncestor(root, current, tip)) return;
      try {
        runGit(root, ['update-ref', SEEN_REF, tip, current ?? '']);
        break;
      } catch {
        sleepSync(20 * attempt);
      }
    }
    const seen = refValue(root, SEEN_REF);
    if (seen) retireLegacySeenTip(root, seen);
  } catch {
    return;
  }
}

function remoteTip(root, branch) {
  const ref = `refs/heads/${branch}`;
  let out;
  try {
    out = runGit(root, ['ls-remote', 'origin', ref]);
  } catch (err) {
    throw new CoordinationRefusal(`origin cannot be reached -- ${gitDetail(err)}`);
  }
  const line = out.split('\n').find((l) => l.endsWith(`\t${ref}`));
  return line ? line.split('\t')[0] : null;
}

export function fetchBranch(root, branch) {
  let failure = null;
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    const tip = remoteTip(root, branch);
    if (tip === null) return null;
    if (hasCommit(root, tip)) return tip;
    try {
      runGit(root, ['fetch', '--no-tags', '--quiet', '--refmap=', 'origin', tip]);
      if (hasCommit(root, tip)) return tip;
      failure = new Error(`the commit ${tip} did not arrive`);
    } catch (err) {
      failure = err;
    }
    sleepSync(100 * attempt);
  }
  throw new CoordinationRefusal(`fetching the ${branch} branch failed -- ${gitDetail(failure)}`);
}

const SWITCH_MESSAGE = 'coordination: the files become JSON, each with its schema';

function reformatted(text, parse, format) {
  try {
    return String(text).trim() === '' ? null : format(parse(text));
  } catch {
    return null;
  }
}

// The JSON file each text file of older versions becomes, by the key of its entries (coordination-switch.mjs).
const SWITCHED = Object.freeze({
  queue: QUEUE_FILE,
  reserved: RESERVED_FILE,
  claims: TICKET_CLAIMS_FILE,
  running: RUNNING_LANES_FILE,
  red: BASE_RED_FILE,
  usage: USAGE_FILE,
});
const jsonOfText = (name) => SWITCHED[TEXT_FILES[name]];

// The JSON files of a tip that still holds text files: each one's entries, and PLAN.json and POOLS.json with $schema.
// A text file beside a JSON file that holds something is left out, each of its entries named in dropped.
function switchedFiles(texts, files) {
  const { entries, dropped } = switchedEntries(texts);
  const formats = { queue: formatQueue, reserved: formatReserved, claims: formatClaims, running: formatRunning, red: formatBaseRed, usage: formatUsage };
  const out = {};
  for (const [name, key] of Object.entries(TEXT_FILES)) {
    if (!Object.hasOwn(entries, key)) continue;
    if (files[SWITCHED[key]] === '') out[SWITCHED[key]] = formats[key](entries[key]);
    else dropped.push(...[entries[key]].flat().filter(Boolean).map(() => `${name}: beside ${SWITCHED[key]}`));
  }
  const plan = reformatted(files[PLAN_FILE], parsePlanFile, formatPlanFile);
  if (plan) out[PLAN_FILE] = plan;
  const pools = reformatted(files[POOLS_FILE], parsePools, formatPools);
  if (pools) out[POOLS_FILE] = pools;
  return { files: out, dropped };
}

function readTree(root, sha, git) {
  if (!hasCommit(root, sha, git)) {
    throw new CoordinationRefusal(`the commit ${sha} of the ${COORDINATION_BRANCH} branch is missing here.`);
  }
  const listed = new Map(
    splitNul(git(root, ['ls-tree', '-z', sha], { buffer: true })).map((entry) => {
      const text = entry.toString('latin1');
      const tab = text.indexOf('\t');
      return [text.slice(tab + 1), text.slice(0, tab)];
    }),
  );
  const blob = (name) => {
    const meta = listed.get(name);
    if (meta === undefined) return '';
    if (!REGULAR_BLOB.test(meta)) {
      throw new CoordinationFileError(
        `${name} on origin's ${COORDINATION_BRANCH} branch is no regular file (${meta.split(' ')[0]}) -- fix it by hand.`,
      );
    }
    return git(root, ['cat-file', 'blob', meta.split(' ')[2]]);
  };
  const files = emptyFiles();
  for (const name of COORDINATION_FILES) files[name] = blob(name);
  const old = Object.keys(TEXT_FILES).filter((name) => listed.has(name));
  if (!old.length) return { files, old, dropped: [] };
  const switched = switchedFiles(Object.fromEntries(old.map((name) => [name, blob(name)])), files);
  return { files: { ...files, ...switched.files }, old, dropped: switched.dropped };
}

/** The files at a commit of the branch; a commit that still holds the text files gives them switched, unwritten. */
export const filesAt = (root, sha, { git = runGit } = {}) => readTree(root, sha, git).files;

// The switch's commit on top of tip, pushed with a lease; the new tip, or null when another run moved the branch.
function switchBranch(root, tip, { files, old, dropped }, push) {
  const written = Object.fromEntries(COORDINATION_FILES.filter((name) => files[name] !== '').map((name) => [name, files[name]]));
  // The lines left out stay in the parent commit; the message names only how many, of which files.
  const counts = Object.entries(Object.groupBy(dropped, (line) => line.slice(0, line.indexOf(':')))).map(([name, lines]) => `${name} ${lines.length}`);
  const message = counts.length ? `${SWITCH_MESSAGE}; lines left out (${counts.join(', ')}), as the commit before shows them` : SWITCH_MESSAGE;
  const sha = commitCoordination(root, { parent: tip, files: { ...written, ...Object.fromEntries(old.map((name) => [name, null])) }, message });
  let failure = null;
  try {
    push(root, sha, tip);
  } catch (err) {
    failure = err;
  }
  const landed = remoteTip(root, COORDINATION_BRANCH);
  if (landed === sha) return sha;
  if (landed === tip) {
    throw new CoordinationRefusal(
      `switching the ${COORDINATION_BRANCH} branch to JSON failed -- ${failure ? gitDetail(failure) : `the push reported no error, but origin's branch is still at ${tip}`}`,
    );
  }
  return null;
}

const emptyFiles = () => Object.fromEntries(COORDINATION_FILES.map((name) => [name, '']));

function goneRefusal(seen) {
  return new CoordinationGoneError(
    [
      `origin's ${COORDINATION_BRANCH} branch is gone, and this repository has seen it, at ${seen}.`,
      `Put it back from a clone that has that oid: git push origin ${seen}:refs/heads/${COORDINATION_BRANCH}`,
      `To accept the loss instead, forget what was seen -- the next write starts the branch anew, its files empty: git update-ref -d ${SEEN_REF}`,
    ].join('\n'),
  );
}

function rewoundRefusal(seen, tip) {
  return new CoordinationRewoundError(
    [
      `origin's ${COORDINATION_BRANCH} branch is at ${tip}, which does not descend from ${seen}, the last tip this repository saw: it was rewound or replaced.`,
      `Put it back from a clone that has that oid: git push origin ${seen}:refs/heads/${COORDINATION_BRANCH} -- a branch that was rewritten, not just rewound, is no fast-forward, which the pre-push hook refuses; only the operator decides to push past it.`,
      `To accept the new state instead, forget what was seen: git update-ref -d ${SEEN_REF}`,
    ].join('\n'),
  );
}

const KEPT_FILES = [QUEUE_FILE, RESERVED_FILE, TICKET_CLAIMS_FILE, PLAN_FILE, POOLS_FILE];
// The text files of older versions whose JSON file is kept: seen before the switch, their deletion counts unless the
// JSON file stands at the tip.
const KEPT_TEXTS = Object.keys(TEXT_FILES).filter((name) => KEPT_FILES.includes(jsonOfText(name)));

function deletedBetween(root, seen, tip) {
  let out;
  let atTip;
  try {
    out = runGit(root, ['diff-tree', '--name-only', '--no-renames', '--diff-filter=D', seen, tip, '--', ...KEPT_FILES, ...KEPT_TEXTS]);
    atTip = new Set(runGit(root, ['ls-tree', '--name-only', tip, '--', ...KEPT_FILES]).split('\n'));
  } catch (err) {
    throw new CoordinationRefusal(`the commits ${seen} and ${tip} cannot be compared here -- ${gitDetail(err)}`);
  }
  const deleted = out.split('\n').filter((name) => KEPT_FILES.includes(name) || (KEPT_TEXTS.includes(name) && !atTip.has(jsonOfText(name))));
  // A JSON file written by the switch after the tip seen and deleted since is named itself, so the restore takes it
  // from right before its deletion.
  return deleted.map((name) => {
    if (!KEPT_TEXTS.includes(name)) return name;
    try {
      return runGit(root, ['log', '--format=%H', '--diff-filter=A', `${seen}..${tip}`, '--', jsonOfText(name)]).trim() ? jsonOfText(name) : name;
    } catch (err) {
      throw new CoordinationRefusal(`the commits ${seen} and ${tip} cannot be compared here -- ${gitDetail(err)}`);
    }
  });
}

function deletionOf(root, seen, tip, name) {
  let out;
  try {
    out = runGit(root, [
      'log',
      '--reverse',
      '--no-renames',
      '--diff-filter=D',
      '--format=%H %P',
      `${seen}..${tip}`,
      '--',
      name,
    ]);
  } catch (err) {
    throw new CoordinationRefusal(`the commits ${seen} and ${tip} cannot be compared here -- ${gitDetail(err)}`);
  }
  const [commit, parent] = (out.split('\n').find(Boolean) ?? '').split(' ');
  return commit && parent ? { name, commit, source: parent } : { name, commit: null, source: seen };
}

function groupedBy(deletions, key) {
  const groups = new Map();
  for (const deletion of deletions) {
    const group = groups.get(deletion[key]) ?? { ...deletion, names: [] };
    group.names.push(deletion.name);
    groups.set(deletion[key], group);
  }
  return [...groups.values()];
}

const deletionLine = (group, seen) =>
  group.commit
    ? `The commit ${group.commit} deleted ${group.names.join(' and ')}.`
    : `git log names no commit that deleted ${group.names.join(' and ')}, so the restore puts back what ${seen} held.`;

function deletedRefusal(seen, tip, deletions) {
  const files = deletions.map((deletion) => deletion.name).join(' ');
  const checkouts = groupedBy(deletions, 'source')
    .map((group) => `git -C <dir> checkout ${group.source} -- ${group.names.join(' ')}`)
    .join(' && ');
  return new CoordinationDeletedError(
    [
      `origin's ${COORDINATION_BRANCH} branch deleted ${deletions.map((deletion) => deletion.name).join(' and ')} between ${seen}, the last tip this repository saw, and ${tip}: a push the pre-push hook never checked -- a web edit, a clone without the hooks -- removed what every lane reads, so nothing is read or written until it is back.`,
      ...groupedBy(deletions, 'commit').map((group) => deletionLine(group, seen)),
      `Put it back as it was right before its deletion, with a commit on top, from a scratch worktree <dir>: git worktree add --detach <dir> ${tip} && ${checkouts} && git -C <dir> commit -m 'coordination: restore ${files}' && git -C <dir> push origin HEAD:${COORDINATION_REF} && git worktree remove <dir>`,
      `To accept the deletion instead, forget what was seen: git update-ref -d ${SEEN_REF}`,
    ].join('\n'),
  );
}

const recentReads = new Map();

const recentKey = (root) => resolve(root);

function recordRecent(root, tip, files) {
  recentReads.set(recentKey(root), { tip, files, at: Date.now() });
}

export function recentCoordinationRead(root, maxAgeMs) {
  const found = recentReads.get(recentKey(root));
  return found && Date.now() - found.at <= maxAgeMs ? { tip: found.tip, files: found.files, cached: false } : null;
}

export function forgetRecentCoordination(root = null) {
  if (root === null) recentReads.clear();
  else recentReads.delete(recentKey(root));
}

export function readCoordination(root, { strict = true, push = pushCoordination } = {}) {
  const read = readCoordinationLive(root, { strict, push });
  recordRecent(root, read.tip, read.files);
  return read;
}

function readCoordinationLive(root, { strict, push }) {
  for (let attempt = 1; ; attempt++) {
    const seen = seenTip(root, { keep: true });
    const tip = fetchBranch(root, COORDINATION_BRANCH);
    if (!tip) {
      if (seen) throw goneRefusal(seen);
      return { tip: null, files: emptyFiles(), cached: false };
    }
    if (seen && seen !== tip) {
      if (!isAncestor(root, seen, tip)) throw rewoundRefusal(seen, tip);
      const deleted = deletedBetween(root, seen, tip);
      if (deleted.length) {
        throw deletedRefusal(
          seen,
          tip,
          deleted.map((name) => deletionOf(root, seen, tip, name)),
        );
      }
    }
    const tree = readTree(root, tip, runGit);
    const at = tree.old.length ? switchBranch(root, tip, tree, push) : tip;
    if (at) {
      advanceSeen(root, at);
      refuseProblems(tree.files, strict);
      return { tip: at, files: tree.files, cached: false };
    }
    if (attempt >= MAX_ATTEMPTS) {
      throw new CoordinationRefusal(`the ${COORDINATION_BRANCH} branch moved on every one of ${MAX_ATTEMPTS} tries to switch it to JSON -- run the command again.`);
    }
    sleepSync(20 + Math.floor(Math.random() * 80));
  }
}

export function readCachedCoordination(root) {
  let seen = null;
  try {
    seen = seenCoordinationTip(root);
  } catch {
    seen = null;
  }
  if (!seen) return { tip: null, files: emptyFiles(), cached: true };
  try {
    return { tip: seen, files: filesAt(root, seen), cached: true };
  } catch {
    return { tip: seen, files: emptyFiles(), cached: true };
  }
}

const commitIdentities = new Map();

function commitEnv(root) {
  if (commitIdentities.has(root)) return commitIdentities.get(root);
  const env = gitChildEnv();
  try {
    runGit(root, ['var', 'GIT_AUTHOR_IDENT']);
    runGit(root, ['var', 'GIT_COMMITTER_IDENT']);
  } catch {
    env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = 'coordination';
    env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = 'coordination@flow.invalid';
  }
  commitIdentities.set(root, env);
  return env;
}

const schemaTrees = new Map();

// The tree of the folder schemas/ the branch carries: the schema of each of its files, as this checkout holds it.
function schemasTree(root) {
  const key = recentKey(root);
  if (!schemaTrees.has(key)) {
    const entries = COORDINATION_FILES.map((name) => {
      const file = `${schemaNameOf(name)}.schema.json`;
      const blob = runGit(root, ['hash-object', '-w', '--stdin'], { input: readFileSync(schemaPathOf(schemaNameOf(name))) }).trim();
      return Buffer.from(`100644 blob ${blob}\t${file}\0`);
    });
    schemaTrees.set(key, runGit(root, ['mktree', '-z'], { input: Buffer.concat(entries) }).trim());
  }
  return schemaTrees.get(key);
}

/** A commit on parent that writes the files named (a text) or deletes them (null), and carries the schemas. */
export function commitCoordination(root, { parent, files, message }) {
  const added = Object.entries(files)
    .filter(([, text]) => text !== null)
    .map(([name, text]) => {
      const blob = runGit(root, ['hash-object', '-w', '--stdin'], { input: text }).trim();
      return Buffer.from(`100644 blob ${blob}\t${name}\0`);
    });
  const kept = parent
    ? splitNul(runGit(root, ['ls-tree', '-z', parent], { buffer: true })).filter((entry) => {
        const name = nameOfTreeEntry(entry);
        return !Object.hasOwn(files, name) && name !== SCHEMAS_FOLDER_ON_BRANCH;
      })
    : [];
  const schemas = Buffer.from(`040000 tree ${schemasTree(root)}\t${SCHEMAS_FOLDER_ON_BRANCH}\0`);
  const input = Buffer.concat([...kept.flatMap((entry) => [entry, Buffer.from([0])]), ...added, schemas]);
  const tree = runGit(root, ['mktree', '-z', '--missing'], { input }).trim();
  const args = ['-c', 'commit.gpgsign=false', 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message];
  return runGit(root, args, { env: commitEnv(root) }).trim();
}

export function pushCoordination(root, sha, expected) {
  runGit(root, [
    'push',
    '--quiet',
    '--no-verify',
    `--force-with-lease=${COORDINATION_REF}:${expected ?? ''}`,
    'origin',
    `${sha}:${COORDINATION_REF}`,
  ]);
}

function planWrite(current, outcome, start) {
  const named = outcome?.files ?? {};
  for (const name of Object.keys(named)) {
    if (!Object.hasOwn(CHECKS, name)) {
      throw new TypeError(
        `a decision writes ${QUEUE_FILE}, ${RESERVED_FILE}, ${TICKET_CLAIMS_FILE}, ${PLAN_FILE}, ${POOLS_FILE}, ${RUNNING_LANES_FILE}, ${BASE_RED_FILE} and ${USAGE_FILE}, not ${name}.`,
      );
    }
  }
  const next = { ...current, ...named };
  for (const name of Object.keys(named)) CHECKS[name](next[name]);
  const changed = Object.keys(named).filter((name) => start || next[name] !== current[name]);
  return { next, changed };
}

export function writeCoordination(
  root,
  decide,
  {
    now = Date.now,
    push = pushCoordination,
    sleep = sleepSync,
    strict = true,
    label = `the ${COORDINATION_BRANCH} branch`,
    again = 'run the command again, it finds its own line and writes no second one.',
  } = {},
) {
  let state = readCoordination(root, { strict, push });
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const at = now();
    const outcome = decide(state.files, at) ?? null;
    const { next, changed } = planWrite(state.files, outcome, !state.tip);
    if (!changed.length) return { changed: false, tip: state.tip, files: state.files, outcome };
    if (typeof outcome?.message !== 'string' || !outcome.message) {
      throw new TypeError('a decision that changes a file carries the message of its commit.');
    }
    const sha = commitCoordination(root, {
      parent: state.tip,
      files: Object.fromEntries(changed.map((name) => [name, next[name]])),
      message: outcome.message,
    });
    try {
      push(root, sha, state.tip);
      const landed = remoteTip(root, COORDINATION_BRANCH);
      if (landed !== sha) {
        throw new Error(
          `the push reported no error, but origin's ${COORDINATION_BRANCH} branch is at ${landed ?? 'nothing'}, not at the pushed commit ${sha}`,
        );
      }
      advanceSeen(root, sha);
      recordRecent(root, sha, next);
      return { changed: true, tip: sha, files: next, outcome };
    } catch (err) {
      let fresh;
      try {
        fresh = readCoordination(root, { strict, push });
      } catch (readError) {
        if (readError instanceof CoordinationStateError) throw readError;
        throw new CoordinationRefusal(
          `pushing ${label} failed -- ${gitDetail(err)}\nThe push may still have landed: ${again}`,
        );
      }
      if (fresh.tip && (fresh.tip === sha || isAncestor(root, sha, fresh.tip))) {
        recordRecent(root, fresh.tip, fresh.files);
        return { changed: true, tip: fresh.tip, files: fresh.files, outcome };
      }
      if (fresh.tip === state.tip) throw new CoordinationRefusal(`pushing ${label} failed -- ${gitDetail(err)}`);
      state = fresh;
      sleep(20 + Math.floor(Math.random() * 80));
    }
  }
  throw new CoordinationRefusal(`${label} moved on every one of ${MAX_ATTEMPTS} tries -- run the command again.`);
}

export function reserveId(root, { floor, landed, count, lane, now = Date.now, push, sleep }) {
  const result = writeCoordination(
    root,
    reservedDecision((entries, at) => {
      const counted = count ? count() : { floor, landed };
      const outcome = reserveNumber(entries, { floor: counted.floor, lane, now: at, landed: counted.landed });
      return { ...outcome, message: `coordination: ${lane} reserves ${outcome.id}` };
    }),
    {
      strict: [RESERVED_FILE],
      label: 'the reserved ticket numbers',
      again:
        'run the command again -- a number this run reserved stays spent, and the next run reserves the one after it.',
      now,
      ...(push && { push }),
      ...(sleep && { sleep }),
    },
  );
  return { id: result.outcome.id, tip: result.tip };
}
