// managed by the flow -- an update replaces this file
/**
 * Reads and writes the pools and each lane's ordered list of pools. A library for worker.mjs (pool, assign, name,
 * start), the lanes and the board, whose functions never exit.
 *
 * A pool is a name, free text on one line, and one ordered list of ticket IDs and block names, nothing more. Every pool
 * stands in POOLS.json on the coordination branch of the checkout whose .claude-flow/runtime is `runtime`, the first
 * argument of nearly every function, and the pools are listed in the file's order. With no git checkout around the
 * folder there is no pool, and a write is refused. A lane's list of pools, runtime/<lane>.pools.json (schema lane-pools), is this machine's own.
 *
 * Pool edit (editPool), the tokens after the pool name, the verb first:
 *   replace <entries…>        the default: the pool holds these
 *   append <entries…>         at the end
 *   prepend <entries…>        at the front, in the order given
 *   insert-at <n> <entries…>  the first new entry becomes entry n, from 1 to the length plus one
 *   remove <entries…>         takes each named entry out; the pool stays, also empty
 * Every verb but remove makes a missing pool. A word in a ticket ID's form is a ticket, every other one a block the
 * plan holds; the rules knownTicket and knownBlock refuse an entry.
 * Lane list edit (editLanePools): replace, append, prepend or remove, with pool names.
 * Refused: a verb that is not first after the name or has no names; a ticket on neither origin/<base> nor in the
 * plan; a block the plan does not hold or that a prefix starts twice; an insert-at position outside 1 to the length
 * plus one (the message states the length); a remove of a name the list lacks; a pool name that is empty, holds a
 * control character or is another pool's; in a lane list a lane id that is no lane-<n>, an unknown pool, a pool named
 * twice, an append or prepend of a pool the list holds.
 *
 * A refusing function returns { error } and writes nothing; store: true marks a refusal by the coordination branch,
 * unreachable: true one with the branch out of reach. worker.mjs exits 2 on any of them.
 * setSharedNetwork(false), which the board sets, turns off the network reads; primeSharedPools hands in a coordination
 * tip the caller fetched.
 *
 *   node .claude-flow/scripts/lanes/worker.mjs pool order <pool> <Block>…
 *
 * Pool order (poolOrder), which /flow:plan runs through that call: the tickets a refill of <pool> from the blocks
 * named gives, and the line that writes them; it writes nothing. worker.mjs reads, poolOrder computes, worker.mjs
 * prints. A block is named by its name or a unique start of it, one quoted argument when it has several words. The
 * order holds the blocks' tickets still to build, every status but uat, done, dropped and deferred: the blocks in the
 * order named, each in its plan order. It sorts nothing by depends: the lane checks them when it takes. worker.mjs
 * reads the plan from the coordination branch, from the last fetched tip when that read fails, which one stderr line
 * says; the tickets as they stand on the base branch; the pool with the network reads off and the pools of the tip it
 * read. The lines:
 *   <n>. <ID>  <status> [<block>]  <title>   each ticket in its place, (new) before the title where the pool lacks it
 *   out: <entry>                             an entry of the pool that leaves it, a block entry among them
 * The last line is `node …/lanes/worker.mjs pool <pool> replace <ID>…`, `… remove <its entries…>` with nothing left
 * to build (each entry quoted where the shell needs it), or `the pool <pool> holds this already`. Exit 0 when printed;
 * exit 2 on an option, no pool name, no block, or a block the plan does not hold or that starts more than one; exit 1
 * when the plan can be read neither from the branch nor at a fetched tip; the reason on stderr. A ticket with no
 * status is left out.
 *
 * A lane's list may name a pool that is gone or was renamed on another machine: the walk passes over it and the list
 * keeps it until it is edited. A rename or a removal made on this machine carries this machine's lists along.
 */
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { envOf } from '../lib/names.mjs';
import { hostname } from 'node:os';
import { CLOSED_STATUSES } from '../lib/board-vocabulary.mjs';
import { LANE_FILES, laneFilePath, laneFileText, laneOfFile, writeLaneFile } from '../lib/lane-files.mjs';
import { matchBlock, sameName } from '../lib/plan-file.mjs';
import { ID_PATTERN } from '../lib/read-tickets.mjs';
import { rootOfRuntime } from '../lib/runtime.mjs';
import { shapeProblem, typedText } from '../lib/typed.mjs';
import {
  CoordinationRefusal,
  POOLS_FILE,
  filesAt,
  forgetRecentCoordination,
  formatPools,
  isAncestor,
  parsePools,
  poolNameProblem,
  readCachedCoordination,
  readCoordination,
  recentCoordinationRead,
  seenCoordinationTip,
  writeCoordination,
} from './coordination.mjs';

