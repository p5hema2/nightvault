// managed by the flow -- an update replaces this file
/**
 * Reads the phase the board shows for each running ticket: from the flow's marks (claim, queue line, end mark,
 * ticket file, base branch) and from the Agent/Task calls in the ticket's transcripts. A ticket runs while it has a
 * claim, a session record of this machine names it, or it is the end mark's ticket of a lane whose runner runs and
 * that has claimed nothing since.
 *
 * createProgress({ logs, runtime }).read({ tickets, coordination, lanes, lines, worktrees, host, now })
 *   Resolves to { <ticket id>: progress } for every running ticket. `logs` is the tickets folder with each ticket's
 *   `logs/` of transcript links, `runtime` the folder of the lanes' end marks. `lines` defaults to the queue's line
 *   states, `now` to Date.now(). One instance keeps the transcript offsets and each ticket's last phase between reads.
 * phaseList()
 *   The phases with their place, for the page.
 *
 * Transcripts: the ticket's links started since its claim, then the session's own, each read by offset. A scan reads
 * only what was appended, up to the last whole line, in parts of 64 MB. A line still being written waits for the next
 * scan, a line longer than a part is skipped, and a file replaced or shortened (another inode or birth time, or a size
 * below the offset) is read again from 0. An Agent/Task call without `subagent_type` takes its type from the
 * `.meta.json` of its run in `<session id>/subagents/` (matched by `toolUseId`), looked up at most three times.
 *
 * The gate, for a line first in the queue whose take was not refused: `running` while a `hook.mjs gate` process has its cwd in the
 * worktree (`/proc`), since that process started (`/proc/<pid>/stat` against `btime`), numbered by the worktree's run
 * counter once the run has counted itself. Else the newest of `green`, a proof for the worktree's HEAD tree with
 * nothing changed, numbered when it is the newest proof and the counter's last run is green and written after it;
 * `red`, at the counter's time when its last run is red; and `unfinished`, the counter's last run without a result.
 * Without a worktree here there is no gate to read.
 */
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';

import { git } from './git.mjs';
import { lineStates } from './page/line-state.mjs';
import { readFlowPaths } from '../scripts/lib/flow-config.mjs';
import { readStateFile } from '../scripts/lib/names.mjs';
import { readLaneFile } from '../scripts/lib/lane-files.mjs';
import { isGateRun, startingRoot } from '../scripts/lib/sandbox.mjs';
import {
  GATE_COUNT,
  LOGS_FOLDER,
  LOG_NAME,
  NO_TICKET,
  PROCESSES,
  ROOT,
  comparablePath,
  readFrontmatter,
  readProofs,
  runMetaPath,
  sessionRuns,
  ticketPathOf,
} from './places.mjs';

const phase = (id, label) => Object.freeze({ id, label });

export const PHASES = Object.freeze([
  phase('claimed', 'claimed'),
  phase('analysis', 'analysis'),
  phase('design', 'design'),
  phase('implement', 'implement'),
  phase('docs', 'docs'),
  phase('review', 'review'),
  phase('fix', 'fix'),
  phase('uat-written', 'uat written'),
  phase('queued', 'queued'),
  phase('slot-and-gate', 'slot and gate'),
  phase('pull-request', 'pull request'),
  phase('merged', 'merged'),
  phase('cleaned', 'cleaned'),
]);
export const WORKING = Object.freeze({ id: 'working', label: 'working', place: 'analysis' });

const FLOW_AGENT_PHASES = Object.freeze({ integrator: 'implement', reviewer: 'review', 'external-reviewer': 'review', security: 'review' });

export function agentPhases(root = startingRoot(ROOT)) {
  const phases = {};
  try {
    for (const [name, area] of Object.entries(readFlowPaths(root).areas)) phases[name] = area.phase;
  } catch {}
  return Object.freeze({ ...phases, ...FLOW_AGENT_PHASES });
}

export const phaseOfCall = (phases, agent) => (typeof agent === 'string' && Object.hasOwn(phases, agent) ? phases[agent] : null);

