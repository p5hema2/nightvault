// managed by the flow -- an update replaces this file
/**
 * Usage and the claim check. Weighs each session's spend from its Claude transcripts, books it to the account that
 * made it, and checks a claim against that account's week. The lane scripts import it; it has no command line and no
 * exit codes.
 *
 * Under `<runtime>/usage/` of the main checkout: `accounts.jsonl`, the account timeline; `<id>/<day>.jsonl`, an
 * account's store of readings and token records `{t, s, w, k}`, kept 15 days; `<id>.json`, its plan kind and stated
 * week total. `<id>` is a hash; the account's identity behind it is never stored. Each is read and written only
 * through its schema (lib/typed.mjs): usage-accounts-line, usage-day-line (one line each) and usage-account; a line
 * that does not match is said on stderr and left out, an account file that does not match reads as empty.
 *
 * Spend
 * - findTranscript(dir, session): `projects/<worktree path>/<session id>.jsonl` in the Claude configuration directory,
 *   where every character of the path but letters and digits becomes `-`; else the first project that holds the file.
 * - transcriptMeter(transcript).byAccount(timeline, fallback): the session's weighted tokens per account, its
 *   subagents' and workflows' transcripts under `<session id>/` included; every API call counts once, by its
 *   message id.
 * - meterTick({state, meter, account, session, ticket, weighed}): the lane's minute reading. Notes the account,
 *   then records into each account's store only that account's part, so a resumed session never books earlier
 *   tokens to the other account.
 * - spentLocally({state}): a ticket's spent, added over every account store on this machine, each counted from the
 *   start of its own newest week window; a session in two stores counts in both.
 *
 * Accounts
 * - noteAccount(state, account): appends `{t, id}` to the timeline when the logged-in account differs from its last
 *   line. The SessionStart hook account-mark.mjs, the lane's minute reading, the beat, the probe and the commit hook
 *   call it before they read the timeline. A transcript names no account and a switch needs every Claude window
 *   closed, so the first session start after a switch marks the boundary.
 * - accountAt(timeline, t, fallback): the account the timeline holds at `t`; the first line's account also holds
 *   every call before that line. Only an empty timeline gives `fallback`, the reader's own account.
 *
 * The claim check
 * - weekTotal(store, account, entries): what the week holds in W, a fixed, rough value, never measured: the account's
 *   newest statement, in its `<id>.json` (setWeekTotal) or in any host's USAGE.json entry, else its subscription's
 *   (SUBSCRIPTIONS).
 * - fiveUnknownWhy(reading): why a reading gives no five-hour figure: no reading, a rate-limit event that names no
 *   five-hour window or names it without its usage, or a window that reset after the reading; that figure then reads
 *   `unknown (<reason>)`.
 * - claimCheck({reading, total, reserve, weekLine, claims, own, pool, force}): the week's line is `weekLine`
 *   (week_stop, read by weekLineOf), else 100 − reserve; the five hours' line is 100 − reserve. consumed = week
 *   utilization × total; cut = total × the week's line / 100; remainder = cut − Σ max(0, estimate − spent) − consumed.
 *   A reading at or above a line refuses the claim (`stop`; `weekStop` and `fiveStop` name each line reached) unless
 *   `force`, Start alone's claim. `warning` is set when the claim's own estimate exceeds the remainder; for a pool
 *   lane's claim (`pool`) that refuses it too (`fit`), unless `force`; Start alone's claim goes ahead with the warning.
 * - describeWarning(id, check) and describeFit(check): the warning line and the refusal line, each naming the
 *   four numbers, `estimate <E> > total <T> × <line> % = <cut> - open <O> - consumed <C> = <R> (W, weighted tokens)`.
 * - accountSummaries({state, entries, loggedIn, claimsOf, lineOf}): every account this machine knows (its usage
 *   folder, the timeline, the USAGE.json entries, the logged-in one), each with its plan, week total and source, consumed and
 *   the age of its newest reading of a running window, open and the remainder its claim check takes, cut at the week's
 *   line `lineOf` gives (default: 100 − its subscription's reserve). An account whose plan is unknown with no shared
 *   total, with no reading of a running window, or whose state cannot be read is `{ id, unknown: <reason> }`.
 * - probe(model = PROBE_MODEL, {env}): reads both windows with a one-word `claude -p` call; every caller probes on
 *   Haiku.
 */