export const POOLS_SUFFIX = '.pools.json';
export const NAME_SUFFIX = '.name';
export const POOL_LANE = /^lane-[1-9]\d*$/i;
export const POOL_VERBS = ['replace', 'append', 'prepend', 'insert-at', 'remove'];

export const isPoolLaneId = (id) => POOL_LANE.test(String(id ?? ''));

const refuse = (error) => ({ error });

export const poolNameError = (name) => poolNameProblem(name);

function resolveBlock(word, knownBlock) {
  const known = knownBlock(word);
  if (known?.ambiguous) return { error: `"${word}" starts more than one block: ${known.ambiguous.join(', ')}` };
  if (!known) return { error: `"${word}" is no block of the plan` };
  return { name: typeof known === 'string' ? known : word };
}

function parseRemove(words, current, knownBlock) {
  const named = [];
  for (const word of words) {
    if (POOL_VERBS.includes(word)) return refuse(`"${word}" is a verb and stands only first after the pool name`);
    let entry = null;
    if (ID_PATTERN.test(word)) entry = { ticket: word };
    else {
      const held = current.find((item) => item.block && (item.block === word || sameName(item.block, word)))?.block;
      const resolved = held ? { name: held } : resolveBlock(word, knownBlock);
      if (resolved.error) return refuse(`"${word}" is not in the pool`);
      entry = { block: resolved.name };
    }
    if (!entry || !current.some((item) => item.block === entry.block && item.ticket === entry.ticket)) return refuse(`"${word}" is not in the pool`);
    named.push(entry);
  }
  return { items: current.filter((item) => !named.some((one) => one.block === item.block && one.ticket === item.ticket)) };
}

export function parsePoolEdit(tokens, { current = [], knownTicket = () => true, knownBlock = () => true } = {}) {
  const words = [...tokens];
  let verb = 'replace';
  if (POOL_VERBS.includes(words[0])) verb = words.shift();
  let at = current.length + 1;
  if (verb === 'insert-at') {
    const text = words.shift();
    if (text === undefined) return refuse(`insert-at needs a position from 1 to ${current.length + 1} (the list holds ${current.length} entries) and the names`);
    if (!/^[1-9]\d*$/.test(text) || Number(text) > current.length + 1) {
      return refuse(`"${text}" is no position for insert-at: the list holds ${current.length} entries, a position runs from 1 to ${current.length + 1}`);
    }
    at = Number(text);
  }
  if (!words.length) return refuse(`${verb} needs at least one ticket ID or block name`);
  if (verb === 'remove') return parseRemove(words, current, knownBlock);
  const added = [];
  for (const word of words) {
    if (POOL_VERBS.includes(word)) return refuse(`"${word}" is a verb and stands only first after the pool name`);
    if (ID_PATTERN.test(word)) {
      if (!knownTicket(word)) return refuse(`"${word}" is no ticket on the base branch or in the plan`);
      added.push({ ticket: word });
    } else {
      const resolved = resolveBlock(word, knownBlock);
      if (resolved.error) return refuse(resolved.error);
      added.push({ block: resolved.name });
    }
  }
  const items =
    verb === 'replace'
      ? added
      : verb === 'append'
        ? [...current, ...added]
        : verb === 'prepend'
          ? [...added, ...current]
          : [...current.slice(0, at - 1), ...added, ...current.slice(at - 1)];
  return { items };
}

