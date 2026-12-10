// managed by the flow -- an update replaces this file
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

import { readMarker, worktreesOf } from './worktrees.mjs';
import { isGateRun } from './sandbox.mjs';
import { comparablePath, gitPaths, registeredInstances } from './slots.mjs';

export const PROJECT_LABEL = 'com.docker.compose.project';
export const STATS_FORMAT = '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}';
const GB = 1024 ** 3;
const PROC = '/proc';
const READ_TIMEOUT_MS = 10_000;
export const MIN_WINDOW_MS = 1000;
const READ_OPTIONS = { encoding: 'utf8', timeout: READ_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 };
const UNITS = { b: 1, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 };

const lines = (text) =>
  String(text ?? '')
    .split('\n')
    .filter((line) => line.trim());

export function bytesOf(text) {
  const match = /^\s*([\d.]+)\s*([A-Za-z]*)/.exec(String(text ?? ''));
  const unit = UNITS[(match?.[2] || 'b').toLowerCase()];
  return match && unit ? Math.round(Number(match[1]) * unit) : null;
}

export function percentOf(text) {
  const value = Number(String(text ?? '').replace('%', '').replace(',', '.').trim());
  return String(text ?? '').trim() && Number.isFinite(value) ? value : null;
}

let units = null;
function linuxUnits() {
  if (units) return units;
  const conf = (name, fallback) => {
    try {
      return Number(execFileSync('getconf', [name], { encoding: 'utf8', timeout: 1000 }).trim()) || fallback;
    } catch {
      return fallback;
    }
  };
  units = { tick: conf('CLK_TCK', 100), page: conf('PAGESIZE', 4096) };
  return units;
}

export function parseProcStat(text) {
  const close = String(text).lastIndexOf(')');
  if (close === -1) return null;
  const fields = String(text)
    .slice(close + 2)
    .split(' ');
  const ticks = Number(fields[11]) + Number(fields[12]);
  const rss = Number(fields[21]);
  if (!Number.isFinite(ticks) || !Number.isFinite(rss)) return null;
  return { ppid: Number(fields[1]) || null, nice: Number.isFinite(Number(fields[16])) ? Number(fields[16]) : null, ticks, start: fields[19] ?? '', rssPages: rss };
}

function readLinux(procRoot) {
  const { page } = linuxUnits();
  let names;
  try {
    names = readdirSync(procRoot);
  } catch {
    return null;
  }
  const list = [];
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const dir = join(procRoot, name);
    let stat;
    try {
      stat = parseProcStat(readFileSync(join(dir, 'stat'), 'utf8'));
    } catch {
      continue;
    }
    if (!stat) continue;
    let cwd = null;
    try {
      cwd = readlinkSync(join(dir, 'cwd'));
    } catch {}
    let args = [];
    try {
      args = readFileSync(join(dir, 'cmdline'), 'utf8').split('\0').filter(Boolean);
    } catch {}
    list.push({ pid: Number(name), ppid: stat.ppid, key: `${name}:${stat.start}`, ticks: stat.ticks, nice: stat.nice, memory: stat.rssPages * page, cwd, args, cpu: null });
  }
  return list;
}

