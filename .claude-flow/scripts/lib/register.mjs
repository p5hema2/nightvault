// managed by the flow -- an update replaces this file
/**
 * The project's requirements register (`docs.requirements` of config.project.yaml): its form, read into rows and checked.
 * The form: .claude-flow/rules/flow/1-requirements/01-register.md. A library with no command line of its own.
 *
 * A register table is a table whose header is REGISTER_HEADER. Prose, fenced code and other tables are left alone.
 * Each problem is named with its line:
 * - a table headed `ID` with other columns, named at its header; its rows are not read;
 * - a register table under no `## <feature>` heading, named at its header; its rows are still read, with no feature;
 * - a register row that has not six cells or lacks its closing `|`;
 * - an ID used twice, of the board's ticket form (`<prefix>-<n>`) or not of letters, digits and hyphens;
 * - an empty Requirement or Source, or a class outside REQUIREMENT_CLASSES;
 * - a state outside REQUIREMENT_STATES, a written `cut`, an `uncut` without its reason, an `out` without its date and
 *   decision, a date on another state, or a date no calendar holds.
 * A row with a problem is skipped. Its ID still counts among the register's IDs where it is well formed.
 *
 * Exports:
 * - REGISTER_COLUMNS, REGISTER_HEADER: the six columns and the header row.
 * - REQUIREMENT_CLASSES, REQUIREMENT_STATES: the classes and the written states, each with what it means.
 * - TICKETLESS_CLASSES: the classes whose rows need no ticket.
 * - parseRegister(text): the rows read, the problems, the count of rows skipped, and the IDs.
 * - registerIds(text): the IDs alone, which is what a ticket's prose may cite.
 * - parseState(cell): one State cell read, or its problem.
 * - stateText(state): a state that has been read, written back as its cell.
 * - ticketLike(id): whether an ID has the board's ticket form.
 */
import { splitRow } from './agent-breakdown.mjs';
import { TASK_PREFIX } from './board-vocabulary.mjs';
import { COVER_PATTERN } from './ticket-fields.mjs';

export const REGISTER_COLUMNS = Object.freeze(['ID', 'Class', 'Requirement', 'Source', 'When', 'State']);
export const REGISTER_HEADER = `| ${REGISTER_COLUMNS.join(' | ')} |`;
export const REQUIREMENT_CLASSES = Object.freeze({
  feature: 'something the product does',
  quality: 'how well it does it: speed, accessibility, security, operation',
  constraint: 'a fixed condition: a platform, a law, a system it must talk to',
  content: 'texts, data or media the product carries',
  question: 'what the material leaves open, to be answered before it is cut',
  outside: 'what the material names but the project does not build',
});
// The states a line carries only where the tickets cannot tell it; "cut" follows from the tickets' covers and is never written.
export const REQUIREMENT_STATES = Object.freeze({
  uncut: { text: 'required', date: false, means: 'not cut into tickets yet, with its reason' },
  out: { text: 'required', date: true, means: 'decided against, with the date and the decision' },
  open: { text: 'optional', date: false, means: 'waits for an answer before it can be cut' },
  outside: { text: 'optional', date: false, means: 'another party delivers it' },
  removed: { text: 'optional', date: false, means: 'the material no longer holds it; the line stays so its ID is never reused' },
});
// Classes whose lines need no ticket: a question is answered, an outside statement is built by someone else.
export const TICKETLESS_CLASSES = Object.freeze(['question', 'outside']);

