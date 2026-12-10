// managed by the flow -- an update replaces this file
/**
 * The flow's own YAML reader, with no dependency: it reads the subset of YAML the flow's files use and refuses the
 * rest (the rules' setup/05-config.md). Every scalar comes back as a string and a bracket list as an array of strings;
 * a key with no value holds the map, or the block list, that stands under it, an empty map when nothing does.
 *
 * What it reads:
 * - `key: value` lines with an unquoted key (letters, digits and `_`, then also `.` and `-`). Maps nest by indentation
 *   with spaces, siblings at one column. A `---` line before the first key is skipped.
 * - Blank and comment lines, and a ` #` comment after a value.
 * - Values plain, in single quotes (`''` for a quote) or in double quotes (escapes `\\ \" \n \t \r \0 \/`), each on
 *   its line.
 * - A list in brackets on one line, split at commas. Only single quotes quote an item there; each item is trimmed and
 *   an empty one dropped.
 * - A block list: a key with no value, then `- <value>` lines indented deeper. An unquoted item that is itself a
 *   `key: value` line starts a map, whose further keys stand at the column of its first key.
 *
 * Anything else throws a YamlError naming the file, the line number and the line: a tab in the indentation or between
 * `-` and a key, siblings at different columns, a key named twice, `key:` lines and `- ` items under one key, an item
 * under no key or without a value, a bracket list as an item, a block value (`|`, `>`), a plain value starting with
 * `{`, `&`, `*` or `!`, an unknown escape, a quote or a bracket not closed on its line, text after a closing quote,
 * any other line.
 *
 * readYaml(text, where = '<yaml>')     The map read from text; where names the file in an error.
 * readFlowList(raw)                    The items of one bracket list, as above. Throws nothing.
 * doubleQuotedOr(raw, fallback = raw)  The value of raw read as a double-quoted value, its first character the
 *                                      opening quote, or fallback when it is not a well-formed one.
 * YamlError                            What every refusal throws.
 */
export class YamlError extends Error {}

export function readFlowList(raw) {
  const inner = raw.replace(/^\[/, '').replace(/\]$/, '').trim();
  if (!inner) return [];
  const out = [];
  let buffer = '';
  let inQuote = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "'") {
      if (inQuote && inner[i + 1] === "'") {
        buffer += "'";
        i++;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (c === ',' && !inQuote) {
      out.push(buffer.trim());
      buffer = '';
      continue;
    }
    buffer += c;
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out.filter(Boolean);
}

const KEY_LINE = /^([A-Za-z0-9_][A-Za-z0-9_.-]*)[ \t]*:(?:[ \t]+(.*))?$/;
const DOUBLE_ESCAPES = { '\\': '\\', '"': '"', n: '\n', t: '\t', r: '\r', '0': '\0', '/': '/' };

const restIsComment = (rest) => rest.trim() === '' || /^\s+#/.test(rest);

function singleQuoted(raw, fail) {
  let value = '';
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] !== "'") {
      value += raw[i];
      continue;
    }
    if (raw[i + 1] === "'") {
      value += "'";
      i++;
      continue;
    }
    if (!restIsComment(raw.slice(i + 1))) fail('text after the closing quote');
    return value;
  }
  return fail('a single-quoted value is never closed on its line');
}

function doubleQuoted(raw, fail) {
  let value = '';
  for (let i = 1; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\') {
      const next = raw[i + 1];
      if (!(next in DOUBLE_ESCAPES)) fail(`the escape \\${next ?? ''} is not one this reader knows (\\\\ \\" \\n \\t \\r \\0 \\/)`);
      value += DOUBLE_ESCAPES[next];
      i++;
      continue;
    }
    if (c === '"') {
      if (!restIsComment(raw.slice(i + 1))) fail('text after the closing quote');
      return value;
    }
    value += c;
  }
  return fail('a double-quoted value is never closed on its line');
}

export function doubleQuotedOr(raw, fallback = raw) {
  try {
    return doubleQuoted(raw, (why) => {
      throw new YamlError(why);
    });
  } catch (error) {
    if (error instanceof YamlError) return fallback;
    throw error;
  }
}

function scalar(raw, fail) {
  if (raw.startsWith("'")) return singleQuoted(raw, fail);
  if (raw.startsWith('"')) return doubleQuoted(raw, fail);
  const comment = raw.search(/\s#/);
  const value = (comment === -1 ? raw : raw.slice(0, comment)).trim();
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) fail('a list in brackets is never closed on its line');
    return readFlowList(value);
  }
  if (/^[|>]/.test(value)) fail('a block value (| or >) is not read here; write the value on one line');
  if (/^[{&*!]/.test(value)) fail(`a value starting with ${value[0]} is not read here; quote it`);
  return value;
}

export function readYaml(text, where = '<yaml>') {
  const root = {};
  const stack = [{ indent: -1, map: root, childIndent: null }];
  const lines = String(text).split(/\r?\n/);
  let seen = false;
  lines.forEach((line, index) => {
    const fail = (why) => {
      throw new YamlError(`${where}:${index + 1}: ${why}: ${JSON.stringify(line)}`);
    };
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;
    if (!seen && trimmed === '---') {
      seen = true;
      return;
    }
    seen = true;
    const lead = /^[ \t]*/.exec(line)[0];
    if (lead.includes('\t')) fail('a tab indents this line; indent with spaces');
    const indent = lead.length;
    const item = /^-(?:[ \t]+(.*))?$/.exec(trimmed);
    if (item) {
      while (stack.at(-1).indent >= indent) stack.pop();
      const owner = stack.at(-1);
      if (owner.owner === undefined) fail('a "- " item stands under no key');
      if (owner.childIndent === null) owner.childIndent = indent;
      else if (owner.childIndent !== indent) fail(`indented by ${indent} spaces, its siblings by ${owner.childIndent}`);
      if (!owner.list && Object.keys(owner.map).length > 0) fail('"key:" lines and "- " items under one key');
      const raw = (item[1] ?? '').trim();
      if (raw === '' || raw.startsWith('#')) fail('a "- " item without a value');
      if (!owner.list) {
        owner.list = [];
        owner.owner[owner.key] = owner.list;
      }
      if (!/^['"]/.test(raw) && KEY_LINE.test(raw)) {
        const map = {};
        owner.list.push(map);
        const column = indent + trimmed.length - raw.length;
        if (trimmed.slice(0, column - indent).includes('\t')) fail('a tab stands between "-" and the key; use spaces');
        stack.push({ indent, map, childIndent: column });
        keyLine(column, raw, fail);
        return;
      }
      const value = scalar(raw, fail);
      if (Array.isArray(value)) fail('a list inside a list is not read here');
      owner.list.push(value);
      return;
    }
    keyLine(indent, trimmed, fail);
  });
  return root;

  function keyLine(indent, trimmed, fail) {
    const match = KEY_LINE.exec(trimmed);
    if (!match) fail('not a "key: value" line');
    const [, key, raw = ''] = match;
    while (stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1);
    if (parent.list) fail('"key:" lines and "- " items under one key');
    if (parent.childIndent === null) parent.childIndent = indent;
    else if (parent.childIndent !== indent) fail(`indented by ${indent} spaces, its siblings by ${parent.childIndent}`);
    if (Object.hasOwn(parent.map, key)) fail(`the key ${key} is named twice`);
    const value = raw.trim();
    if (value === '' || value.startsWith('#')) {
      const map = {};
      parent.map[key] = map;
      stack.push({ indent, map, childIndent: null, owner: parent.map, key });
      return;
    }
    parent.map[key] = scalar(value, fail);
  }
}
