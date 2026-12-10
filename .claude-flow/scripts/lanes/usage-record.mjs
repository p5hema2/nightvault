// managed by the flow -- an update replaces this file
/**
 * The shared record USAGE.json on the coordination branch. It holds one entry per host and account, with the host's
 * latest week point, the W per ticket and the week total the host holds, so every machine can see them; all W in
 * weighted tokens. Its form is the schema usage.schema.json, read and written by coordination.mjs (parseUsage,
 * formatUsage). This is a module that `worker.mjs` (the beat, `usage`) and `ticket-start.mjs` import. It has no
 * command line and no exit codes.
 *
 * An entry: host, account (16 hex), weekAt (the week window's end, epoch seconds), point ({ t: epoch seconds, u: whole
 * week points }, the latest probe reading of the window on this host), tickets ({ <ticket id>: W }, what this host's
 * sessions of that ticket spent in the window), total and totalAt (the week total of the account as this host holds
 * it, and when it was stated; 0 marks the default nobody stated). The statement with the highest time over all
 * entries of the account is the shared total (a tie: the larger W).
 *
 * usageEntries(main) → entries
 *   The entries of the checkout `main`. Empty when the coordination branch cannot be read; a file that does not match
 *   its schema gives one entry standing for it, which every reader skips and the next write leaves out.
 * ownLine({ host, accountId, records, total }) → entry | null
 *   Builds this host's entry from its usage store: the window of its newest probe reading, that reading as its week
 *   point, and the W each ticket's sessions spent since the window began. `total` ({ total, at }) is the week total
 *   the host holds. Null without a reading that names a window, without a total, or when the account id is not 16 hex.
 * usageDecision({ host, accountId, records, total }) → (files, now) → { files, message } | null
 *   The beat's write, through `writeCoordination`. The host rewrites its entry only when its whole week point, its
 *   window or its stated total changed. When it writes, an entry of an ended window goes, and so does an entry of the
 *   same account from a window older than the writer's. Another account's entry stays until its own host rewrites it
 *   or its window ends.
 * spentFrom(entries, { host, now }) → Map<ticket id, W>
 *   Adds up every other host's entry of a window that has not ended, whatever its account.
 * spentByTicket({ main, host, now }) → Map<ticket id, W>
 *   spentFrom over usageEntries(main).
 * parseUsage, formatUsage, sharedWeekTotal
 *   Re-exported from `coordination.mjs` and `usage.mjs`.
 */
import { USAGE_FILE, formatUsage, parseUsage, readCoordination } from './coordination.mjs';
import { isReading, sharedWeekTotal } from './usage.mjs';

export { formatUsage, parseUsage, sharedWeekTotal };

const WEEK_MS = 7 * 864e5;
const ACCOUNT = /^[0-9a-f]{16}$/;
const TICKET_ID = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

export function ownLine({ host, accountId, records, total = null }) {
  const last = records.filter((entry) => isReading(entry) && entry.weekAt).at(-1);
  if (!last || !ACCOUNT.test(accountId) || !(total?.total > 0)) return null;
  const start = last.weekAt * 1000 - WEEK_MS;
  const sessions = new Map();
  for (const entry of records) {
    if (typeof entry.w !== 'number' || typeof entry.s !== 'string') continue;
    const session = sessions.get(entry.s) ?? { before: 0, latest: 0, k: null };
    if (entry.t <= start) session.before = entry.w;
    session.latest = entry.w;
    if (entry.k) session.k = entry.k;
    sessions.set(entry.s, session);
  }
  const tickets = {};
  for (const { before, latest, k } of sessions.values()) {
    if (k && TICKET_ID.test(k)) tickets[k] = (tickets[k] ?? 0) + Math.max(0, latest - before);
  }
  return {
    host,
    account: accountId,
    weekAt: last.weekAt,
    point: { t: Math.floor(last.t / 1000), u: Math.round(last.week * 100) },
    tickets,
    total: Math.round(total.total),
    totalAt: total.at ?? 0,
  };
}

export function usageDecision({ host, accountId, records, total = null }) {
  return (files, now = Date.now()) => {
    const line = ownLine({ host, accountId, records, total });
    if (!line) return null;
    const entries = parseUsage(files[USAGE_FILE]);
    const own = entries.find((entry) => entry.host === host && entry.account === accountId);
    if (
      own &&
      own.weekAt === line.weekAt &&
      own.point.u === line.point.u &&
      own.total === line.total &&
      own.totalAt === line.totalAt
    ) {
      return null;
    }
    const next = entries.filter((entry) => {
      if (entry.host === host && entry.account === accountId) return false;
      if (entry.host === undefined) return false;
      if (entry.weekAt * 1000 <= now) return false;
      return entry.account !== accountId || entry.weekAt >= line.weekAt;
    });
    next.push(line);
    const text = formatUsage(next);
    if (text === files[USAGE_FILE]) return null;
    return { files: { [USAGE_FILE]: text }, message: `coordination: ${host} reports week point ${line.point.u}` };
  };
}

export function spentFrom(entries, { host, now = Date.now() }) {
  const spent = new Map();
  for (const entry of entries) {
    if (entry.host === undefined || entry.host === host || entry.weekAt * 1000 <= now) continue;
    for (const [id, w] of Object.entries(entry.tickets)) spent.set(id, (spent.get(id) ?? 0) + w);
  }
  return spent;
}

export function spentByTicket({ main, host, now = Date.now() }) {
  return spentFrom(usageEntries(main), { host, now });
}

export function usageEntries(main) {
  try {
    return parseUsage(readCoordination(main, { strict: false }).files[USAGE_FILE]);
  } catch {
    return [];
  }
}
