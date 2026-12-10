// managed by the flow -- an update replaces this file
/**
 * The `## Agent Breakdown` section of a ticket: reads, merges and writes the table of agent runs that the commit hook
 * (`record-agent-tokens.mjs`) keeps there. A library with no command line; the hook uses it.
 *
 * The section is the last `## Agent Breakdown` heading outside a code fence, a blank line, NOTE, a blank line, then
 * EMPTY_STATE while there are no entries, or the table: HEADER, DIVIDER, one row per entry, the `**Total**` row.
 * Padding and dash runs in the header and divider do not count (squeezeTableLine). writeBreakdown puts the section at
 * the end of the ticket. NOTE names the hook by file name, so moving the script leaves it true.
 *
 * A row is one run on one model, effort, account and pricing (KEY_FIELDS), sorted by From, then by those fields.
 * - Run: the session ID for a main thread, the agent ID for a subagent or workflow agent.
 * - Agent: the agent type, `main` for a main thread.
 * - Description: what the run was spawned for, the ticket ID for a main thread.
 * - Workflow: the workflow the run ran in.
 * - Model, Effort: what the calls really ran on, from the transcript, not from the agent definition.
 * - Account: the usage account's id, 16 hex characters (`readAccount` in `lanes/usage.mjs`).
 * - Pricing: `speed`, `service-tier` or `inference-geo` as `key=value` pairs joined by `; `, when a call left the
 *   default, since they change the price.
 * - Calls, Input, Cache write 5m, Cache write 1h, Cache read, Output: API calls and tokens; the two cache writes are
 *   priced differently.
 * - Web search, Web fetch: server tool requests.
 * - API time: time waiting for the model. Active time: time the run was busy with its model and its own tools,
 *   waiting for a user or a subagent excluded.
 * - From (UTC), To (UTC): the first and last call, `YYYY-MM-DD HH:MM:SS`.
 *
 * The table is read back and added to at every commit, so its values stay exact: counts carry thousands separators,
 * times are `h:mm:ss.mmm`. A cell is one line; in a text cell a `|` or `\` is escaped with `\`. An empty Description,
 * Workflow, Account or Pricing is `—`; Run, Agent, Model and Effort are never empty. The `**Total**` row sums the
 * counts and times and spans the first From to the last To; it is for reading, and every parser skips it.
 *
 * readBreakdown(text)              the entries of the ticket's table; [] without a section or with EMPTY_STATE.
 * writeBreakdown(text, entries)    the ticket with its section written from the entries, sorted, at its end.
 * withoutBreakdown(text)           the ticket without its section, whitespace collapsed, to compare the rest.
 * entriesFromCalls(calls)          one entry per key from API calls (agent-transcripts.mjs fields plus `account`).
 * mergeEntries(existing, additions) entries summed per key: counts and times added, From and To widened, an empty
 *                                  Description or Workflow filled.
 * canonical(entries)               the sorted rows as text, to compare two tables.
 * parseRow(line), formatRow(entry) one row from and to text; splitRow(line) its cells, unescaped.
 * parseDuration(text), formatDuration(ms), stampOf(iso) a time cell and a From or To cell.
 *
 * readBreakdown, withoutBreakdown and writeBreakdown throw when the section is not in its fixed shape or does not end
 * in its `**Total**` row; parseRow throws on a cell that is not its column's form, and when From is after To.
 */
export const SECTION = 'Agent Breakdown';
export const NOTE = '_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._';
export const EMPTY_STATE = '_No agent runs recorded._';

export const COLUMNS = [
  { title: 'Run', key: 'run' },
  { title: 'Agent', key: 'agent' },
  { title: 'Description', key: 'description', text: true },
  { title: 'Workflow', key: 'workflow', text: true },
  { title: 'Model', key: 'model' },
  { title: 'Effort', key: 'effort' },
  { title: 'Account', key: 'account', text: true },
  { title: 'Pricing', key: 'pricing' },
  { title: 'Calls', key: 'calls', count: true },
  { title: 'Input', key: 'input', count: true },
  { title: 'Cache write 5m', key: 'cache-write-5m', count: true },
  { title: 'Cache write 1h', key: 'cache-write-1h', count: true },
  { title: 'Cache read', key: 'cache-read', count: true },
  { title: 'Output', key: 'output', count: true },
  { title: 'Web search', key: 'web-search', count: true },
  { title: 'Web fetch', key: 'web-fetch', count: true },
  { title: 'API time', key: 'api-ms', time: true },
  { title: 'Active time', key: 'active-ms', time: true },
  { title: 'From (UTC)', key: 'from', stamp: true },
  { title: 'To (UTC)', key: 'to', stamp: true },
];
const PRICING_KEYS = ['speed', 'service-tier', 'inference-geo'];
export const KEY_FIELDS = ['run', 'model', 'effort', 'account', ...PRICING_KEYS];
export const COUNT_FIELDS = COLUMNS.filter((c) => c.count || c.time).map((c) => c.key);
export const HEADER = `| ${COLUMNS.map((c) => c.title).join(' | ')} |`;
export const DIVIDER = `| ${COLUMNS.map((c) => (c.count || c.time ? '---:' : '---')).join(' | ')} |`;
const TOTAL = '**Total**';
const EMPTY = '—';
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const LINE_BREAKING = (code) => code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029;

