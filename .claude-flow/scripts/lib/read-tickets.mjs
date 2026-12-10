// managed by the flow -- an update replaces this file
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { TICKETS_PATH, patternOf } from './flow-folder.mjs';
import { projectRoot } from './roots.mjs';
import { doubleQuotedOr, readFlowList } from './yaml.mjs';
import { PLAN_FIELDS, unset } from './ticket-fields.mjs';
import { frontmatterOf, typedText } from './typed.mjs';

import {
  EMPTY_STATE as BREAKDOWN_EMPTY,
  NOTE as BREAKDOWN_NOTE,
  SECTION as BREAKDOWN_SECTION,
} from './agent-breakdown.mjs';
import { TASK_PREFIX } from './board-vocabulary.mjs';

export {
  CLOSED_STATUSES,
  DEFAULTS,
  DELIVERED_STATUSES,
  EFFORT_VALUES,
  FIELD_ORDER,
  OPEN_STATUSES,
  PRIO_VALUES,
  RECORD_STATUSES,
  SCOPES,
  SCOPE_PATTERN,
  STARTABLE_STATUSES,
  STATUS_VALUES,
  TASK_PREFIX,
  TYPE_VALUES,
} from './board-vocabulary.mjs';

export const ROOT = projectRoot();
export { TICKETS_PATH };
export const ASSETS_FOLDER = 'assets';
export const LOGS_FOLDER = 'logs';

export const TASK_NUMBER = '[1-9][0-9]*';
export const TASK_FRAGMENT = `${TASK_PREFIX}-${TASK_NUMBER}`;
export const ID_FRAGMENT = TASK_FRAGMENT;
export const ID_PATTERN = new RegExp(`^${ID_FRAGMENT}$`);
export const TICKETS_PATH_SOURCE = patternOf(TICKETS_PATH);
export const TICKET_PATH_PATTERN = new RegExp(`^${TICKETS_PATH_SOURCE}/(${ID_FRAGMENT})/\\1\\.md$`);
export const FORMER_TICKETS_PATH = 'docs/tasks/tickets';
export const FORMER_TICKET_PATH_PATTERN = new RegExp(`^${FORMER_TICKETS_PATH}/${TASK_PREFIX}/(${ID_FRAGMENT})\\.md$`);
export const TICKET_REFUSED_EXIT = 3;

export const TICKET_SECTIONS = [
  'Intro',
  'User Story',
  'Acceptance Criteria',
  'Demarcation',
  'Developer Notice',
  'UAT',
  'Needs input',
  'Work log',
];
const sectionAnchor = (name) => name.toLowerCase().replace(/ /g, '-');
export const TICKET_INDEX_SECTIONS = [...TICKET_SECTIONS, BREAKDOWN_SECTION];
const TICKET_INDEX = TICKET_INDEX_SECTIONS.map((s) => `[${s}](#${sectionAnchor(s)})`).join(' · ');
export const SECTION_WORTH_READING = 80;

export function ticketSection(body, name) {
  const lines = Array.isArray(body) ? body : String(body).split('\n');
  const out = [];
  let inside = false;
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^## /.test(line)) {
      if (inside) break;
      inside = line.slice(3).trim() === name;
      continue;
    }
    if (inside) out.push(line);
  }
  return out.join('\n').trim();
}

export function ticketTemplateBody(id, title) {
  return [
    `# ${id} · ${title}`,
    '',
    TICKET_INDEX,
    '',
    ...TICKET_SECTIONS.flatMap((s) => [`## ${s}`, '']),
    `## ${BREAKDOWN_SECTION}`,
    '',
    BREAKDOWN_NOTE,
    '',
    BREAKDOWN_EMPTY,
    '',
  ];
}

export function readFrontmatter(content, where = '<unknown>') {
  const lines = content.split('\n');
  if (lines[0] !== '---') throw new Error(`${where}: no frontmatter on line 1`);
  const end = lines.indexOf('---', 1);
  if (end === -1) throw new Error(`${where}: frontmatter is never closed`);

  const fields = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const m = /^([a-zA-Z][a-zA-Z0-9_]*):\s*(.*)$/.exec(line);
    if (!m) throw new Error(`${where}: frontmatter line not readable: ${JSON.stringify(line)}`);
    const [, name, rawValue] = m;
    const raw = rawValue.trim();
    if (raw.startsWith('[')) fields[name] = readFlowList(raw);
    else if (raw.startsWith("'") && raw.endsWith("'")) fields[name] = raw.slice(1, -1).replace(/''/g, "'");
    else if (raw.startsWith('"')) fields[name] = doubleQuotedOr(raw);
    else fields[name] = raw;
  }
  return { fields, body: lines.slice(end + 1) };
}

export const ticketsDirOf = (root) => join(root, TICKETS_PATH);
export const ticketFolderPathOf = (id) => `${TICKETS_PATH}/${id}`;
export const ticketPathOf = (id) => `${ticketFolderPathOf(id)}/${id}.md`;
export const assetsPathOf = (id) => `${ticketFolderPathOf(id)}/${ASSETS_FOLDER}`;
export const formerTicketPathOf = (id) => `${FORMER_TICKETS_PATH}/${TASK_PREFIX}/${id}.md`;
export const logsDirOf = (root, id) => join(ticketsDirOf(root), id, LOGS_FOLDER);

export const scopeOf = (fields = {}) => (Array.isArray(fields.scope) ? fields.scope.filter(Boolean) : []);

export const ticketNumber = (id) => Number(String(id).split('-')[1]);
export const compareIds = (a, b) => ticketNumber(a) - ticketNumber(b);

export const isTicketPath = (path) => TICKET_PATH_PATTERN.test(path);

export function ticketFolders(root = ROOT) {
  const ticketsDir = ticketsDirOf(root);
  if (!existsSync(ticketsDir)) return [];
  return readdirSync(ticketsDir)
    .filter((name) => ID_PATTERN.test(name) && existsSync(join(ticketsDir, name, `${name}.md`)))
    .filter((name) => statSync(join(ticketsDir, name, `${name}.md`)).isFile())
    .sort();
}

export function highestTicketNumber(root = ROOT) {
  return Math.max(0, ...ticketFolders(root).map(ticketNumber));
}

export function readTickets(root = ROOT) {
  const ticketsDir = ticketsDirOf(root);
  const tickets = [];

  for (const id of ticketFolders(root)) {
    const text = readFileSync(join(ticketsDir, id, `${id}.md`), 'utf-8');
    const fields = typedText(text, 'ticket', ticketPathOf(id));
    const { body } = frontmatterOf(text);
    const title = fields.title ?? '';
    const statusnote = fields.statusnote ?? '';
    const effort = fields.effort ?? '';

    tickets.push({
      ...fields,
      title,
      statusnote,
      effort,
      ...Object.fromEntries(PLAN_FIELDS.map((name) => [name, unset(fields[name]) ? null : fields[name]])),
      depends: fields.depends ?? [],
      touches: fields.touches ?? [],
      scope: fields.scope ?? [],
      file: ticketPathOf(id),
      body,
    });
  }

  tickets.sort((a, b) => compareIds(a.id, b.id));

  return { tickets };
}