const ORDER_FORM = 'worker.mjs pool order <name> <Block>…';
export const shellWord = (word) => (/^[\p{L}\p{N}_@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

export function orderCallError(pool, names) {
  if (pool === undefined || pool === '') return `pool order needs a pool name and the blocks: ${ORDER_FORM}`;
  const wrong = poolNameError(pool);
  if (wrong) return wrong;
  if (!names.length) return `pool order needs at least one block after the pool name: ${ORDER_FORM}`;
  return null;
}

export function poolOrder({ pool, names = [], blocks = [], tickets = new Map(), items = [], command = 'worker.mjs' }) {
  const wrong = orderCallError(pool, names);
  if (wrong) return refuse(wrong);
  const chosen = [];
  for (const word of names) {
    const match = matchBlock(blocks, word);
    if (match.ambiguous) return refuse(`"${word}" starts more than one block: ${match.ambiguous.join(', ')}`);
    if (!match.name) return refuse(`"${word}" is no block of the plan`);
    chosen.push(blocks.find((block) => block.name === match.name));
  }
  const toBuild = (id) => {
    const status = tickets.get(id)?.status;
    return typeof status === 'string' && status !== '' && !CLOSED_STATUSES.includes(status);
  };
  const ids = [];
  const lines = [];
  for (const block of chosen) {
    for (const id of block.tickets) if (toBuild(id) && !ids.includes(id)) ids.push(id);
  }
  const blockOf = new Map(blocks.flatMap((block) => block.tickets.map((id) => [id, block.name])));
  const held = items.map((item) => item.ticket ?? item.block);
  ids.forEach((id, at) => {
    const { status, title } = tickets.get(id);
    lines.push(`${String(at + 1).padStart(3)}. ${id}  ${status.padEnd(11)} [${blockOf.get(id)}]  ${held.includes(id) ? '' : '(new) '}${title ?? ''}`);
  });
  for (const entry of held.filter((entry) => !ids.includes(entry))) lines.push(`out: ${entry}`);
  const same = held.length === ids.length && held.every((entry, at) => entry === ids[at]);
  const write = ids.length ? `replace ${ids.join(' ')}` : `remove ${held.map(shellWord).join(' ')}`;
  lines.push(same ? `the pool ${pool} holds this already` : `${command} pool ${shellWord(pool)} ${write}`);
  return { lines, ids };
}

const labelOfItems = (items) => items.map((item) => item.block ?? item.ticket).join(', ');

export const listLabel = (pool) => (pool?.items?.length ? labelOfItems(pool.items) : 'no entry');

export const poolsPath = (runtime, lane) => laneFilePath(runtime, lane, 'pools');
export const namePath = (runtime, lane) => join(runtime, `${lane}${NAME_SUFFIX}`);

const SHARED_TTL_MS = 30e3;
const SEEN_RECHECK_MS = 1e3;
const NO_SHARED = Object.freeze({ pools: new Map(), tip: null, reachable: true, detail: '', at: 0, checked: 0, problem: null });
let networkOn = true;
const sharedPoolMemos = new Map();
const announced = new Set();

export function setSharedNetwork(on) {
  networkOn = Boolean(on);
}

export function resetSharedPools() {
  sharedPoolMemos.clear();
  announced.clear();
  forgetRecentCoordination();
}

const firstLine = (error) => String(error?.message ?? error).split('\n')[0];
const shortSha = (sha) => String(sha).slice(0, 9);

function sharedRoot(runtime) {
  const root = rootOfRuntime(runtime);
  return root && existsSync(join(root, '.git')) ? root : null;
}

function stateOf(files, base) {
  try {
    return { ...base, pools: parsePools(files[POOLS_FILE]), problem: null };
  } catch (error) {
    return { ...base, pools: new Map(), problem: firstLine(error) };
  }
}

function descends(root, older, newer) {
  if (!older || older === newer) return true;
  try {
    return isAncestor(root, older, newer);
  } catch {
    return false;
  }
}

function adopt(root, next) {
  const memo = sharedPoolMemos.get(root);
  if (memo?.tip && !next.tip) {
    const kept = { ...memo, at: next.at, checked: next.checked, reachable: next.reachable, detail: next.detail };
    sharedPoolMemos.set(root, kept);
    return kept;
  }
  if (memo && memo.tip && next.tip && memo.tip !== next.tip && !descends(root, memo.tip, next.tip)) return memo;
  sharedPoolMemos.set(root, next);
  return next;
}

function cachedState(root, { announce, detail, reachable }) {
  const at = Date.now();
  let cached = { tip: null, files: {} };
  try {
    cached = readCachedCoordination(root);
  } catch {
    cached = { tip: null, files: {} };
  }
  if (announce && cached.tip && !announced.has(root)) {
    announced.add(root);
    process.stderr.write(`[pools] the coordination branch is out of reach (${detail}) -- the pools are read from its last fetched tip ${shortSha(cached.tip)}\n`);
  }
  return stateOf(cached.files ?? {}, { tip: cached.tip, reachable, detail, at, checked: at });
}

function loadNetwork(root) {
  const at = Date.now();
  try {
    const read = recentCoordinationRead(root, SHARED_TTL_MS) ?? readCoordination(root, { strict: [POOLS_FILE] });
    return stateOf(read.files, { tip: read.tip, reachable: true, detail: '', at, checked: at });
  } catch (error) {
    return cachedState(root, { announce: true, detail: firstLine(error), reachable: false });
  }
}

function sharedState(runtime) {
  const root = sharedRoot(runtime);
  if (!root) return NO_SHARED;
  const now = Date.now();
  let memo = sharedPoolMemos.get(root);
  if (!memo) {
    memo = networkOn ? loadNetwork(root) : cachedState(root, { announce: false, detail: 'no network read here', reachable: false });
    return adopt(root, memo);
  }
  if (networkOn && now - memo.at > SHARED_TTL_MS) {
    return adopt(root, loadNetwork(root));
  }
  if (now - memo.checked >= SEEN_RECHECK_MS) {
    memo.checked = now;
    let seen = null;
    try {
      seen = seenCoordinationTip(root);
    } catch {
      seen = null;
    }
    if (seen && seen !== memo.tip && descends(root, memo.tip, seen)) {
      try {
        memo = adopt(root, stateOf(filesAt(root, seen), { tip: seen, reachable: memo.reachable, detail: memo.detail, at: memo.at, checked: now }));
      } catch {
        sharedPoolMemos.set(root, memo);
      }
    }
  }
  return memo;
}

export function primeSharedPools(runtimeOrRoot, { tip, files }) {
  const root = rootOfRuntime(runtimeOrRoot) ?? runtimeOrRoot;
  const at = Date.now();
  const memo = sharedPoolMemos.get(root);
  if (memo && memo.tip === tip) {
    memo.checked = at;
    return memo;
  }
  return adopt(root, stateOf(files, { tip, reachable: true, detail: '', at, checked: at }));
}

export const sharedPools = (runtime) => {
  const { pools, tip, reachable, detail } = sharedState(runtime);
  return { pools, tip, reachable, detail };
};

const machineName = () => (envOf('TICKET_HOST') || hostname()).replace(/\s+/g, '-');

const WRITE_AGAIN = 'run worker.mjs pool to see whether it landed before running it again -- an append run twice adds the entry twice';
const READ_FAILED = /^(origin cannot be reached|fetching the )/;

function storeRefusal(subject, error) {
  const text = String(error?.message ?? error);
  if (READ_FAILED.test(text)) {
    return { error: `"${subject}": the coordination branch is out of reach (${firstLine(error)}); nothing was changed`, store: true, unreachable: true, detail: firstLine(error) };
  }
  return { error: `"${subject}": ${text}`, store: true, detail: firstLine(error) };
}

function writeShared(runtime, subject, change) {
  const root = sharedRoot(runtime);
  if (!root) return { error: `"${subject}" cannot be written to the coordination branch from here; nothing was changed`, store: true };
  let last = null;
  let tip = null;
  let text = null;
  try {
    const written = writeCoordination(
      root,
      (files) => {
        let pools;
        try {
          pools = parsePools(files[POOLS_FILE]);
        } catch (error) {
          last = { error: firstLine(error) };
          return null;
        }
        last = change(pools) ?? { noop: true, result: null };
        if (last.error || last.noop) return null;
        return { files: { [POOLS_FILE]: formatPools(last.pools) }, message: `${last.message}, on ${machineName()}` };
      },
      { strict: [POOLS_FILE], label: 'the pools', again: WRITE_AGAIN },
    );
    const at = Date.now();
    adopt(root, stateOf(written.files, { tip: written.tip, reachable: true, detail: '', at, checked: at }));
    tip = written.tip;
    text = written.files[POOLS_FILE] ?? null;
  } catch (error) {
    if (!(error instanceof CoordinationRefusal)) throw error;
    return storeRefusal(subject, error);
  }
  if (last?.error) return { error: last.error };
  return { result: last?.result ?? null, changed: !last?.noop, tip, text };
}

const refusalOf = (done) => (done.store ? { error: done.error, store: true } : refuse(done.error));

const takenProblem = (name, pools) => (pools.has(name) ? `"${name}" exists already` : null);

const copyOf = (one) => ({ items: one.items.map((item) => ({ ...item })) });

export function readPool(runtime, name) {
  const one = sharedState(runtime).pools.get(name);
  return one ? copyOf(one) : null;
}

export const poolExists = (runtime, name) => sharedState(runtime).pools.has(name);

export function writeAtomic(path, text) {
  const own = `${path}.${process.pid}.tmp`;
  writeFileSync(own, text);
  renameSync(own, path);
}

const numberOf = (lane) => Number(lane.slice('lane-'.length));
const byLane = (a, b) => numberOf(a) - numberOf(b);

// The list a lane's file holds; null for a missing file and for one that is no JSON or does not match, said on stderr.
function parseList(text, path) {
  if (text === null) return null;
  try {
    return typedText(text, LANE_FILES.pools, path).pools;
  } catch (error) {
    const said = shapeProblem(error);
    if (said) process.stderr.write(`[flow] ${said}\n`);
    return null;
  }
}

function readListText(runtime, lane) {
  try {
    return readFileSync(poolsPath(runtime, lane), 'utf8');
  } catch {
    return null;
  }
}

const readList = (runtime, lane) => parseList(readListText(runtime, lane), poolsPath(runtime, lane));

function updateList(runtime, lane, change) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const text = readListText(runtime, lane);
    const names = parseList(text, poolsPath(runtime, lane));
    if (names === null) return false;
    const next = change(names);
    if (next === null) return false;
    if (readListText(runtime, lane) !== text) continue;
    writeLanePools(runtime, lane, next);
    return true;
  }
  return false;
}

