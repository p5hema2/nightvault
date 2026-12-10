// managed by the flow -- an update replaces this file
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { FLOW_VOCABULARY_FILE, TICKETS_VOCABULARY_FILE } from './flow-folder.mjs';
import { schemaOf, typedText } from './typed.mjs';
import { YamlError } from './yaml.mjs';

// The vocabulary is two files: the flow's config.flow.yaml, which an update replaces, and the project's
// config.tickets.yaml, which nothing of the flow writes. Both are read from .claude-flow/, which holds the scripts.
export { FLOW_VOCABULARY_FILE, TICKETS_VOCABULARY_FILE };

// A ticket's fields, the prefix and a scope have their shape in the schemas (.claude-flow/schemas/).
const TICKET = schemaOf('ticket');
export const PREFIX_SHAPE = new RegExp(schemaOf('config.tickets').properties.prefix.pattern);
export const SCOPE_PATTERN = new RegExp(TICKET.properties.scope.items.pattern);
export const STATUS_FLAGS = ['open', 'startable', 'delivered', 'record'];

// What a project without config.tickets.yaml reads, and what the init writes that file from.
export const TICKETS_PREFILL = Object.freeze({
  prefix: 'Task',
  scopes: Object.freeze(
    [
      ['design', 'Look and feel: layout, visual language, accessibility, copy and translations'],
      ['security', 'Access control, authentication, data protection, abuse and privacy'],
      ['data', 'Data model, schema, migrations, seeds and data quality'],
      ['infrastructure', 'Build, deployment, hosting, environments, backups and operations'],
      ['quality', 'Tests, gates, coverage, tooling and the defects they uncover'],
      ['docs', 'Documentation, guides, help articles and architecture records'],
      ['cross-cutting', 'Work that spans the whole system: SEO, telemetry, themes, shared conventions'],
      ['implementation', 'Building a feature of the product: its logic, screens and interfaces'],
      ['poc', 'A proof of concept or an experiment that answers a question before the real build'],
    ].map(([name, description]) => Object.freeze({ name, description })),
  ),
});


// A text as one YAML value the flow's reader and a full YAML parser read alike: quoted where it could read as
// something else. The flow's reader takes a value on one line, so a text with a line break is refused, never written.
export const yamlValue = (text) => {
  const value = String(text);
  if (/[\r\n]/.test(value)) throw new Error(`a value of the vocabulary stands on one line: ${JSON.stringify(value)}`);
  const plain =
    value !== '' &&
    value.trim() === value &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/:(?:\s|$)|\s#/.test(value) &&
    !/^(?:true|false|null|~|yes|no|on|off)$/i.test(value) &&
    !/^[-+]?(?:[0-9]|\.[0-9]|\.(?:inf|nan)$)/i.test(value);
  return plain ? value : `'${value.replace(/'/g, "''")}'`;
};

// The first line of the file: an IDE with YAML support checks it against its schema.
export const TICKETS_SCHEMA_LINE = '# yaml-language-server: $schema=schemas/config.tickets.schema.json';

/** config.tickets.yaml as the init writes it, from the prefill or another set of ticket words. */
export function ticketsConfigText({ prefix, scopes } = TICKETS_PREFILL) {
  return [
    TICKETS_SCHEMA_LINE,
    "# The project's ticket words: the prefix of every ticket ID and the suggested scopes. The project owns this file: an",
    "# update of the flow never overwrites it, and init.mjs --update-config adds only a key a newer flow's template has;",
    "# without it the flow reads the prefix Task and the flow's nine suggested scopes.",
    '# What the file is: .claude-flow/rules/flow/2-tickets/02-statuses.md#the-vocabulary-files.',
    '',
    `# the prefix of every ID, a capital letter followed by letters, numbered from 1 (${prefix}-1, ${prefix}-12).`,
    `prefix: ${yamlValue(prefix)}`,
    '',
    '# the suggested values of scope, each with when it fits; a ticket may name another.',
    'scopes:',
    ...scopes.flatMap((scope) => [`  - name: ${yamlValue(scope.name)}`, `    description: ${yamlValue(scope.description)}`]),
    '',
  ].join('\n');
}

