#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * The board server: serves the flow state of the checkout it sits in, and the page of .claude-flow/gui/page/, on
 * 127.0.0.1 at the port boardPortOf names: FLOW_BOARD_PORT for this start, else board_port of config.project.yaml,
 * else 7300.
 *
 * Usage: node .claude-flow/gui/server.mjs, started by /flow:gui (launch.mjs). It takes no arguments.
 *   FLOW_BOARD_PORT  the port for this start. Empty or unset, the start notes its port in
 *                    ~/.config/claude-flow/boards.json.
 *   TMUX_PANE        kept as `pane` of the record, else null.
 *
 * After its first state it writes .claude-flow/runtime/board.json by a rename (pid, port, from: file, default or
 * variable, pane, started) and prints its address, http://127.0.0.1:<port>/. At its end it removes the record only
 * while the record names its own process. Its git runs with GIT_OPTIONAL_LOCKS=0.
 *
 * Every request: a Host other than 127.0.0.1:<port> or localhost:<port>, an Origin other than the page's, or a
 * Sec-Fetch-Site other than same-origin or none, unless it opens a page, is 403; so is a path with a `..` segment.
 * Read routes take GET or HEAD; a changing route takes POST (/api/action also GET and HEAD); any other method on either
 * is 405, its Allow naming the methods. A GET or HEAD of an /api path that serves no read, and any method on an unknown
 * /api route, a removed one or one whose handler the board lacks among them, is 404. The changing routes
 * (/api/ticket/save, /api/limits/save, /api/land, /api/discard, /api/session/tell, /api/action, /api/command/cancel,
 * PLAN_ROUTES, POOL_ROUTES) take a POST whose Origin is the page's and whose Sec-Fetch-Site, when sent, is same-origin,
 * as application/json, a JSON object of at most 1 MiB. A foreign Origin or Sec-Fetch-Site is 403, another content type
 * 415, a larger body 413, a body that is no object 400. Each answers 202 with its command, unless its handler answers
 * at once what waiting cannot change: a field that does not fit is 400 on every route (a tell's text over its limit
 * 413), /api/action refuses as the head of actions.mjs says, /api/discard is 409 `landing` while a landing runs.
 * /api/command/cancel answers 200 with the command it ends, or refuses as commands.mjs's cancel says.
 *   Board-Command: <uuid>  the command's id, so a retried POST returns the command already taken, never a second one.
 *   Board-Page: <uuid>     the page that gave it (`page` of the record).
 *
 * Exit 1 in a worktree, on a FLOW_BOARD_PORT that is no port or a config.project.yaml it cannot read, on a taken port,
 * or on a port it cannot listen on. Exit 0 on SIGINT, SIGTERM or SIGHUP, once the pool edits not yet on the
 * coordination branch are pushed, after at most 3 minutes.
 */