export function writeLanePools(runtime, lane, names) {
  if (!isPoolLaneId(lane)) throw new Error(`"${lane}" is no lane id: a lane is named lane-<n>`);
  if (new Set(names).size !== names.length) throw new Error(`a pool stands only once in a lane's list: ${names.join(', ')}`);
  mkdirSync(runtime, { recursive: true });
  writeLaneFile(runtime, lane, 'pools', { pools: names });
}

export const lanePools = (runtime, lane) => readList(runtime, lane) ?? [];

export function listedLanes(runtime) {
  if (!existsSync(runtime)) return [];
  return readdirSync(runtime)
    .map((file) => laneOfFile(file, 'pools'))
    .filter((lane) => lane && isPoolLaneId(lane) && readList(runtime, lane) !== null)
    .sort(byLane);
}

function rewriteShared(runtime, change, describe, byHand) {
  const memo = sharedState(runtime);
  const naming = (pools) => [...pools].filter(([, one]) => one.items.some((item) => change(item) !== item));
  if (!naming(memo.pools).length) return [];
  const done = writeShared(runtime, 'the pools', (pools) => {
    const hit = naming(pools);
    if (!hit.length) return { noop: true, result: [] };
    const next = new Map(pools);
    for (const [name, one] of hit) next.set(name, { items: one.items.flatMap((item) => change(item) ?? []) });
    const names = hit.map(([name]) => name).sort();
    return { pools: next, message: `coordination: ${describe(names)}`, result: names };
  });
  if (done.error) {
    const names = naming(memo.pools).map(([name]) => name).sort();
    process.stderr.write(`[pools] the pools ${names.join(', ')} were not followed (${done.detail ?? done.error}) -- the plan change stands; by hand: ${byHand}\n`);
    return [];
  }
  return done.result ?? [];
}