const named = (path, list, out) => {
  const seen = new Set();
  list.forEach((entry, i) => {
    if (seen.has(entry.name)) out.push(`${path}[${i}].name repeats "${entry.name}"`);
    seen.add(entry.name);
  });
  return list;
};

/** What config.tickets.yaml's schema cannot say: a scope named twice. */
export function ticketsVocabularyProblems(object) {
  const out = [];
  named('scopes', object.scopes, out);
  return out;
}

/** What config.flow.yaml's schema cannot say: a name named twice, the statuses' roles, the bands' order and the defaults. */
export function flowVocabularyProblems(object) {
  const out = [];
  for (const key of ['statuses', 'feeds', 'ticketStates', 'efforts', 'priorities', 'types']) named(key, object[key], out);

  object.statuses.forEach((status, i) => {
    if (status.startable === true && status.open !== true) out.push(`statuses[${i}] ("${status.name}") is startable but not open`);
    if (status.record === true && status.open === true) out.push(`statuses[${i}] ("${status.name}") is a record of finished work but open`);
    if (status.delivered === true && status.record !== true)
      out.push(`statuses[${i}] ("${status.name}") is delivered but no record of finished work`);
  });
  for (const flag of STATUS_FLAGS) {
    if (!object.statuses.some((s) => s[flag] === true)) out.push(`statuses: no status has ${flag} -- the scripts that read it would see an empty list`);
  }

  const effortNames = object.efforts.map((e) => e.name);
  let last = 0;
  let closed = false;
  const seenBands = new Set();
  object.sizeBands.forEach((band, i) => {
    const at = `sizeBands[${i}]`;
    if (!effortNames.includes(band.name)) out.push(`${at}.name "${band.name}" is none of the efforts`);
    else if (seenBands.has(band.name)) out.push(`${at}.name repeats "${band.name}"`);
    seenBands.add(band.name);
    if (closed) out.push(`${at} stands after the band without a bound -- the open band is the last`);
    const bounds = ['below', 'upTo'].filter((key) => key in band);
    if (bounds.length > 1) out.push(`${at} has both below and upTo -- one bound each`);
    if (bounds.length === 0) closed = true;
    else if (band[bounds[0]] <= last) out.push(`${at}.${bounds[0]} must be a whole number of W above the band before (${last})`);
    else last = band[bounds[0]];
  });
  if (!closed) out.push('sizeBands: the last band has no bound -- an estimate above every bound needs a size');

  if (!object.modes.levels.includes(object.modes.default)) out.push(`modes.default "${object.modes.default}" is none of ${object.modes.levels.join(', ')}`);
  for (const [key, list] of [
    ['type', object.types],
    ['prio', object.priorities],
    ['effort', object.efforts],
  ]) {
    if (!list.some((entry) => entry.name === object.defaults[key]))
      out.push(`defaults.${key} "${object.defaults[key]}" is none of ${list.map((e) => e.name).join(', ')}`);
  }
  return out;
}

const schemaError = (label, problems) =>
  `${label} breaks its schema (${problems.length} problem${problems.length === 1 ? '' : 's'}) -- every script of the board reads it:\n${problems.map((p) => `  - ${p}`).join('\n')}`;

function checked(value, problemsOf, where) {
  const problems = problemsOf(value);
  if (problems.length > 0) throw new Error(schemaError(where, problems));
  return value;
}

/** config.flow.yaml's text, read through its schema and checked for what the schema cannot say; `where` names it in an error. */
export const flowVocabularyOf = (text, where = FLOW_VOCABULARY_FILE) => checked(typedText(text, 'config.flow', where), flowVocabularyProblems, where);
/** The same for config.tickets.yaml. */
export const ticketsVocabularyOf = (text, where = TICKETS_VOCABULARY_FILE) =>
  checked(typedText(text, 'config.tickets', where), ticketsVocabularyProblems, where);

