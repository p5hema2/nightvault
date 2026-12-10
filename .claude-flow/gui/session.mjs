// managed by the flow -- an update replaces this file
/**
 * The board's view of a ticket's Claude session: reads its transcript in chunks, its history of ended
 * transcripts and its Remote Control address, and passes a message to it through the worker. server.mjs
 * serves the two routes below from createSessions(); every refusal is a Refusal with status and reason.
 *
 * GET /api/session?id=<ID>[&from=<byte>|&before=<byte>][&log=<name>][&bind=<bind>]
 *   Changes nothing. A bad ID, an offset that is not 1 to 15 digits, or from with before is 400.
 *   No session runs: { id, running: false, inbox, history }.
 *     inbox: { lane, note } from inboxOf, or { refusal }, also while the board has not read the
 *       tickets, the claims and the host yet.
 *     history: the transcripts in <logs>/<ID>/logs/, newest first, each { name, started, ended,
 *       tokens, gone }; gone when its file no longer resolves.
 *   A session runs (the lane's session or landing): { id, running: true, lane, role, session,
 *     transcript, bind, others, remote, chunk }, with error and chunk null when the record names no
 *     .jsonl transcript or it cannot be read.
 *     bind: "<session>:<transcript>". Offsets count only with the same bind; with another bind an
 *       offset gives the tail with reset.
 *     others: how many more sessions run on the ticket.
 *     remote: the newest bridge_status address (https://claude.ai/code/session_...), scanned on
 *       from where the last scan ended.
 *   chunk: { size, start, end, entries } and more or reset.
 *     no offset: the last MiB, from its first whole line.
 *     from: what was appended, at most 4 MiB, up to the last whole line; more when there is more.
 *       Past the end it gives the tail with reset.
 *     before: the MiB before it, from a line start; past the end it counts from the end.
 *     A line is read whole up to 64 MiB; a longer one becomes one entry saying it was left out.
 *   entries: { at, t, kind, key, ... }. User text and queued commands, and assistant text, in full;
 *     a task notification as its summary; a tool call as its name and main argument (Bash its
 *     description, else its command; a file tool its path; Grep and Glob the pattern; a search the
 *     query; Skill the skill; WebFetch the url; else the first text argument), cut to 200 characters;
 *     an Agent or Task call as subagent_type and description. Meta and sidechain lines, thinking and
 *     tool results are left out.
 *   log=<name>: { id, log, chunk } of a listed transcript, whether a session runs or not; with before
 *     or as its tail. Not listed is 404; from with log is 400, since an ended transcript does not
 *     grow. A gone or unreadable one gives chunk null and error.
 *
 * POST /api/session/tell { id, text, inbox? }
 *   text a string of at most 4000 characters (400, 413). Answers 202 with a command on the key tell;
 *   one tell runs at a time, the next waits with busy-tell, and state().telling names the ticket told.
 *   The command runs, from an argument array, with no shell, for at most 60 s:
 *     node .claude-flow/scripts/lanes/worker.mjs ticket-tell [--inbox] <ID> <text>
 *   without FLOW_LANE and GIT_OPTIONAL_LOCKS, with GIT_TERMINAL_PROMPT=0. inbox: true writes to the
 *   ticket's inbox although a session runs.
 *   Exit 0 is done: { id, told: true, inbox, stdout, stderr }.
 *   Another exit refuses with 409: reason guard when stderr says a dialog is open or showed, else
 *   unavailable; error is the last line of stderr, else of stdout.
 *   No exit (ended at 60 s or killed) fails, with that line as error.
 *
 * Exports createSessions({ root, logs, lanes, tickets, claims, host, commands, onChange, work }), which gives read(query),
 * tell(body, meta) and state(); and, for the specs, readTranscript, entriesOf, createHistory, createRemoteReader and
 * the limits TAIL_BYTES, EARLIER_BYTES, FORWARD_BYTES and TELL_LIMIT.
 */
import { withoutFlowEnv } from '../scripts/lib/names.mjs';
import { execFile } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { tallyCall, tallyTotal } from '../scripts/lib/agent-transcripts.mjs';
import { Refusal } from './edit.mjs';
import { ID_PATTERN, LOGS_FOLDER, LOG_NAME, WORKER_SCRIPT, inboxNote, inboxOf } from './places.mjs';
import { ticketSessions } from './page/ticket-sessions.mjs';