export const carryBlockInPools = (runtime, from, to) =>
  rewriteShared(runtime, (item) => (item?.block === from ? { block: to } : item), () => `the pools follow the block ${from}, renamed to ${to}`,
    `worker.mjs pool <name> remove '${from}' and worker.mjs pool <name> append '${to}' for each of them`,
  );

export const dropBlockInPools = (runtime, name) =>
  rewriteShared(runtime, (item) => (item?.block === name ? null : item), (names) => `the block ${name} leaves the pools ${names.join(', ')}`,
    `worker.mjs pool <name> remove '${name}' for each of them`,
  );

export const listPools = (runtime) => [...sharedState(runtime).pools].map(([name, one]) => ({ name, pool: copyOf(one) }));

export function poolOfLane(runtime, lane) {
  for (const name of lanePools(runtime, lane)) {
    const pool = readPool(runtime, name);
    if (pool) return { name, pool };
  }
  return null;
}

export function listAssignments(runtime) {
  return listedLanes(runtime).map((lane) => ({ lane, pool: poolOfLane(runtime, lane)?.name ?? null, pools: lanePools(runtime, lane) }));
}

export function lanesOfPool(runtime, name) {
  return listedLanes(runtime).filter((lane) => lanePools(runtime, lane).includes(name));
}

export function lanesNamingBlock(runtime, block) {
  return listedLanes(runtime).filter((lane) => lanePools(runtime, lane).some((name) => readPool(runtime, name)?.items.some((item) => item.block === block)));
}

export function readLaneName(runtime, lane) {
  try {
    return readFileSync(namePath(runtime, lane), 'utf8').split('\n')[0].trim() || null;
  } catch {
    return null;
  }
}

export function writeLaneName(runtime, lane, text) {
  const own = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!own) {
    rmSync(namePath(runtime, lane), { force: true });
    return null;
  }
  mkdirSync(runtime, { recursive: true });
  writeAtomic(namePath(runtime, lane), `${own}\n`);
  return own;
}

export const laneHeading = (lane, displayName) => (displayName ? `${lane} · ${displayName}` : lane);

export const assignError = (runtime, name) => (readPool(runtime, name) ? null : `"${name}" is no pool (worker.mjs pool lists them)`);

export function noPoolError(runtime, lane, holdsWork = () => false) {
  if (lanePools(runtime, lane).length || holdsWork()) return null;
  return `${lane} has no pool: its list is empty and a lane without a pool does not start -- worker.mjs assign ${lane} <pool> [<pool> …] gives it one. Nothing was changed.`;
}

export const LIST_VERBS = ['replace', 'append', 'prepend', 'remove'];

export function editLanePools(runtime, lane, verb, names, { write = true } = {}) {
  if (!isPoolLaneId(lane)) return refuse(`"${lane}" is no lane id: a lane is named lane-<n>`);
  if (!LIST_VERBS.includes(verb)) return refuse(`"${verb}" is no verb of assign (${LIST_VERBS.join(', ')})`);
  if (verb !== 'replace' && !names.length) return refuse(`${verb} needs at least one pool name`);
  const twice = names.findIndex((name, i) => names.indexOf(name) !== i);
  if (twice !== -1) return refuse(`"${names[twice]}" stands twice in what was named`);
  if (verb !== 'remove') {
    for (const name of names) {
      const wrong = assignError(runtime, name);
      if (wrong) return refuse(wrong);
    }
  }
  const current = lanePools(runtime, lane);
  let pools;
  if (verb === 'remove') {
    const missing = names.find((name) => !current.includes(name));
    if (missing) return refuse(`"${missing}" is not in the list of ${lane} (${current.join(' → ') || 'empty'})`);
    pools = current.filter((name) => !names.includes(name));
  } else if (verb === 'replace') {
    pools = names;
  } else {
    const held = names.find((name) => current.includes(name));
    if (held) return refuse(`"${held}" is in the list of ${lane} already (${current.join(' → ')})`);
    pools = verb === 'append' ? [...current, ...names] : [...names, ...current];
  }
  if (write) writeLanePools(runtime, lane, pools);
  return { pools };
}