function readFile(path, label, read, missing) {
  let text;
  try {
    text = readFileSync(path, 'utf-8');
  } catch (error) {
    if (missing !== undefined && error.code === 'ENOENT') return missing;
    throw new Error(`${label} cannot be read: ${error.message}`);
  }
  try {
    return read(text, label);
  } catch (error) {
    if (error instanceof YamlError) throw new Error(`${label} cannot be read: ${error.message}`);
    throw error;
  }
}

/** The vocabulary: config.flow.yaml with the prefix and the scopes of config.tickets.yaml, or of the prefill without it. */
export function loadVocabulary({ flowFile, ticketsFile }) {
  const errors = [];
  const attempt = (read) => {
    try {
      return read();
    } catch (error) {
      errors.push(error.message);
      return null;
    }
  };
  const flow = attempt(() => readFile(flowFile, FLOW_VOCABULARY_FILE, flowVocabularyOf));
  const tickets = attempt(() => readFile(ticketsFile, TICKETS_VOCABULARY_FILE, ticketsVocabularyOf, TICKETS_PREFILL));
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return { ...flow, prefix: tickets.prefix, scopes: tickets.scopes };
}

const besideScripts = (file) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));
export const VOCABULARY = loadVocabulary({ flowFile: besideScripts(FLOW_VOCABULARY_FILE), ticketsFile: besideScripts(TICKETS_VOCABULARY_FILE) });

const names = (list) => list.map((entry) => entry.name);
const withFlag = (flag) => VOCABULARY.statuses.filter((s) => s[flag] === true).map((s) => s.name);

export const STATUS_VALUES = names(VOCABULARY.statuses);
export const OPEN_STATUSES = withFlag('open');
export const CLOSED_STATUSES = VOCABULARY.statuses.filter((s) => s.open !== true).map((s) => s.name);
export const STARTABLE_STATUSES = withFlag('startable');
export const DELIVERED_STATUSES = withFlag('delivered');
export const RECORD_STATUSES = withFlag('record');
export const PRIO_VALUES = names(VOCABULARY.priorities);
export const EFFORT_VALUES = names(VOCABULARY.efforts);
export const TYPE_VALUES = names(VOCABULARY.types);
export const DEFAULTS = VOCABULARY.defaults;
export const FIELD_ORDER = Object.keys(TICKET.properties);
export const REQUIRED_FIELDS = [...TICKET.required];
export const TASK_PREFIX = VOCABULARY.prefix;
export const SCOPES = names(VOCABULARY.scopes);

// The lists the schemas take from the vocabulary, each at its place in its schema: build-board-vocabulary.mjs writes
// them, never a hand.
export const schemaLists = (vocabulary = VOCABULARY) => [
  { name: 'ticket', at: ['properties', 'type', 'enum'], values: names(vocabulary.types) },
  { name: 'ticket', at: ['properties', 'status', 'enum'], values: names(vocabulary.statuses) },
  { name: 'ticket', at: ['properties', 'prio', 'enum'], values: names(vocabulary.priorities) },
  { name: 'ticket', at: ['properties', 'effort', 'enum'], values: names(vocabulary.efforts) },
  { name: 'ticket', at: ['properties', 'mode', 'enum'], values: [...vocabulary.modes.levels] },
  { name: 'config.project', at: ['properties', 'session', 'properties', 'effort', 'enum'], values: [...vocabulary.modes.levels] },
];

const cell = (text) => String(text).replace(/\|/g, '\\|');
const code = (text) => `\`${cell(text)}\``;
const table = (header, rows) => [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];
const millions = (tokens) => `${Number((tokens / 1e6).toFixed(2))} M`;