import { spawnSync } from 'node:child_process';
import { baseRef } from '../lib/base-branch.mjs';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { listRuns, readRun, transcriptsDir } from '../lib/agent-transcripts.mjs';
import { readBreakdown } from '../lib/agent-breakdown.mjs';
import { readFrontmatter, ticketPathOf } from '../lib/read-tickets.mjs';
import { DEFAULT_MODE, modeOf } from '../lib/board-vocabulary.mjs';
import { readFlowSession } from '../lib/flow-config.mjs';
import { readWeekStop, tierType } from './limits.mjs';
import { weighTokens } from '../lib/model-catalog.mjs';
import { appendTyped, readTypedLines, readTypedOr, writeTyped } from '../lib/typed.mjs';

export { UNIT_NOTE, approximateModels, catalogNotes, catalog as weightCatalog, unknownModels } from '../lib/model-catalog.mjs';

export const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
export const MERGE_CALLS = 24;
export const UNIT = 'W';
export const WEEK_POINTS = 100;
export const SUBSCRIPTIONS = {
  max20x: { label: 'Max 20x', total: 640e6, reserve: 4 },
  quarter: { label: 'Team / Max 5x', total: 404e6, reserve: 10 },
  pro: { label: 'Pro', total: 81e6, reserve: 10 },
};
export const defaultWeekLine = (kind) => WEEK_POINTS - (SUBSCRIPTIONS[kind] ?? SUBSCRIPTIONS.quarter).reserve;
export const weekLineOf = (root, account) => readWeekStop(root, account, defaultWeekLine(account?.kind));
export const weekCut = (total, line) => (total * line) / WEEK_POINTS;
// Another account's tier is not stored, only its kind; a kind of one account type names that type's tier, so its
// week_stop holds (weekLineOf). `quarter` is Team or Max 5x and keeps the default line.
const TIER_OF_KIND = Object.freeze({ max20x: 'default_claude_max_20x', pro: 'pro' });
export const accountOfKind = (kind) => ({ kind, tier: TIER_OF_KIND[kind] ?? '' });
export const PROBE_MODEL = 'haiku';
const KEEP_DAYS = 15;
const FRESH_MS = 10 * 60e3;

const sum = (values) => values.reduce((total, value) => total + value, 0);
export const percent = (points) => `${Number(points.toFixed(2))} %`;

export function weigh(tokens, model, { fast, aggregate } = {}) {
  return weighTokens(tokens, model, { fast, aggregate });
}

export function findTranscript(dir, session, env = process.env) {
  const expected = join(transcriptsDir(dir, env), `${session}.jsonl`);
  if (existsSync(expected)) return expected;
  const projects = join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
  const found = existsSync(projects)
    ? readdirSync(projects)
        .map((name) => join(projects, name, `${session}.jsonl`))
        .find((path) => existsSync(path))
    : null;
  return found ?? expected;
}

