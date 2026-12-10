// managed by the flow -- an update replaces this file
/**
 * The board page's stream rules, pure. Given the stream's state and the clock, `decide()` says how often the page reads
 * `/api/state`, what the freshness pill shows, and whether to open, retry or take the stream. `stream.js` applies the
 * rules and `board.js` draws the pill.
 *
 * decide({ role, stream, hidden, hasSnapshot, everOpen, now, lastSignalAt, lastTryAt, closedAt, lastLeaderAt })
 *   → { pollEveryMs, pill, openStream, retryStream, takeLead }
 *   role         'leader' holds the EventSource; a 'follower' hears the leader's relay.
 *   stream       'none', 'connecting', 'open' or 'closed'.
 *   pollEveryMs  The read's period, or null while the read pauses:
 *                - a hidden page reads every 30 s (HIDDEN_READ_EVERY_MS); it opens, retries and leads nothing.
 *                - a leader pauses while its stream is open, a snapshot is held and an event or ping came within
 *                  20 s (ALIVE_WITHIN_MS); otherwise it reads every 5 s (READ_EVERY_MS).
 *                - a follower pauses while the leader's stream is open; otherwise it reads every 5 s.
 *   pill         'live' while the stream is open, 'reconnecting' while it connects after it was open once, else null;
 *                null for a follower that hears no leader.
 *   openStream   true for a leader whose stream is 'none'.
 *   retryStream  true for a leader's closed stream 60 s (RETRY_CLOSED_MS) after its close or its last try.
 *   takeLead     true for a follower that heard no leader for 30 s (LEADER_SILENT_MS); it reads every 5 s meanwhile.
 *
 * pillKind({ failed, hasState, pill })          'reconnecting'; else 'no-connection' when the read failed; else
 *                                               'reading' before the first state; else 'state'.
 * failureBannerShown({ failed, hasState, pill }) true when pillKind() is 'no-connection'.
 * retryDue({ stream, lastTryAt, closedAt, now }) decide()'s retryStream; true at once when neither time is set.
 * modeOf(stream, everOpen)                       'live', 'closed', 'reconnecting' or null: the mode stream.js announces.
 * streamOf(readyState)                           An EventSource readyState as a stream: 1 'open', 2 'closed', else
 *                                               'connecting'.
 * mergeParts(state, parts)                       A `state` event's parts merged shallowly into the page's state; parts
 *                                               that are not an object, or are an array, leave the state as it is.
 * parseEvent(name, data)                         The event's JSON, or null when it does not parse to an object; a `state`
 *                                               event also needs an object `parts`.
 *
 * EVENT_NAMES lists the events stream.js listens to. LEADER_ALIVE_EVERY_MS (5 s) is how often the leader tells the other
 * tabs it is alive.
 */
export const READ_EVERY_MS = 5000;
export const HIDDEN_READ_EVERY_MS = 30_000;
export const ALIVE_WITHIN_MS = 20_000;
export const RETRY_CLOSED_MS = 60_000;
export const LEADER_SILENT_MS = 30_000;
export const LEADER_ALIVE_EVERY_MS = 5000;

export const EVENT_NAMES = ['snapshot', 'state', 'command', 'output', 'ping'];

export function decide({ role, stream, hidden, hasSnapshot, everOpen, now, lastSignalAt, lastTryAt, closedAt, lastLeaderAt }) {
  if (hidden) return { pollEveryMs: HIDDEN_READ_EVERY_MS, pill: null, openStream: false, retryStream: false, takeLead: false };
  if (role === 'follower') {
    const heard = lastLeaderAt !== null && lastLeaderAt !== undefined && now - lastLeaderAt < LEADER_SILENT_MS;
    if (!heard) return { pollEveryMs: READ_EVERY_MS, pill: null, openStream: false, retryStream: false, takeLead: true };
    return { pollEveryMs: stream === 'open' ? null : READ_EVERY_MS, pill: pillOf(stream, everOpen), openStream: false, retryStream: false, takeLead: false };
  }
  const fresh = lastSignalAt !== null && lastSignalAt !== undefined && now - lastSignalAt < ALIVE_WITHIN_MS;
  const retryStream = retryDue({ stream, lastTryAt, closedAt, now });
  const quiet = stream === 'open' && fresh && hasSnapshot;
  return {
    pollEveryMs: quiet ? null : READ_EVERY_MS,
    pill: pillOf(stream, everOpen),
    openStream: stream === 'none',
    retryStream,
    takeLead: false,
  };
}

function pillOf(stream, everOpen) {
  if (stream === 'open') return 'live';
  if (stream === 'connecting' && everOpen) return 'reconnecting';
  return null;
}

export function pillKind({ failed, hasState, pill }) {
  if (pill === 'reconnecting') return 'reconnecting';
  if (failed) return 'no-connection';
  if (!hasState) return 'reading';
  return 'state';
}

export const failureBannerShown = (input) => pillKind(input) === 'no-connection';

export function retryDue({ stream, lastTryAt, closedAt, now }) {
  if (stream !== 'closed') return false;
  const since = Math.max(lastTryAt ?? 0, closedAt ?? 0);
  return since === 0 || now - since >= RETRY_CLOSED_MS;
}

export function modeOf(stream, everOpen) {
  if (stream === 'open') return 'live';
  if (stream === 'closed') return 'closed';
  return stream === 'connecting' && everOpen ? 'reconnecting' : null;
}

export const streamOf = (readyState) => (readyState === 1 ? 'open' : readyState === 2 ? 'closed' : 'connecting');

export function mergeParts(state, parts) {
  if (!parts || typeof parts !== 'object' || Array.isArray(parts)) return state;
  return { ...(state ?? {}), ...parts };
}

export function parseEvent(name, data) {
  let json;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  if (name === 'state') return json.parts && typeof json.parts === 'object' ? json : null;
  return json;
}
