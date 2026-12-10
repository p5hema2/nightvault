#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * requirements.mjs: reads the project's requirements register (the file docs.requirements of config.project.yaml
 * names) against the tickets' covers. Read-only. The register's form: .claude-flow/rules/flow/1-requirements/01-register.md.
 *
 *   requirements.mjs check [--root <dir>]
 *   requirements.mjs diff <ref> [--root <dir>]
 *
 * check         each requirement under its feature with the tickets that cover it (status, target_version, milestone),
 *               its written state, or "no ticket needed" for a question or outside row. An open or delivered ticket
 *               covers; a dropped or deferred one is only named beside the row. Then the uncovered requirements, the
 *               tickets whose covers name no row, and each written state a covering ticket contradicts.
 * diff <ref>    the rows added, changed (each changed column, the feature heading included, with its old and new text)
 *               and gone since <ref>, each with every ticket whose covers name it. Without the register at <ref> every
 *               row is new; malformed rows there are left out and counted, so a row mended since reads as added.
 * --root <dir>  reads the checkout at <dir> instead of the project's own.
 *
 * Exit 0 with the report; 1 refused: <dir> is no folder, config.project.yaml cannot be read or names no register,
 * the register's file is missing or holds a malformed row (each named with its line), or <ref> is no commit;
 * 2 on a wrong call.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { DELIVERED_STATUSES, OPEN_STATUSES, ROOT, compareIds, readTickets } from '../lib/read-tickets.mjs';
import { FLOW_CONFIG_FILE, readFlowDocs } from '../lib/flow-config.mjs';
import { TICKETLESS_CLASSES, parseRegister, stateText } from '../lib/register.mjs';
import { headerUsage } from '../lib/script-usage.mjs';

const USAGE = headerUsage(import.meta.url);

const fail = (code, ...lines) => {
  for (const line of lines) console.error(line);
  process.exit(code);
};
const usage = (reason) => fail(2, reason, '', USAGE);

const argv = process.argv.slice(2);
let root = ROOT;
const words = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--root') {
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) usage('--root needs a folder as the next argument.');
    root = resolve(argv[++i]);
  } else if (a.startsWith('--')) usage(`unknown option "${a}".`);
  else words.push(a);
}
const [verb, ...rest] = words;
if (verb === 'check') {
  if (rest.length) usage(`check takes no argument ("${rest[0]}").`);
} else if (verb === 'diff') {
  if (rest.length !== 1) usage('diff takes one ref: requirements.mjs diff <ref>.');
} else usage(verb ? `unknown verb "${verb}".` : 'name a verb: check or diff.');

if (!existsSync(root) || !statSync(root).isDirectory()) fail(1, `refused: ${root} is no folder.`);
let file;
try {
  file = readFlowDocs(root).requirements;
} catch (error) {
  fail(1, `refused: ${FLOW_CONFIG_FILE} cannot be read -- ${error.message}`);
}
if (!file) fail(1, `refused: ${FLOW_CONFIG_FILE} names no requirements register -- name its file under docs as requirements (.claude-flow/rules/flow/1-requirements/01-register.md).`);
const path = join(root, file);
if (!existsSync(path) || !statSync(path).isFile()) fail(1, `refused: ${file}, the register docs.requirements names, is no file in ${root}.`);

function readOrFail(text, where) {
  const register = parseRegister(text);
  if (register.problems.length)
    fail(1, `refused: ${where} holds ${register.problems.length} malformed row(s):`, ...register.problems.map(({ line, message }) => `  ${where}:${line}: ${message}`));
  return register;
}
const now = readOrFail(readFileSync(path, 'utf8'), file);

const { tickets } = readTickets(root);
const coveredBy = new Map();
for (const t of tickets) {
  if (!Array.isArray(t.covers)) continue;
  for (const id of t.covers) coveredBy.set(id, [...(coveredBy.get(id) ?? []), t]);
}
// `Task-12 (todo, '1.0.0' · 'Design')`: the milestone stands beside the version, and only when the ticket carries one.
const ticketWords = (t) => `${t.id} (${t.status}, ${t.target_version ? `'${t.target_version}'` : 'unscheduled'}${t.milestone ? ` · '${t.milestone}'` : ''})`;
// A ticket covers a requirement while it is open or once it is delivered; a dropped or deferred one names it only.
const COVERING = new Set([...OPEN_STATUSES, ...DELIVERED_STATUSES]);
const covering = (id) => (coveredBy.get(id) ?? []).filter((t) => COVERING.has(t.status));
const naming = (id) => (coveredBy.get(id) ?? []).filter((t) => !COVERING.has(t.status));
// A state that says the requirement is not cut contradicts any covering ticket; one that takes it out of the work
// contradicts an open ticket only -- a delivered ticket keeps the covers it came with.
const NOT_CUT = ['uncut', 'open'];
const contradicting = (r) =>
  !r.state ? [] : covering(r.id).filter((t) => NOT_CUT.includes(r.state.word) || OPEN_STATUSES.includes(t.status));
