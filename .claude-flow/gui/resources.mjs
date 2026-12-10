// managed by the flow -- an update replaces this file
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { availableParallelism, freemem, loadavg, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { STATS_FORMAT, attributeLoads, containerLoads, createProcessReader, markLoads, readDarwinAsync } from '../scripts/lib/loads.mjs';
import { SCRIPTS_FOLDER } from '../scripts/lib/flow-folder.mjs';
import { flowPath } from '../scripts/lib/roots.mjs';
import { COMPOSE_WORKING_DIR_LABEL, composeDir, sandboxName } from '../scripts/lib/sandbox.mjs';
import { MAIN_SLOT, comparablePath, projectOf, removedInstances } from '../scripts/lib/slots.mjs';
import { VITEST_DUMP_NAME, tmpIsTmpfs } from '../scripts/lib/temp-dirs.mjs';


const WORKING_DIR_LABEL = COMPOSE_WORKING_DIR_LABEL;

export const WARN = { memoryAvailableGb: 10, swapUsedShare: 0.9, tmpShareOfMemory: 0.25, weekHeadroomPoints: 5 };

export const USAGE_EVERY_MS = 60_000;
export const STATE_READ_WINDOW_MS = 60_000;

export const usageWanted = ({ streams = 0, readAt = null, now = Date.now() }) =>
  streams > 0 || (readAt !== null && now - readAt < STATE_READ_WINDOW_MS);
export const PROBE_EVERY_MS = 10 * 60_000;
export const DOCKER_EVERY_MS = 15_000;
const USAGE_TIMEOUT_MS = 200_000;
const USAGE_MAX_BYTES = 16 * 1024 * 1024;
const DOCKER_TIMEOUT_MS = 10_000;
const SYSTEM_TIMEOUT_MS = 1_500;
const DU_TIMEOUT_MS = 20_000;
const DU_BATCH = 200;
const GB = 1024 ** 3;

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const firstLine = (error) =>
  String(error?.stderr || error?.message || error)
    .trim()
    .split('\n')[0];

export function parseMeminfo(text) {
  const kb = (name) => {
    const match = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, 'm').exec(text);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  const swapTotal = kb('SwapTotal');
  const swapFree = kb('SwapFree');
  return {
    memory: total !== null && available !== null ? { available, total } : null,
    swap: swapTotal !== null && swapFree !== null ? { used: swapTotal - swapFree, total: swapTotal } : null,
  };
}

export function parseVmStat(text, total) {
  const size = /page size of (\d+) bytes/.exec(text);
  if (!size) return null;
  const counts = ['free', 'inactive', 'speculative'].map((name) => {
    const match = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm').exec(text);
    return match ? Number(match[1]) : null;
  });
  if (counts.some((count) => count === null)) return null;
  return { available: counts.reduce((sum, count) => sum + count, 0) * Number(size[1]), total };
}

function separated(text) {
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  const whole = (last === -1 ? text : text.slice(0, last)).replace(/[.,]/g, '');
  return Number(`${whole}.${(last === -1 ? '' : text.slice(last + 1)) || '0'}`);
}

export function parseSwapusage(text) {
  const bytes = (name) => {
    const match = new RegExp(`${name} = ([\\d.,]+)M`).exec(text);
    if (!match) return null;
    const megabytes = separated(match[1]);
    return Number.isFinite(megabytes) ? Math.round(megabytes * 1024 ** 2) : null;
  };
  const total = bytes('total');
  const used = bytes('used');
  return total === null || used === null ? null : { used, total };
}

let darwinKept = null;

async function readDarwinMemory() {
  try {
    const [stat, swap] = await Promise.all([
      run('vm_stat', [], { timeout: SYSTEM_TIMEOUT_MS }),
      run('sysctl', ['-n', 'vm.swapusage'], { timeout: SYSTEM_TIMEOUT_MS }).catch(() => ''),
    ]);
    const memory = parseVmStat(stat, totalmem());
    if (!memory) return darwinKept;
    const swapped = parseSwapusage(swap);
    darwinKept = { memory, swap: swapped && { ...swapped, grows: true } };
    return darwinKept;
  } catch {
    return darwinKept;
  }
}

export async function readMemory(platform = process.platform) {
  if (platform === 'darwin') {
    const read = await readDarwinMemory();
    if (read) return read;
  }
  try {
    return parseMeminfo(readFileSync('/proc/meminfo', 'utf8'));
  } catch {
    return { memory: { available: freemem(), total: totalmem() }, swap: null };
  }
}

export function parseDu(text) {
  let kb = 0;
  for (const line of String(text ?? '').split('\n')) {
    const match = /^(\d+)\s/.exec(line);
    if (match) kb += Number(match[1]);
  }
  return kb * 1024;
}

export const warnOf = ({ memory, swap, tmp }) => ({
  memory: Boolean(memory) && memory.available < WARN.memoryAvailableGb * GB,
  swap: Boolean(swap) && !swap.grows && swap.total > 0 && swap.used / swap.total >= WARN.swapUsedShare,
  tmp: Boolean(tmp) && Boolean(memory) && tmp.used >= WARN.tmpShareOfMemory * memory.total,
});

export const weekWarn = (usage) =>
  Boolean(usage?.rule) &&
  (Boolean(usage.rule.stop) ||
    usage.rule.used >= usage.rule.limit - WARN.weekHeadroomPoints ||
    usage.rule.remainder <= WARN.weekHeadroomPoints);

export function groupProjects(text, { mainProject, registered }) {
  const counts = new Map();
  for (const line of text.split('\n')) {
    const project = line.trim();
    if (project) counts.set(project, (counts.get(project) ?? 0) + 1);
  }
  const roots = new Map(registered.map((entry) => [entry.project, entry.root ?? null]));
  return [...counts]
    .map(([project, containers]) => ({
      project,
      containers,
      owner: project === mainProject ? 'main' : roots.has(project) ? 'worktree' : 'other',
      root: roots.get(project) ?? null,
    }))
    .sort((a, b) => a.project.localeCompare(b.project));
}

const PROJECT_LABEL = 'com.docker.compose.project';
const UNITS = { b: 1, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 };

export function bytesOf(text) {
  const match = /^\s*([\d.]+)\s*([A-Za-z]*)/.exec(String(text ?? ''));
  const unit = UNITS[(match?.[2] || 'b').toLowerCase()];
  return match && unit ? Math.round(Number(match[1]) * unit) : null;
}

const tabbed = (text) =>
  String(text ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.split('\t'));

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const folderOf = (workingDir, dir) => {
  if (!workingDir || !dir) return null;
  const parts = dir.split(/[\\/]+/).filter(Boolean).map(escaped);
  return workingDir.replace(new RegExp(`[\\\\/]${parts.join('[\\\\/]')}[\\\\/]?$`), '');
};

export function listInstances({ containers, started = '', stats = '', volumes = '' }, { mainRoot, mainProject = null, composeDir: composeFolder = null, listed = [], registered = [], removed = {}, exists = existsSync }) {
  const slug = mainRoot ? projectOf(mainRoot) : null;
  const startedOf = new Map(tabbed(started).map(([name, at]) => [String(name).replace(/^\//, ''), at]));
  const memoryOf = new Map(tabbed(stats).map(([name, usage]) => [name, bytesOf(String(usage).split('/')[0])]));
  const byProject = new Map();
  const entry = (project) => {
    if (!byProject.has(project)) byProject.set(project, { project, workingDirs: new Set(), running: 0, total: 0, startedAt: null, memory: null, volumes: 0 });
    return byProject.get(project);
  };
  for (const [, project, workingDir, state, name] of tabbed(containers)) {
    if (!project) continue;
    const one = entry(project);
    one.total += 1;
    if (workingDir) one.workingDirs.add(workingDir);
    if (state !== 'running') continue;
    one.running += 1;
    const at = Date.parse(startedOf.get(name) ?? '');
    if (Number.isFinite(at) && (one.startedAt === null || at > one.startedAt)) one.startedAt = at;
    const memory = memoryOf.get(name);
    if (Number.isFinite(memory)) one.memory = (one.memory ?? 0) + memory;
  }
  for (const [project] of tabbed(volumes)) if (project) entry(project).volumes += 1;
  const roots = new Map(registered.map((one) => [one.project, one.root ?? null]));
  const known = (project, root) =>
    [roots.get(project), removed[project]?.root].some((one) => Boolean(one && root) && comparablePath(one) === comparablePath(root));
  const trees = new Set(listed.map(comparablePath));
  return [...byProject.values()]
    .map((one) => {
      const dirs = [...one.workingDirs];
      const labelled = dirs.length === 1 ? folderOf(dirs[0], composeFolder) : null;
      const named = mainRoot && mainProject && one.project === mainProject ? mainRoot : null;
      const main = named && (labelled === null || comparablePath(labelled) === comparablePath(mainRoot)) ? mainRoot : null;
      const root = labelled ?? main ?? roots.get(one.project) ?? removed[one.project]?.root ?? null;
      const rootExists = root ? exists(root) : false;
      const ours =
        Boolean(slug && root) &&
        one.project.startsWith(`${slug}-`) &&
        dirs.length <= 1 &&
        (Boolean(main) || trees.has(comparablePath(root)) || (!rootExists && known(one.project, root)));
      return {
        project: one.project,
        root,
        rootExists,
        running: one.running,
        total: one.total,
        startedAt: one.startedAt === null ? null : new Date(one.startedAt).toISOString(),
        memory: one.memory,
        volumes: one.volumes,
        ours,
      };
    })
    .filter((one) => one.ours)
    .map(({ ours: _ours, ...one }) => one)
    .sort((a, b) => a.project.localeCompare(b.project));
}

async function readTmp(platform = process.platform) {
  if (platform !== 'linux') return null;
  try {
    if (!tmpIsTmpfs(readFileSync('/proc/mounts', 'utf8'))) return null;
    const info = await statfs('/tmp');
    return { used: (Number(info.blocks) - Number(info.bfree)) * Number(info.bsize), total: Number(info.blocks) * Number(info.bsize) };
  } catch {
    return null;
  }
}

async function duBytes(paths) {
  let total = 0;
  for (let at = 0; at < paths.length; at += DU_BATCH) {
    const stdout = await run('du', ['-sk', '--', ...paths.slice(at, at + DU_BATCH)], { timeout: DU_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }).catch((error) => String(error?.stdout ?? ''));
    total += parseDu(stdout);
  }
  return total;
}

async function readTmpHolders() {
  const names = (() => {
    try {
      return readdirSync('/tmp');
    } catch {
      return [];
    }
  })();
  const dumps = names.filter((name) => VITEST_DUMP_NAME.test(name) && existsSync(join('/tmp', name, 'ssr'))).map((name) => join('/tmp', name));
  const claude = typeof process.getuid === 'function' ? [`/tmp/claude-${process.getuid()}`] : [];
  const [compileCache, claudeTemp, vitest] = await Promise.all([duBytes(['/tmp/node-compile-cache']), duBytes(claude), duBytes(dumps)]);
  return { compileCache, claude: claudeTemp, vitest };
}

const run = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr, stdout }));
      else resolve(stdout);
    });
  });

