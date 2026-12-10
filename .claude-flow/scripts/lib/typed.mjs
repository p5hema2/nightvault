// managed by the flow -- an update replaces this file
/**
 * Every file of the flow with a fixed shape has its schema in .claude-flow/schemas/<name>.schema.json, and is read and
 * written only through this module. No dependency: it checks the part of JSON Schema the schemas use -- type, enum,
 * pattern, minLength, minimum, maximum, items, minItems, uniqueItems, properties, minProperties,
 * required, additionalProperties, $ref into #/$defs -- and refuses a schema with any other keyword (annotations aside).
 *
 * A file's format follows from its schema's name: `config.*` is YAML (lib/yaml.mjs), `ticket`, `document`, `command`
 * and `agent` the YAML frontmatter of a Markdown file, every other JSON. The YAML reader gives every scalar as text and
 * an empty value (`key:` alone) as an empty map; such a value takes the type its schema names before the check:
 * `true` and `false` a boolean, a whole number an integer or a number, an empty value null, else an empty list, else
 * an empty text; an empty text is null where the schema allows null. JSON is checked as it stands.
 *
 * schemaOf(name)                    The schema, read once; schemaPathOf(name) its file.
 * schemaRefOf(name)                 The $schema of a JSON file whose schemas stand in a folder schemas/ beside it.
 * typedText(text, name, where)      The value of a file's text, typed and checked; `where` names the file.
 * readTyped(path, name)             The same for the file at path.
 * typedJson(value, name, where)     Checks value as JSON reads it back and gives its JSON text, for a file written
 *                                   elsewhere than a path (a blob).
 * writeTyped(path, name, value)     Checks value and writes it as JSON, through a temporary file; returns it.
 * readTypedOr(path, name, fallback) The value of the file at path; `fallback` (null) when it is missing or cannot be
 *                                   read. A file that is no JSON or does not match is said on stderr with its path and
 *                                   field, and is `fallback` too: nothing guesses a missing field.
 * readTypedEntries(path, name)      The entries of the JSON list at path whose schema `name` is a list, each checked
 *                                   as a list of one: an entry that does not match is said with its index and left
 *                                   out; [] when the file is missing, no JSON or no list (the last two said).
 * typedLines(text, name, where)     The lines of a JSONL file, each checked against the schema `name`; a line that is
 *                                   no JSON or does not match is said on stderr and left out. readTypedLines(path,
 *                                   name) the same for the file at path, [] when it is missing.
 * appendTyped(path, name, value)    Checks value and appends it as one line of a JSONL file.
 * frontmatterOf(text)               { head, body }: the frontmatter's text (null without one) and the lines after it.
 * TypedError                        What a wrong shape throws: its message names the file and, one line each, the
 *                                   field, what was expected and what stands there; `problems` holds those lines.
 */
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SCHEMAS_FOLDER } from './flow-folder.mjs';
import { readYaml } from './yaml.mjs';

export { SCHEMAS_FOLDER };
export const schemaFileOf = (name) => `${SCHEMAS_FOLDER}/${name}.schema.json`;
export const schemaPathOf = (name) => fileURLToPath(new URL(`../../schemas/${name}.schema.json`, import.meta.url));
// The $schema of a JSON file whose schemas stand in a folder schemas/ beside it, as on the coordination branch.
export const schemaRefOf = (name) => `./schemas/${name}.schema.json`;

const FRONTMATTER = new Set(['ticket', 'document', 'command', 'agent']);
const formatOf = (name) => (FRONTMATTER.has(name) ? 'frontmatter' : name.startsWith('config.') ? 'yaml' : 'json');

