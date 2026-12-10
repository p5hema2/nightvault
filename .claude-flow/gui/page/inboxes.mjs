// managed by the flow -- an update replaces this file
export const INBOX_GROUP = {
  key: 'inboxes',
  heading: 'Inboxes',
  explanation: 'The files a lane reads its standing instructions from. Sweep inboxes removes the ones no lane reads and the lines of landed tickets, keeping a copy; a line older than 7 days in a file a lane reads stays until the operator rewrites or clears it.',
};

export const STALE_WORDS = 'older than 7 days';

const rank = (row) => (row.unread && row.stale ? 0 : row.unread ? 1 : row.stale ? 2 : 3);

export function inboxRows(state) {
  if (!Array.isArray(state?.inboxes)) return null;
  return state.inboxes
    .map((one) => ({
      name: one.name,
      why: one.why,
      lines: one.lines ?? 0,
      oldest: one.oldest ?? null,
      newest: one.newest ?? null,
      dated: one.dated === true,
      text: one.text ?? '',
      stale: one.stale === true,
      unread: one.read === false && one.kind !== 'other',
    }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

const counted = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function inboxSummary(rows) {
  if (!rows?.length) return { tone: 'ok', words: 'no inbox' };
  const unread = rows.filter((row) => row.unread).length;
  const stale = rows.filter((row) => row.stale).length;
  const head = counted(rows.length, 'inbox', 'inboxes');
  const notes = [unread ? `${unread} no lane reads` : null, stale ? `${stale} ${STALE_WORDS}` : null].filter(Boolean);
  return { tone: notes.length ? 'attn' : 'idle', words: notes.length ? `${head} · ${notes.join(' · ')}` : head };
}

export function inboxDates(row) {
  if (!row.oldest) return 'undated';
  const span = row.oldest === row.newest ? row.oldest : `${row.oldest} to ${row.newest}`;
  return row.dated ? span : `${span} (file date)`;
}