const LANDED = ['uat', 'done'];
const STOPPED = 'needs-input';
const FINISHED = ['merged', 'needs-input', 'waits-for'];
export const HELD = Object.freeze({ 'needs-input': 'needs input', paused: 'paused', parked: 'parked' });
const AGENT_TOOLS = new Set(['Agent', 'Task']);
const AGENT_CALL = /"name":"(?:Agent|Task)"/;
const USER_HZ = 100;
const META_LOOKS = 3;
const CHUNK = 64 * 1024 * 1024;

const placeOf = (id) => PHASES.findIndex((one) => one.id === (id === WORKING.id ? WORKING.place : id)) + 1;
export const phaseList = () => ({
  list: PHASES.map((one) => ({ ...one, place: placeOf(one.id) })),
  working: { id: WORKING.id, label: WORKING.label, place: placeOf(WORKING.id) },
});

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

function timeOf(text) {
  const ms = Date.parse(text ?? '');
  return Number.isFinite(ms) ? ms : null;
}

const startOfLog = (name) => timeOf(name.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z'));

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readJson(path) {
  try {
    return parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

const freshReading = (path, file = null) => ({ path, file, offset: 0, skip: false, wrote: null, calls: [] });

const isAnswer = (entry) =>
  entry?.type === 'assistant' && !entry.isSidechain && !entry.isApiErrorMessage && entry.message?.model !== '<synthetic>';

function readLines(reading, text) {
  for (const line of text.split('\n')) {
    const wrote = reading.wrote === null && line.includes('"type":"assistant"');
    const calls = line.includes('"type":"tool_use"') && AGENT_CALL.test(line);
    if (!wrote && !calls) continue;
    const entry = parse(line);
    if (!isAnswer(entry)) continue;
    reading.wrote ??= { at: entry.timestamp ?? null };
    for (const block of entry.message?.content ?? []) {
      if (block?.type !== 'tool_use' || !AGENT_TOOLS.has(block.name)) continue;
      const type = block.input?.subagent_type;
      reading.calls.push({
        call: block.id ?? null,
        agent: typeof type === 'string' && type ? type : null,
        by: 'transcript',
        at: entry.timestamp ?? null,
        looks: 0,
      });
    }
  }
}

async function readOn(reading) {
  let handle;
  try {
    handle = await open(reading.path, 'r');
    const { size, ino, birthtimeMs } = await handle.stat();
    const file = `${ino}:${birthtimeMs}`;
    if (file !== reading.file || size < reading.offset) Object.assign(reading, freshReading(reading.path, file));
    while (reading.offset < size) {
      const buffer = Buffer.alloc(Math.min(size - reading.offset, CHUNK));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, reading.offset);
      const read = buffer.subarray(0, bytesRead);
      const end = read.lastIndexOf(0x0a);
      if (end === -1) {
        if (bytesRead < CHUNK) return;
        reading.offset += bytesRead;
        reading.skip = true;
        continue;
      }
      const from = reading.skip ? read.indexOf(0x0a) + 1 : 0;
      reading.skip = false;
      readLines(reading, read.subarray(from, end).toString('utf8'));
      reading.offset += end + 1;
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  } finally {
    await handle?.close();
  }
}

function confirmFromMeta(reading) {
  const unconfirmed = reading.calls.filter((call) => call.agent === null && call.call && call.looks < META_LOOKS);
  if (!unconfirmed.length) return;
  const types = new Map();
  for (const run of sessionRuns(reading.path)) {
    if (run.kind !== 'subagent') continue;
    const meta = readJson(runMetaPath(run.path));
    if (meta?.toolUseId && meta.agentType) types.set(meta.toolUseId, meta.agentType);
  }
  for (const call of unconfirmed) {
    call.looks += 1;
    if (!types.has(call.call)) continue;
    call.agent = types.get(call.call);
    call.by = 'meta';
  }
}

function earlyPhase(readings) {
  const phases = agentPhases();
  let found = null;
  let reviewed = false;
  for (const reading of readings) {
    for (const call of reading.calls) {
      const mapped = phaseOfCall(phases, call.agent);
      if (!mapped) continue;
      const id = mapped === 'implement' && reviewed ? 'fix' : mapped;
      if (id !== found?.id) found = { id, call, transcript: reading.path };
      if (mapped === 'review') reviewed = true;
    }
  }
  if (found) {
    const { id, call, transcript } = found;
    return {
      id,
      at: timeOf(call.at),
      evidence: { source: 'agent', agent: call.agent, call: call.call, at: call.at, read: call.by, transcript },
    };
  }
  const first = readings.find((reading) => reading.wrote);
  if (!first) return null;
  return {
    id: 'analysis',
    at: timeOf(first.wrote.at),
    evidence: { source: 'transcript', wrote: first.wrote.at, transcript: first.path },
  };
}

function startPhase({ here, claim, session }) {
  if (!here) {
    const stale = claim?.state?.startsWith('stale') ? claim.state : null;
    return {
      id: stale ? 'claimed' : WORKING.id,
      at: timeOf(claim?.since),
      note: stale,
      evidence: { source: 'claim', lane: claim?.lane ?? null, since: claim?.since ?? null, state: claim?.state ?? null },
    };
  }
  if (claim) return { id: 'claimed', at: timeOf(claim.since), evidence: { source: 'claim', lane: claim.lane, since: claim.since } };
  return { id: 'claimed', at: timeOf(session?.started), evidence: { source: 'session', started: session?.started ?? null } };
}

const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

function realOr(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function runningGate(worktree, { procRoot = PROCESSES } = {}) {
  if (!existsSync(procRoot)) return null;
  const root = realOr(worktree);
  let pids;
  try {
    pids = readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
  for (const pid of pids) {
    try {
      const argv = readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').filter(Boolean);
      if (!isGateRun(argv)) continue;
      if (inside(realOr(readlinkSync(join(procRoot, pid, 'cwd'))), root)) return Number(pid);
    } catch {}
  }
  return null;
}

export function processStart(pid, { procRoot = PROCESSES } = {}) {
  try {
    const boot = /^btime (\d+)$/m.exec(readFileSync(join(procRoot, 'stat'), 'utf8'));
    const stat = readFileSync(join(procRoot, String(pid), 'stat'), 'utf8');
    const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
    if (!boot || !Number.isInteger(ticks)) return null;
    return Number(boot[1]) * 1000 + Math.round((ticks * 1000) / USER_HZ);
  } catch {
    return null;
  }
}

export async function gateCount(worktree) {
  try {
    const file = join((await git(worktree, ['rev-parse', '--absolute-git-dir'])).trim(), GATE_COUNT);
    const count = /^([1-9]\d{0,8})(?: (green|red))?$/.exec(readStateFile(file).trim());
    return count ? { run: Number(count[1]), result: count[2] ?? null, at: statSync(file).mtimeMs } : null;
  } catch {
    return null;
  }
}

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

export function gateNote(gate) {
  if (!gate) return null;
  const run = gate.run ? `gate run ${gate.run}` : 'gate';
  if (gate.gate === 'running') {
    const named = gate.run ? run : 'gate running';
    return gate.at === null ? `${run} running` : `${named}, since ${clock(gate.at)}`;
  }
  if (gate.gate === 'unfinished') return `${run} ended without a result`;
  return gate.at === null ? `${run} ${gate.gate}` : `${run} ${gate.gate} at ${clock(gate.at)}`;
}

async function proofOf(worktree) {
  try {
    const tree = (await git(worktree, ['rev-parse', '--verify', 'HEAD^{tree}'])).trim();
    const proofs = readProofs(worktree);
    const proof = proofs.find((one) => one.tree === tree);
    if (!proof) return null;
    const at = timeOf(proof.at);
    return { ...proof, latest: at !== null && proofs.every((one) => (timeOf(one.at) ?? 0) <= at) };
  } catch {
    return null;
  }
}

const newest = (gates) =>
  gates.filter(Boolean).reduce((best, gate) => (best && (best.at ?? 0) > (gate.at ?? 0) ? best : gate), null);

export async function gateOf(worktree, { procRoot = PROCESSES } = {}) {
  if (!worktree) return null;
  const count = await gateCount(worktree.path);
  const pid = runningGate(worktree.path, { procRoot });
  if (pid !== null) {
    const at = processStart(pid, { procRoot });
    const started = at === null ? '' : `, started ${new Date(at).toISOString()}`;
    const numbered = count && at !== null && count.at >= at - 1000;
    const run = numbered ? count.run : null;
    const by = numbered ? `; run ${run} by ${GATE_COUNT}` : '; not counted yet';
    return { gate: 'running', at, run, read: `the gate (hook.mjs gate) runs as process ${pid}${started}${by}` };
  }
  const written = count && new Date(count.at).toISOString();
  const proof = worktree.changed === 0 ? await proofOf(worktree.path) : null;
  const ranGreen = count?.result === 'green' && proof?.latest && (timeOf(proof.at) ?? Infinity) <= count.at;
  const green = proof && {
    gate: 'green',
    at: timeOf(proof.at),
    run: ranGreen ? count.run : null,
    read: `the proof for tree ${proof.tree.slice(0, 10)}, ${proof.at}${ranGreen ? `; run ${count.run} by ${GATE_COUNT}` : ''}`,
  };
  const red = count?.result === 'red' && {
    gate: 'red',
    at: count.at,
    run: count.run,
    read: `${GATE_COUNT}: run ${count.run} red, written ${written}`,
  };
  const unfinished = count && !count.result && {
    gate: 'unfinished',
    at: count.at,
    run: count.run,
    read: `${GATE_COUNT}: run ${count.run} without a result, written ${written}`,
  };
  return newest([unfinished, red, green]);
}

function ticketFile(dir, path) {
  try {
    const { fields } = readFrontmatter(readFileSync(join(dir, path), 'utf8'), path);
    return { path, status: fields.status ?? null, statusdate: fields.statusdate ?? null };
  } catch {
    return null;
  }
}

export const finishedEnd = (end) => Boolean(end) && FINISHED.includes(end.outcome);

async function lateFacts({ here, claim, line, position, refused, baseStatus, worktree, gone, end, file }) {
  if (here && finishedEnd(end)) {
    return { id: 'cleaned', at: timeOf(end.at), evidence: { source: 'end-mark', outcome: end.outcome, at: end.at } };
  }
  if (here && gone && LANDED.includes(baseStatus)) {
    return { id: 'cleaned', at: null, evidence: { source: 'worktree', gone, baseStatus } };
  }
  if (here && end && !claim && LANDED.includes(baseStatus)) {
    return { id: 'cleaned', at: null, evidence: { source: 'end-mark', outcome: end.outcome, at: end.at, baseStatus } };
  }
  if (LANDED.includes(baseStatus)) return { id: 'merged', at: null, evidence: { source: 'base', status: baseStatus } };
  if (claim?.pr && claim.pr !== '-') return { id: 'pull-request', at: null, evidence: { source: 'claim', pr: claim.pr } };
  if (line && position === 1 && !refused) {
    const gate = await gateOf(here ? worktree : null);
    return {
      id: 'slot-and-gate',
      at: timeOf(line.since),
      note: gateNote(gate),
      evidence: {
        source: 'queue',
        position,
        since: line.since,
        gate: gate?.gate ?? null,
        run: gate?.run ?? null,
        read: gate?.read ?? null,
      },
    };
  }
  if (line) {
    return {
      id: 'queued',
      label: `queued ${position}`,
      at: timeOf(line.since),
      evidence: { source: 'queue', position, since: line.since },
    };
  }
  if (here && file?.status === 'uat') {
    return { id: 'uat-written', at: timeOf(file.statusdate), evidence: { source: 'worktree', file: file.path, status: 'uat' } };
  }
  return null;
}

function movedOn(lane, mark, claims) {
  const markAt = timeOf(mark.at) ?? 0;
  return claims.some((one) => one.lane === lane.lane && one.id !== mark.ticket && (timeOf(one.since) ?? 0) > markAt);
}

function pausedNow(lane, session) {
  if (!session || session.paneAlive === false) return false;
  const started = timeOf(session.started) ?? 0;
  const fresh = (mark) => (timeOf(mark) ?? -Infinity) >= started;
  return Boolean(session.paused) || fresh(lane?.marks?.pause) || fresh(lane?.marks?.paused);
}

function heldBy({ stopped, lane, session, parked, baseStatus, end }) {
  if (stopped) return stopped;
  if (parked?.landing || LANDED.includes(baseStatus)) return null;
  if (end?.outcome === 'parked') return 'parked';
  if (pausedNow(lane, session)) return 'paused';
  return parked && !session ? 'parked' : null;
}

function notQueued(parked) {
  const why = parked?.held ?? parked?.problem;
  return `not queued${why ? `: ${why}` : ''}`;
}

function stoppedBy({ file, claim, baseStatus, end }) {
  const branch = file?.status ?? (claim?.status && claim.status !== '-' ? claim.status : null);
  if (branch === STOPPED || baseStatus === STOPPED) return STOPPED;
  return end?.outcome === STOPPED ? STOPPED : null;
}

export function createProgress({ logs, runtime }) {
  const readings = new Map();
  const last = new Map();

  async function readingOf(path, used) {
    let real;
    try {
      real = await realpath(path);
    } catch {
      return null;
    }
    if (used.has(real)) return null;
    used.add(real);
    if (!readings.has(real)) readings.set(real, freshReading(real));
    const reading = readings.get(real);
    await readOn(reading);
    confirmFromMeta(reading);
    return reading;
  }

  async function transcriptsOf(id, { since, current, used }) {
    const from = timeOf(since);
    const dir = join(logs, id, LOGS_FOLDER);
    let names = [];
    try {
      names = existsSync(dir) ? readdirSync(dir) : [];
    } catch {}
    const paths = names
      .filter((name) => LOG_NAME.test(name))
      .filter((name) => from === null || (startOfLog(name) ?? 0) >= from)
      .sort()
      .map((name) => join(dir, name));
    if (current) paths.push(current);
    const found = [];
    for (const path of paths) {
      const reading = await readingOf(path, used);
      if (reading) found.push(reading);
    }
    return found;
  }

  function markOf(laneId, lane = null) {
    if (lane?.session) return lane.marks?.end ?? null;
    const mark = readLaneFile(runtime, laneId, 'end');
    return typeof mark?.ticket === 'string' ? mark : null;
  }

  async function progressOf(id, { tickets, claims, queue, lanes, lines, ends, landed, worktrees, host, used, now }) {
    const claim = claims.find((one) => one.id === id) ?? null;
    const ownId = (name) => (host && name?.startsWith(`${host}/`) ? name.slice(host.length + 1) : null);
    const newestEnd = (a, b) => (timeOf(ends.get(b)?.at) ?? 0) - (timeOf(ends.get(a)?.at) ?? 0);
    const lane =
      lanes.find((one) => one.session?.ticket === id) ??
      (claim
        ? lanes.find((one) => one.lane === claim.lane)
        : lanes.filter((one) => landed.get(one)?.ticket === id).sort(newestEnd)[0]) ??
      null;
    const session = lane?.session?.ticket === id ? lane.session : null;
    const laneName = claim?.lane ?? lane?.lane ?? null;
    const laneId = lane?.id ?? ownId(laneName);
    const here = Boolean(laneId);
    const mark = lane ? ends.get(lane) : laneId ? markOf(laneId) : null;
    const end = mark?.ticket === id && (!claim || (timeOf(mark.at) ?? 0) >= (timeOf(claim.since) ?? 0)) ? mark : null;
    const baseStatus = tickets?.[id]?.status ?? null;
    const dir = here ? (session?.dir ?? (claim && worktrees.find((one) => one.branch === claim.branch)?.path) ?? null) : null;
    const worktree = dir ? (worktrees.find((one) => one.path && comparablePath(one.path) === comparablePath(dir)) ?? null) : null;
    const exists = Boolean(dir && existsSync(dir));
    const gone = here && dir && !exists && !worktree ? dir : null;
    const file = exists ? ticketFile(dir, tickets?.[id]?.path ?? ticketPathOf(id)) : null;
    const at = laneName ? queue.findIndex((one) => one.lane === laneName && (one.ticket === id || one.ticket === NO_TICKET)) : -1;
    const kept = last.get(id) ?? null;
    const early = here ? earlyPhase(await transcriptsOf(id, { since: claim?.since, current: session?.transcript, used })) : null;
    const stopped = stoppedBy({ file, claim, baseStatus, end });
    const parked = (Array.isArray(lane?.parked) ? lane.parked : []).find((one) => one.ticket === id) ?? null;
    const held = heldBy({ stopped, lane, session, parked, baseStatus, end });
    const lineState = stopped ? null : (lines?.[id] ?? null);
    let found = stopped
      ? (kept ?? early ?? startPhase({ here, claim, session }))
      : ((await lateFacts({ here, claim, line: queue[at] ?? null, position: at + 1, refused: Boolean(lineState?.refused), baseStatus, worktree, gone, end, file })) ??
        early ??
        startPhase({ here, claim, session }));
    const waiting = lineState && (lineState.parked || lineState.refused) && !lineState.holds && placeOf(found.id) < placeOf('queued');
    if (waiting) found = { id: 'queued', at: found.at, evidence: { source: 'queue', position: lineState.position, since: queue[at]?.since ?? null } };
    const sayLine = lineState && [PHASES[placeOf('queued') - 1].id, PHASES[placeOf('slot-and-gate') - 1].id].includes(found.id);
    const entered = found.at ?? (kept?.id === found.id ? kept.at : null) ?? now;
    if (!stopped) last.set(id, { ...found, at: entered });
    const named = found.id === WORKING.id ? WORKING : PHASES[placeOf(found.id) - 1];
    const label = stopped ? null : (sayLine ? lineState.words : (found.label ?? named.label));
    const heldWord = held && !(sayLine && lineState.parked && held === 'parked') ? HELD[held] : null;
    const note = found.note ?? (held === 'parked' && at === -1 && !lineState ? notQueued(parked) : null);

    return {
      ticket: id,
      here,
      lane: laneName,
      phase: named.id,
      label: [heldWord, label].filter(Boolean).join(' · '),
      place: placeOf(named.id),
      of: PHASES.length,
      since: iso(entered),
      note,
      tone: sayLine ? lineState.tone : null,
      stopped,
      held,
      evidence: found.evidence,
    };
  }

  return {
    async read({ tickets, coordination, lanes, lines = null, worktrees, host, now = Date.now() }) {
      const claims = coordination?.claims ?? [];
      const ends = new Map((lanes ?? []).map((one) => [one, markOf(one.id, one)]));
      const sessions = (lanes ?? []).map((one) => one.session?.ticket);
      const landed = new Map(
        (lanes ?? [])
          .filter((one) => one.runs && ends.get(one) && !movedOn(one, ends.get(one), claims))
          .map((one) => [one, ends.get(one)]),
      );
      const ended = [...landed.values()].map((one) => one.ticket);
      const ids = new Set([...claims.map((one) => one.id), ...sessions, ...ended].filter(Boolean));
      const used = new Set();
      const context = {
        tickets,
        claims,
        queue: coordination?.queue ?? [],
        lanes: lanes ?? [],
        lines: lines ?? lineStates({ queue: coordination?.queue ?? [], lanes: lanes ?? [], host }),
        ends,
        landed,
        worktrees: worktrees ?? [],
        host,
        used,
        now,
      };
      const progress = {};
      for (const id of [...ids].sort()) progress[id] = await progressOf(id, context);
      for (const path of readings.keys()) if (!used.has(path)) readings.delete(path);
      for (const id of last.keys()) if (!ids.has(id)) last.delete(id);
      return progress;
    },
  };
}