// Each effort's band of W as text: "below 2 M", "2 M to below 5 M", "10 M to 15 M", "above 15 M".
function bandTexts(bands) {
  const texts = new Map();
  let from = null;
  for (const band of Array.isArray(bands) ? bands : []) {
    const bound = band.below ?? band.upTo;
    if (from === null && bound !== undefined) texts.set(band.name, `${band.upTo === undefined ? 'below' : 'up to'} ${millions(bound)}`);
    else if (bound === undefined) texts.set(band.name, `above ${millions(from)}`);
    else texts.set(band.name, `${millions(from)} to ${band.upTo === undefined ? 'below ' : ''}${millions(bound)}`);
    if (bound !== undefined) from = bound;
  }
  return texts;
}

// The generated tables stand in .claude-flow/rules/flow/2-tickets/02-statuses.md, three folders below .claude-flow/.
const GENERATED =
  '_Generated by `build-board-vocabulary.mjs` from [`config.flow.yaml`](../../../config.flow.yaml) -- do not edit between the markers by hand._';

export function vocabularyBlocks(vocabulary = VOCABULARY) {
  const bands = bandTexts(vocabulary.sizeBands);
  const values = [
    GENERATED,
    '',
    ...table(
      ['Status', 'open', 'usage note'],
      vocabulary.statuses.map((s) => [
        code(s.name),
        s.open === true ? 'yes' : '—',
        cell(s.description),
      ]),
    ),
    '',
    ...table(
      ['Priority', 'means'],
      vocabulary.priorities.map((p) => [code(p.name), cell(p.description)]),
    ),
    '',
    ...table(
      ['Effort', 'estimate (W)'],
      vocabulary.efforts.map((e) => [code(e.name), bands.get(e.name) ?? 'no estimate']),
    ),
    '',
    ...table(
      ['Type', 'when'],
      vocabulary.types.map((t) => [
        code(t.name),
        cell(t.description) + (t.name === vocabulary.defaults.type ? ' (the default of `tasks-new.mjs`)' : ''),
      ]),
    ),
  ].join('\n');
  return { values };
}

const markerStart = (name) => `<!-- board-vocabulary:${name}:start -->`;
const markerEnd = (name) => `<!-- board-vocabulary:${name}:end -->`;

export function applyVocabularyBlocks(text, blocks) {
  let content = text;
  const missing = [];
  for (const [name, block] of Object.entries(blocks)) {
    const start = content.indexOf(markerStart(name));
    const end = content.indexOf(markerEnd(name));
    const twice =
      start !== -1 &&
      (content.indexOf(markerStart(name), start + 1) !== -1 || content.indexOf(markerEnd(name), end + 1) !== -1);
    if (start === -1 || end === -1 || end < start || twice) {
      missing.push(name);
      continue;
    }
    content = `${content.slice(0, start)}${markerStart(name)}\n${block}\n${content.slice(end)}`;
  }
  return { content, missing };
}

export const MODES = VOCABULARY.modes.levels;
export const DEFAULT_MODE = VOCABULARY.modes.default;
export const modeOf = (value) => {
  const text = String(value ?? '').trim();
  if (!text || text === 'default') return DEFAULT_MODE;
  return MODES.includes(text) ? text : null;
};

export const SIZE_BANDS = VOCABULARY.sizeBands;
export const bandOf = (estimate) => {
  if (!Number.isFinite(estimate) || estimate <= 0) return null;
  for (const band of SIZE_BANDS) {
    if (band.below !== undefined) {
      if (estimate < band.below) return band.name;
    } else if (band.upTo !== undefined) {
      if (estimate <= band.upTo) return band.name;
    } else return band.name;
  }
  return null;
};

export function parseEstimate(text) {
  const value = String(text ?? '').trim();
  let number = null;
  if (/^[0-9]+$/.test(value)) number = Number(value);
  else if (/^[0-9]+(\.[0-9]+)?M$/i.test(value)) number = Math.round(Number.parseFloat(value) * 1e6);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}
