// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';

import { baseRef } from './base-branch.mjs';
import { FINISHED_STATUSES } from './plan-file.mjs';
import { TICKETS_PATH, TICKET_PATH_PATTERN, readFrontmatter, ticketPathOf } from './read-tickets.mjs';
import { catFileBatch, ticketsAtRef } from './tickets-at-ref.mjs';

const MAX_BUFFER = 256 * 1024 * 1024;
const WHOLE_FOLDERS_FROM = 100;

const stamp = (value) => {
  const time = Date.parse(String(value ?? ''));
  return Number.isNaN(time) ? 0 : time;
};

const idOfPath = (path) => TICKET_PATH_PATTERN.exec(path)?.[1] ?? null;

export const needsHistory = (ticket) => ticket?.status === 'done';

export function historyArgs(ref, ids) {
  const paths = ids.length >= WHOLE_FOLDERS_FROM ? [TICKETS_PATH] : ids.map(ticketPathOf);
  return ['log', ref, '--format=%x00%H', '--no-renames', '--diff-filter=d', '-G', '^status: uat', '--name-only', '--', ...paths];
}

export function historyVersions(log, ids) {
  const wanted = new Set(ids);
  const versions = new Map();
  for (const chunk of String(log).split('\0').slice(1)) {
    const [sha, ...paths] = chunk.split('\n').filter(Boolean);
    for (const path of paths) {
      const id = idOfPath(path);
      if (!wanted.has(id)) continue;
      if (!versions.has(id)) versions.set(id, []);
      versions.get(id).push(`${sha}:${path}`);
    }
  }
  return versions;
}

function statusdateAtUat(texts) {
  for (const text of texts) {
    if (text === null) continue;
    try {
      const { fields } = readFrontmatter(text.replace(/\r\n/g, '\n'));
      if (fields.status === 'uat') return stamp(fields.statusdate);
    } catch {
      continue;
    }
  }
  return null;
}

export function finishedTime(ticket, texts = []) {
  if (!FINISHED_STATUSES.includes(ticket?.status)) return null;
  return (needsHistory(ticket) && statusdateAtUat(texts)) || stamp(ticket.statusdate);
}

export function finishedTimes(root, { ref = baseRef(root), ids, tickets = ticketsAtRef(root, ref) } = {}) {
  const finished = new Map();
  const asked = (ids ?? [...tickets.keys()]).filter((id) => FINISHED_STATUSES.includes(tickets.get(id)?.status));
  const old = asked.filter((id) => needsHistory(tickets.get(id)));
  const log = old.length
    ? execFileSync('git', historyArgs(ref, old), { cwd: root, encoding: 'utf-8', maxBuffer: MAX_BUFFER })
    : '';
  const versions = historyVersions(log, old);
  const objects = old.flatMap((id) => versions.get(id) ?? []);
  const texts = new Map(catFileBatch(root, objects).map((blob, at) => [objects[at], blob?.toString('utf-8') ?? null]));
  for (const id of asked) {
    const ticket = tickets.get(id);
    const at = finishedTime(ticket, (versions.get(id) ?? []).map((object) => texts.get(object)));
    finished.set(id, { status: ticket.status, at });
  }
  return finished;
}