export function transcriptMeter(transcript) {
  const seen = new Map();
  const callsOf = (run) => {
    let stat;
    try {
      stat = statSync(run.path);
    } catch {
      return [];
    }
    const cached = seen.get(run.path);
    if (cached?.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.calls;
    let calls;
    try {
      calls = readRun(run).calls.map((call) => ({ t: Date.parse(call.at), w: weigh(call, call.model) }));
    } catch {
      return cached?.calls ?? [];
    }
    seen.set(run.path, { size: stat.size, mtimeMs: stat.mtimeMs, calls });
    return calls;
  };
  return {
    byAccount(timeline, fallback) {
      const booked = new Map();
      for (const run of sessionRuns(transcript)) {
        for (const { t, w } of callsOf(run)) {
          const id = accountAt(timeline, t, fallback);
          if (id) booked.set(id, (booked.get(id) ?? 0) + w);
        }
      }
      return booked;
    },
  };
}

export function meterTick({ state, meter, account, session, ticket, weighed, now = Date.now() }) {
  let parts;
  try {
    noteAccount(state, account, now);
    parts = meter.byAccount(readTimeline(state), account?.id);
  } catch {
    return;
  }
  for (const [id, w] of parts) {
    if (weighed.get(id) === w) continue;
    try {
      record(usageStore(state, { id }), { t: now, s: session, w, k: ticket });
      weighed.set(id, w);
    } catch {
      continue;
    }
  }
}

export function spentLocally({ state, now = Date.now() }) {
  const stores = accountIds(state).map((id) => {
    const records = readRecords(usageStore(state, { id }), now);
    return { records, since: weekSince(latestReading(records)) };
  });
  return (ticket) => sum(stores.map(({ records, since }) => claimSpent(records, ticket, since)));
}

export function runningReading(records, now = Date.now()) {
  const latest = latestReading(records);
  if (!latest?.weekAt || latest.weekAt * 1000 <= now) return null;
  return latest.fiveAt && latest.fiveAt * 1000 <= now ? { ...latest, five: null } : latest;
}

export const timelinePath = (state) => join(state, 'usage', 'accounts.jsonl');

export const readTimeline = (state) => readTypedLines(timelinePath(state), 'usage-accounts-line').sort((a, b) => a.t - b.t);

export function accountAt(timeline, t, fallback) {
  if (!timeline.length) return fallback;
  let found = timeline[0];
  for (const entry of timeline) {
    if (entry.t > t) break;
    found = entry;
  }
  return found.id;
}

export function noteAccount(state, account, now = Date.now()) {
  try {
    if (!account?.id) return;
    if (readTimeline(state).at(-1)?.id !== account.id) {
      mkdirSync(dirname(timelinePath(state)), { recursive: true });
      appendTyped(timelinePath(state), 'usage-accounts-line', { t: now, id: account.id });
    }
    const store = usageStore(state, account);
    const kept = readKept(store);
    if (account.kind && kept.kind !== account.kind) writeKept(store, { ...kept, kind: account.kind });
  } catch {
    return;
  }
}

export function sessionRuns(transcript) {
  const session = basename(transcript, '.jsonl');
  return listRuns(dirname(transcript)).filter(
    (run) => run.rel === `${session}.jsonl` || run.rel.startsWith(`${session}/`),
  );
}

export const resetOf = (seconds) => (Number.isFinite(seconds) && seconds > 0 ? seconds : null);

export function limitOf(event) {
  const info = event?.rate_limit_info;
  if (event?.type === 'rate_limit_event' && info?.status === 'rejected') {
    return { resetsAt: resetOf(info.resetsAt), type: info.rateLimitType ?? null };
  }
  if (event?.type === 'result' && event.is_error && event.api_error_status === 429) {
    return { resetsAt: null, type: null };
  }
  return null;
}

export function limitOfReading(reading) {
  if (reading?.status !== 'rejected') return null;
  if (reading.five >= 1) return { resetsAt: resetOf(reading.fiveAt), type: 'five_hour' };
  if (reading.week >= 1) return { resetsAt: resetOf(reading.weekAt), type: 'seven_day' };
  return { resetsAt: null, type: null };
}

export function fiveUnknownWhy(reading, now = Date.now()) {
  if (typeof reading?.five === 'number') return null;
  if (!reading) return 'no reading';
  if (reading.fiveAt && reading.fiveAt * 1000 <= now) return `its window reset at ${clock(reading.fiveAt)}, after the last reading`;
  if (reading.fiveAt) return "Claude Code's rate-limit event names the five-hour window without its usage";
  return "Claude Code's rate-limit event names no five-hour window";
}

export function fiveText(reading, now = Date.now()) {
  const why = fiveUnknownWhy(reading, now);
  return why ? `unknown (${why})` : percent(reading.five * 100);
}

export function fiveHours(reading, now = Date.now()) {
  return typeof reading?.five === 'number' ? `${percent(reading.five * 100)} used, resets ${stamp(reading.fiveAt, now)}` : fiveText(reading, now);
}

export function readingReport(reading, now = Date.now()) {
  return {
    t: reading.t,
    week: reading.week,
    weekAt: reading.weekAt ?? null,
    five: typeof reading.five === 'number' ? reading.five : null,
    fiveAt: reading.fiveAt ?? null,
    fiveUnknown: fiveUnknownWhy(reading, now),
  };
}

export function readingOf(info, at = Date.now()) {
  const week = info?.unifiedWindows?.seven_day;
  const five = info?.unifiedWindows?.five_hour;
  if (typeof week?.utilization !== 'number') return null;
  return {
    t: at,
    week: week.utilization,
    weekAt: week.resetsAt ?? null,
    five: typeof five?.utilization === 'number' ? five.utilization : null,
    fiveAt: five?.resetsAt ?? null,
    status: info.status ?? null,
  };
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function readAccount(env = process.env) {
  const path = join(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  if (!existsSync(path)) return null;
  let account;
  for (let tries = 1; account === undefined; tries++) {
    try {
      account = JSON.parse(readFileSync(path, 'utf8')).oauthAccount ?? null;
    } catch {
      if (tries >= 5) return { unreadable: true };
      pause(300);
    }
  }
  if (!account?.accountUuid) return null;
  const id = createHash('sha256')
    .update(`${account.accountUuid}/${account.organizationUuid ?? ''}`)
    .digest('hex')
    .slice(0, 16);
  const tiers = [account.organizationRateLimitTier, account.userRateLimitTier]
    .map((one) => String(one ?? ''))
    .filter(Boolean);
  const tier = tiers.find((one) => tierType(one)) ?? tiers[0] ?? '';
  const kind = /max_20x/.test(tier) ? 'max20x' : /max_5x/.test(tier) ? 'quarter' : /pro/.test(tier) ? 'pro' : 'quarter';
  return { id, tier, kind };
}

export function usageStore(state, account) {
  return { dir: join(state, 'usage', account.id), kept: join(state, 'usage', `${account.id}.json`) };
}

const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

export function record(store, entry) {
  mkdirSync(store.dir, { recursive: true });
  appendTyped(join(store.dir, `${dayOf(entry.t)}.jsonl`), 'usage-day-line', entry);
}

const dayFiles = (store) => (existsSync(store.dir) ? readdirSync(store.dir).filter((name) => DAY_FILE.test(name)) : []);

export function readRecords(store, now = Date.now()) {
  const since = now - KEEP_DAYS * 864e5;
  const records = [];
  for (const name of dayFiles(store).filter((file) => file.slice(0, 10) >= dayOf(since))) {
    for (const entry of readTypedLines(join(store.dir, name), 'usage-day-line')) if (entry.t >= since) records.push(entry);
  }
  return records.sort((a, b) => a.t - b.t);
}

export function pruneRecords(store, now = Date.now()) {
  const oldest = dayOf(now - KEEP_DAYS * 864e5);
  for (const name of dayFiles(store)) if (name.slice(0, 10) < oldest) rmSync(join(store.dir, name), { force: true });
}

export const isReading = (entry) => typeof entry?.week === 'number';

export function latestReading(records) {
  return records.filter(isReading).at(-1) ?? null;
}

const resetPassed = (reading, now) =>
  (reading.weekAt && now >= reading.weekAt * 1000) || (reading.fiveAt && now >= reading.fiveAt * 1000);

export function freshReading(records, now = Date.now()) {
  const latest = latestReading(records);
  return latest && now - latest.t < FRESH_MS && !resetPassed(latest, now) ? latest : null;
}

export function probe(model = PROBE_MODEL, { env = process.env } = {}) {
  const run = spawnSync(
    'claude',
    [
      '-p',
      '--model',
      model,
      '--output-format',
      'stream-json',
      '--verbose',
      '--max-turns',
      '1',
      '--no-session-persistence',
      '--tools',
      '',
      '--strict-mcp-config',
      '--system-prompt',
      'Answer with one word.',
      'OK?',
    ],
    { cwd: '/tmp', env, encoding: 'utf8', timeout: 180e3 },
  );
  let reading = null;
  let limit = null;
  for (const line of (run.stdout ?? '').split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'rate_limit_event') reading = readingOf(event.rate_limit_info) ?? reading;
    const hit = limitOf(event);
    if (hit && (!limit || hit.resetsAt)) limit = hit;
  }
  const failed = run.error?.message ?? (reading || limit ? null : (run.stderr || run.stdout || '').trim().slice(-300));
  return { reading, limit, error: failed || null };
}

const readKept = (store) => readTypedOr(store.kept, 'usage-account', {});

function writeKept(store, kept) {
  mkdirSync(dirname(store.kept), { recursive: true });
  writeTyped(store.kept, 'usage-account', kept);
}

export function sharedWeekTotal(entries, accountId) {
  let best = null;
  for (const entry of entries ?? []) {
    if (entry.account !== accountId || !(entry.totalAt > 0) || !(entry.total > 0)) continue;
    if (!best || entry.totalAt > best.at || (entry.totalAt === best.at && entry.total > best.total)) {
      best = { total: entry.total, at: entry.totalAt };
    }
  }
  return best;
}

export function weekTotal(store, account, entries = []) {
  const week = readKept(store).week;
  const own = Number.isFinite(week?.total) && week.total > 0 ? { total: week.total, at: week.totalAt > 0 ? week.totalAt : 1 } : null;
  const shared = sharedWeekTotal(entries, account.id);
  const stated = own && shared ? (shared.at > own.at || (shared.at === own.at && shared.total > own.total) ? shared : own) : (own ?? shared);
  if (stated) return { total: stated.total, source: 'stated', at: stated.at };
  return { total: SUBSCRIPTIONS[account.kind].total, source: 'default', at: 0 };
}

export function adoptWeekTotal(store, shared) {
  const week = readKept(store).week;
  const at = week?.totalAt > 0 ? week.totalAt : week?.total > 0 ? 1 : 0;
  if (!shared || shared.at <= at) return false;
  const kept = readKept(store);
  writeKept(store, { ...kept, week: { ...kept.week, total: Math.round(shared.total), totalAt: shared.at } });
  return true;
}

const ACCOUNT_ID = /^[0-9a-f]{16}$/;

export function accountIds(state, { entries = [], loggedIn = null } = {}) {
  const ids = new Set();
  try {
    for (const name of readdirSync(join(state, 'usage'))) {
      const id = name.replace(/\.json$/, '');
      if (ACCOUNT_ID.test(id)) ids.add(id);
    }
  } catch {
    ids.clear();
  }
  for (const entry of readTimeline(state)) ids.add(entry.id);
  for (const entry of entries) if (entry.account) ids.add(entry.account);
  if (loggedIn?.id) ids.add(loggedIn.id);
  return [...ids].sort();
}

export function accountSummaries({ state, entries = [], loggedIn = null, now = Date.now(), claimsOf = () => [], lineOf = ({ kind }) => defaultWeekLine(kind) }) {
  return accountIds(state, { entries, loggedIn }).map((id) => {
    try {
      const store = usageStore(state, { id });
      const kind = readKept(store).kind ?? (loggedIn?.id === id ? loggedIn.kind : null);
      const total = weekTotal(store, { id, kind: kind ?? 'quarter' }, entries);
      if (!kind && total.source === 'default') return { id, unknown: 'its plan is not known and no machine stated a week total' };
      const records = readRecords(store, now);
      const running = (reading) => reading?.weekAt && reading.weekAt * 1000 > now;
      const lines = entries.filter((entry) => entry.account === id && entry.weekAt * 1000 > now);
      const readings = [
        latestReading(records),
        ...lines.map((entry) => ({ t: entry.point.t * 1000, week: entry.point.u / 100, weekAt: entry.weekAt })),
      ].filter((reading) => running(reading));
      const reading = readings.sort((a, b) => b.t - a.t)[0];
      if (!reading) return { id, unknown: 'no reading of a week window that is still running' };
      const consumed = reading.week * total.total;
      const line = lineOf({ id, kind: kind ?? 'quarter' });
      const cut = weekCut(total.total, line);
      const open = sum(
        claimsOf(id, { records, reading }).map((claim) => (claim.estimate == null ? 0 : Math.max(0, claim.estimate - (claim.spent ?? 0)))),
      );
      return {
        id,
        loggedIn: loggedIn?.id === id,
        kind,
        label: kind ? SUBSCRIPTIONS[kind]?.label ?? null : null,
        total: total.total,
        totalSource: total.source,
        reading: { t: reading.t, week: reading.week, weekAt: reading.weekAt },
        line,
        cut,
        consumed,
        open,
        remainder: cut - open - consumed,
      };
    } catch (error) {
      return { id, unknown: String(error?.message ?? error).split('\n')[0] };
    }
  });
}

export function setWeekTotal(store, tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) throw new Error(`a week total is a positive number of ${UNIT}, not ${tokens}`);
  const kept = readKept(store);
  writeKept(store, { ...kept, week: { ...kept.week, total: Math.round(tokens), totalAt: Math.floor(Date.now() / 1000) } });
}

export function git(root, args, input) {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 512 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : '';
}

export function readBlobs(root, specs) {
  const blobs = new Map();
  if (!specs.length) return blobs;
  const run = spawnSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: `${specs.join('\n')}\n`,
    maxBuffer: 1024 * 1024 * 1024,
  });
  const out = run.stdout ?? Buffer.alloc(0);
  let at = 0;
  for (const spec of specs) {
    const end = out.indexOf(10, at);
    if (end === -1) break;
    const header = out.subarray(at, end).toString('utf8');
    at = end + 1;
    const size = Number(header.split(' ')[2]);
    if (header.endsWith(' missing') || !Number.isInteger(size)) continue;
    blobs.set(spec, out.subarray(at, at + size).toString('utf8'));
    at += size + 1;
  }
  return blobs;
}

