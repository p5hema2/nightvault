// managed by the flow -- an update replaces this file
import { PAGE_ID } from './shared.js';
import { EVENT_NAMES, LEADER_ALIVE_EVERY_MS, LEADER_SILENT_MS, decide, modeOf, parseEvent, streamOf } from './stream.mjs';

const EVENTS_PATH = '/api/events';
const CHANNEL = 'board-stream';
const LOCK = 'board-stream-leader';
const GRACE_MS = 1500;

const tell = (type, detail) => document.dispatchEvent(new CustomEvent(type, { detail }));

export function startStream({ apply, hasState, current }) {
  const hasLocks = typeof navigator !== 'undefined' && !!navigator.locks?.request;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  let role = 'follower';
  let es = null;
  let stream = 'none';
  let everOpen = false;
  let lastSignalAt = null;
  let lastTryAt = null;
  let closedAt = null;
  let lastLeaderAt = hasLocks ? Date.now() : Date.now() - LEADER_SILENT_MS + GRACE_MS;
  let told = null;
  let releaseLock = null;
  let lockAbort = null;

  const post = (message) => {
    try {
      channel?.postMessage({ ...message, page: PAGE_ID });
    } catch {}
  };

  function handle(name, data) {
    if (name === 'ping') return;
    const json = parseEvent(name, data);
    if (!json) return;
    if (name === 'snapshot') apply('snapshot', json);
    else if (name === 'state') {
      if (hasState()) apply('state', json.parts);
      else if (role === 'follower') post({ type: 'hello' });
    } else if (name === 'command') tell('board:command', json);
    else if (name === 'output') tell('board:output', json);
  }

  function closeStream() {
    if (es) {
      es.close();
      es = null;
    }
    stream = 'none';
    everOpen = false;
    lastSignalAt = null;
    closedAt = null;
  }

  function observe() {
    if (!es) return;
    const next = streamOf(es.readyState);
    if (next === 'closed' && stream !== 'closed') closedAt = Date.now();
    if (next !== 'closed') closedAt = null;
    stream = next;
  }

  function openStream() {
    if (es && es.readyState !== 2) {
      stream = streamOf(es.readyState);
      return;
    }
    closeStream();
    lastTryAt = Date.now();
    try {
      es = new EventSource(EVENTS_PATH);
    } catch {
      stream = 'closed';
      closedAt = Date.now();
      return;
    }
    stream = 'connecting';
    es.addEventListener('open', () => {
      stream = 'open';
      everOpen = true;
      lastSignalAt = Date.now();
      sync();
    });
    es.addEventListener('error', () => {
      observe();
      sync();
    });
    for (const name of EVENT_NAMES) {
      es.addEventListener(name, (event) => {
        lastSignalAt = Date.now();
        observe();
        if (name !== 'ping') post({ type: 'event', name, data: event.data });
        handle(name, event.data);
        sync();
      });
    }
  }

  function lead() {
    if (role === 'leader' || document.hidden) return;
    role = 'leader';
    openStream();
    post({ type: 'alive', stream, everOpen });
  }

  function stepDown() {
    if (role === 'follower') return;
    role = 'follower';
    closeStream();
    releaseLock?.();
    releaseLock = null;
    lastLeaderAt = Date.now();
  }

  function wantLock() {
    if (!hasLocks || lockAbort || releaseLock) return;
    lockAbort = new AbortController();
    navigator.locks
      .request(LOCK, { signal: lockAbort.signal }, () => {
        lockAbort = null;
        if (document.hidden) return undefined;
        return new Promise((resolve) => {
          releaseLock = resolve;
          lead();
        });
      })
      .catch(() => {})
      .finally(() => {
        lockAbort = null;
        releaseLock = null;
        if (role === 'leader') stepDown();
      });
  }

  function dropLock() {
    lockAbort?.abort();
    lockAbort = null;
    stepDown();
  }

  function modeNow() {
    return modeOf(stream, everOpen);
  }

  function sync() {
    const mode = modeNow();
    if (mode !== told && mode !== null) {
      told = mode;
      tell('board:stream', { mode });
      if (role === 'leader') post({ type: 'alive', stream, everOpen });
    }
  }

  function decision() {
    return decide({ role, stream, hidden: document.hidden, hasSnapshot: hasState(), everOpen, now: Date.now(), lastSignalAt, lastTryAt, closedAt, lastLeaderAt });
  }

  channel?.addEventListener('message', ({ data: message }) => {
    if (!message || message.page === PAGE_ID) return;
    if (message.type === 'hello') {
      if (role === 'leader' && current()) post({ type: 'event', name: 'snapshot', data: JSON.stringify(current()) });
      return;
    }
    if (message.type === 'alive' || message.type === 'event') {
      if (role === 'leader') {
        if (message.type === 'alive' && message.page < PAGE_ID) stepDown();
        return;
      }
      lastLeaderAt = Date.now();
      if (message.type === 'alive') {
        stream = message.stream;
        everOpen = !!message.everOpen;
      } else handle(message.name, message.data);
      sync();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      dropLock();
      closeStream();
      return;
    }
    lastLeaderAt = hasLocks ? Date.now() : Date.now() - LEADER_SILENT_MS + GRACE_MS;
    post({ type: 'hello' });
    wantLock();
  });

  let lastAliveAt = 0;
  setInterval(() => {
    if (document.hidden) return;
    const now = Date.now();
    if (role === 'leader') {
      observe();
      if (decision().retryStream) openStream();
      if (now - lastAliveAt >= LEADER_ALIVE_EVERY_MS) {
        lastAliveAt = now;
        post({ type: 'alive', stream, everOpen });
      }
      sync();
    } else if (!hasLocks && decision().takeLead) lead();
  }, 1000);

  post({ type: 'hello' });
  wantLock();

  return {
    decision,
    relayState(state) {
      if (role === 'leader') post({ type: 'event', name: 'snapshot', data: JSON.stringify(state) });
    },
  };
}
