// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { DEFAULT_BOARD_PORT, configFileOf, readFlowConfig } from './flow-config.mjs';
import { envName, envOf } from './names.mjs';
import { RUNTIME_FOLDER } from './runtime.mjs';
import { TargetError, withFileLock } from './slots.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';

export const BOARD_PORT_KEY = 'board_port';
export const BOARD_PORT_VARIABLE = envName('BOARD_PORT');
export const BOARD_ADDRESS = '127.0.0.1';
const PROPOSAL_SPAN = 100;

export const isPortText = (text) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;

/** The port a board of `root` listens on: FLOW_BOARD_PORT for one start, else board_port of config.project.yaml, else the default. */
export function boardPortOf(root, env = process.env) {
  const file = configFileOf(root);
  const wanted = envOf('BOARD_PORT', env);
  if (wanted !== undefined && wanted !== '') {
    if (!isPortText(wanted)) throw new TargetError(`${BOARD_PORT_VARIABLE}=${wanted} is no port.`);
    return { port: Number(wanted), from: 'variable', file };
  }
  const set = readFlowConfig(root)?.board_port;
  return set ? { port: set, from: 'file', file } : { port: DEFAULT_BOARD_PORT, from: 'default', file };
}

/** Where the port came from, in words. */
export function portSource({ port, from, file }) {
  if (from === 'variable') return `${BOARD_PORT_VARIABLE}=${port} names it for this start`;
  if (from === 'file') return `${BOARD_PORT_KEY} of ${file} names it`;
  return existsSync(file) ? `${file} sets no ${BOARD_PORT_KEY}, so the board takes ${port}` : `${file} is missing, so the board takes ${port}`;
}

/** The one refusal line of a taken port: the port, where it came from, and the key and file that move it for good. */
export function takenLine(choice, holder = null) {
  const by = holder ? ` (pid ${holder})` : '';
  const fix =
    choice.from === 'variable'
      ? `end what listens there, or name a free port (${BOARD_PORT_KEY} of ${choice.file} keeps one for good)`
      : `end what listens there, or set ${BOARD_PORT_KEY} in ${choice.file} to a free port`;
  return `the port ${choice.port} is taken${by} -- ${portSource(choice)}: ${fix}.`;
}

export const boardsFileOf = (env = process.env) => join(env.HOME?.trim() || homedir(), '.config', 'claude-flow', 'boards.json');

const readBoards = (file) => readTypedOr(file, 'boards', {});

/** The boards this machine knows of other projects, by their root: a root that is gone holds no port. */
export function knownBoards(root, env = process.env) {
  const own = resolve(root);
  return Object.entries(readBoards(boardsFileOf(env)))
    .filter(([path]) => resolve(path) !== own && existsSync(path))
    .map(([path, port]) => ({ root: path, port }));
}

/** Records the port of this project's board on the machine, so the init of another project proposes another. */
export function noteBoard(root, port, env = process.env) {
  const file = boardsFileOf(env);
  mkdirSync(dirname(file), { recursive: true });
  withFileLock(file, () => {
    const boards = readBoards(file);
    const kept = Object.fromEntries(Object.entries(boards).filter(([path]) => existsSync(path)));
    if (kept[resolve(root)] === port && Object.keys(kept).length === Object.keys(boards).length) return;
    kept[resolve(root)] = port;
    writeTyped(file, 'boards', kept);
  });
}

const PROBE = `
const net = require('node:net');
const ports = process.argv.slice(1).map(Number);
const next = (at) => {
  if (at >= ports.length) return;
  const server = net.createServer();
  server.once('error', () => next(at + 1));
  server.listen(ports[at], ${JSON.stringify(BOARD_ADDRESS)}, () => server.close(() => console.log(ports[at])));
};
next(0);
`;

/** The first of the ports nothing listens on at the board's address, or null when every one is taken; throws when the probe cannot run. */
export function firstFreePort(ports) {
  if (!ports.length) return null;
  const run = spawnSync(process.execPath, ['-e', PROBE, ...ports.map(String)], { encoding: 'utf8', timeout: 15_000 });
  if (run.error || run.status !== 0) throw new Error(`the port probe failed: ${run.error?.message ?? (run.stderr.trim().split('\n')[0] || `exit ${run.status}`)}`);
  const text = run.stdout.trim();
  if (!text) return null;
  const port = Number(text);
  if (!ports.includes(port)) throw new Error(`the port probe answered ${text}`);
  return port;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/** The port this project's own board listens on now, by its record, or null; a port FLOW_BOARD_PORT gave one start is none. */
export function runningBoardPort(root) {
  const record = readTypedOr(join(root, RUNTIME_FOLDER, 'board.json'), 'board');
  return record && record.from !== 'variable' && alive(record.pid) ? record.port : null;
}

/**
 * A port for a new config.project.yaml of `root`: free on the machine and held by no other project's board the machine knows,
 * from the default upwards. The port this project's own board listens on now stays, and so does the port the machine
 * noted for it while that one is free.
 */
export function proposeBoardPort(root, { env = process.env, free = firstFreePort, running = runningBoardPort } = {}) {
  const held = new Set(knownBoards(root, env).map((board) => board.port));
  const now = running(root);
  if (now && !held.has(now)) return now;
  const own = readBoards(boardsFileOf(env))[resolve(root)];
  const span = Array.from({ length: PROPOSAL_SPAN }, (_, at) => DEFAULT_BOARD_PORT + at);
  const candidates = [...new Set([...(own ? [own] : []), ...span])].filter((port) => !held.has(port));
  try {
    return free(candidates) ?? DEFAULT_BOARD_PORT;
  } catch {
    return candidates[0] ?? DEFAULT_BOARD_PORT;
  }
}