function dropFromLists(runtime, name) {
  const lanes = [];
  for (const lane of listedLanes(runtime)) {
    const change = (current) => (current.includes(name) ? current.filter((one) => one !== name) : null);
    if (updateList(runtime, lane, change)) lanes.push(lane);
  }
  return lanes;
}

export function deletePool(runtime, name) {
  if (!poolExists(runtime, name)) return { error: `"${name}" is no pool`, missing: true };
  const done = writeShared(runtime, name, (pools) => {
    if (!pools.has(name)) return { noop: true, result: false };
    const next = new Map(pools);
    next.delete(name);
    return { pools: next, message: `coordination: the operator removes the pool ${name}`, result: true };
  });
  if (done.error) return refusalOf(done);
  return { moved: dropFromLists(runtime, name) };
}

const exclusiveWrite = (path, text) => {
  const own = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(own, text);
  try {
    linkSync(own, path);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  } finally {
    rmSync(own, { force: true });
  }
};

export function openLane(runtime, taken, pools) {
  mkdirSync(runtime, { recursive: true });
  for (let number = 1; ; number++) {
    const id = `lane-${number}`;
    if (existsSync(poolsPath(runtime, id)) || existsSync(namePath(runtime, id)) || taken(id)) continue;
    if (exclusiveWrite(poolsPath(runtime, id), laneFileText('pools', { pools }, poolsPath(runtime, id)))) return id;
  }
}

export function offerFromPool(pool, offer) {
  for (const item of pool.items) {
    const found = offer(item);
    if (found) return found;
  }
  return null;
}

