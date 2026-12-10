// managed by the flow -- an update replaces this file
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CLOSED_STATUSES } from './board-vocabulary.mjs';
import { ID_FRAGMENT } from './read-tickets.mjs';
import { RUNTIME_FOLDER } from './runtime.mjs';
import { withFileLock } from './slots.mjs';

export const STALE_DAYS = 7;
export const ALL_INBOX = 'all.md';

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_NAME = 'inboxes';
const DATE = /^\s*-\s*(\d{4}-\d{2}-\d{2})\b/;
const BOUND = new RegExp(`^\\s*-\\s*\\d{4}-\\d{2}-\\d{2}\\s*\\(for (${ID_FRAGMENT})\\):`);
const POOL_LANE_FILE = /^lane-[1-9]\d*\.md$/i;
const TICKET_FILE = new RegExp(`^ticket-(${ID_FRAGMENT})\\.md$`, 'i');

const today = (now) => new Date(now).toLocaleDateString('sv-SE');

export function boundTicketOf(line) {
  const found = BOUND.exec(String(line ?? ''));
  return found ? found[1] : null;
}

export const lineDateOf = (line) => DATE.exec(String(line ?? ''))?.[1] ?? null;

export function inboxLine(text, { ticket = null, now = Date.now() } = {}) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!words) throw new Error('an instruction needs a text');
  return `- ${today(now)}${ticket ? ` (for ${ticket})` : ''}: ${words}\n`;
}

const linesOf = (text) => String(text ?? '').split('\n').filter((line) => line.trim());

export function describeText(text, { fileDate = null } = {}) {
  const lines = linesOf(text);
  const dates = lines.map(lineDateOf).filter(Boolean).sort();
  const dated = dates.length > 0;
  return {
    lines: lines.length,
    oldest: dated ? dates[0] : fileDate,
    newest: dated ? dates.at(-1) : fileDate,
    dated,
    text: lines.join('\n'),
  };
}

export function statusReader(tickets) {
  const index = new Map();
  for (const [id, value] of tickets ?? []) index.set(String(id).toLowerCase(), typeof value === 'string' ? value : (value?.status ?? null));
  return (id) => index.get(String(id ?? '').toLowerCase()) ?? null;
}

const landedOf = (statusOf) => (id) => {
  const status = statusOf(id);
  return status === null || status === undefined ? null : CLOSED_STATUSES.includes(status);
};

export function readerOf(name, { lanes, statusOf }) {
  if (!name.endsWith('.md')) return { inbox: false };
  if (name === ALL_INBOX) return { inbox: true, kind: 'all', read: true, why: 'every lane reads it' };
  if (POOL_LANE_FILE.test(name)) {
    const lane = name.slice(0, -3).toLowerCase();
    return lanes.has(lane)
      ? { inbox: true, kind: 'lane', read: true, why: `${lane} reads it` }
      : { inbox: true, kind: 'lane', read: false, why: `${lane} is no lane of this machine` };
  }
  const ticket = TICKET_FILE.exec(name)?.[1];
  if (ticket) {
    const status = statusOf(ticket);
    if (status === null || status === undefined) return { inbox: true, kind: 'ticket', ticket, read: false, why: `${ticket} is no ticket on the base branch` };
    if (CLOSED_STATUSES.includes(status)) return { inbox: true, kind: 'ticket', ticket, read: false, why: `${ticket} has landed (${status})` };
    return { inbox: true, kind: 'ticket', ticket, read: true, why: `the next session of ${ticket} reads it` };
  }
  return { inbox: true, kind: 'other', read: false, why: 'no lane reads a file of this name' };
}

function fileDateOf(path) {
  try {
    return today(statSync(path).mtimeMs);
  } catch {
    return null;
  }
}

