// managed by the flow -- an update replaces this file
import { settledText } from './conflict-text.mjs';
import { FIELD_ORDER } from './read-tickets.mjs';
import { STAMP_FIELDS } from './stamp-fields.mjs';

export { STAMP_FIELDS };

const STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/;

const pad = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');

export function nowStamp(date = new Date()) {
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}${sign}${pad(offset / 60)}:${pad(offset % 60)}`
  );
}

export function stampInstant(stamp) {
  if (typeof stamp !== 'string' || !STAMP_PATTERN.test(stamp)) return null;
  const instant = Date.parse(stamp);
  return Number.isNaN(instant) ? null : instant;
}

function frontmatterRange(lines) {
  const end = lines.indexOf('---', 1);
  return lines[0] === '---' && end > 0 ? end : -1;
}

export function setStamp(content, name, stamp) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(eol);
  const end = frontmatterRange(lines);
  if (end === -1) throw new Error('no frontmatter to write the stamp into');
  const line = `${name}: '${stamp}'`;
  const own = lines.slice(1, end).findIndex((l) => l.startsWith(`${name}:`));
  if (own !== -1) {
    lines[own + 1] = line;
    return lines.join(eol);
  }
  const later = STAMP_FIELDS.slice(STAMP_FIELDS.indexOf(name) + 1);
  const before = lines.slice(1, end).findIndex((l) => later.some((n) => l.startsWith(`${n}:`)));
  lines.splice(before === -1 ? end : before + 1, 0, line);
  return lines.join(eol);
}

export function withoutStamps(content) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(eol);
  const end = frontmatterRange(lines);
  if (end === -1) return content;
  return lines.filter((l, i) => i === 0 || i >= end || !STAMP_FIELDS.some((n) => l.startsWith(`${n}:`))).join(eol);
}

export function readStamp(content, name) {
  const lines = content.split(content.includes('\r\n') ? '\r\n' : '\n');
  const end = frontmatterRange(lines);
  if (end === -1) return null;
  const line = lines.slice(1, end).find((l) => l.startsWith(`${name}:`));
  const match = line ? /^[a-z]+: '([^']*)'$/.exec(line) : null;
  return match ? match[1] : null;
}

const STAMP_LINE = new RegExp(`^(${STAMP_FIELDS.join('|')}): '([^']*)'$`);

const FIELD_LINE = /^([a-zA-Z][a-zA-Z0-9_]*):/;

function settledStamp(name, ours, theirs) {
  const all = [ours, theirs].filter(Boolean).map((line) => STAMP_LINE.exec(line)?.[2]);
  if (all.some((value) => value === undefined || !STAMP_PATTERN.test(value))) return null;
  const pick = (a, b) => (stampInstant(b) > stampInstant(a) === (name !== 'created') ? b : a);
  return `${name}: '${all.reduce(pick)}'`;
}

function fieldsOf(lines) {
  const fields = new Map();
  for (const line of lines) {
    const name = FIELD_LINE.exec(line)?.[1];
    if (name === undefined || fields.has(name)) return null;
    fields.set(name, line);
  }
  return fields;
}

function mergeSides(ours, theirs, base) {
  const sides = [ours, theirs, base ?? []].map(fieldsOf);
  if (sides.includes(null)) return null;
  const [mine, other, was] = sides;
  if (base === null && [...mine.keys(), ...other.keys()].some((name) => !STAMP_FIELDS.includes(name))) return null;
  const names = [...new Set([...FIELD_ORDER, ...mine.keys(), ...other.keys()])];
  const lines = [];
  for (const name of names) {
    const [own, their, before] = [mine, other, was].map((fields) => fields.get(name));
    let line;
    if (STAMP_FIELDS.includes(name))
      line = own === undefined && their === undefined ? undefined : settledStamp(name, own, their);
    else if (own === their || their === before) line = own;
    else if (own === before) line = their;
    else return null;
    if (line === null) return null;
    if (line === undefined) continue;
    if (!FIELD_ORDER.includes(name)) return null;
    lines.push(line);
  }
  return lines;
}

function inFrontmatter(lines) {
  return lines[0] === '---' && !lines.slice(1).includes('---');
}

export function resolveStampConflicts(content) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(eol);
  const out = [];
  let resolved = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('<<<<<<<')) {
      if (/^(=======|>>>>>>>)/.test(lines[i])) return null;
      out.push(lines[i]);
      continue;
    }
    const ours = [];
    const theirs = [];
    let base = null;
    let side = ours;
    let closed = false;
    for (i++; i < lines.length; i++) {
      if (lines[i].startsWith('|||||||')) {
        base = [];
        side = base;
      } else if (lines[i].startsWith('=======')) side = theirs;
      else if (lines[i].startsWith('>>>>>>>')) {
        closed = true;
        break;
      } else side.push(lines[i]);
    }
    const merged = closed && inFrontmatter(out) ? mergeSides(ours, theirs, base) : null;
    if (merged === null) return null;
    out.push(...merged);
    resolved++;
  }
  return resolved > 0 ? settledText(content, out.join(eol)) : null;
}