export const entryKey = (e) => KEY_FIELDS.map((k) => e[k] ?? '').join('|');
export const stampOf = (iso) => String(iso).slice(0, 19).replace('T', ' ');

function oneLine(value) {
  return [...String(value ?? '')]
    .map((ch) => (LINE_BREAKING(ch.codePointAt(0)) ? ' ' : ch))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
    .toWellFormed();
}

const escapeCell = (text) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
const groupDigits = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const rest = total % 1000;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
}

function parseDuration(text) {
  const m = /^(\d+):([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(text);
  if (!m) throw new Error(`not a duration h:mm:ss.mmm: ${JSON.stringify(text)}`);
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]);
}

function parseCount(text) {
  if (!/^\d{1,3}(,\d{3})*$/.test(text)) throw new Error(`not a count: ${JSON.stringify(text)}`);
  return Number(text.replace(/,/g, ''));
}

function formatPricing(e) {
  const pairs = PRICING_KEYS.filter((k) => e[k]).map((k) => `${k}=${oneLine(e[k])}`);
  return pairs.length ? pairs.join('; ') : EMPTY;
}

function parsePricing(text, entry) {
  if (text === EMPTY) return;
  for (const pair of text.split(';').map((p) => p.trim())) {
    const m = /^([a-z-]+)=(.+)$/.exec(pair);
    if (!m || !PRICING_KEYS.includes(m[1])) throw new Error(`not a pricing pair: ${JSON.stringify(pair)}`);
    entry[m[1]] = m[2];
  }
}

function formatCell(column, entry) {
  if (column.key === 'pricing') return formatPricing(entry);
  const value = entry[column.key];
  if (column.count) return groupDigits(value ?? 0);
  if (column.time) return formatDuration(value ?? 0);
  const text = oneLine(value);
  return text ? escapeCell(text) : EMPTY;
}

export function formatRow(entry) {
  return `| ${COLUMNS.map((c) => formatCell(c, entry)).join(' | ')} |`;
}

export function splitRow(line) {
  if (!/^\|.*\|$/.test(line.trim())) throw new Error(`not a table row: ${JSON.stringify(line)}`);
  const inner = line.trim().slice(1, -1);
  const cells = [];
  let cell = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\\' && i + 1 < inner.length) {
      cell += inner[i + 1];
      i++;
      continue;
    }
    if (c === '|') {
      cells.push(cell.trim());
      cell = '';
      continue;
    }
    cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

export function parseRow(line) {
  const cells = splitRow(line);
  if (cells.length !== COLUMNS.length) throw new Error(`a row has ${cells.length} cells, not ${COLUMNS.length}`);
  const entry = {};
  COLUMNS.forEach((column, i) => {
    const text = cells[i];
    if (column.key === 'pricing') return parsePricing(text, entry);
    if (column.count) entry[column.key] = parseCount(text);
    else if (column.time) entry[column.key] = parseDuration(text);
    else if (column.stamp) {
      if (!STAMP.test(text)) throw new Error(`not a date-time: ${JSON.stringify(text)}`);
      entry[column.key] = text;
    } else if (text !== EMPTY) entry[column.key] = text;
    else if (!column.text) throw new Error(`"${column.title}" is empty`);
  });
  if (entry.description === undefined) entry.description = '';
  if (entry.from > entry.to) throw new Error(`From ${entry.from} is after To ${entry.to}`);
  return entry;
}

export function sortEntries(entries) {
  return [...entries].sort(
    (a, b) =>
      String(a.from).localeCompare(String(b.from)) ||
      KEY_FIELDS.reduce((r, k) => r || String(a[k] ?? '').localeCompare(String(b[k] ?? '')), 0),
  );
}

export function mergeEntries(existing, additions) {
  const byKey = new Map();
  for (const add of [...existing, ...additions]) {
    const key = entryKey(add);
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, { ...add });
      continue;
    }
    for (const f of COUNT_FIELDS) cur[f] = (cur[f] ?? 0) + (add[f] ?? 0);
    if (add.from < cur.from) cur.from = add.from;
    if (add.to > cur.to) cur.to = add.to;
    if (!cur.description && add.description) cur.description = add.description;
    if (!cur.workflow && add.workflow) cur.workflow = add.workflow;
  }
  return sortEntries([...byKey.values()]);
}

function totalRow(entries) {
  const sums = Object.fromEntries(COUNT_FIELDS.map((f) => [f, entries.reduce((a, e) => a + (e[f] ?? 0), 0)]));
  const from = entries.map((e) => e.from).sort()[0];
  const to = entries
    .map((e) => e.to)
    .sort()
    .at(-1);
  const cells = COLUMNS.map((c) => {
    if (c.key === 'run') return TOTAL;
    if (c.count) return groupDigits(sums[c.key]);
    if (c.time) return formatDuration(sums[c.key]);
    if (c.key === 'from') return from;
    if (c.key === 'to') return to;
    return '';
  });
  return `| ${cells.join(' | ')} |`;
}