import { createReadStream, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { git } from './git.mjs';
import { migrateFlowState } from '../scripts/lib/flow-migrate.mjs';
import { boardPortOf, noteBoard, takenLine } from '../scripts/lib/board-port.mjs';
import { readTypedOr, writeTyped } from '../scripts/lib/typed.mjs';
import { PAGE, ROOT, boardRecordPath, runtimeOf, transcriptLinksOf } from './places.mjs';
import { Refusal } from './edit.mjs';
import { PLAN_ROUTES } from './planning.mjs';
import { setSharedNetwork } from '../scripts/lanes/pools.mjs';
import { POOL_ROUTES } from './pool-routes.mjs';
import { createBoard } from './state.mjs';

const BODY_LIMIT = 1024 * 1024;
const FLUSH_LIMIT_MS = 3 * 60_000;
const ADDRESS = '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

const fail = (message) => {
  process.stderr.write(`[board] ${message}\n`);
  process.exit(1);
};

function refuse(res, code, why, extra = {}) {
  res.writeHead(code, { ...HEADERS, ...extra, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`${why}\n`);
}

const realOrSelf = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const inside = (folder, path) => path.startsWith(`${folder}${sep}`);

function serveFile(req, res, page, path) {
  const file = resolve(page.path, `.${path === '/' ? '/index.html' : path}`);
  if (!inside(page.path, file)) return refuse(res, 403, 'a path outside the board');
  let real;
  let stat;
  try {
    real = realpathSync(file);
    stat = statSync(real);
  } catch {
    return refuse(res, 404, 'not found');
  }
  if (!inside(page.real, real)) return refuse(res, 403, 'a path outside the board');
  if (!stat.isFile()) return refuse(res, 404, 'not found');
  res.writeHead(200, {
    ...HEADERS,
    'Content-Type': TYPES[extname(real)] ?? 'application/octet-stream',
    'Content-Length': stat.size,
  });
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(real);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function answer(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, { ...HEADERS, 'Content-Type': TYPES['.json'], 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req) {
  return new Promise((done, failed) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        failed(new Refusal(413, { error: 'the body is over 1 MiB' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => failed(new Refusal(400, { error: 'the body could not be read' })));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('no object');
        done(body);
      } catch {
        failed(new Refusal(400, { error: 'the body is no JSON object' }));
      }
    });
  });
}

const isJson = (type) => /^application\/json\s*(;.*)?$/i.test(type ?? '');

async function guarded(res, work) {
  try {
    const result = await work();
    if (result.buffer) {
      res.writeHead(result.status, { ...HEADERS, 'Content-Type': result.type, 'Content-Length': result.buffer.length });
      return res.end(result.buffer);
    }
    return answer(res, result.status, result.body);
  } catch (error) {
    if (error instanceof Refusal) return answer(res, error.status, error.body);
    return answer(res, 500, { error: String(error?.message ?? error).split('\n')[0] });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOf = (value) => (typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null);
export const metaOf = (headers) => ({ id: uuidOf(headers['board-command']), page: uuidOf(headers['board-page']) });

const COMMAND = '/api/command';
const CANCEL = '/api/command/cancel';
const EVENTS = '/api/events';

export function boardHandler({
  port,
  state,
  edits = null,
  sessions = null,
  actions = null,
  planning = null,
  pools = null,
  commands = null,
  events = null,
  stateRead = () => {},
  page = PAGE,
}) {
  const hosts = new Set([`${ADDRESS}:${port}`, `localhost:${port}`]);
  const folder = { path: resolve(page), real: realOrSelf(resolve(page)) };
  return (req, res) => {
    const host = req.headers.host;
    if (!hosts.has(host)) return refuse(res, 403, 'the board answers on its own address only');
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    const opening = req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
    const foreign = site !== undefined && site !== 'same-origin' && site !== 'none' && !opening;
    if ((origin !== undefined && origin !== `http://${host}`) || foreign) {
      return refuse(res, 403, 'a request from another site');
    }
    const at = req.url.indexOf('?');
    const raw = at === -1 ? req.url : req.url.slice(0, at);
    let path;
    try {
      path = decodeURIComponent(raw);
    } catch {
      return refuse(res, 400, 'an unreadable path');
    }
    if (!path.startsWith('/') || path.includes('\0') || path.split(/[\\/]/).includes('..')) {
      return refuse(res, 403, 'a path outside the board');
    }
    const api = path === '/api' || path.startsWith('/api/');
    if (events && path === EVENTS) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 405, 'this route takes GET or HEAD', { Allow: 'GET, HEAD' });
      return events.open(req, res, HEADERS);
    }
    const posts =
      (edits && CHANGING.has(path)) ||
      (commands && path === CANCEL) ||
      (sessions && path === TELL) ||
      (actions && path === ACTION) ||
      (planning && Object.hasOwn(PLAN_ROUTES, path)) ||
      (pools && Object.hasOwn(POOL_ROUTES, path));
    const reads =
      path === '/api/state' ||
      (edits && (path === '/api/ticket' || path === '/api/ticket-file')) ||
      (actions && path === ACTION) ||
      (commands && path === COMMAND) ||
      (sessions && path === '/api/session');
    if (posts && req.method === 'POST') return change(req, res, path, host, { edits, sessions, actions, planning, pools, commands });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (posts) {
        const allow = reads ? 'GET, HEAD, POST' : 'POST';
        return refuse(res, 405, `this route takes ${allow}`, { Allow: allow });
      }
      if (api && !reads) return refuse(res, 404, 'not found');
      return refuse(res, 405, 'this route takes GET or HEAD', { Allow: 'GET, HEAD' });
    }
    if (edits && (path === '/api/ticket' || path === '/api/ticket-file')) {
      const query = new URL(req.url, 'http://board').searchParams;
      return guarded(res, () =>
        path === '/api/ticket' ? edits.ticket(query.get('id')) : edits.file(query.get('id'), query.get('path')),
      );
    }
    if (actions && path === ACTION) {
      return guarded(res, () => actions.read(new URL(req.url, 'http://board').searchParams));
    }
    if (commands && path === COMMAND) {
      return guarded(res, () => commands.read(new URL(req.url, 'http://board').searchParams));
    }
    if (sessions && path === '/api/session') {
      return guarded(res, () => sessions.read(new URL(req.url, 'http://board').searchParams));
    }
    if (path === '/api/state') {
      stateRead();
      const body = JSON.stringify(state());
      res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES['.json'], 'Content-Length': Buffer.byteLength(body) });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    if (api) return refuse(res, 404, 'not found');
    return serveFile(req, res, folder, path);
  };
}

