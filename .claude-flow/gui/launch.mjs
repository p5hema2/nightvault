#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Opens this checkout's board in the browser: finds its running server by its record, or starts one.
 *
 * Usage: node .claude-flow/gui/launch.mjs [stop]
 *   (none)  open the running board; else end this checkout's leftover board windows and processes, start the server
 *           (inside tmux in a window of its own, else detached with its output in board.log) and open it.
 *   stop    end this checkout's board, close its windows and remove its record; starts nothing.
 *
 * Runs only in the main checkout, holding .claude-flow/runtime/board.lock while it works, so two launches at once
 * start one server. The running board is the process board.json names when it is alive, its `ps` line holds
 * gui/server.mjs, its working directory lies in this checkout (else one of its arguments is this checkout's
 * server.mjs), and it answers HEAD / with 200 within 5 s. The port is FLOW_BOARD_PORT for one start, else board_port
 * of config.project.yaml, else 7300; a taken port starts nothing. A server ends by SIGTERM, SIGKILL after 5 s. A start
 * waits up to 30 s for the record and the answer. The browser opens by wslview, else cmd.exe start, under WSL; by
 * open on macOS; by xdg-open elsewhere. Prints the address, whether a browser opened, and a note when the board
 * listens on another port or runs outside tmux.
 *
 * Exit: 0 when the board runs, was ended, or (stop) none ran. 1 with the reason on stderr on a refusal (any other
 * argument, a worktree, a port setting that is no port, a taken port or one that cannot be checked, another launch
 * holding board.lock for more than a minute) or a failed start, which prints what the server's window or board.log shows.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';

import { BOARD, ROOT, boardLockPath, boardLogPath, boardRecordPath, runtimeOf, worktreeName } from './places.mjs';
import { TMUX_TAG } from '../scripts/lib/names.mjs';
import { BOARD_PORT_VARIABLE, boardPortOf, firstFreePort, portSource, takenLine } from '../scripts/lib/board-port.mjs';
import { DEFAULT_BOARD_PORT } from '../scripts/lib/flow-config.mjs';
import { readRecord, requireMainCheckout } from './server.mjs';

const ADDRESS = '127.0.0.1';
const SERVER = join(BOARD, 'server.mjs');
const HOME = realpathSync(ROOT);
const RUNTIME = runtimeOf(ROOT);
const RECORD = boardRecordPath(RUNTIME);
const LOG = boardLogPath(RUNTIME);
const LOCK = boardLockPath(RUNTIME);
const WINDOW = worktreeName(ROOT, 'board');
const TAG = TMUX_TAG;
const STARTING_MS = 30_000;
const ENDING_MS = 5_000;
const ANSWER_MS = 5_000;
const LOCK_MS = 60_000;
const POLL_MS = 250;
const NEEDS_TMUX = 'Starting a worker from the board needs tmux: run /flow:gui inside the workers’ tmux session.';

const say = (line) => process.stdout.write(`${line}\n`);
const fail = (line) => {
  process.stderr.write(`[flow:gui] ${line}\n`);
  process.exit(1);
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;
const addressOf = (port) => `http://${ADDRESS}:${port}/`;
let chosen = null;
const choice = () => {
  try {
    chosen ??= boardPortOf(ROOT);
  } catch (error) {
    fail(String(error?.message ?? error));
  }
  return chosen;
};
const quietChoice = () => {
  try {
    return chosen ?? boardPortOf(ROOT);
  } catch {
    return null;
  }
};
const wantedPort = () => quietChoice()?.port ?? DEFAULT_BOARD_PORT;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch {
    return;
  }
}

function cwdOf(pid) {
  try {
    return realpathSync(readlinkSync(`/proc/${pid}/cwd`));
  } catch {
    const lsof = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' });
    const path = /^n(.+)$/m.exec(lsof.stdout ?? '')?.[1];
    return path ? realOrNull(path) : null;
  }
}

function realOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function isBoard(pid) {
  const ps = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });
  if (ps.status !== 0 || !ps.stdout.includes('gui/server.mjs')) return false;
  const cwd = cwdOf(pid);
  if (cwd === HOME || cwd?.startsWith(`${HOME}/`)) return true;
  return ps.stdout.trim().split(/\s+/).includes(SERVER);
}