export const TAIL_BYTES = 1024 * 1024;
export const EARLIER_BYTES = 1024 * 1024;
export const FORWARD_BYTES = 4 * 1024 * 1024;
const LINE_LIMIT = 64 * 1024 * 1024;
const SCAN_BYTES = 1024 * 1024;
const ARGUMENT_CHARS = 200;
export const TELL_LIMIT = 4000;
const TELL_TIMEOUT_MS = 60_000;
const GUARD = /a dialog (?:is open|showed)/;
const lastLine = (text) => String(text ?? '').trim().split('\n').filter(Boolean).pop() ?? '';
const REMOTE = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9_-]+$/;
const BRIDGE = Buffer.from('"bridge_status"');
const NEWLINE = 0x0a;
const USAGE = Buffer.from('"usage"');
const STAMPED = /"timestamp":"([^"]+)"/;
const AGENT_TOOLS = new Set(['Agent', 'Task']);
const ARGUMENT_OF = {
  Bash: ['description', 'command'],
  Read: ['file_path'],
  Edit: ['file_path'],
  Write: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Grep: ['pattern'],
  Glob: ['pattern'],
  Skill: ['skill'],
  WebFetch: ['url'],
  WebSearch: ['query'],
  ToolSearch: ['query'],
};

const oneLine = (text, limit = ARGUMENT_CHARS) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
};

function argumentOf(name, input) {
  if (!input || typeof input !== 'object') return '';
  for (const key of ARGUMENT_OF[name] ?? []) if (typeof input[key] === 'string' && input[key].trim()) return oneLine(input[key]);
  const first = Object.values(input).find((value) => typeof value === 'string' && value.trim());
  return first ? oneLine(first) : '';
}

const NOTIFICATION = /^\s*<task-notification>/;

function userEntry(text, base) {
  if (!text.trim()) return null;
  if (NOTIFICATION.test(text)) {
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(text)?.[1] ?? /<status>([\s\S]*?)<\/status>/.exec(text)?.[1] ?? '';
    return { ...base, kind: 'notice', text: oneLine(summary || 'a background task reported') };
  }
  return { ...base, kind: 'user', text };
}

export function entriesOf(event, at) {
  if (!event || typeof event !== 'object' || event.isSidechain || event.isMeta) return [];
  const base = { at, t: typeof event.timestamp === 'string' ? event.timestamp : null };
  const content = event.message?.content;
  const found = [];
  if (event.type === 'user') {
    if (typeof content === 'string') found.push(userEntry(content, base));
    else if (Array.isArray(content)) {
      for (const block of content) if (block?.type === 'text' && typeof block.text === 'string') found.push(userEntry(block.text, base));
    }
  } else if (event.type === 'attachment' && event.attachment?.type === 'queued_command') {
    if (typeof event.attachment.prompt === 'string') found.push(userEntry(event.attachment.prompt, base));
  } else if (event.type === 'assistant' && Array.isArray(content)) {
    for (const block of content) {
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        found.push({ ...base, kind: 'assistant', text: block.text });
      } else if (block?.type === 'tool_use' && AGENT_TOOLS.has(block.name)) {
        found.push({
          ...base,
          kind: 'agent',
          type: oneLine(block.input?.subagent_type || 'general-purpose', 80),
          text: oneLine(block.input?.description ?? ''),
        });
      } else if (block?.type === 'tool_use') {
        found.push({ ...base, kind: 'tool', name: oneLine(block.name, 80), text: argumentOf(block.name, block.input) });
      }
    }
  }
  return found.filter(Boolean).map((entry, i) => ({ ...entry, key: `${at}.${i}` }));
}

function readRange(fd, from, to) {
  const buffer = Buffer.alloc(Math.max(0, to - from));
  let got = 0;
  while (got < buffer.length) {
    const read = readSync(fd, buffer, got, buffer.length - got, from + got);
    if (!read) break;
    got += read;
  }
  return buffer.subarray(0, got);
}

function parseLines(buffer, offset) {
  const entries = [];
  let at = 0;
  while (at < buffer.length) {
    let end = buffer.indexOf(NEWLINE, at);
    if (end === -1) end = buffer.length;
    if (end > at) {
      let event = null;
      try {
        event = JSON.parse(buffer.subarray(at, end).toString('utf8'));
      } catch {}
      entries.push(...entriesOf(event, offset + at));
    }
    at = end + 1;
  }
  return entries;
}

const OVERSIZE = (at) => ({ at, t: null, kind: 'notice', text: `a line over ${LINE_LIMIT / 1024 / 1024} MiB, left out`, key: `${at}.0` });

