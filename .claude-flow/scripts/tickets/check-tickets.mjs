#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Checks every ticket under .claude-flow/tickets/ for what the flow needs to read it, and nothing more: its
 * frontmatter matches the ticket's schema (.claude-flow/schemas/ticket.schema.json: the fields, each one's shape, no
 * other), every `depends` names a ticket that exists, and its "##" sections stand in the fixed order of the example
 * ticket.
 *
 * node .claude-flow/scripts/tickets/check-tickets.mjs [--root <dir>]
 *   The pre-commit hook and the gate run it, and the board before it commits a ticket edit. --root checks the tickets
 *   folder under <dir> in place of the project's; the pre-push hook lays out there the tickets a push sends.
 *
 * Exit 0: all good. Exit 1: findings on stderr, each on a line indented by two spaces as `<file>: <message>`.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ROOT, TICKET_INDEX_SECTIONS, ticketFolders, ticketPathOf } from '../lib/read-tickets.mjs';
import { TypedError, frontmatterOf, typedText } from '../lib/typed.mjs';

const FENCE = /^\s*(```|~~~)/;

function sections(body) {
  const out = [];
  let fence = false;
  for (const line of body) {
    if (FENCE.test(line)) fence = !fence;
    const m = /^## +(.+?)\s*$/.exec(line);
    if (!fence && m) out.push(m[1]);
  }
  return out;
}

const at = process.argv.indexOf('--root');
const root = at === -1 ? ROOT : resolve(process.argv[at + 1] ?? '');
const findings = [];
const ids = new Set(ticketFolders(root));
for (const id of ids) {
  const file = ticketPathOf(id);
  const text = readFileSync(join(root, file), 'utf-8');
  try {
    for (const d of typedText(text, 'ticket', file).depends) if (!ids.has(d)) findings.push(`${file}: depends names ${d}, for which there is no ticket`);
  } catch (error) {
    if (error instanceof TypedError) findings.push(...error.problems.map((problem) => `${file}: ${problem}`));
    else findings.push(`${file}: the frontmatter cannot be read -- ${error.message.replace(`${file}:`, 'line ')}`);
  }
  const found = sections(frontmatterOf(text).body);
  if (JSON.stringify(found) !== JSON.stringify(TICKET_INDEX_SECTIONS))
    findings.push(`${file}: the "##" sections are [${found.join(' | ')}]; a ticket has exactly [${TICKET_INDEX_SECTIONS.join(' | ')}], in this order`);
}

if (findings.length > 0) {
  console.error(`[check-tickets] ${findings.length} problem(s) on the ticket board:`);
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(
  `[check-tickets] all good — ${ids.size} tickets: the frontmatter matches the ticket's schema, every depends names a ticket, the sections stand in the fixed order`,
);
