// managed by the flow -- an update replaces this file
/**
 * What every session the flow starts shares: the `claude` arguments, the lane's file names and constants, and the
 * pane and process checks of the runner, `worker.mjs` and `end.mjs`. A module, not a command: it has no verbs and
 * sets no exit code.
 *
 * remoteNamed(name) -> ['--remote-control', name, '--name', name]
 *   Every session the flow starts passes both names. `--name` names only the local session. Remote Control names its
 *   session once, when it is made, by the argument of `--remote-control`; without one it keeps a generated name for
 *   every later resume.
 * laneClaudeArgs({ name, session, resume = false, model, flags = [] })
 *   `--dangerously-skip-permissions`, remoteNamed(name), `--session-id <session>` (`--resume <session>` when
 *   `resume`), `--model <model>`, then `flags` (the ticket's level flags, `sessionFlagsFor` in `usage.mjs`). The
 *   caller appends the prompt.
 * RUNNER_ROWS (10), LANE_NICE (5)
 *   The height of the runner's pane; the nice of a lane's commands (`FLOW_LANE_NICE`).
 * landingPath(state, lane), landingEndPath(state, lane), takeLogPath(state, lane, id)
 *   `<state>/<lane>.landing.json`, `<state>/<lane>.landing-end.json` (lib/lane-files.mjs), `<state>/<lane>.take-<id>.log`.
 * logName(at = new Date()), LOG_NAME
 *   A transcript link's name, `<ISO time with ':' and '.' as '-'>.jsonl`, and the pattern of one.
 * paneOf(session), paneAlive(pane, pid), closePane(pane, pid)
 *   A session record's pane: its `pane`, else null. Whether that pane lives and runs `pid`. Kills it if so; true when
 *   killed.
 * checkRunOf(argv), landingRunOf(argv)
 *   'the gate' for a gate run (`isGateRun`); landingRunOf also 'a pull request merge' for `gh pr merge`. Else null.
 * checkRunIn(dir, { procRoot = '/proc', self = process.pid, matcher = checkRunOf }) -> { pid, what } | null
 *   The first process, other than `self` and not reparented to init, whose cwd is `dir` or below it and whose argv
 *   `matcher` names.
 * startRunning(id) -> pid | null
 *   The process of a running `ticket-start.mjs <id>`.
 * endTakes(id), takePidsIn(dir), endTakesIn(dir)
 *   SIGTERM to each `merge-slot.mjs take` of `--ticket <id>`, returning the count. The pids of each `merge-slot.mjs
 *   take` whose cwd is `dir`. SIGTERM to those, returning the count.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

import { laneFilePath } from '../lib/lane-files.mjs';
import { isGateRun } from '../lib/sandbox.mjs';

const TAKE = /^(?:\S*\/)?node\s+\S*merge-slot\.mjs\s+take\b/;
const STAMP = '\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z';
export const LOG_NAME = new RegExp(`^${STAMP}\\.jsonl$`);

export const RUNNER_ROWS = 10;
export const LANE_NICE = 5;

export const remoteNamed = (name) => ['--remote-control', name, '--name', name];

export const laneClaudeArgs = ({ name, session, resume = false, model, flags = [] }) => [
  '--dangerously-skip-permissions',
  ...remoteNamed(name),
  resume ? '--resume' : '--session-id',
  session,
  '--model',
  model,
  ...flags,
];

export const landingPath = (state, lane) => laneFilePath(state, lane, 'landing');
export const landingEndPath = (state, lane) => laneFilePath(state, lane, 'landing-end');
export const takeLogPath = (state, lane, id) => join(state, `${lane}.take-${id}.log`);

export const logName = (at = new Date()) => `${at.toISOString().replace(/[:.]/g, '-')}.jsonl`;

function panes(target) {
  const run = spawnSync('tmux', ['list-panes', '-t', target, '-F', '#{pane_id} #{pane_pid} #{pane_dead}'], {
    encoding: 'utf8',
  });
  if (run.status !== 0) return [];
  return run.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id, pid, dead] = line.trim().split(' ');
      return { id, pid: Number(pid), alive: dead === '0' };
    });
}

export const paneOf = (session) => session?.pane ?? null;

export function paneAlive(pane, pid) {
  if (!pane || !pid) return false;
  return panes(pane).some((one) => one.id === pane && one.alive && one.pid === Number(pid));
}

export function closePane(pane, pid) {
  if (!paneAlive(pane, pid)) return false;
  return spawnSync('tmux', ['kill-pane', '-t', pane], { encoding: 'utf8' }).status === 0;
}

const realOr = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

export const checkRunOf = (argv) => (isGateRun(argv) ? 'the gate' : null);

export function landingRunOf(argv) {
  if (basename(argv[0] ?? '') === 'gh') return argv[1] === 'pr' && argv[2] === 'merge' ? 'a pull request merge' : null;
  return checkRunOf(argv);
}

const parentOf = (procRoot, pid) => Number(/^PPid:\s*(\d+)$/m.exec(readFileSync(join(procRoot, pid, 'status'), 'utf8'))?.[1]);

export function checkRunIn(dir, { procRoot = '/proc', self = process.pid, matcher = checkRunOf } = {}) {
  if (!dir || !existsSync(procRoot)) return null;
  const root = realOr(dir);
  let pids;
  try {
    pids = readdirSync(procRoot).filter((name) => /^\d+$/.test(name) && Number(name) !== self);
  } catch {
    return null;
  }
  for (const pid of pids) {
    try {
      const link = readlinkSync(join(procRoot, pid, 'cwd'));
      if (link.endsWith(' (deleted)')) continue;
      const cwd = realOr(link);
      if (cwd !== root && !cwd.startsWith(`${root}${sep}`)) continue;
      if (parentOf(procRoot, pid) === 1) continue;
      const what = matcher(readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').filter(Boolean));
      if (what) return { pid: Number(pid), what };
    } catch {}
  }
  return null;
}

export function startRunning(id) {
  const ps = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  const start = new RegExp(`/ticket-start\\.mjs\\s+${id}(\\s|$)`);
  for (const line of (ps.stdout ?? '').split('\n')) {
    const [, pid, args = ''] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    if (pid && Number(pid) !== process.pid && start.test(args)) return Number(pid);
  }
  return null;
}

export function endTakes(id) {
  const ps = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  const ticket = new RegExp(`--ticket[ =]${id}(\\s|$)`);
  let ended = 0;
  for (const line of (ps.stdout ?? '').split('\n')) {
    const [, pid, args = ''] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    if (!pid || Number(pid) === process.pid || !TAKE.test(args) || !ticket.test(args)) continue;
    try {
      process.kill(Number(pid), 'SIGTERM');
      ended++;
    } catch {
      continue;
    }
  }
  return ended;
}

export function takePidsIn(dir) {
  const ps = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  const where = realOr(dir);
  const found = [];
  for (const line of (ps.stdout ?? '').split('\n')) {
    const [, pid, args = ''] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
    if (!pid || Number(pid) === process.pid || !TAKE.test(args)) continue;
    try {
      if (realpathSync(`/proc/${pid}/cwd`) === where) found.push(Number(pid));
    } catch {
      continue;
    }
  }
  return found;
}

export function endTakesIn(dir) {
  let ended = 0;
  for (const pid of takePidsIn(dir)) {
    try {
      process.kill(pid, 'SIGTERM');
      ended++;
    } catch {
      continue;
    }
  }
  return ended;
}