const STATE_SHAPE = /^([a-z]+)(?:\s+(\d{4}-\d{2}-\d{2}))?(?:\s*:\s*(.*))?$/;
const FENCE = /^\s*(```|~~~)/;
const ROW = /^\s*\|.*\|\s*$/;
const RULE_ROW = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;
const STARTS_ROW = /^\s*\|/;
const realDay = (date) => {
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date;
};

/** A ticket ID of this board's form: a requirement ID that looks like one would be read as a ticket. */
export function ticketLike(id) {
  const [prefix, number, ...rest] = String(id).split('-');
  return rest.length === 0 && /^[0-9]+$/.test(number ?? '') && prefix === TASK_PREFIX;
}

export function parseState(text) {
  const raw = String(text ?? '').trim();
  if (raw === '') return { state: null, problem: null };
  const m = STATE_SHAPE.exec(raw);
  const word = m?.[1];
  if (word === 'cut') return { state: null, problem: 'the state "cut" is never written -- it follows from the covers of the tickets; leave the cell empty' };
  const rule = REQUIREMENT_STATES[word];
  if (!m || !rule) return { state: null, problem: `the state "${raw}" is none of ${Object.keys(REQUIREMENT_STATES).join(', ')}` };
  const [, , date, note] = m;
  const reason = (note ?? '').trim();
  if (date && !rule.date) return { state: null, problem: `the state ${word} takes no date ("${raw}")` };
  if (date && !realDay(date)) return { state: null, problem: `the date ${date} of the state ${word} is no day of the calendar` };
  if (rule.date && !date) return { state: null, problem: `the state ${word} needs its date: "${word} YYYY-MM-DD: <the decision>"` };
  if (rule.text === 'required' && !reason)
    return { state: null, problem: `the state ${word} needs its ${word === 'out' ? 'decision' : 'reason'}: "${word}${rule.date ? ' YYYY-MM-DD' : ''}: <${word === 'out' ? 'the decision' : 'the reason'}>"` };
  return { state: { word, date: date ?? null, text: reason || null }, problem: null };
}

export const stateText = (state) => (state ? `${state.word}${state.date ? ` ${state.date}` : ''}${state.text ? `: ${state.text}` : ''}` : '');

/**
 * Reads a register: { requirements, problems, ids }. Each requirement is
 * { id, class, requirement, source, when, state, feature, line }; each problem { line, message }; `ids` every well-formed
 * ID a register row names, its malformed rows included; `skipped` the rows not read: malformed ones, and those of a table
 * headed `ID` with other columns. A table under a `## ` heading is a register table when its header is REGISTER_HEADER;
 * prose and other tables are left alone, but one whose first header cell is `ID` is a problem, a near miss.
 */
export function parseRegister(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  const requirements = [];
  const problems = [];
  const seen = new Map();
  const problem = (line, message) => problems.push({ line, message });
  let skipped = 0;
  // The first cell of a row that does not read whole still names its ID, so a ticket's prose may cite it.
  const keepId = (raw, line) => {
    const id = raw.split('|')[1]?.trim() ?? '';
    if (COVER_PATTERN.test(id) && !ticketLike(id) && !seen.has(id)) seen.set(id, line);
  };
  let feature = null;
  let fence = false;
  let table = null;
  lines.forEach((raw, index) => {
    const line = index + 1;
    if (FENCE.test(raw)) {
      fence = !fence;
      return;
    }
    if (fence) return;
    if (!ROW.test(raw)) {
      if (table?.register && STARTS_ROW.test(raw)) {
        problem(line, 'a register row ends without its closing "|"');
        keepId(raw, line);
        skipped++;
        return;
      }
      table = null;
      const heading = /^##\s+(.+?)\s*#*\s*$/.exec(raw);
      if (heading) feature = heading[1];
      return;
    }
    if (table === null) {
      let cells;
      try {
        cells = splitRow(raw);
      } catch {
        cells = [];
      }
      const isRegister = cells.length === REGISTER_COLUMNS.length && cells.every((cell, i) => cell.toLowerCase() === REGISTER_COLUMNS[i].toLowerCase());
      table = { register: isRegister, nearMiss: !isRegister && cells[0]?.toLowerCase() === 'id', header: line };
      if (isRegister && feature === null) problem(line, 'a register table stands under no "## <feature>" heading');
      if (table.nearMiss)
        problem(line, `a table headed "${cells.join(' | ')}" is no register table: its header is ${REGISTER_HEADER}, these six columns in this order`);
      return;
    }
    if (RULE_ROW.test(raw)) return;
    if (!table.register) {
      if (table.nearMiss) skipped++;
      return;
    }
    const cells = splitRow(raw);
    if (cells.length !== REGISTER_COLUMNS.length) {
      problem(line, `a register row has ${cells.length} cells, not ${REGISTER_COLUMNS.length} (${REGISTER_COLUMNS.join(', ')}); a "|" inside a cell is written "\\|"`);
      keepId(raw, line);
      skipped++;
      return;
    }
    const [id, klass, requirement, source, when, stateCell] = cells;
    const before = problems.length;
    if (!COVER_PATTERN.test(id)) problem(line, `the ID "${id}" is not letters, digits and hyphens (a dot of the material's number becomes a hyphen: 4.2 is 4-2)`);
    else if (ticketLike(id)) problem(line, `the ID "${id}" has the form of a ticket ID -- give the requirement a prefix of its own (R-<n>)`);
    else if (seen.has(id)) problem(line, `the ID "${id}" stands on line ${seen.get(id)} already -- an ID is never reused`);
    if (!Object.hasOwn(REQUIREMENT_CLASSES, klass)) problem(line, `the class "${klass}" is none of ${Object.keys(REQUIREMENT_CLASSES).join(', ')}`);
    if (!requirement) problem(line, `${id || 'the row'} has no requirement: a short quote of the material`);
    if (!source) problem(line, `${id || 'the row'} has no source: where in the material the quote stands`);
    const { state, problem: stateProblem } = parseState(stateCell);
    if (stateProblem) problem(line, `${id}: ${stateProblem}`);
    if (COVER_PATTERN.test(id) && !ticketLike(id) && !seen.has(id)) seen.set(id, line);
    if (problems.length > before) {
      skipped++;
      return;
    }
    requirements.push({ id, class: klass, requirement, source, when, state, feature, line });
  });
  return { requirements, problems, skipped, ids: new Set(seen.keys()) };
}

/** The IDs a register names, its malformed rows included as far as their ID reads: what a ticket's prose may cite. */
export const registerIds = (text) => parseRegister(text).ids;