export function listedTickets(pool, blockTickets) {
  const ids = [];
  for (const item of pool.items) {
    for (const id of item.ticket ? [item.ticket] : blockTickets(item.block)) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function poolEndReason(pool, { blockTickets, statusOf }) {
  const ids = listedTickets(pool, blockTickets);
  const done = !pool.items.length || (ids.length > 0 && ids.every((id) => CLOSED_STATUSES.includes(statusOf(id) ?? '')));
  return done ? 'list-finished' : 'nothing-ready';
}

export function walkLane(runtime, lane) {
  const names = lanePools(runtime, lane);
  const entries = names.flatMap((name) => {
    const pool = readPool(runtime, name);
    return pool ? [{ name, pool }] : [];
  });
  return { names, entries };
}

export function startUnits({ listed = [], heldFreeLanes = [], parkedFreeLanes = [] }) {
  const known = new Set(listed.map((one) => one.lane));
  const held = [...new Set([...heldFreeLanes, ...parkedFreeLanes])].filter((lane) => !known.has(lane)).map((lane) => ({ kind: 'held-free', lane }));
  const defined = [...listed.map(({ lane, pools }) => ({ kind: 'listed', lane, pools })), ...held];
  defined.sort((a, b) => byLane(a.lane, b.lane));
  return defined;
}

export function limitReason(counts, limits, adds = { machine: 1, account: 1 }) {
  if (counts.machine + adds.machine > limits.machine) return `the machine's limit ${limits.machine} (active tickets)`;
  if (counts.account + adds.account > limits.account) return `the account's limit ${limits.account} (${limits.type ?? 'unknown'}, across machines)`;
  return null;
}

export function startAsks({ counts = null, limits = null, stopText = null, askReserve = false }) {
  const asks = [];
  const limit = counts && limits ? limitReason(counts, limits, { machine: 0, account: 0 }) : null;
  if (limit) {
    const text =
      counts.machine > limits.machine
        ? `with it counted ${counts.machine} active tickets on this machine, every running lane at least one, over the machine's limit ${limits.machine}`
        : `with it counted ${counts.account} lanes on the account, over the account's limit ${limits.account} (${limits.type ?? 'unknown'}, across machines)`;
    asks.push({ kind: 'limit', text });
  }
  if (stopText && askReserve) asks.push({ kind: 'reserve', text: stopText });
  return asks;
}

export function laneSkipWhy({ lane, holds, pools, reserveWords = null, offers }) {
  if (holds(lane)) return null;
  if (pools.length === 0) return `no pool -- worker.mjs assign ${lane} <pool> gives it one`;
  if (reserveWords) return reserveWords;
  return offers() ? null : 'offers no ticket';
}

export const askLines = (asks) => asks.map(({ kind, text }) => `asks: ${kind} -- ${text}`);

export const LAUNCH_SETTLE_SECONDS = 30;

export function launchSettled({ ended = null, start = null, way = null, waits = false, runner = true }) {
  if (ended || waits || !runner) return true;
  if (start && start.phase !== 'claim') return true;
  return Boolean(way && !/\bclaims\b/.test(way.step ?? ''));
}

export function startAllPlan({ units, counts, limits }) {
  const opened = [];
  const skipped = [];
  const off = [];
  let pending = null;
  for (const unit of units) {
    pending?.settle?.();
    pending = null;
    const why = unit.skip();
    if (why) {
      skipped.push(`${unit.tag}: ${why}`);
      continue;
    }
    const limit = limitReason(counts, limits);
    if (limit) {
      off.push(`${unit.tag}: stays off -- ${limit}`);
      continue;
    }
    if (!unit.open()) {
      skipped.push(`${unit.tag}: its window did not open`);
      continue;
    }
    counts.machine++;
    counts.account++;
    opened.push(unit);
    pending = unit;
  }
  return { opened, skipped, off };
}

const resumeRank = (id) => (/^lane-\d+$/.test(id) ? 0 : /^ticket-/.test(id) ? 2 : 1);

export function resumeOrder(lanes) {
  const numbered = (id) => Number(/(\d+)/.exec(id)?.[1] ?? 0);
  return [...lanes].sort((a, b) => resumeRank(a.id) - resumeRank(b.id) || (resumeRank(a.id) === 2 ? 0 : numbered(a.id) - numbered(b.id)));
}

export function resumeAllPlan({ lanes, counts, limits, adds, resume }) {
  const resumed = [];
  const stayed = [];
  let held = null;
  for (const lane of resumeOrder(lanes)) {
    const add = adds(lane);
    if (!add.machine) {
      resume(lane);
      resumed.push(lane);
      continue;
    }
    held ??= limitReason(counts(), limits, add);
    if (held) {
      stayed.push({ lane, why: held, word: add.word });
      continue;
    }
    resume(lane);
    resumed.push(lane);
  }
  return { resumed, stayed };
}

export function listEndReason(entries, rules) {
  if (!entries.length) return 'list-finished';
  const everything = { items: entries.flatMap((one) => one.pool.items) };
  return poolEndReason(everything, rules);
}

const sameEntry = (a, b) => a.block === b.block && a.ticket === b.ticket;

const sameItems = (a, b) => a.length === b.length && a.every((item, index) => sameEntry(item, b[index]));

const takesPart = (verb) => ({
  replace: 'sets',
  append: 'appends',
  prepend: 'prepends',
  'insert-at': 'inserts',
  remove: 'removes',
})[verb];

function editMessage(name, verb, tokens, current, items, existed) {
  const was = current ?? [];
  if (!existed) return `coordination: the operator makes the pool ${name} of ${labelOfItems(items)}`;
  if (verb === 'replace') return `coordination: the operator ${takesPart(verb)} the pool ${name} to ${labelOfItems(items)}`;
  if (verb === 'remove') {
    const gone = was.filter((item) => !items.some((one) => sameEntry(one, item)));
    return `coordination: the operator removes ${labelOfItems(gone)} from the pool ${name}`;
  }
  const count = items.length - was.length;
  if (verb === 'append') return `coordination: the operator appends ${labelOfItems(items.slice(was.length))} to the pool ${name}`;
  if (verb === 'prepend') return `coordination: the operator prepends ${labelOfItems(items.slice(0, count))} to the pool ${name}`;
  const at = Number(tokens[1]);
  return `coordination: the operator inserts ${labelOfItems(items.slice(at - 1, at - 1 + count))} at ${at} into the pool ${name}`;
}

export function editPool(runtime, name, tokens, rules = {}) {
  const refusal = poolNameError(name);
  if (refusal) return refuse(refusal);
  const verb = POOL_VERBS.includes(tokens[0]) ? tokens[0] : 'replace';
  const known = poolExists(runtime, name);
  const done = writeShared(runtime, name, (pools) => {
    const one = pools.get(name);
    if (!one && known) return { error: `"${name}" is no pool any more on the coordination branch` };
    const parsed = parsePoolEdit(tokens, { ...rules, current: one?.items ?? [] });
    if (parsed.error) return parsed;
    if (one && sameItems(one.items, parsed.items)) return { noop: true, result: { items: parsed.items } };
    const next = new Map(pools);
    next.set(name, { items: parsed.items });
    return { pools: next, message: editMessage(name, verb, tokens, one?.items, parsed.items, Boolean(one)), result: { items: parsed.items } };
  });
  return done.error ? refusalOf(done) : done.result;
}

function placeItems(current, word, position, rules) {
  if (!Number.isInteger(position) || position < 0) return refuse(`"${position}" is no position: a whole number from 0 on`);
  const text = String(word);
  let entry = null;
  if (ID_PATTERN.test(text)) entry = { ticket: text };
  else {
    const resolved = resolveBlock(text, rules.knownBlock ?? (() => true));
    if (resolved.error) return refuse(resolved.error);
    entry = { block: resolved.name };
  }
  const rest = current.filter((item) => !sameEntry(item, entry));
  const at = Math.min(position, rest.length);
  if (rest.length !== current.length) return { items: [...rest.slice(0, at), entry, ...rest.slice(at)], entry, at };
  const parsed = parsePoolEdit(['insert-at', String(at + 1), String(entry.block ?? entry.ticket)], { ...rules, current: rest });
  return parsed.error ? parsed : { items: parsed.items, entry, at };
}

const positionWord = (at) => `${at + 1}`;

function partOf(edit, before, after, entry) {
  const word = entry.block ?? entry.ticket;
  if (edit.kind === 'remove') return `${word} removed`;
  const at = after.findIndex((item) => sameEntry(item, entry));
  if (before.some((item) => sameEntry(item, entry))) return `${word} moved to ${positionWord(at)}`;
  return at === after.length - 1 && at > 0 ? `${word} appended` : `${word} placed at ${positionWord(at)}`;
}

export function decideSharedEdit(one, edit, rules = {}, { onTip = true } = {}) {
  if (!one) return refuse(`"${edit.pool}" is no pool any more on the coordination branch`);
  const gone = `${edit.entry} was removed meanwhile from the pool ${edit.pool}`;
  if (edit.kind === 'remove') {
    const parsed = parsePoolEdit(['remove', String(edit.entry)], { ...rules, current: one.items });
    if (parsed.error) return onTip ? refuse(gone) : parsed;
    const entry = one.items.find((item) => !parsed.items.some((kept) => sameEntry(kept, item)));
    return { items: parsed.items, entry, part: partOf(edit, one.items, parsed.items, entry), noop: false };
  }
  if (edit.kind !== 'place') return refuse(`"${edit.kind}" is no edit of a pool`);
  const placed = placeItems(one.items, edit.entry, edit.at, rules);
  if (placed.error) return placed;
  if (onTip && edit.move && !one.items.some((item) => sameEntry(item, placed.entry))) return refuse(gone);
  return { items: placed.items, entry: placed.entry, part: partOf(edit, one.items, placed.items, placed.entry), noop: sameItems(one.items, placed.items) };
}

const poolsWord = (names) => (names.length === 1 ? 'the pool' : 'the pools');
const andList = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

export function batchMessage(parts) {
  const names = [...parts.keys()];
  return `coordination: the operator edits ${poolsWord(names)} ${andList(names.map((name) => `${name} (${parts.get(name).join(', ')})`))}`;
}

export function applySharedEdits(runtime, edits) {
  let base = null;
  let results = [];
  let after = null;
  const done = writeShared(
    runtime,
    andList([...new Set(edits.map((edit) => edit.pool))]),
    (pools) => {
      base = pools;
      const next = new Map(pools);
      const parts = new Map();
      results = edits.map((edit) => {
        const one = next.get(edit.pool);
        const decided = decideSharedEdit(one, edit);
        if (decided.error) return { error: decided.error };
        if (!decided.noop) {
          next.set(edit.pool, { items: decided.items });
          parts.set(edit.pool, [...(parts.get(edit.pool) ?? []), decided.part]);
        }
        return { items: decided.items };
      });
      after = next;
      if (!parts.size) return { noop: true, result: null };
      return { pools: next, message: batchMessage(parts), result: null };
    },
  );
  if (done.error) return { error: done.error, store: Boolean(done.store), unreachable: Boolean(done.unreachable), detail: done.detail ?? done.error };
  return { results, base, pools: after ?? base, changed: done.changed, tip: done.tip, text: done.text };
}

export function createPool(runtime, name, { word = null, ...rules } = {}) {
  const refusal = poolNameError(name) ?? takenProblem(name, sharedState(runtime).pools);
  if (refusal) return refuse(refusal);
  let items = [];
  if (word !== null) {
    const parsed = parsePoolEdit([String(word)], { ...rules, current: [] });
    if (parsed.error) return parsed;
    items = parsed.items;
  }
  const done = writeShared(runtime, name, (pools) => {
    const taken = takenProblem(name, pools);
    if (taken) return { error: taken };
    const next = new Map(pools);
    next.set(name, { items });
    return { pools: next, message: `coordination: the operator makes the pool ${name}${items.length ? ` of ${labelOfItems(items)}` : ', empty'}`, result: { items } };
  });
  return done.error ? refusalOf(done) : done.result;
}