function listener(port) {
  const ss = spawnSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8' });
  const byss = /pid=(\d+)/.exec(ss.stdout ?? '')?.[1];
  if (byss) return Number(byss);
  const lsof = spawnSync('lsof', ['-nP', `-tiTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  const bylsof = /^\d+/m.exec(lsof.stdout ?? '')?.[0];
  return bylsof ? Number(bylsof) : null;
}

function answers(port) {
  return new Promise((done) => {
    const ask = request({ host: ADDRESS, port, path: '/', method: 'HEAD', timeout: ANSWER_MS }, (res) => {
      res.resume();
      done(res.statusCode === 200);
    });
    ask.on('timeout', () => ask.destroy());
    ask.on('error', () => done(false));
    ask.end();
  });
}

async function running() {
  const record = readRecord(RECORD);
  if (!record || !alive(record.pid) || !isBoard(record.pid) || !(await answers(record.port))) return null;
  return record;
}

const tmux = (args) => spawnSync('tmux', args, { encoding: 'utf8' });

function boardWindows() {
  const list = tmux(['list-windows', '-a', '-F', ['#{window_id}', `#{${TMUX_TAG}}`].join('\t')]);
  if (list.status !== 0) return [];
  return list.stdout
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([id, ...tags]) => id && tags.includes(HOME))
    .map(([id]) => id);
}

const closeWindows = () => boardWindows().filter((id) => tmux(['kill-window', '-t', id]).status === 0).length;

async function ended(pid) {
  for (let waited = 0; waited < ENDING_MS && alive(pid); waited += POLL_MS) await pause(POLL_MS);
  return !alive(pid);
}

async function end(pid) {
  if (!pid || !alive(pid) || !isBoard(pid)) return false;
  signal(pid, 'SIGTERM');
  if (!(await ended(pid))) signal(pid, 'SIGKILL');
  await ended(pid);
  return true;
}

async function endAll(record) {
  const closed = closeWindows();
  const pids = new Set([record?.pid, listener(record?.port ?? wantedPort())].filter(Boolean));
  let any = false;
  for (const pid of pids) any = (await end(pid)) || any;
  rmSync(RECORD, { force: true });
  return { closed, any };
}

function launch() {
  if (process.env.TMUX) {
    const wanted = choice().from === 'variable' ? String(choice().port) : '';
    const port = `${BOARD_PORT_VARIABLE}=${quote(wanted)} `;
    const command = `cd ${quote(ROOT)} && ${port}exec ${quote(process.execPath)} ${quote(SERVER)}`;
    const opened = tmux(['new-window', '-d', '-P', '-F', '#{pane_id}', '-n', WINDOW, command]);
    if (opened.status !== 0) fail(`tmux opened no window ${WINDOW}: ${opened.stderr.trim()}`);
    const pane = opened.stdout.trim();
    tmux(['set-option', '-w', '-t', pane, 'remain-on-exit', 'on']);
    tmux(['set-option', '-w', '-t', pane, TAG, HOME]);
    return () => tmux(['display-message', '-p', '-t', pane, '#{pane_dead}']).stdout?.trim() !== '0';
  }
  const log = openSync(LOG, 'w');
  const child = spawn(process.execPath, [SERVER], { cwd: ROOT, detached: true, stdio: ['ignore', log, log] });
  let gone = false;
  child.once('exit', () => (gone = true));
  child.unref();
  closeSync(log);
  return () => gone;
}

function shown(window) {
  const screen = tmux(['capture-pane', '-p', '-S', '-', '-t', window]).stdout ?? '';
  return screen
    .split('\n')
    .filter((line) => line.trim())
    .join('\n');
}

function whyNot() {
  if (process.env.TMUX) {
    const [window] = boardWindows();
    const screen = window ? shown(window) : '';
    return screen ? `the window ${WINDOW} shows:\n${screen}` : `no window ${WINDOW} is left`;
  }
  const text = existsSync(LOG) ? readFileSync(LOG, 'utf8').trim() : '';
  return text ? `${LOG} reads:\n${text}` : `${LOG} is empty`;
}

async function started(gone) {
  for (const until = Date.now() + STARTING_MS; Date.now() < until; await pause(POLL_MS)) {
    const record = await running();
    if (record || gone()) return record;
  }
  return null;
}

function opener() {
  if (process.env.WSL_DISTRO_NAME || existsSync('/proc/sys/fs/binfmt_misc/WSLInterop')) {
    return [
      ['wslview', []],
      ['cmd.exe', ['/c', 'start', '']],
    ];
  }
  return process.platform === 'darwin' ? [['open', []]] : [['xdg-open', []]];
}

function openBrowser(address) {
  const windows = existsSync('/mnt/c') ? '/mnt/c' : undefined;
  for (const [command, args] of opener()) {
    const cwd = command === 'cmd.exe' ? windows : undefined;
    const run = spawnSync(command, [...args, address], { cwd, stdio: 'ignore', timeout: 15_000 });
    if (run.status === 0) return command;
  }
  return null;
}

function show(record, how) {
  const address = addressOf(record.port);
  say(`${how}: ${address} (pid ${record.pid}${record.pane ? `, tmux pane ${record.pane}` : ', outside tmux'})`);
  const by = openBrowser(address);
  say(by ? `Opened in the browser (${by}).` : `No browser could be opened -- open ${address} yourself.`);
  const wanted = quietChoice();
  if (wanted && wanted.port !== record.port) {
    say(`It listens on ${record.port}, not on ${wanted.port} (${portSource(wanted)}): /flow:gui stop first to move it.`);
  }
  if (record.pane) return;
  say(process.env.TMUX ? 'It runs outside tmux, so it cannot start a worker: /flow:gui stop, then /flow:gui here.' : NEEDS_TMUX);
}

function holderOf() {
  try {
    return Number(readFileSync(LOCK, 'utf8').trim()) || 0;
  } catch {
    return 0;
  }
}

function unheld() {
  let link;
  try {
    link = lstatSync(LOCK);
  } catch {
    return false;
  }
  return link.isSymbolicLink() || holderOf() === 0;
}

async function hold() {
  const mine = `${LOCK}.${process.pid}`;
  process.once('exit', () => {
    rmSync(mine, { force: true });
    if (holderOf() === process.pid) rmSync(LOCK, { force: true });
  });
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => process.exit(1));
  writeFileSync(mine, `${process.pid}\n`);
  for (const until = Date.now() + LOCK_MS; ; ) {
    try {
      linkSync(mine, LOCK);
      return rmSync(mine, { force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const holder = holderOf();
    if (holder ? !alive(holder) && holderOf() === holder : unheld()) {
      rmSync(LOCK, { force: true });
      continue;
    }
    if (!holder) continue;
    if (Date.now() > until) fail(`another /flow:gui (pid ${holder}) holds ${LOCK}.`);
    await pause(POLL_MS);
  }
}

async function start() {
  const found = await running();
  if (found) return show(found, 'The board runs already');
  await endAll(readRecord(RECORD));
  const { port } = choice();
  let free;
  try {
    free = firstFreePort([port]);
  } catch (error) {
    fail(`the port ${port} cannot be checked (${error.message}); nothing was started.`);
  }
  if (free !== port) fail(takenLine(choice(), listener(port)));
  const gone = launch();
  const record = await started(gone);
  if (!record) {
    const ended = gone();
    const why = whyNot();
    if (ended && process.env.TMUX) closeWindows();
    fail(`${ended ? 'the board ended' : `no answer within ${STARTING_MS / 1000} s`}; ${why}`);
  }
  show(record, 'The board runs');
}

async function stop() {
  const record = readRecord(RECORD);
  const { closed, any } = await endAll(record);
  if (!any && !closed) return say('No board runs in this checkout.');
  const at = record ? ` at ${addressOf(record.port)}` : '';
  say(`The board${at} is ended${closed ? `, its window ${WINDOW} closed` : ''}.`);
}

const [verb, ...rest] = process.argv.slice(2);
if (rest.length || (verb !== undefined && verb !== 'stop')) fail('usage: launch.mjs [stop]');
await requireMainCheckout(ROOT);
mkdirSync(RUNTIME, { recursive: true });
await hold();
await (verb === 'stop' ? stop() : start());