export class TypedError extends Error {
  constructor(where, name, problems) {
    super(`${where} does not match its schema (${schemaFileOf(name)}):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.where = where;
    this.problems = problems;
  }
}

const ANNOTATIONS = ['$schema', '$id', '$comment', 'title', 'description', 'default', 'examples'];
const KEYWORDS = new Set([
  ...ANNOTATIONS,
  '$ref',
  '$defs',
  'type',
  'enum',
  'pattern',
  'minLength',
  'minimum',
  'maximum',
  'items',
  'minItems',
  'uniqueItems',
  'properties',
  'minProperties',
  'required',
  'additionalProperties',
]);

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// A key's own schema: `constructor` or `toString` is no property a schema names.
const propertyOf = (schema, key) => (schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined);

function keywordProblems(schema, at, out) {
  if (!isMap(schema)) return out.push(`${at} is no schema`);
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) out.push(`${at}: the keyword ${key} is not one this check knows`);
  for (const [key, sub] of Object.entries(schema.properties ?? {})) keywordProblems(sub, `${at}.properties.${key}`, out);
  for (const [key, sub] of Object.entries(schema.$defs ?? {})) keywordProblems(sub, `${at}.$defs.${key}`, out);
  if (schema.items !== undefined) keywordProblems(schema.items, `${at}.items`, out);
  if (isMap(schema.additionalProperties)) keywordProblems(schema.additionalProperties, `${at}.additionalProperties`, out);
  return out;
}

const schemas = new Map();

export function schemaOf(name) {
  if (!schemas.has(name)) {
    const schema = JSON.parse(readFileSync(schemaPathOf(name), 'utf8'));
    const problems = keywordProblems(schema, schemaFileOf(name), []);
    if (problems.length) throw new Error(problems.join('\n'));
    schemas.set(name, schema);
  }
  return schemas.get(name);
}

function resolved(schema, root) {
  if (schema.$ref === undefined) return schema;
  const name = /^#\/\$defs\/([^/]+)$/.exec(schema.$ref)?.[1];
  const target = name && root.$defs?.[name];
  if (!target) throw new Error(`the schema names ${schema.$ref}, which it does not define`);
  return resolved(target, root);
}

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
};
const fits = (value, type) => typeOf(value) === type || (type === 'number' && typeOf(value) === 'integer');
const typesOf = (schema) => (schema.type === undefined ? null : [].concat(schema.type));

// A value as the YAML reader gives it, in the type its schema names.
function typedValue(value, schema, root) {
  const own = resolved(schema, root);
  const types = typesOf(own);
  // An empty text where a value may be empty is unset, as `key:` alone is.
  if (value === '' && types?.includes('null')) return null;
  if (types && !types.some((type) => fits(value, type))) {
    if (typeof value === 'string') {
      if (types.includes('boolean') && (value === 'true' || value === 'false')) return value === 'true';
      if ((types.includes('integer') || types.includes('number')) && /^-?(?:0|[1-9][0-9]*)$/.test(value)) return Number(value);
      if (types.includes('number') && /^-?(?:0|[1-9][0-9]*)\.[0-9]+$/.test(value)) return Number(value);
    }
    if (isMap(value) && Object.keys(value).length === 0) {
      if (types.includes('null')) return null;
      if (types.includes('array')) return [];
      if (types.includes('string')) return '';
    }
    return value;
  }
  if (Array.isArray(value) && own.items) return value.map((item) => typedValue(item, own.items, root));
  if (isMap(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const sub = propertyOf(own, key) ?? (isMap(own.additionalProperties) ? own.additionalProperties : null);
      out[key] = sub ? typedValue(item, sub, root) : item;
    }
    return out;
  }
  return value;
}

const shown = (value) => {
  if (value === undefined) return 'nothing';
  if (isMap(value)) return Object.keys(value).length ? 'a map' : 'an empty value';
  if (Array.isArray(value)) return value.length ? `the list ${JSON.stringify(value).slice(0, 80)}` : 'an empty list';
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}..."` : text;
};
const TYPE_WORDS = { string: 'a text', integer: 'a whole number', number: 'a number', boolean: 'true or false', object: 'a map', array: 'a list', null: 'an empty value' };
const typeWords = (types) => types.map((type) => TYPE_WORDS[type]).join(' or ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const field = (at, key) => (at ? `${at}.${key}` : key);

function problemsOf(value, schema, root, at, out) {
  const own = resolved(schema, root);
  const say = (expected) => out.push(`${at || 'the file'}: expected ${expected}; found ${shown(value)}`);
  const types = typesOf(own);
  if (types && !types.some((type) => fits(value, type))) return say(typeWords(types));
  if (own.enum && !own.enum.some((one) => same(value, one))) say(`one of ${own.enum.map(shown).join(', ')}`);
  if (typeof value === 'string') {
    if (own.minLength !== undefined && value.length < own.minLength) say(own.minLength === 1 ? 'a text that is not empty' : `a text of ${own.minLength} characters or more`);
    if (own.pattern !== undefined && !new RegExp(own.pattern, 'u').test(value)) say(`a text matching ${own.pattern}`);
  }
  if (typeof value === 'number') {
    if (own.minimum !== undefined && value < own.minimum) say(`a number of ${own.minimum} or more`);
    if (own.maximum !== undefined && value > own.maximum) say(`a number of ${own.maximum} or less`);
  }
  if (Array.isArray(value)) {
    if (own.minItems !== undefined && value.length < own.minItems) say(`a list of ${own.minItems} or more`);
    if (own.uniqueItems && new Set(value.map((one) => JSON.stringify(one))).size !== value.length) say('a list without repeats');
    if (own.items) value.forEach((item, i) => problemsOf(item, own.items, root, `${at}[${i}]`, out));
  }
  if (isMap(value)) {
    if (own.minProperties !== undefined && Object.keys(value).length < own.minProperties) say(`a map of ${own.minProperties} or more keys`);
    for (const key of own.required ?? []) {
      if (!Object.hasOwn(value, key)) out.push(`${field(at, key)}: expected a value, the field is required; found nothing`);
    }
    for (const [key, item] of Object.entries(value)) {
      const sub = propertyOf(own, key);
      if (sub) problemsOf(item, sub, root, field(at, key), out);
      else if (own.additionalProperties === false) {
        // The value of a key no schema names is not shown: a misspelled key may hold a secret.
        const known = Object.keys(own.properties ?? {});
        out.push(`${field(at, key)}: expected no such key (${known.length ? `the keys are ${known.join(', ')}` : 'none is named'}); found it set`);
      } else if (isMap(own.additionalProperties)) problemsOf(item, own.additionalProperties, root, field(at, key), out);
    }
  }
  return out;
}

/** The value checked against the schema `name`; `typed` first gives the YAML reader's text its type. */
export function checkedValue(value, name, where, { typed = false } = {}) {
  const schema = schemaOf(name);
  const out = typed ? typedValue(value, schema, schema) : value;
  const problems = problemsOf(out, schema, schema, '', []);
  if (problems.length) throw new TypedError(where, name, problems);
  return out;
}

export function frontmatterOf(text) {
  const lines = String(text).replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end === -1) return { head: null, body: lines };
  return { head: lines.slice(1, end).join('\n'), body: lines.slice(end + 1) };
}

// Text that is no JSON throws with only the position: the parser's message quotes the text, which may hold a secret.
class NoJsonError extends SyntaxError {}
function parsedJson(text, where) {
  try {
    return JSON.parse(text);
  } catch (error) {
    const at = /position (\d+)/.exec(error.message)?.[1];
    throw new NoJsonError(`${where} is no JSON${at === undefined ? '' : ` (at character ${at})`}`);
  }
}

export function typedText(text, name, where) {
  const format = formatOf(name);
  if (format === 'json') return checkedValue(parsedJson(text, where), name, where);
  if (format === 'yaml') return checkedValue(readYaml(text, where), name, where, { typed: true });
  const { head } = frontmatterOf(text);
  if (head === null) throw new TypedError(where, name, ['the file: expected a frontmatter between two "---" lines at its top; found none']);
  return checkedValue(readYaml(head, where), name, where, { typed: true });
}

export const readTyped = (path, name) => typedText(readFileSync(path, 'utf8'), name, path);

// The value is checked as it is read back: a key whose value is undefined is not written.
export function typedJson(value, name, where) {
  const text = JSON.stringify(value, null, 2);
  checkedValue(text === undefined ? undefined : JSON.parse(text), name, where);
  return `${text}\n`;
}

export function writeTyped(path, name, value) {
  const text = typedJson(value, name, path);
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
  return value;
}

// What a file that is no JSON or does not match its schema says on stderr, with its path and field.
export const shapeProblem = (error) => (error instanceof TypedError || error instanceof NoJsonError ? error.message : null);

const sayProblem = (error) => {
  const said = shapeProblem(error);
  if (said) process.stderr.write(`[flow] ${said}\n`);
};

export function readTypedOr(path, name, fallback = null) {
  try {
    return readTyped(path, name);
  } catch (error) {
    sayProblem(error);
    return fallback;
  }
}

export function readTypedEntries(path, name) {
  let list;
  try {
    list = parsedJson(readFileSync(path, 'utf8'), path);
  } catch (error) {
    sayProblem(error);
    return [];
  }
  if (!Array.isArray(list)) return readTypedOr(path, name, []);
  return list.filter((entry, index) => {
    try {
      checkedValue([entry], name, `${path}, entry ${index}`);
      return true;
    } catch (error) {
      sayProblem(error);
      return false;
    }
  });
}

export function typedLines(text, name, where) {
  const out = [];
  String(text)
    .split('\n')
    .forEach((line, index) => {
      if (!line.trim()) return;
      const at = `${where}:${index + 1}`;
      try {
        out.push(checkedValue(parsedJson(line, at), name, at));
      } catch (error) {
        sayProblem(error);
      }
    });
  return out;
}

export function readTypedLines(path, name) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  return typedLines(text, name, path);
}

export function appendTyped(path, name, value) {
  const line = JSON.stringify(value);
  checkedValue(line === undefined ? undefined : JSON.parse(line), name, path);
  appendFileSync(path, `${line}\n`);
  return value;
}
