// managed by the flow -- an update replaces this file
import { FIELD_ORDER } from './board-vocabulary.mjs';

// The plan fields every ticket carries, in this order: target_version, milestone and released_in, free text the project
// categorises its tickets by. Each may be empty (`milestone:` with nothing after it); a value is one line of text in
// single quotes, released_in a list of such names. No value is compared with anything -- the order of the work is the
// pools a lane is given. Beside them stands covers, the requirements the ticket serves, optional.
export const TARGET_VERSION = 'target_version';
export const MILESTONE = 'milestone';
export const RELEASED_IN = 'released_in';
export const PLAN_FIELDS = Object.freeze([TARGET_VERSION, MILESTONE, RELEASED_IN]);
export const COVERS = 'covers';
export const COVER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

// The YAML reader gives an empty value as an empty map: unset, as an absent key is.
export const unset = (value) =>
  value === undefined || value === null || value === '' || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

const quoted = (text) => `'${String(text).replace(/'/g, "''")}'`;

/** What is wrong with one name of a plan field, as the end of a sentence, or null: one line of text, no space at either end. */
function nameFault(value) {
  if (typeof value !== 'string' || value.trim() === '') return 'is empty';
  if (/\p{Cc}/u.test(value)) return 'is not one line of text';
  if (value !== value.trim()) return 'starts or ends with a space';
  return null;
}

/** The problem with a ticket's target_version or milestone as the reader gives it, or null: empty, or one name. */
export function textFieldProblem(name, value) {
  if (unset(value)) return null;
  if (Array.isArray(value)) return `${name} is one value, not a list`;
  const fault = nameFault(value);
  return fault && `${name} "${value}" ${fault}`;
}

export const targetVersionProblem = (value) => textFieldProblem(TARGET_VERSION, value);

/** The problems with a ticket's released_in as the reader gives it: [] when it is empty or a non-empty list of names. */
export function releasedInProblems(value) {
  if (unset(value)) return [];
  if (!Array.isArray(value)) return [`${RELEASED_IN} is not a list (write ${RELEASED_IN}: ['1.0.0'], or nothing after the colon)`];
  if (value.length === 0) return [`${RELEASED_IN} is an empty list -- write ${RELEASED_IN}: with nothing after the colon`];
  return value.flatMap((one) => {
    const fault = nameFault(one);
    return fault ? [`${RELEASED_IN} entry "${one}" ${fault}`] : [];
  });
}

export function coversProblems(list) {
  if (!Array.isArray(list)) return ['covers is not a list (write [R-1, R-2])'];
  if (list.length === 0) return ['covers is empty -- omit it when the ticket names no requirement'];
  const out = [];
  const seen = new Set();
  for (const one of list) {
    if (!COVER_PATTERN.test(one)) out.push(`covers entry "${one}" is not a requirement ID (letters, digits and hyphens, e.g. R-12)`);
    else if (seen.has(one)) out.push(`covers repeats "${one}"`);
    seen.add(one);
  }
  return out;
}

/** The frontmatter line of a plan field: `name:` alone when the value is empty, else the value single-quoted (a list for released_in). */
export function planFieldLine(name, value) {
  if (unset(value) || (Array.isArray(value) && value.length === 0)) return `${name}:`;
  if (name === RELEASED_IN) return `${name}: [${(Array.isArray(value) ? value : [value]).map(quoted).join(', ')}]`;
  return `${name}: ${quoted(value)}`;
}

export const targetVersionLine = (value) => planFieldLine(TARGET_VERSION, value);
export const milestoneLine = (value) => planFieldLine(MILESTONE, value);
export const releasedInLine = (list) => planFieldLine(RELEASED_IN, list);
export const coversLine = (list) => `${COVERS}: [${list.join(', ')}]`;

export const splitList = (text) =>
  String(text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const NAME = /^([a-zA-Z][a-zA-Z0-9_]*):/;

// Sets the frontmatter line of `name` to `line`, or removes it when `line` is null: an existing line is replaced in place,
// a new one is put at its place in the field order of config.flow.yaml.
export function withField(content, name, line) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(eol);
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end < 1) throw new Error('the ticket has no frontmatter');
  const own = lines.findIndex((l, i) => i > 0 && i < end && NAME.exec(l)?.[1] === name);
  if (own !== -1) {
    if (line === null) lines.splice(own, 1);
    else lines[own] = line;
    return lines.join(eol);
  }
  if (line === null) return content;
  const rank = FIELD_ORDER.indexOf(name);
  if (rank === -1) throw new Error(`${name} is no field of the board's vocabulary`);
  let at = end;
  for (let i = 1; i < end; i++) {
    const other = FIELD_ORDER.indexOf(NAME.exec(lines[i])?.[1]);
    if (other > rank) {
      at = i;
      break;
    }
  }
  lines.splice(at, 0, line);
  return lines.join(eol);
}