export function createResources({
  root,
  claims = () => null,
  commonDir = () => null,
  registered = () => [],
  worktrees = () => [],
  trees = () => [],
  sessions = () => [],
  log = () => {},
}) {
  const usage = { value: null, at: null, error: null, running: false, startedAt: 0, probedAt: 0, child: null, stopped: false };
  const machine = { value: null };
  const holders = { value: null, at: 0, running: false };
  const docker = { at: null, startedAt: 0, error: null, projects: [], all: null, running: null };
  const loads = { at: null, error: null, value: null };
  const processReader = createProcessReader({ darwin: readDarwinAsync });
  const mainProject = () => {
    const common = commonDir();
    return common ? sandboxName(MAIN_SLOT, { root: dirname(common) }) : null;
  };

  function killGroup(child) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return true;
    } catch {
      return false;
    }
  }

  function boardClaims() {
    const held = claims();
    if (!held) return null;
    return held
      .filter((claim) => !String(claim.state ?? '').startsWith('stale: its branch is gone'))
      .map(({ id, branch, lane }) => ({ id, branch, lane }));
  }

  function startUsage(now = Date.now()) {
    if (usage.running || usage.stopped) return;
    const held = boardClaims();
    if (!held) return;
    const probing = now - usage.probedAt >= PROBE_EVERY_MS;
    const probedBefore = usage.probedAt;
    if (probing) usage.probedAt = now;
    usage.running = true;
    usage.startedAt = now;
    const args = [resolve(root, flowPath(`${SCRIPTS_FOLDER}/lanes/worker.mjs`)), 'usage', '--json', '--claims-stdin'];
    if (!probing) args.push('--no-probe');
    const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    usage.child = child;
    const out = [];
    const err = [];
    let size = 0;
    let failure = null;
    let done = false;
    const keep = (list) => (chunk) => {
      size += chunk.length;
      if (size > USAGE_MAX_BYTES) {
        failure ??= new Error('the usage run printed too much');
        killGroup(child);
      } else list.push(chunk);
    };
    const timer = setTimeout(() => {
      failure ??= new Error(`the usage run took longer than ${USAGE_TIMEOUT_MS / 1000} s`);
      killGroup(child);
    }, USAGE_TIMEOUT_MS);
    const finish = (error, code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      usage.running = false;
      usage.child = null;
      usage.at = Date.now();
      try {
        const stderr = Buffer.concat(err).toString('utf8');
        if (error ?? failure) throw error ?? failure;
        if (code !== 0) throw Object.assign(new Error(`exit ${code}`), { stderr });
        const report = JSON.parse(Buffer.concat(out).toString('utf8'));
        if (probing && report.probed !== true) usage.probedAt = probedBefore;
        const kept = usage.value?.limit;
        if (!report.limit && !report.probed && kept?.resetsAt && kept.resetsAt * 1000 > Date.now()) report.limit = kept;
        usage.value = report;
        usage.error = null;
      } catch (problem) {
        usage.error = firstLine(problem);
        log(`usage: ${usage.error}`);
      }
    };
    child.stdout.on('data', keep(out));
    child.stderr.on('data', keep(err));
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(error, null));
    child.on('close', (code) => finish(null, code));
    child.stdin.end(JSON.stringify(held));
  }

  function wanted(now = Date.now()) {
    if (!usage.running && now - usage.startedAt >= USAGE_EVERY_MS) startUsage(now);
  }

  const dockerLines = (args) => run('docker', args, { timeout: DOCKER_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });

  async function readProcesses() {
    try {
      return { list: await processReader.read(), error: null };
    } catch (error) {
      return { list: null, error: firstLine(error) };
    }
  }

  async function dockerRead() {
    if (!processReader.primed()) await readProcesses();
    let containerLoad = null;
    let statsError = null;
    try {
      const containers = await dockerLines([
        'ps',
        '-a',
        '--filter',
        `label=${PROJECT_LABEL}`,
        '--format',
        `{{.ID}}\t{{.Label "${PROJECT_LABEL}"}}\t{{.Label "${WORKING_DIR_LABEL}"}}\t{{.State}}\t{{.Names}}`,
      ]);
      const ids = tabbed(containers)
        .filter((fields) => fields[3] === 'running')
        .map((fields) => fields[0]);
      let volumeError = null;
      const [started, stats, volumes] = await Promise.all([
        ids.length ? dockerLines(['inspect', '--format', '{{.Name}}\t{{.State.StartedAt}}', ...ids]).catch((error) => String(error?.stdout ?? '')) : '',
        ids.length
          ? dockerLines(['stats', '--no-stream', '--format', STATS_FORMAT]).catch((error) => {
              statsError = firstLine(error);
              return '';
            })
          : '',
        dockerLines(['volume', 'ls', '--filter', `label=${PROJECT_LABEL}`, '--format', `{{.Label "${PROJECT_LABEL}"}}`]).catch((error) => {
          volumeError = error;
          return '';
        }),
      ]);
      if (!statsError) {
        containerLoad = containerLoads(
          tabbed(containers)
            .filter((fields) => fields[3] === 'running')
            .map((fields) => ({ project: fields[1], name: fields[4] })),
          stats,
        );
      }
      if (volumeError) throw volumeError;
      const common = commonDir();
      const mainRoot = common ? dirname(common) : null;
      let removed = {};
      try {
        removed = common ? removedInstances(common) : {};
      } catch {}
      const running = tabbed(containers)
        .filter((fields) => fields[3] === 'running')
        .map((fields) => fields[1])
        .join('\n');
      docker.projects = groupProjects(running, { mainProject: mainProject(), registered: registered() });
      docker.all = listInstances({ containers, started, stats, volumes }, { mainRoot, mainProject: mainRoot ? sandboxName(MAIN_SLOT, { root: mainRoot }) : null, composeDir: composeDir(mainRoot ?? root), listed: worktrees(), registered: registered(), removed });
      docker.error = null;
    } catch (error) {
      docker.error = firstLine(error);
    }
    docker.at = Date.now();
    const processes = await readProcesses();
    try {
      loads.value = attributeLoads({ processes: processes.list, containers: containerLoad, trees: trees(), sessions: sessions() });
      const why = statsError ?? (containerLoad ? null : docker.error);
      loads.error =
        [processes.list ? null : `processes not read${processes.error ? `: ${processes.error}` : ''}`, containerLoad ? null : `containers not read${why ? `: ${why}` : ''}`]
          .filter(Boolean)
          .join('; ') || null;
    } catch (error) {
      loads.value = null;
      loads.error = firstLine(error);
    }
    loads.at = Date.now();
  }

  function readDocker(now, { force = false } = {}) {
    if (docker.running) return force ? docker.running.then(() => readDocker(Date.now(), { force })) : docker.running;
    if (!force && now - docker.startedAt < DOCKER_EVERY_MS) return Promise.resolve();
    docker.startedAt = now;
    docker.running = dockerRead().finally(() => {
      docker.running = null;
    });
    return docker.running;
  }

  function readHolders(now) {
    if (holders.running || now - holders.at < PROBE_EVERY_MS) return;
    holders.running = true;
    holders.at = now;
    readTmpHolders()
      .then((value) => {
        holders.value = value;
      })
      .catch(() => {})
      .finally(() => {
        holders.running = false;
      });
  }

  async function scan(now = Date.now()) {
    const { memory, swap } = await readMemory();
    const used = await readTmp();
    if (used && warnOf({ memory, tmp: used }).tmp) readHolders(now);
    else holders.value = null;
    const tmp = used && { ...used, holders: holders.value };
    const [one, five, fifteen] = loadavg();
    let disk = null;
    try {
      const info = await statfs(root);
      disk = { path: root, free: Number(info.bavail) * Number(info.bsize), total: Number(info.blocks) * Number(info.bsize) };
    } catch {
      disk = null;
    }
    readDocker(now).catch(() => {});
    machine.value = {
      at: iso(Date.now()),
      memory,
      swap,
      tmp,
      load: { one, five, fifteen, cores: availableParallelism() },
      disk,
    };
  }

  return {
    scan,
    wanted,
    start: () => startUsage(),
    readDockerNow: () => readDocker(Date.now(), { force: true }),
    stop() {
      usage.stopped = true;
      if (usage.child) killGroup(usage.child);
    },
    usageState() {
      if (!usage.at) return null;
      const stale = Boolean(usage.error) && Boolean(usage.value);
      return {
        at: iso(usage.at),
        runError: usage.error,
        stale,
        ...(usage.value ?? {}),
        warn: { week: weekWarn(usage.value) },
      };
    },
    loadsState(warning = null) {
      if (!loads.at) return null;
      const set = { memoryGb: warning?.memoryGb ?? null, cpuPercent: warning?.cpuPercent ?? null };
      const marked = markLoads({ tickets: loads.value?.tickets ?? {}, lanes: loads.value?.lanes ?? {} }, set);
      return { at: iso(loads.at), error: loads.error, warning: set, tickets: marked.tickets, lanes: marked.lanes };
    },
    resourcesState() {
      if (!machine.value) return null;
      return {
        ...machine.value,
        instances: { at: iso(docker.at), error: docker.error, projects: docker.projects, list: docker.all },
        warn: warnOf(machine.value),
        thresholds: WARN,
      };
    },
  };
}