export function parsePs(text) {
  const list = [];
  for (const line of lines(text)) {
    const match = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(-?\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    list.push({
      pid: Number(match[1]),
      ppid: Number(match[2]) || null,
      key: match[1],
      ticks: null,
      nice: Number(match[5]),
      memory: Number(match[4]) * 1024,
      cwd: null,
      args: match[6].trim().split(/\s+/),
      cpu: percentOf(match[3]),
    });
  }
  return list;
}

export function parseLsofCwd(text) {
  const cwds = new Map();
  let pid = null;
  for (const line of lines(text)) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid !== null) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

const PS_ARGS = ['-axo', 'pid=,ppid=,pcpu=,rss=,ni=,args='];
const LSOF_ARGS = ['-nP', '-d', 'cwd', '-Fpn'];

function withCwds(list, lsof) {
  const cwds = parseLsofCwd(lsof);
  for (const one of list) one.cwd = cwds.get(one.pid) ?? null;
  return list;
}

export function readDarwinSync() {
  const ps = spawnSync('ps', PS_ARGS, READ_OPTIONS);
  if (ps.status !== 0) return null;
  return withCwds(parsePs(ps.stdout), spawnSync('lsof', LSOF_ARGS, READ_OPTIONS).stdout);
}

const output = (file, args) =>
  new Promise((done) => {
    execFile(file, args, READ_OPTIONS, (error, stdout) => done({ ok: !error, stdout: String(stdout ?? '') }));
  });

export async function readDarwinAsync() {
  const ps = await output('ps', PS_ARGS);
  if (!ps.ok) return null;
  return withCwds(parsePs(ps.stdout), (await output('lsof', LSOF_ARGS)).stdout);
}

export function cpuSince(before, after, { ms, tick, cores = availableParallelism() }) {
  if (!before || !(ms >= MIN_WINDOW_MS)) return after;
  const was = new Map(before.map((one) => [one.key, one.ticks]));
  for (const one of after) {
    if (one.ticks === null) continue;
    const share = ((one.ticks - (was.get(one.key) ?? 0)) / tick / (ms / 1000)) * 100;
    one.cpu = was.has(one.key) || share <= cores * 100 ? Math.max(0, share) : null;
  }
  return after;
}

export function createProcessReader({ platform = process.platform, procRoot = PROC, now = () => Date.now(), darwin = readDarwinSync } = {}) {
  let last = null;
  return {
    primed: () => platform !== 'linux' || last !== null,
    since: () => (last ? now() - last.at : null),
    read() {
      if (platform !== 'linux') return platform === 'darwin' ? darwin() : null;
      const list = readLinux(procRoot);
      const at = now();
      if (!list) return null;
      cpuSince(last?.list ?? null, list, { ms: at - (last?.at ?? at), tick: linuxUnits().tick });
      last = { at, list };
      return list;
    },
  };
}

export function containerLoads(containers, stats) {
  const of = new Map(
    lines(stats).map((line) => {
      const [name, usage, cpu] = line.split('\t');
      return [name, { memory: bytesOf(String(usage ?? '').split('/')[0]), cpu: percentOf(cpu) }];
    }),
  );
  const projects = new Map();
  for (const { project, name } of containers) {
    const read = of.get(name);
    if (!project || !read) continue;
    const one = projects.get(project) ?? { cpu: 0, memory: 0, count: 0 };
    one.cpu += read.cpu ?? 0;
    one.memory += read.memory ?? 0;
    one.count += 1;
    projects.set(project, one);
  }
  return projects;
}

function realOr(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const sum = (parts, field) => {
  const known = parts.filter((part) => part && Number.isFinite(part[field]));
  return known.length ? known.reduce((total, part) => total + part[field], 0) : null;
};

export function isOver(load, warning) {
  const memoryGb = Number.isFinite(warning?.memoryGb) && Number.isFinite(load?.memory) && load.memory > warning.memoryGb * GB ? warning.memoryGb : null;
  const cpuPercent = Number.isFinite(warning?.cpuPercent) && Number.isFinite(load?.cpu) && load.cpu > warning.cpuPercent ? warning.cpuPercent : null;
  return memoryGb === null && cpuPercent === null ? null : { memoryGb, cpuPercent };
}

export function overWords(over) {
  if (!over) return null;
  const parts = [over.memoryGb !== null && over.memoryGb !== undefined ? `${over.memoryGb} GB` : null, over.cpuPercent !== null && over.cpuPercent !== undefined ? `${over.cpuPercent} % CPU` : null].filter(Boolean);
  return parts.length ? `over ${parts.join(' and ')}` : null;
}

export function markLoads(loads, warning) {
  if (!loads) return loads;
  const tickets = Object.fromEntries(Object.entries(loads.tickets ?? {}).map(([id, load]) => [id, { ...load, over: isOver(load, warning) }]));
  const lanes = Object.fromEntries(
    Object.entries(loads.lanes ?? {}).map(([id, lane]) => {
      const overs = (lane.tickets ?? []).map((ticket) => tickets[ticket]?.over).filter(Boolean);
      const pick = (field) => overs.find((over) => over[field] !== null)?.[field] ?? null;
      const over = overs.length ? { memoryGb: pick('memoryGb'), cpuPercent: pick('cpuPercent') } : null;
      return [id, { ...lane, over }];
    }),
  );
  return { ...loads, tickets, lanes };
}

function totalled(parts, extra = {}) {
  const list = [parts.processes, parts.containers, parts.session];
  return { cpu: sum(list, 'cpu'), memory: sum(list, 'memory'), parts, ...extra, over: null };
}

function ownership({ processes, trees, sessions, real = realOr }) {
  const roots = trees
    .filter((tree) => tree.path && tree.ticket)
    .map((tree) => ({ tree, key: comparablePath(real(tree.path)) }))
    .sort((a, b) => b.key.length - a.key.length);
  const under = (path) => {
    if (!path) return null;
    const value = comparablePath(path);
    return roots.find(({ key }) => value === key || value.startsWith(`${key}/`))?.tree ?? null;
  };
  const ofArgs = (args) => {
    for (const arg of args) {
      if (!arg.includes('/') && !arg.includes('\\')) continue;
      const hit = under(arg) ?? (arg.includes('=') ? under(arg.slice(arg.indexOf('=') + 1)) : null);
      if (hit) return hit;
    }
    return null;
  };
  const sessionOf = new Map(sessions.filter((one) => one.pid && one.ticket).map((one) => [Number(one.pid), one]));
  const byPid = new Map((processes ?? []).map((one) => [one.pid, one]));
  const ownerOf = (one) => {
    const direct = under(one.cwd) ?? ofArgs(one.args);
    if (direct) return direct.ticket;
    const seen = new Set();
    for (let at = one.ppid; at && !seen.has(at); at = byPid.get(at)?.ppid) {
      seen.add(at);
      if (sessionOf.has(at)) return sessionOf.get(at).ticket;
    }
    return null;
  };
  return { roots, sessionOf, ownerOf, byPid };
}

export function attributeLoads({ processes, containers, trees, sessions, real = realOr }) {
  const { roots, sessionOf, ownerOf, byPid } = ownership({ processes, trees, sessions, real });

  const tickets = new Map();
  const entry = (ticket) => {
    if (!tickets.has(ticket)) tickets.set(ticket, { processes: processes ? { cpu: null, memory: 0, count: 0 } : null, containers: null, session: null, lane: null, path: null, project: null });
    return tickets.get(ticket);
  };
  for (const { tree } of roots) Object.assign(entry(tree.ticket), { lane: tree.lane ?? null, path: tree.path, project: tree.project ?? null });
  for (const session of sessionOf.values()) {
    const one = entry(session.ticket);
    one.lane ??= session.lane ?? null;
    const read = byPid.get(Number(session.pid));
    if (!read) continue;
    const kept = one.session;
    one.session = kept
      ? { cpu: sum([kept, read], 'cpu'), memory: kept.memory + read.memory, pid: kept.pid, count: kept.count + 1 }
      : { cpu: read.cpu, memory: read.memory, pid: read.pid, count: 1 };
  }
  for (const one of processes ?? []) {
    if (sessionOf.has(one.pid)) continue;
    const owner = ownerOf(one);
    if (!owner) continue;
    const part = entry(owner).processes;
    part.count += 1;
    part.memory += one.memory ?? 0;
    if (Number.isFinite(one.cpu)) part.cpu = (part.cpu ?? 0) + one.cpu;
  }
  const result = { tickets: {}, lanes: {} };
  for (const [ticket, one] of tickets) {
    const instance = one.project && containers ? (containers.get(one.project) ?? { cpu: 0, memory: 0, count: 0 }) : null;
    const parts = {
      processes: one.processes && { ...one.processes, cpu: one.processes.cpu ?? (one.processes.count ? null : 0) },
      containers: instance && { ...instance, project: one.project },
      session: one.session,
    };
    result.tickets[ticket] = totalled(parts, { lane: one.lane });
  }
  for (const [ticket, load] of Object.entries(result.tickets)) {
    if (!load.lane) continue;
    const lane = result.lanes[load.lane] ?? { tickets: [], loads: [] };
    lane.tickets.push(ticket);
    lane.loads.push(load);
    result.lanes[load.lane] = lane;
  }
  for (const [id, lane] of Object.entries(result.lanes)) {
    const part = (name) => {
      const list = lane.loads.map((load) => load.parts[name]).filter(Boolean);
      return list.length ? { cpu: sum(list, 'cpu'), memory: sum(list, 'memory'), count: list.reduce((total, one) => total + (one.count ?? 1), 0) } : null;
    };
    result.lanes[id] = totalled({ processes: part('processes'), containers: part('containers'), session: part('session') }, { tickets: lane.tickets.sort() });
  }
  return result;
}

export const BUSY_CPU = 5;

export function gateNice({ processes, trees, sessions, real = realOr }) {
  const { sessionOf, ownerOf } = ownership({ processes, trees, sessions, real });
  const laneOf = new Map();
  for (const tree of trees) if (tree.ticket) laneOf.set(tree.ticket, tree.lane ?? null);
  for (const session of sessionOf.values()) if (!laneOf.get(session.ticket)) laneOf.set(session.ticket, session.lane ?? null);
  const isGate = (one) => isGateRun(one.args);
  const gates = new Map();
  const others = [];
  for (const one of processes ?? []) {
    if (sessionOf.has(one.pid) || !Number.isFinite(one.nice)) continue;
    const owner = ownerOf(one);
    if (!owner) continue;
    if (isGate(one)) gates.set(owner, Math.min(gates.get(owner) ?? Infinity, one.nice));
    else if (Number.isFinite(one.cpu) && one.cpu >= BUSY_CPU) others.push({ owner, nice: one.nice });
  }
  return [...gates].map(([ticket, nice]) => {
    const rest = others.filter((one) => one.owner !== ticket && !gates.has(one.owner)).map((one) => one.nice);
    const lowest = rest.length ? Math.min(...rest) : null;
    return { ticket, lane: laneOf.get(ticket) ?? null, nice, others: lowest, ahead: lowest === null ? null : nice < lowest };
  });
}

export function gateText(gates) {
  if (!gates?.length) return 'none running';
  return gates
    .map(({ ticket, lane, nice, others, ahead }) => {
      const where = `${ticket}${lane ? ` (${lane})` : ''} runs at nice ${nice}`;
      if (ahead === null) return `${where}, no other lane's work busy to compare`;
      return `${where}, ${ahead ? '' : 'not '}ahead of the other lanes' work (nice ${others})`;
    })
    .join('; ');
}

const pct = (value) => `${Math.round(value)} %`;
const gbText = (bytes) => `${(bytes / GB).toFixed(1)} GB`;

export function loadText(load) {
  if (!load) return '—';
  const cpu = Number.isFinite(load.cpu) ? pct(load.cpu) : '–';
  const memory = Number.isFinite(load.memory) ? gbText(load.memory) : '–';
  const over = overWords(load.over);
  return `${cpu} · ${memory}${over ? ` (${over})` : ''}`;
}

function dockerSync(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: READ_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

export function measureLoads(mainRoot, { sessions = [], warning = null, platform = process.platform } = {}) {
  const common = gitPaths(mainRoot)?.commonDir;
  let registered = [];
  try {
    registered = common ? registeredInstances(common) : [];
  } catch {}
  const projectOf = (path) => registered.find((one) => one.root && comparablePath(one.root) === comparablePath(path))?.project ?? null;
  const trees = worktreesOf(mainRoot)
    .slice(1)
    .map((entry) => ({ entry, marker: readMarker(entry.path) }))
    .filter(({ marker }) => typeof marker?.ticket === 'string' && marker.ticket)
    .map(({ entry, marker }) => ({ path: entry.path, ticket: marker.ticket, lane: typeof marker.lane === 'string' ? marker.lane : null, project: projectOf(entry.path) }));
  const reader = createProcessReader({ platform });
  if (!reader.primed()) reader.read();
  const listed = dockerSync(['ps', '--filter', `label=${PROJECT_LABEL}`, '--filter', 'status=running', '--format', `{{.Label "${PROJECT_LABEL}"}}\t{{.Names}}`]);
  const stats = listed === null ? null : lines(listed).length ? dockerSync(['stats', '--no-stream', '--format', STATS_FORMAT]) : '';
  const waited = reader.since();
  if (waited !== null && waited < MIN_WINDOW_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, MIN_WINDOW_MS - waited);
  const processes = reader.read();
  const containers =
    stats === null
      ? null
      : containerLoads(
          lines(listed).map((line) => {
            const [project, name] = line.split('\t');
            return { project, name };
          }),
          stats,
        );
  const set = { memoryGb: warning?.memoryGb ?? null, cpuPercent: warning?.cpuPercent ?? null };
  return { ...markLoads(attributeLoads({ processes, containers, trees, sessions }), set), warning: set, gates: gateNice({ processes, trees, sessions }) };
}