const CHANGING = new Set(['/api/ticket/save', '/api/limits/save', '/api/land', '/api/discard']);
const TELL = '/api/session/tell';
const ACTION = '/api/action';

function change(req, res, path, host, { edits, sessions, actions, planning, pools, commands }) {
  const site = req.headers['sec-fetch-site'];
  if (req.headers.origin !== `http://${host}` || (site !== undefined && site !== 'same-origin')) {
    return refuse(res, 403, 'a request from another site');
  }
  if (!isJson(req.headers['content-type'])) return refuse(res, 415, 'the board takes application/json only');
  return guarded(res, async () => {
    const body = await readBody(req);
    const meta = metaOf(req.headers);
    if (path === CANCEL) return commands.cancel(body);
    if (path === TELL) return sessions.tell(body, meta);
    if (path === ACTION) return actions.start(body, meta);
    if (Object.hasOwn(PLAN_ROUTES, path)) return planning.change(path, body, meta);
    if (Object.hasOwn(POOL_ROUTES, path)) return pools.change(path, body, meta);
    if (path === '/api/land') return edits.land(meta);
    if (path === '/api/discard') return edits.discard(meta);
    if (path === '/api/limits/save') return edits.limits(body, meta);
    return edits.save(body, meta);
  });
}

function choiceOf(root) {
  try {
    return boardPortOf(root);
  } catch (error) {
    return fail(String(error?.message ?? error));
  }
}

export async function requireMainCheckout(root) {
  const [gitDir, common] = (await git(root, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']))
    .trim()
    .split('\n');
  if (resolve(gitDir) !== resolve(common)) {
    fail(`run the board in the main checkout, ${dirname(resolve(common))}, not in the worktree ${root}.`);
  }
}

export function readRecord(path) {
  const record = readTypedOr(path, 'board');
  return record && { pid: record.pid, port: record.port, pane: record.pane };
}

function writeRecord(path, record) {
  mkdirSync(dirname(path), { recursive: true });
  writeTyped(path, 'board', record);
}

function dropOwnRecord(path) {
  if (readRecord(path)?.pid === process.pid) rmSync(path, { force: true });
}

export async function startBoard({
  root = ROOT,
  runtime = runtimeOf(root),
  logs = transcriptLinksOf(root),
  choice = null,
  record = boardRecordPath(runtime),
} = {}) {
  const chosen = choice ?? choiceOf(root);
  const { port } = chosen;
  process.env.GIT_OPTIONAL_LOCKS = '0';
  await requireMainCheckout(root);
  setSharedNetwork(false);
  const board = createBoard({
    root,
    runtime,
    logs,
    log: (line) => process.stderr.write(`[board] ${line}\n`),
  });
  const server = createServer(
    boardHandler({
      port,
      state: () => board.state(),
      edits: board.edits,
      sessions: board.sessions,
      actions: board.actions,
      planning: board.planning,
      pools: board.pools,
      commands: board.commands,
      events: board.events,
      stateRead: () => board.noteStateRead(),
    }),
  );
  await new Promise((listening) => {
    server.once('error', (error) =>
      fail(
        error.code === 'EADDRINUSE'
          ? takenLine(chosen)
          : `${ADDRESS}:${port} cannot be listened on: ${error.message}`,
      ),
    );
    server.listen(port, ADDRESS, listening);
  });
  await board.start();
  try {
    if (chosen.from !== 'variable') noteBoard(root, port);
  } catch (error) {
    process.stderr.write(`[board] the machine's list of boards is not written: ${String(error?.message ?? error).split('\n')[0]}\n`);
  }
  writeRecord(record, { pid: process.pid, port, from: chosen.from, pane: process.env.TMUX_PANE ?? null, started: new Date().toISOString() });
  process.once('exit', () => dropOwnRecord(record));
  let ending = false;
  const end = () => {
    if (ending) return;
    ending = true;
    board.stop();
    board.events.close();
    server.closeAllConnections();
    server.close();
    const waiting = board.pools.saving();
    if (waiting) process.stderr.write(`[board] ${waiting} pool edit${waiting === 1 ? '' : 's'} not yet on the coordination branch -- pushed before the board ends\n`);
    const limit = new Promise((done) => setTimeout(done, FLUSH_LIMIT_MS));
    Promise.race([board.pools.flush(), limit])
      .catch((error) => process.stderr.write(`[board] the waiting pool edits: ${String(error?.message ?? error).split('\n')[0]}\n`))
      .finally(() => process.exit(0));
  };
  process.once('SIGINT', end);
  process.once('SIGTERM', end);
  process.once('SIGHUP', end);
  process.stdout.write(`http://${ADDRESS}:${port}/\n`);
  return { server, board };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrateFlowState(ROOT);
  await startBoard();
}