const inboxNames = (runtime) => {
  try {
    return readdirSync(runtime, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
};

export function listInboxes(runtime, { lanes, statusOf, now = Date.now() }) {
  const out = [];
  for (const name of inboxNames(runtime)) {
    const reader = readerOf(name, { lanes, statusOf });
    if (!reader.inbox) continue;
    const path = join(runtime, name);
    let text = '';
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    const facts = describeText(text, { fileDate: fileDateOf(path) });
    const oldestMs = facts.oldest ? Date.parse(`${facts.oldest}T00:00:00`) : NaN;
    const ageDays = Number.isFinite(oldestMs) ? Math.max(0, Math.floor((now - oldestMs) / DAY_MS)) : null;
    const { inbox: _inbox, ...who } = reader;
    out.push({ name, ...who, ...facts, ageDays, stale: ageDays !== null && ageDays > STALE_DAYS });
  }
  return out;
}

function writeText(path, text) {
  const draft = `${path}.${process.pid}.draft`;
  writeFileSync(draft, text);
  renameSync(draft, path);
}

const locked = (runtime, work) => {
  mkdirSync(runtime, { recursive: true });
  return withFileLock(join(runtime, LOCK_NAME), work);
};

export function appendInbox(runtime, name, line) {
  return locked(runtime, () => appendFileSync(join(runtime, name), line));
}

export function withoutLanded(text, isLanded) {
  const kept = [];
  const removed = [];
  for (const line of String(text ?? '').split('\n')) {
    const ticket = boundTicketOf(line);
    if (ticket && isLanded(ticket) === true) removed.push({ ticket, line });
    else kept.push(line);
  }
  return { text: kept.join('\n'), removed };
}

export function sweepInboxes(runtime, { lanes, statusOf, files = true }) {
  if (!existsSync(runtime)) return { files: [], lines: [] };
  const isLanded = landedOf(statusOf);
  return locked(runtime, () => {
    const gone = [];
    const lines = [];
    for (const name of inboxNames(runtime)) {
      const reader = readerOf(name, { lanes, statusOf });
      if (!reader.inbox) continue;
      const path = join(runtime, name);
      let text;
      try {
        text = readFileSync(path, 'utf8');
      } catch {
        continue;
      }
      const landedTicket = reader.kind === 'ticket' && isLanded(reader.ticket) === true;
      const dead = landedTicket || (files && !reader.read && reader.kind !== 'other');
      if (dead) {
        const facts = describeText(text, { fileDate: fileDateOf(path) });
        rmSync(path, { force: true });
        gone.push({ name, lines: facts.lines, newest: facts.newest, why: reader.why });
        continue;
      }
      if (reader.kind === 'other') continue;
      const swept = withoutLanded(text, isLanded);
      if (!swept.removed.length) continue;
      writeText(path, swept.text);
      for (const one of swept.removed) lines.push({ name, ...one });
    }
    return { files: gone, lines };
  });
}

export const sweptFileWords = (one) =>
  `removed inbox ${one.name} (${one.lines} line${one.lines === 1 ? '' : 's'}, newest ${one.newest ?? 'undated'}): ${one.why}`;

export const sweptLineWords = (one) => `removed from ${one.name}, its ticket ${one.ticket} has landed: ${one.line.trim()}`;

export const machineLaneSet = (listed, running) => new Set([...listed, ...running].map((id) => String(id).toLowerCase()));

export function sweepReport(result) {
  const out = [...result.files.map(sweptFileWords), ...result.lines.map(sweptLineWords)];
  return out.length ? out : [`no inbox was stale -- nothing removed from ${RUNTIME_FOLDER}`];
}

export function inboxStatusLines(list) {
  if (!list.length) return ['inboxes: none'];
  const lines = [`inboxes -- the .md files of ${RUNTIME_FOLDER}, with the lines each holds:`];
  for (const one of list) {
    const span = one.oldest ? (one.oldest === one.newest ? one.oldest : `${one.oldest} to ${one.newest}`) : 'undated';
    const read = one.read ? one.why : `not read: ${one.why}`;
    lines.push(`  ${one.name}: ${one.lines} line${one.lines === 1 ? '' : 's'}, ${span}${one.dated ? '' : ' (file date)'}, ${read}${one.stale ? `, older than ${STALE_DAYS} days` : ''}`);
  }
  return lines;
}

export function tellPlan({ target, ticket = null, text, lanes, statusOf, now }) {
  const who = String(target ?? '').toLowerCase();
  if (who !== 'all' && !/^lane-[1-9]\d*$/.test(who)) return { refusal: `"${target ?? ''}" is neither all nor a lane id (lane-<n>).` };
  if (who !== 'all' && !lanes.has(who)) return { refusal: `${who} is no lane of this machine -- nothing reads ${who}.md.` };
  if (ticket) {
    if (!new RegExp(`^${ID_FRAGMENT}$`).test(ticket)) return { refusal: `"${ticket}" is no ticket ID.` };
    const status = statusOf(ticket);
    if (status === null || status === undefined) return { refusal: `${ticket}: no such ticket on the base branch.` };
    if (CLOSED_STATUSES.includes(status)) return { refusal: `${ticket} is \`${status}\` on the base branch -- it has landed, a line for it would go at once.` };
  }
  let line;
  try {
    line = inboxLine(text, { ticket, now });
  } catch (error) {
    return { refusal: error.message };
  }
  return { name: who === 'all' ? ALL_INBOX : `${who}.md`, line };
}