export function fieldsOf(text) {
  try {
    return readFrontmatter(text).fields;
  } catch {
    return {};
  }
}

export function rowsOf(text) {
  try {
    return readBreakdown(text);
  } catch {
    return [];
  }
}

const sizeOf = (effort) => (SIZES.includes(effort) ? effort : null);

export function weighRow(row) {
  return weigh(
    {
      input: row.input,
      cacheWrite5m: row['cache-write-5m'],
      cacheWrite1h: row['cache-write-1h'],
      cacheRead: row['cache-read'],
      output: row.output,
    },
    row.model,
    { fast: row.speed === 'fast', aggregate: true },
  );
}

export function costOf(rows) {
  const main = rows.filter((row) => row.agent === 'main');
  const calls = sum(main.map((row) => row.calls ?? 0));
  const merge = calls ? (MERGE_CALLS * sum(main.map(weighRow))) / calls : 0;
  return sum(rows.map(weighRow)) + merge;
}

export function estimateOf(value) {
  const text = String(value ?? '').trim();
  if (!/^[1-9]\d*$/.test(text)) return null;
  const tokens = Number(text);
  return Number.isSafeInteger(tokens) ? tokens : null;
}

export function ticketFields(root, claim) {
  const path = ticketPathOf(claim.id);
  const branch = claim.branch?.replace(/^origin\//, '');
  let found = null;
  for (const ref of [branch, branch && `origin/${branch}`, baseRef(root)]) {
    if (!ref) continue;
    const text = git(root, ['show', `${ref}:${path}`]);
    if (!text) continue;
    const fields = fieldsOf(text);
    const read = {
      estimate: estimateOf(fields.estimate),
      mode: modeOf(fields.mode),
      modeText: fields.mode ?? null,
      ultracode: String(fields.ultracode ?? '') === 'true',
      ultracodeText: fields.ultracode === undefined ? null : String(fields.ultracode),
      effort: sizeOf(fields.effort),
      ref,
    };
    if (read.estimate !== null) return found ? { ...found, estimate: read.estimate, estimateRef: ref } : read;
    found ??= read;
  }
  return found ?? { estimate: null, mode: DEFAULT_MODE, modeText: null, ultracode: false, ultracodeText: null, effort: null, ref: null };
}

const namedMode = (fields) => {
  const text = String(fields?.modeText ?? '').trim();
  return text && text !== 'default' && modeOf(text) ? text : null;
};
const namedUltracode = (fields) => {
  const text = String(fields?.ultracodeText ?? '').trim();
  return text === 'true' ? true : text === 'false' ? false : null;
};

/**
 * The flags a ticket's session opens with: each of effort and Ultracode from the ticket's frontmatter where it names
 * one (`mode`, `ultracode`), else from the project's `session` of config.project.yaml; a field neither names passes no flag,
 * and the session runs at the executing person's own setting.
 */
export function sessionLevelOf(fields, session = null) {
  return { effort: namedMode(fields) ?? session?.effort ?? null, ultracode: namedUltracode(fields) ?? session?.ultracode ?? null };
}

export function sessionFlagsOf(fields, session = null) {
  const { effort, ultracode } = sessionLevelOf(fields, session);
  return [...(effort ? ['--effort', effort] : []), ...(ultracode === null ? [] : ['--settings', JSON.stringify({ ultracode })])];
}

/** The flags of a claimed ticket's session, read from its ticket and the project's config.project.yaml in `root`. */
export const sessionFlagsFor = (root, claim) => sessionFlagsOf(ticketFields(root, claim), readFlowSession(root));

export function claimSpent(records, ticket, since = 0) {
  const before = new Map();
  const latest = new Map();
  for (const entry of records) {
    if (entry.k !== ticket || typeof entry.w !== 'number' || typeof entry.s !== 'string') continue;
    if (entry.t < since) before.set(entry.s, entry.w);
    else latest.set(entry.s, entry.w);
  }
  return sum([...latest].map(([session, w]) => Math.max(0, w - (before.get(session) ?? 0))));
}

export const weekSince = (reading) => (reading?.weekAt ? (reading.weekAt - 7 * 86400) * 1000 : 0);

export function weekStop(reading, line) {
  const used = (reading?.week ?? 0) * 100;
  return used >= line - 1e-9 ? { window: 'week', used, line } : null;
}

export function claimCheck({ reading, total, reserve, weekLine: weekAt = null, lineFrom = null, claims = [], own = null, pool = false, force = false, now = Date.now() }) {
  const fiveLimit = WEEK_POINTS - reserve;
  const line = weekAt ?? fiveLimit;
  const weekUsed = (reading?.week ?? 0) * 100;
  const fiveUsed = typeof reading?.five === 'number' ? reading.five * 100 : null;
  const weekLine = weekStop(reading, line);
  const fiveLine = fiveUsed !== null && fiveUsed >= fiveLimit - 1e-9 ? { window: 'five hours', used: fiveUsed, line: fiveLimit } : null;
  const stop = weekLine ?? fiveLine;
  const consumed = (reading?.week ?? 0) * total;
  const counted = claims.map((claim) => ({
    ...claim,
    remaining: claim.estimate == null ? 0 : Math.max(0, claim.estimate - (claim.spent ?? 0)),
  }));
  const open = sum(counted.map((claim) => claim.remaining));
  const cut = weekCut(total, line);
  const remainder = cut - open - consumed;
  const estimate = own?.estimate ?? null;
  const warning = estimate !== null && estimate > remainder;
  const fit = pool && warning && !force;
  return {
    total,
    cut,
    reserve,
    line,
    lineFrom,
    fiveLimit,
    weekUsed,
    fiveUsed,
    fiveUnknown: fiveUsed === null ? fiveUnknownWhy(reading, now) : null,
    consumed,
    open,
    remainder,
    claims: counted,
    unestimated: counted.filter((claim) => claim.estimate == null).map((claim) => claim.id),
    own,
    stop,
    warning,
    unestimatedOwn: Boolean(own) && estimate === null,
    pool,
    fit,
    refused: (Boolean(stop) || fit) && !force,
    forced: force && (Boolean(stop) || warning),
    weekStop: weekLine,
    fiveStop: fiveLine,
  };
}

export const tokensText = (tokens) => `${Number((tokens / 1e6).toFixed(1))} M`;

export function describeStop(check) {
  if (!check.stop) return null;
  return `${check.stop.window} usage ${percent(check.stop.used)} is at or above the reserve line ${percent(check.stop.line)}`;
}

export function describeRemainder(check) {
  return (
    `total ${tokensText(check.total)} × ${percent(check.line)} = ${tokensText(check.cut)} - open ${tokensText(check.open)} - ` +
    `consumed ${tokensText(check.consumed)} = ${tokensText(check.remainder)} (${UNIT}, weighted tokens)`
  );
}

export function describeWarning(id, check) {
  if (!check.warning) return null;
  return `warning ${id}: estimate ${tokensText(check.own.estimate)} > ${describeRemainder(check)}`;
}

export function describeFit(check) {
  if (!check.warning) return null;
  return `estimate ${tokensText(check.own.estimate)} > ${describeRemainder(check)} -- it does not fit in the rest up to the week stop`;
}

export function describeUsage(check) {
  const five = check.fiveUsed === null ? `unknown (${check.fiveUnknown ?? 'no reading'})` : percent(check.fiveUsed);
  const fiveLine = check.fiveLimit === undefined || check.fiveLimit === check.line ? '' : ` (five hours ${percent(check.fiveLimit)})`;
  const from = check.lineFrom ? ` (${check.lineFrom})` : '';
  return `week ${percent(check.weekUsed)}, five hours ${five}, reserve line ${percent(check.line)}${from}${fiveLine}; ${describeRemainder(check)}`;
}

export function clock(seconds) {
  const at = new Date(seconds * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function stamp(seconds, now = Date.now()) {
  if (!seconds) return 'unknown';
  const when = clock(seconds);
  const left = Math.round((seconds * 1000 - now) / 60e3);
  if (left <= 0) return `${when} (passed)`;
  return `${when} (in ${duration(left)})`;
}

export function duration(minutes) {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return days ? `${days} d ${hours} h` : hours ? `${hours} h ${rest} min` : `${rest} min`;
}