function newlineAfter(fd, from, size) {
  for (let at = from; at < size; at += SCAN_BYTES) {
    const hit = readRange(fd, at, Math.min(size, at + SCAN_BYTES)).indexOf(NEWLINE);
    if (hit !== -1) return at + hit;
  }
  return -1;
}

function newlineBefore(fd, at) {
  for (let end = at; end > 0; end -= SCAN_BYTES) {
    const start = Math.max(0, end - SCAN_BYTES);
    const hit = readRange(fd, start, end).lastIndexOf(NEWLINE);
    if (hit !== -1) return start + hit;
  }
  return -1;
}

function forward(fd, from, size) {
  let to = Math.min(size, from + FORWARD_BYTES);
  for (;;) {
    const buffer = readRange(fd, from, to);
    const last = buffer.lastIndexOf(NEWLINE);
    if (last !== -1) {
      return { end: from + last + 1, more: to < size, entries: parseLines(buffer.subarray(0, last + 1), from) };
    }
    if (to >= size) return { end: from, more: false, entries: [] };
    if (to - from >= LINE_LIMIT) {
      const hit = newlineAfter(fd, to, size);
      return hit === -1 ? { end: from, more: false, entries: [] } : { end: hit + 1, more: hit + 1 < size, entries: [OVERSIZE(from)] };
    }
    to = Math.min(size, from + (to - from) * 2);
  }
}

function backward(fd, at, bytes) {
  let start = Math.max(0, at - bytes);
  for (;;) {
    const buffer = readRange(fd, start, at);
    if (start === 0) return { start, buffer };
    const first = buffer.indexOf(NEWLINE);
    if (first !== -1 && first + 1 < buffer.length) return { start: start + first + 1, buffer: buffer.subarray(first + 1) };
    if (at - start >= LINE_LIMIT) {
      const before = newlineBefore(fd, start);
      const from = before + 1;
      return { start: from, buffer: Buffer.alloc(0), oversize: from };
    }
    start = Math.max(0, at - (at - start) * 2);
  }
}

const backwardEntries = (earlier) => {
  if (earlier.oversize === undefined) return parseLines(earlier.buffer, earlier.start);
  return [OVERSIZE(earlier.oversize)];
};

export function readTranscript(path, { from = null, before = null, stale = false } = {}) {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    if (before !== null) {
      const at = Math.min(before, size);
      const earlier = backward(fd, at, EARLIER_BYTES);
      return { size, start: earlier.start, end: at, entries: backwardEntries(earlier) };
    }
    if (from !== null && from <= size) {
      const next = forward(fd, from, size);
      return { size, start: from, end: next.end, more: next.more, entries: next.entries };
    }
    const reset = from !== null || stale;
    const tail = backward(fd, size, TAIL_BYTES);
    if (tail.oversize !== undefined) {
      const next = forward(fd, tail.start, size);
      return { size, start: tail.start, end: next.end, more: next.more, entries: next.entries, reset };
    }
    const last = tail.buffer.lastIndexOf(NEWLINE);
    return {
      size,
      start: tail.start,
      end: tail.start + last + 1,
      entries: parseLines(tail.buffer.subarray(0, last + 1), tail.start),
      reset,
    };
  } finally {
    closeSync(fd);
  }
}

function remoteIn(buffer) {
  let url = null;
  let hit = buffer.indexOf(BRIDGE);
  while (hit !== -1) {
    const start = buffer.lastIndexOf(NEWLINE, hit) + 1;
    let end = buffer.indexOf(NEWLINE, hit);
    if (end === -1) end = buffer.length;
    try {
      const event = JSON.parse(buffer.subarray(start, end).toString('utf8'));
      if (event?.type === 'system' && event.subtype === 'bridge_status' && REMOTE.test(event.url ?? '')) url = event.url;
    } catch {}
    hit = buffer.indexOf(BRIDGE, end);
  }
  return url;
}

export function createRemoteReader() {
  const known = new Map();
  return (path) => {
    const seen = known.get(path) ?? { scanned: 0, url: null };
    let size;
    try {
      size = statSync(path).size;
    } catch {
      return seen.url;
    }
    if (size < seen.scanned) Object.assign(seen, { scanned: 0, url: null });
    if (size > seen.scanned) {
      const fd = openSync(path, 'r');
      try {
        while (seen.scanned < size) {
          const buffer = readRange(fd, seen.scanned, Math.min(size, seen.scanned + SCAN_BYTES));
          const last = buffer.lastIndexOf(NEWLINE);
          const whole = last === -1 ? (seen.scanned + buffer.length >= size ? 0 : buffer.length) : last + 1;
          if (!whole) break;
          seen.url = remoteIn(buffer.subarray(0, whole)) ?? seen.url;
          seen.scanned += whole;
        }
      } finally {
        closeSync(fd);
      }
    }
    known.set(path, seen);
    return seen.url;
  };
}

