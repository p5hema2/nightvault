// managed by the flow -- an update replaces this file
/**
 * The board's event stream: Server-Sent Events that carry the board's state, its commands and their output, served by
 * server.mjs at `GET /api/events`. A part goes out only when its JSON changed, and nothing is built while no stream is open.
 *
 * createEvents({ state, run, heartbeatMs, historyKeep, log }) -> { open, changed, command, output, count, close }
 *   state        returns the board's state; its top-level keys are the parts. `tickets` is compared only when it is a new value.
 *   run          names this run of the board (default: the start time in base 36).
 *   heartbeatMs  the heartbeat's interval (default HEARTBEAT_MS, 15 s).
 *   historyKeep  how many changes a reconnect can resume from (default 512).
 *   log          takes a line when `state()` throws; that pass changes nothing.
 *
 * open(req, res, headers)   answers 200 with `headers`, `Content-Type: text/event-stream`, `Cache-Control: no-store` and
 *   `X-Accel-Buffering: no`, and no `Content-Length`. `HEAD` gets the headers only. After `close()` it answers 503.
 *   A stream starts with `retry: 3000` (RETRY_MS), then a `snapshot` event, the whole state. A `Last-Event-ID` of this run
 *   still among the last `historyKeep` changes gets one `state` event with every part changed since instead, or nothing
 *   when none changed. Any other id gets the snapshot.
 * changed()                 asks for a `state` event; the calls of one event-loop turn go out as one event. With no stream
 *   open it does nothing: the next open compares every part with what was sent last, and sends what changed to the
 *   streams already open.
 * command(record)           sends a command's record as a `command` event.
 * output(chunk)             sends a chunk `{id, stream, from, text}` of a verb's output as an `output` event.
 * count()                   the number of open streams.
 * close()                   ends every stream; `changed`, `command` and `output` then do nothing.
 * parseEventId(value, run)  the `<n>` of an id `<run>-<n>` of this run, else null.
 *
 * `snapshot` and `state` `{parts}` carry the id `<run>-<n>`, `<n>` rising with each change; `command` and `output` carry
 * none. While a stream is open, every `heartbeatMs` a comment and a named `ping` event go out, since an `EventSource`
 * never shows a comment. A client whose socket does not drain gets no growing buffer: it keeps the names of the parts and
 * the ids of the commands whose record or output it missed, and on drain gets one `state` event and the latest record of
 * each such command (of the last 200 kept). Missed output is dropped; `GET /api/action?id=<id>` holds it. A closed or
 * failed connection leaves the open streams.
 */
export const HEARTBEAT_MS = 15_000;
export const RETRY_MS = 3_000;
const HISTORY_KEEP = 512;
const SUMMARY_KEEP = 200;

const frame = ({ event, id, data }) =>
  `${event ? `event: ${event}\n` : ''}${id ? `id: ${id}\n` : ''}data: ${data}\n\n`;

export function parseEventId(value, run) {
  const match = /^([0-9a-z]+)-(\d+)$/.exec(String(value ?? ''));
  return match && match[1] === run ? Number(match[2]) : null;
}

