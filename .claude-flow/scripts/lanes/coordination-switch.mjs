// managed by the flow -- an update replaces this file
/**
 * The switch of the coordination branch from the text files of older versions to JSON. It reads the six text files
 * once, so coordination.mjs can write their JSON files in place of them (its readCoordination makes that commit);
 * nothing else reads them. A library with no command line.
 *
 * TEXT_FILES                 The text files by their name, each with the key of its entries.
 * switchedEntries(texts)     { entries, dropped }: entries holds, under its key, the entries of each text file given
 *                            ({ <name>: text }); dropped names each line that did not read, `<file>: <line>`, which
 *                            the switch leaves out. A line holding a control character other than the tab, or a
 *                            number of more than 15 digits, does not read.
 *
 * The forms it reads, one line each, <TAB> a tab:
 *   QUEUE           <lane> <ticket or -> <time> [<key>=<value>...]; the words after the time meant nothing.
 *   RESERVED        <ID> <lane> <time>
 *   TICKET-CLAIMS   <ID><TAB><lane><TAB><user><TAB><block><TAB><time><TAB><branch><TAB><size><TAB><status><TAB><pull
 *                   request><TAB><title>[<TAB><held><TAB><held since>]
 *   RUNNING-LANES   <host><TAB><account id or -><TAB><time><TAB><lane ids, comma-separated>[<TAB><type>=<lanes>]
 *   the red mark    tip=<sha> base=<sha or -> at=<time> machine=<host> log=<URI-encoded path>, or nothing
 *   USAGE           <host><TAB><account><TAB><week end, epoch s><TAB><s>/<points><TAB><ID>=<W>,... or -<TAB><W>/<s>
 */

import { RED_MARK_FILE } from '../lib/base-name.mjs';

export const TEXT_FILES = Object.freeze({
  QUEUE: 'queue',
  RESERVED: 'reserved',
  'TICKET-CLAIMS': 'claims',
  'RUNNING-LANES': 'running',
  [RED_MARK_FILE.replace(/\.json$/, '')]: 'red',
  USAGE: 'usage',
});

const ID = /^[A-Z][A-Za-z]+-[1-9][0-9]*$/;
const WORD = /^\S+$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
// A control character but the tab, a line separator: a line holding one never read.
const UNPRINTABLE = /[\p{C}\u2028\u2029]/u;
const isTime = (text) => TIME.test(text ?? '') && !Number.isNaN(Date.parse(text));
const isLine = (text) => typeof text === 'string' && text !== '' && text === text.trim();

function queueLine(line) {
  const [lane, ticket, since] = line.split(/\s+/);
  return WORD.test(lane ?? '') && (ticket === '-' || ID.test(ticket ?? '')) && isTime(since) ? { lane, ticket, since } : null;
}

function reservedLine(line) {
  const [id, lane, at, ...rest] = line.split(' ');
  return !rest.length && ID.test(id ?? '') && WORD.test(lane ?? '') && isTime(at) ? { id, lane, at } : null;
}

function claimLine(line) {
  const parts = line.split('\t');
  if (parts.length !== 10 && parts.length !== 12) return null;
  const [id, lane, user, section, since, branch, size, status, pr, title, held, heldSince] = parts;
  if (!ID.test(id) || !isTime(since) || ![lane, user, section, branch, size, status, pr].every((word) => WORD.test(word))) return null;
  if (!isLine(title)) return null;
  const claim = { id, lane, user, section, since, branch, size, status, pr, title };
  if (parts.length === 10) return claim;
  return isLine(held) && isTime(heldSince) ? { ...claim, held, heldSince } : null;
}

function runningLine(line) {
  const [host, account, at, lanes, shared, ...rest] = line.split('\t');
  const type = shared === undefined ? null : /^([a-z][a-z0-9]*)=(\d{1,15})$/.exec(shared);
  if (rest.length || (shared !== undefined && !type)) return null;
  if (!WORD.test(host ?? '') || !/^(?:[0-9a-f]{16}|-)$/.test(account ?? '') || !isTime(at)) return null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:,[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(lanes ?? '')) return null;
  return { host, account, at, lanes: lanes.split(','), accountLanes: type ? { type: type[1], lanes: Number(type[2]) } : null };
}

function redLine(line) {
  const fields = Object.fromEntries(line.split(/\s+/).map((word) => [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)]));
  let log;
  try {
    log = decodeURI(fields.log ?? '');
  } catch {
    return null;
  }
  const readable =
    /^[0-9a-f]{40,64}$/.test(fields.tip ?? '') &&
    /^(?:-|[0-9a-f]{40,64})$/.test(fields.base ?? '') &&
    isTime(fields.at) &&
    WORD.test(fields.machine ?? '') &&
    log !== '';
  return readable ? { tip: fields.tip, base: fields.base, at: fields.at, machine: fields.machine, log } : null;
}

function usageLine(line) {
  const [host, account, weekAt, point, tickets, total, ...rest] = line.split('\t');
  const at = /^(\d{1,15})\/(\d{1,15})$/.exec(point ?? '');
  const sum = /^(\d{1,15})\/(\d{1,15})$/.exec(total ?? '');
  if (rest.length || !WORD.test(host ?? '') || !/^[0-9a-f]{16}$/.test(account ?? '') || !/^\d{1,15}$/.test(weekAt ?? '') || !at || !sum) return null;
  const spent = {};
  for (const pair of tickets === '-' ? [] : String(tickets ?? '').split(',')) {
    const [id, w, ...more] = pair.split('=');
    if (more.length || !ID.test(id ?? '') || !/^\d{1,15}$/.test(w ?? '')) return null;
    spent[id] = Number(w);
  }
  return { host, account, weekAt: Number(weekAt), point: { t: Number(at[1]), u: Number(at[2]) }, tickets: spent, total: Number(sum[1]), totalAt: Number(sum[2]) };
}

const READERS = { queue: queueLine, reserved: reservedLine, claims: claimLine, running: runningLine, red: redLine, usage: usageLine };

export function switchedEntries(texts) {
  const entries = {};
  const dropped = [];
  for (const [name, text] of Object.entries(texts)) {
    const key = TEXT_FILES[name];
    const lines = String(text ?? '').split(/\r?\n/).filter((line) => line.trim() !== '');
    const read = lines.map((line) =>
      UNPRINTABLE.test(line.replaceAll('\t', '')) ? null : READERS[key](key === 'claims' || key === 'running' || key === 'usage' ? line : line.trim()),
    );
    lines.forEach((line, i) => {
      if (!read[i]) dropped.push(`${name}: ${line}`);
    });
    entries[key] = key === 'red' ? (read[0] ?? null) : read.filter(Boolean);
  }
  return { entries, dropped };
}