const offsetOf = (value, name) => {
  if (value === null || value === undefined || value === '') return null;
  if (!/^\d{1,15}$/.test(value)) throw new Refusal(400, { error: `${name} is no byte offset`, reason: 'invalid' });
  return Number(value);
};

const ticketIdOf = (id) => {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Refusal(400, { error: 'no ticket ID', reason: 'invalid' });
  return id;
};

async function readRangeAsync(handle, from, to) {
  const buffer = Buffer.alloc(Math.max(0, to - from));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
  let got = bytesRead;
  while (got && got < buffer.length) {
    const more = await handle.read(buffer, got, buffer.length - got, from + got);
    if (!more.bytesRead) break;
    got += more.bytesRead;
  }
  return buffer.subarray(0, got);
}

async function summaryOf(path) {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const calls = new Map();
    const stamps = { started: null, ended: null };
    let carry = Buffer.alloc(0);
    const line = (buffer) => {
      if (!buffer.length) return;
      const stamp = STAMPED.exec(buffer.toString('latin1', 0, Math.min(buffer.length, 4096)))?.[1] ?? null;
      let at = stamp;
      if (buffer.includes(USAGE)) {
        try {
          const event = JSON.parse(buffer.toString('utf8'));
          at = typeof event.timestamp === 'string' ? event.timestamp : at;
          if (event.type === 'assistant' && !event.isSidechain) tallyCall(calls, event.message);
        } catch {}
      } else if (!stamp) {
        at = STAMPED.exec(buffer.toString('utf8'))?.[1] ?? null;
      }
      if (at) stamps.started ??= at;
      if (at) stamps.ended = at;
    };
    for (let from = 0; from < size; from += SCAN_BYTES) {
      const buffer = Buffer.concat([carry, await readRangeAsync(handle, from, Math.min(size, from + SCAN_BYTES))]);
      const last = buffer.lastIndexOf(NEWLINE);
      if (last === -1) {
        carry = buffer.length > LINE_LIMIT ? Buffer.alloc(0) : buffer;
        continue;
      }
      for (let at = 0; at < last; ) {
        const end = buffer.indexOf(NEWLINE, at);
        line(buffer.subarray(at, end));
        at = end + 1;
      }
      carry = buffer.subarray(last + 1);
    }
    line(carry);
    return { ...stamps, tokens: tallyTotal(calls) };
  } finally {
    await handle.close();
  }
}

const stampOfName = (name) => name.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z');

export function createHistory(logs) {
  const cache = new Map();

  async function entryOf(dir, name) {
    const entry = { name, started: stampOfName(name), ended: null, tokens: null, gone: false };
    let real;
    try {
      real = await realpath(join(dir, name));
    } catch {
      return { ...entry, gone: true };
    }
    try {
      const { size, mtimeMs } = await stat(real);
      let kept = cache.get(real);
      if (kept?.size !== size || kept.mtimeMs !== mtimeMs) {
        const summary = summaryOf(real);
        kept = { size, mtimeMs, summary };
        cache.set(real, kept);
        summary.catch(() => {
          if (cache.get(real) === kept) cache.delete(real);
        });
      }
      const summary = await kept.summary;
      return { ...entry, started: summary.started ?? entry.started, ended: summary.ended, tokens: summary.tokens };
    } catch {
      return entry;
    }
  }

  return {
    folder: (id) => join(logs, id, LOGS_FOLDER),
    list(id) {
      const dir = join(logs, id, LOGS_FOLDER);
      let names = [];
      try {
        names = readdirSync(dir);
      } catch {}
      return Promise.all(
        names
          .filter((name) => LOG_NAME.test(name))
          .sort()
          .reverse()
          .map((name) => entryOf(dir, name)),
      );
    },
  };
}

function childEnv() {
  const { GIT_OPTIONAL_LOCKS: _locks, ...rest } = withoutFlowEnv(process.env, 'LANE');
  return { ...rest, GIT_TERMINAL_PROMPT: '0' };
}

function runWorker(root, args) {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [resolve(root, WORKER_SCRIPT), ...args],
      { cwd: root, env: childEnv(), timeout: TELL_TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) =>
        done({
          exit: error ? (typeof error.code === 'number' ? error.code : null) : 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') + (error?.killed ? `[board] ended after ${TELL_TIMEOUT_MS / 1000} s\n` : ''),
        }),
    );
  });
}

