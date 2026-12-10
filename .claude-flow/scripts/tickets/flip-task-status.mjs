#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Sets a ticket's status, and statusnote with --note, and stamps statusdate on a change of status and touched on every
 * write. It writes no plan and makes no commit: a ticket moves behind its block's finished ones once its landing at uat
 * or dropped is on the base branch.
 *
 *   flip-task-status.mjs <status> <ID>… [--note '…'] [--root <dir>]
 *   flip-task-status.mjs --back <ID>… [--root <dir>]
 *
 * <status>      One of the statuses of config.flow.yaml (STATUS_VALUES).
 * --note '…'    Sets statusnote; an empty note takes it off. A ticket already at <status> is written only with a note.
 * --back        Sends a ticket at needs-input back to the open status it last held, todo or reopened, read from its
 *               history (todo when the history holds neither); it takes no status and no --note.
 * --root <dir>  The checkout whose tickets it writes; the project root otherwise.
 *
 * Refused by the ticket rules, exit 3 (TICKET_REFUSED_EXIT), naming the fix: --back on a ticket not at needs-input;
 * todo on a ticket at uat (the UAT's "no" is reopened); uat with an empty ## UAT; uat for a ticket whose own commits
 * change a file paths.ui names, with no image of its assets folder linked (which commits count: screenshotChanges of
 * lib/ticket-files.mjs); needs-input with an empty ## Needs input.
 *
 * Exit 0 written, or already at that status; 1 an ID with no ticket or another failure; 2 a usage error; 3 a ticket
 * rule.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  readFrontmatter,
  readTickets,
  SECTION_WORTH_READING,
  STARTABLE_STATUSES,
  STATUS_VALUES,
  TICKET_REFUSED_EXIT,
  TICKETS_PATH,
  ticketSection,
  ROOT,
} from '../lib/read-tickets.mjs';
import { FLOW_CONFIG_FILE } from '../lib/flow-config.mjs';
import { linkedTicketImages, screenshotChanges, ticketAssetsRelative } from '../lib/ticket-files.mjs';
import { nowStamp, setStamp } from '../lib/ticket-time.mjs';