function fencedLines(lines) {
  const fenced = new Array(lines.length).fill(false);
  let open = null;
  lines.forEach((line, i) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        open = { char: m[1][0], length: m[1].length };
        fenced[i] = true;
      }
      return;
    }
    fenced[i] = true;
    if (m && m[1][0] === open.char && m[1].length >= open.length && !m[2].trim()) open = null;
  });
  return fenced;
}

function locate(lines) {
  const fenced = fencedLines(lines);
  let start = -1;
  for (let i = lines.length - 1; i >= 0 && start === -1; i--) {
    if (!fenced[i] && lines[i] === `## ${SECTION}`) start = i;
  }
  if (start === -1) return null;
  const at = (i) => lines[i] ?? '';
  const noteShaped = !at(start + 1).trim() && at(start + 2) === NOTE && !at(start + 3).trim();
  if (!noteShaped) throw new Error(`the ${SECTION} is not in its fixed shape`);
  if (at(start + 4) === EMPTY_STATE) {
    let next = start + 5;
    while (next < lines.length && !lines[next].trim()) next++;
    if (at(next).trimStart().startsWith('|')) throw new Error(`the ${SECTION} is not in its fixed shape`);
    return { start, end: start + 5, rows: [] };
  }
  if (squeezeTableLine(at(start + 4)) !== HEADER || squeezeTableLine(at(start + 5)) !== DIVIDER) {
    throw new Error(`the ${SECTION} is not in its fixed shape`);
  }
  let end = start + 6;
  while (end < lines.length && lines[end].startsWith('|')) end++;
  const rows = lines.slice(start + 6, end);
  if (!rows.length || splitRow(rows.at(-1))[0] !== TOTAL) {
    throw new Error(`the ${SECTION} does not end in its ${TOTAL} row`);
  }
  return { start, end, rows: rows.slice(0, -1) };
}

const linesOf = (text) => String(text).replace(/\r\n/g, '\n').split('\n');

export function squeezeTableLine(line) {
  const text = String(line);
  if (!/^\s*\|.*\|\s*$/.test(text)) return line;
  const inner = text.trim().slice(1, -1);
  const cells = [];
  let cell = '';
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      cell += inner[i] + inner[i + 1];
      i++;
    } else if (inner[i] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += inner[i];
  }
  cells.push(cell.trim());
  const squeezed = cells.map((one) => (/^:?-{3,}:?$/.test(one) ? `${one.startsWith(':') ? ':' : ''}---${one.endsWith(':') ? ':' : ''}` : one));
  return `| ${squeezed.join(' | ')} |`;
}

export function readBreakdown(text) {
  const section = locate(linesOf(text));
  return section ? section.rows.map(parseRow) : [];
}

export function withoutBreakdown(text) {
  const lines = linesOf(text);
  const section = locate(lines);
  const rest = section ? [...lines.slice(0, section.start), ...lines.slice(section.end)] : lines;
  return rest.join('\n').replace(/\s+/g, ' ').trim();
}

export function writeBreakdown(text, entries) {
  const lines = linesOf(text);
  const section = locate(lines);
  const before = (section ? lines.slice(0, section.start) : lines).join('\n').replace(/\s+$/, '');
  const after = section ? lines.slice(section.end).join('\n').trim() : '';
  const kept = after ? `${before}\n\n${after}` : before;
  const sorted = sortEntries(entries);
  const body = sorted.length ? [HEADER, DIVIDER, ...sorted.map(formatRow), totalRow(sorted)].join('\n') : EMPTY_STATE;
  return `${kept}\n\n## ${SECTION}\n\n${NOTE}\n\n${body}\n`;
}

export function canonical(entries) {
  return sortEntries(entries).map(formatRow).join('\n');
}

export function entriesFromCalls(calls) {
  const entries = new Map();
  for (const c of calls) {
    const add = {
      run: c.run,
      agent: c.agent,
      description: oneLine(c.description ?? ''),
      ...(c.workflow ? { workflow: c.workflow } : {}),
      model: c.model,
      effort: c.effort,
      ...(c.account ? { account: c.account } : {}),
      ...c.extras,
      calls: 1,
      input: c.input,
      'cache-write-5m': c.cacheWrite5m,
      'cache-write-1h': c.cacheWrite1h,
      'cache-read': c.cacheRead,
      output: c.output,
      'web-search': c.webSearch,
      'web-fetch': c.webFetch,
      'api-ms': c.apiMs,
      'active-ms': c.activeMs,
      from: stampOf(c.at),
      to: stampOf(c.at),
    };
    const key = entryKey(add);
    entries.set(key, entries.has(key) ? mergeEntries([entries.get(key)], [add])[0] : add);
  }
  return sortEntries([...entries.values()]);
}