export function createSessions({ root, logs, lanes, tickets, claims, host, commands, onChange = () => {}, work = runWorker }) {
  const remoteOf = createRemoteReader();
  const history = createHistory(logs);
  let telling = null;

  const running = (id) => ticketSessions(lanes(), id);

  function inbox(id) {
    const machine = host();
    const ticket = tickets()?.[id];
    if (!machine || !tickets() || !claims()) {
      return { refusal: 'the board has not read the tickets and the claims yet' };
    }
    const claim = claims().find((one) => one.id === id) ?? null;
    const found = inboxOf({ id, status: ticket ? (ticket.status ?? '?') : null, claim, host: machine });
    return found.refusal ? found : { lane: found.lane, note: inboxNote(found.lane) };
  }

  function logChunk(id, name, { from, before }) {
    if (from !== null) throw new Refusal(400, { error: 'from does not go with log; an ended transcript does not grow', reason: 'invalid' });
    const dir = history.folder(id);
    let known = false;
    try {
      known = LOG_NAME.test(name) && readdirSync(dir).includes(name);
    } catch {}
    if (!known) throw new Refusal(404, { error: 'no such log', reason: 'unavailable' });
    try {
      return { id, log: name, chunk: readTranscript(realpathSync(join(dir, name)), { before }) };
    } catch (error) {
      if (error?.code === 'ENOENT') return { id, log: name, chunk: null, error: 'the transcript is gone' };
      return { id, log: name, chunk: null, error: `the transcript could not be read: ${error?.message ?? error}` };
    }
  }

  return {
    async read(query) {
      const id = ticketIdOf(query.get('id'));
      const from = offsetOf(query.get('from'), 'from');
      const before = offsetOf(query.get('before'), 'before');
      if (from !== null && before !== null) throw new Refusal(400, { error: 'from and before exclude each other', reason: 'invalid' });
      const log = query.get('log');
      if (log !== null) return { status: 200, body: logChunk(id, log, { from, before }) };
      const live = running(id);
      if (!live.length) return { status: 200, body: { id, running: false, inbox: inbox(id), history: await history.list(id) } };
      const [{ laneId, role, record }] = live;
      const { session, transcript } = record;
      const bind = `${session}:${transcript}`;
      const own = query.get('bind') === bind;
      const body = { id, running: true, lane: laneId, role, session, transcript, bind, others: live.length - 1, remote: null, chunk: null };
      if (typeof transcript !== 'string' || !transcript.endsWith('.jsonl')) {
        return { status: 200, body: { ...body, error: 'the session record names no transcript' } };
      }
      try {
        const offsets = own ? { from, before } : { stale: from !== null || before !== null };
        body.chunk = readTranscript(transcript, offsets);
        body.remote = remoteOf(transcript);
      } catch (error) {
        body.error = error?.code === 'ENOENT' ? 'the transcript is not written yet' : `the transcript could not be read: ${error?.message ?? error}`;
      }
      return { status: 200, body };
    },
    tell(body, meta) {
      const id = ticketIdOf(body.id);
      if (typeof body.text !== 'string') throw new Refusal(400, { error: 'the text is no string', reason: 'invalid' });
      if (body.text.length > TELL_LIMIT) throw new Refusal(413, { error: `the text is over ${TELL_LIMIT} characters`, reason: 'invalid' });
      const inboxOnly = body.inbox === true;
      const command = commands.give(
        {
          kind: 'tell',
          key: 'tell',
          target: { id },
          steps: ['telling'],
          run: async () => {
            telling = id;
            onChange();
            try {
              const result = await work(root, ['ticket-tell', ...(inboxOnly ? ['--inbox'] : []), id, body.text]);
              if (result.exit === 0) return { exit: 0, result: { id, told: true, inbox: inboxOnly, stdout: result.stdout, stderr: result.stderr } };
              const words = lastLine(result.stderr) || lastLine(result.stdout);
              if (result.exit === null) return { exit: null, error: words || 'the tell ended without an answer', result: { id, told: false, stdout: result.stdout, stderr: result.stderr } };
              throw new Refusal(409, {
                error: words || `the tell was refused (exit ${result.exit})`,
                reason: GUARD.test(result.stderr) ? 'guard' : 'unavailable',
                stdout: result.stdout,
                stderr: result.stderr,
              });
            } finally {
              telling = null;
              onChange();
            }
          },
        },
        meta,
      );
      return { status: 202, body: { command } };
    },
    state: () => ({ telling }),
  };
}