export function createEvents({
  state,
  run = Date.now().toString(36),
  heartbeatMs = HEARTBEAT_MS,
  historyKeep = HISTORY_KEEP,
  log = () => {},
}) {
  const clients = new Set();
  const json = new Map();
  const summaries = new Map();
  const history = [];
  let n = 0;
  let ticketsRef;
  let pending = false;
  let closed = false;
  let beat = null;

  const idOf = () => `${run}-${n}`;
  const floor = () => (history.length ? history[0].n - 1 : n);

  function pass() {
    let now;
    try {
      now = state();
    } catch (error) {
      log(`the state could not be read for the stream: ${error?.message ?? error}`);
      return [];
    }
    const names = [];
    const seen = new Set();
    for (const [name, value] of Object.entries(now)) {
      seen.add(name);
      if (name === 'tickets' && json.has(name) && value === ticketsRef) continue;
      if (name === 'tickets') ticketsRef = value;
      const text = JSON.stringify(value);
      if (text === undefined) {
        if (json.delete(name)) names.push(name);
        continue;
      }
      if (json.get(name) !== text) {
        json.set(name, text);
        names.push(name);
      }
    }
    for (const name of [...json.keys()]) {
      if (!seen.has(name)) {
        json.delete(name);
        names.push(name);
      }
    }
    if (names.length) {
      n += 1;
      history.push({ n, names });
      while (history.length > historyKeep) history.shift();
    }
    return names;
  }

  const partsOf = (names) => `{"parts":{${names.filter((name) => json.has(name)).map((name) => `${JSON.stringify(name)}:${json.get(name)}`).join(',')}}}`;
  const snapshot = () => `{${[...json].map(([name, text]) => `${JSON.stringify(name)}:${text}`).join(',')}}`;
  const stateFrame = (names) => frame({ event: 'state', id: idOf(), data: partsOf(names) });

  function send(client, text, miss) {
    if (client.blocked) {
      miss?.(client);
      return;
    }
    if (client.res.write(text) === false) {
      client.blocked = true;
      client.res.once('drain', () => flush(client));
    }
  }

  function flush(client) {
    if (!clients.has(client)) return;
    client.blocked = false;
    const names = [...client.parts];
    const commands = [...client.commands];
    client.parts.clear();
    client.commands.clear();
    if (names.length) send(client, stateFrame(names), (one) => names.forEach((name) => one.parts.add(name)));
    for (const id of commands) {
      const summary = summaries.get(id);
      if (!summary) continue;
      send(client, frame({ event: 'command', data: JSON.stringify(summary) }), (one) => one.commands.add(id));
    }
  }

  function broadcast(names) {
    if (!names.length) return;
    const text = stateFrame(names);
    for (const client of clients) send(client, text, (one) => names.forEach((name) => one.parts.add(name)));
  }

  function changed() {
    if (closed || pending || !clients.size) return;
    pending = true;
    setImmediate(() => {
      pending = false;
      if (closed) return;
      broadcast(pass());
    });
  }

  function remember(summary) {
    if (!summary?.id) return;
    summaries.delete(summary.id);
    summaries.set(summary.id, summary);
    while (summaries.size > SUMMARY_KEEP) summaries.delete(summaries.keys().next().value);
  }

  function command(summary) {
    if (closed) return;
    remember(summary);
    const text = frame({ event: 'command', data: JSON.stringify(summary) });
    for (const client of clients) send(client, text, (one) => one.commands.add(summary.id));
  }

  function output(chunk) {
    if (closed || !clients.size) return;
    const text = frame({ event: 'output', data: JSON.stringify(chunk) });
    for (const client of clients) send(client, text, (one) => one.commands.add(chunk.id));
  }

  function startBeat() {
    if (beat || closed) return;
    beat = setInterval(() => {
      for (const client of clients) send(client, ': heartbeat\nevent: ping\ndata: {}\n\n');
    }, heartbeatMs);
    beat.unref?.();
  }

  function open(req, res, headers = {}) {
    if (closed) {
      res.writeHead(503, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('the board is ending\n');
    }
    res.writeHead(200, {
      ...headers,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    req.socket?.setTimeout?.(0);
    req.socket?.setNoDelay?.(true);
    req.socket?.setKeepAlive?.(true);
    const client = { res, blocked: false, parts: new Set(), commands: new Set() };
    if (req.method === 'HEAD') return res.end();
    const names = pass();
    broadcast(names);
    const last = parseEventId(req.headers['last-event-id'], run);
    res.write(`retry: ${RETRY_MS}\n\n`);
    if (last !== null && last <= n && last >= floor()) {
      const since = new Set(history.filter((entry) => entry.n > last).flatMap((entry) => entry.names));
      if (since.size) res.write(stateFrame([...since]));
    } else {
      res.write(frame({ event: 'snapshot', id: idOf(), data: snapshot() }));
    }
    clients.add(client);
    startBeat();
    const gone = () => {
      clients.delete(client);
      if (!clients.size && beat) {
        clearInterval(beat);
        beat = null;
      }
    };
    res.on('close', gone);
    res.on('error', gone);
  }

  return {
    open,
    changed,
    command,
    output,
    count: () => clients.size,
    close() {
      closed = true;
      if (beat) clearInterval(beat);
      beat = null;
      for (const client of clients) client.res.end();
      clients.clear();
    },
  };
}