const out = (lines) => {
  for (const line of lines) console.log(line);
  process.exit(0);
};

if (verb === 'check') {
  const ids = new Set(now.requirements.map((r) => r.id));
  const uncovered = now.requirements.filter((r) => !r.state && !TICKETLESS_CLASSES.includes(r.class) && covering(r.id).length === 0);
  const contradicted = now.requirements.filter((r) => contradicting(r).length > 0);
  const dangling = tickets
    .filter((t) => Array.isArray(t.covers) && t.covers.some((id) => !ids.has(id)))
    .map((t) => ({ id: t.id, unknown: t.covers.filter((id) => !ids.has(id)) }))
    .sort((a, b) => compareIds(a.id, b.id));
  const features = [...new Set(now.requirements.map((r) => r.feature))];
  const lines = [`${file}: ${now.requirements.length} requirement(s) under ${features.length} feature(s)`];
  const width = Math.max(0, ...now.requirements.map((r) => r.id.length));
  for (const feature of features) {
    lines.push('', feature);
    for (const r of now.requirements.filter((one) => one.feature === feature)) {
      const own = covering(r.id);
      const parts = [];
      if (own.length) parts.push(own.map(ticketWords).join(', '));
      if (r.state) parts.push(own.length ? `written ${stateText(r.state)}` : stateText(r.state));
      if (!parts.length) parts.push(TICKETLESS_CLASSES.includes(r.class) ? `no ticket needed (${r.class})` : 'uncovered');
      if (naming(r.id).length) parts.push(`named by ${naming(r.id).map(ticketWords).join(', ')}`);
      lines.push(`  ${r.id.padEnd(width)}  ${r.class.padEnd(10)} ${parts.join(' -- ')}`);
    }
  }
  lines.push('', uncovered.length ? `uncovered (${uncovered.length}): ${uncovered.map((r) => `${r.id} (${r.feature})`).join(', ')}` : 'uncovered: none');
  lines.push(dangling.length ? `covers naming no requirement (${dangling.length}): ${dangling.map((t) => `${t.id} covers ${t.unknown.join(', ')}`).join('; ')}` : 'covers naming no requirement: none');
  if (contradicted.length)
    lines.push(`a written state the tickets contradict (${contradicted.length}): ${contradicted.map((r) => `${r.id} is written ${r.state.word}, but ${contradicting(r).map(ticketWords).join(', ')} cover${contradicting(r).length > 1 ? '' : 's'} it`).join('; ')}`);
  out(lines);
}

// diff <ref>
const [ref] = rest;
const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
if (git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`).status !== 0) fail(1, `refused: "${ref}" is no commit of ${root}.`);
// `./` reads the path from --root, not from the repository's top; the register at <ref> is read as far as it reads, so
// the commit that mends a malformed row can be diffed against the one before it.
const shown = git('show', `${ref}:./${file}`);
const then = shown.status === 0 ? parseRegister(shown.stdout) : { requirements: [], skipped: 0 };
const FIELDS = ['feature', 'class', 'requirement', 'source', 'when', 'state'];
const valueOf = (r, field) => (field === 'state' ? stateText(r.state) : r[field]);
const before = new Map(then.requirements.map((r) => [r.id, r]));
const after = new Map(now.requirements.map((r) => [r.id, r]));
const changes = [];
for (const r of now.requirements) {
  const old = before.get(r.id);
  if (!old) changes.push({ id: r.id, change: 'added', feature: r.feature, fields: [] });
  else {
    const fields = FIELDS.filter((field) => valueOf(old, field) !== valueOf(r, field));
    if (fields.length) changes.push({ id: r.id, change: 'changed', feature: r.feature, fields: fields.map((field) => ({ field, from: valueOf(old, field), to: valueOf(r, field) })) });
  }
}
for (const r of then.requirements) if (!after.has(r.id)) changes.push({ id: r.id, change: 'gone', feature: r.feature, fields: [] });
const lines = [
  shown.status === 0 ? `${file} since ${ref}: ${changes.length} line(s) changed` : `${file} since ${ref}: the register did not stand at ${file} there, so every line is new`,
];
if (then.skipped) lines.push(`  ${then.skipped} malformed row(s) at ${ref} left out: a row mended since reads as added`);
for (const c of changes) {
  const own = coveredBy.get(c.id) ?? [];
  lines.push(`  ${c.change.padEnd(7)} ${c.id} (${c.feature}): ${own.length ? own.map(ticketWords).join(', ') : 'no ticket covers it'}`);
  for (const { field, from, to } of c.fields) lines.push(`            ${field}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
  if (c.change === 'gone') lines.push('            a line is never taken out: mark it removed, so its ID is never reused');
}
out(lines);