function historyShas(root, path) {
  try {
    return execFileSync('git', ['log', '--format=%H', '--', path], {
      cwd: root,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function statusAt(root, sha, file) {
  try {
    const content = execFileSync('git', ['show', `${sha}:${file}`], {
      cwd: root,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const normalised = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    return readFrontmatter(normalised, `${sha}:${file}`).fields.status ?? null;
  } catch {
    return null;
  }
}

function startableBefore(root, file) {
  for (const sha of historyShas(root, file)) {
    const held = statusAt(root, sha, file);
    if (held && STARTABLE_STATUSES.includes(held)) return held;
  }
  return 'todo';
}

const argv = process.argv.slice(2);
let note = null;
let status = null;
let root = ROOT;
const ids = [];
let back = false;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--back') back = true;
  else if (a === '--note') note = argv[++i];
  else if (a === '--root') root = resolve(argv[++i]);
  else if (STATUS_VALUES.includes(a) && status === null) status = a;
  else ids.push(a);
}

function usage(reason) {
  console.error(reason);
  console.error('');
  console.error(`  flip-task-status.mjs <${STATUS_VALUES.join('|')}> <ID>… [--note '…'] [--root <dir>]`);
  console.error('  flip-task-status.mjs --back <ID>…   needs-input -> the todo or reopened it last held');
  process.exit(2);
}

if (back && (status !== null || note !== null)) {
  usage('--back goes with ticket IDs alone: it takes no status and no --note.');
}

if (!status && !back) usage(`No valid status. Allowed: ${STATUS_VALUES.join(', ')}`);
if (ids.length === 0) usage('No ticket ID given.');

function hasUatSection(body) {
  return ticketSection(body, 'UAT').length > SECTION_WORTH_READING;
}

function hasQuestionSection(body) {
  return ticketSection(body, 'Needs input').length > SECTION_WORTH_READING;
}

const { tickets } = readTickets(root);
const byId = new Map(tickets.map((t) => [t.id, t]));

let changed = 0;
for (const id of ids) {
  const t = byId.get(id);
  if (!t) {
    console.error(`${id}: no ticket under ${TICKETS_PATH}/`);
    process.exit(1);
  }
  const filePath = join(root, t.file);
  let content = readFileSync(filePath, 'utf-8');

  if (back) {
    if (t.status !== 'needs-input') {
      console.error('');
      console.error(`  --back on ${id} is refused: it is \`${t.status}\`, and only \`needs-input\` goes back.`);
      console.error('');
      process.exit(TICKET_REFUSED_EXIT);
    }
    status = startableBefore(root, t.file);
  }

  if (status === 'todo' && t.status === 'uat') {
    console.error('');
    console.error(`  \`todo\` on ${id} at \`uat\` is refused: the UAT's "no" is \`reopened\`.`);
    console.error('');
    console.error(`      flip-task-status.mjs reopened ${id}`);
    console.error('');
    process.exit(TICKET_REFUSED_EXIT);
  }

  if (status === 'uat' && !hasUatSection(t.body.join('\n'))) {
    console.error('');
    console.error(`  \`uat\` on ${id} with an empty \`## UAT\` section is refused.`);
    console.error('');
    console.error('  Whoever picks this row off the board has to know what to click, and');
    console.error("  what counts as right. Write it under the ticket's `## UAT` heading first:");
    console.error('');
    console.error('      **What to do:** …          one path through the UI, in steps');
    console.error('      **What is correct:** …     what must be on the screen');
    console.error('      **What would be wrong:** … the failure this change was made against');
    console.error('');
    console.error(`  ${t.file}`);
    console.error('');
    process.exit(TICKET_REFUSED_EXIT);
  }

  if (status === 'uat') {
    const web = screenshotChanges(root, id);
    if (web.state === 'skipped') {
      console.warn(`${id}: screenshots not checked -- ${web.reason}`);
    } else if (web.state === 'changed' && linkedTicketImages(root, t).length === 0) {
      const shown = web.files.slice(0, 5);
      console.error('');
      console.error(`  \`uat\` on ${id} without a screenshot is refused: its branch changes what paths.ui of ${FLOW_CONFIG_FILE} names.`);
      console.error('');
      for (const file of shown) console.error(`      ${file}`);
      if (web.files.length > shown.length) console.error(`      … and ${web.files.length - shown.length} more`);
      console.error('');
      console.error('  A change people see is shown in screenshots, or the operator reviews a change that cannot be seen.');
      console.error("  The project's testing rules (docs.testing, \"Screenshots\") name which changes need them and at which widths:");
      console.error('  PNG, JPEG or WebP, saved in the assets folder of the ticket');
      console.error('');
      console.error(`      ${ticketAssetsRelative(t)}`);
      console.error('');
      console.error("  and linked from the ticket's work log or its UAT, relative to the ticket file:");
      console.error('');
      console.error('      ![The changed page](assets/page.png)');
      console.error('');
      console.error(`  The assets folder holds no image that ${t.file} links.`);
      console.error('');
      process.exit(TICKET_REFUSED_EXIT);
    }
  }

  if (status === 'needs-input' && !hasQuestionSection(t.body.join('\n'))) {
    console.error('');
    console.error(`  \`needs-input\` on ${id} with an empty \`## Needs input\` section is refused.`);
    console.error('');
    console.error('  A decision request without the options is a conversation, not a board');
    console.error("  entry. Write it under the ticket's `## Needs input` heading first:");
    console.error('');
    console.error('      **The question:** …       one sentence, answerable');
    console.error('      **Option A / B:** …       what each one costs and changes');
    console.error('      **My recommendation:** …  and why -- an answer is cheaper than a choice');
    console.error('');
    console.error('  An action a person must do carries only **The question:**, the action in one');
    console.error('  sentence, answered done or not yet.');
    console.error('');
    console.error(`  ${t.file}`);
    console.error('');
    process.exit(TICKET_REFUSED_EXIT);
  }

  const alreadyAtStatus = t.status === status && note === null;
  if (!alreadyAtStatus) {
    content = content.replace(/^status: .*$/m, `status: ${status}`);

    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    if (note !== null) {
      if (/^statusnote: /m.test(content)) {
        content = note
          ? content.replace(/^statusnote: .*$/m, `statusnote: ${q(note)}`)
          : content.replace(/^statusnote: .*\n/m, '');
      } else if (note) {
        content = content.replace(/^(status: .*)$/m, `$1\nstatusnote: ${q(note)}`);
      }
    }

    const now = nowStamp();
    if (t.status !== status) content = setStamp(content, 'statusdate', now);
    content = setStamp(content, 'touched', now);

    writeFileSync(filePath, content);
    console.log(`${id}: ${t.status} -> ${status}  (${t.file})`);
    changed++;
  } else {
    console.warn(`${id} already stands at ${status}`);
  }

}

console.log(`${changed} of ${ids.length} tickets changed.`);
