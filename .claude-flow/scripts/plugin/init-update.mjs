// managed by the flow -- an update replaces this file
import { isDeepStrictEqual } from 'node:util';

import { YamlError, readYaml } from '../lib/yaml.mjs';

const KEY = /^([A-Za-z0-9_][A-Za-z0-9_.-]*)[ \t]*:(?:[ \t]|$)/;
const indentOf = (line) => line.length - line.trimStart().length;
const isBlank = (line) => line.trim() === '';
const isComment = (line) => line.trim().startsWith('#');
const LIST = '[]';

/** Every key line of a map in the text, with its dotted path and the lines its block spans: its own comment above it, its value and children below. */
function keyBlocks(lines) {
  const blocks = [];
  const stack = [];
  lines.forEach((line, index) => {
    if (isBlank(line) || isComment(line) || line.trim() === '---') return;
    const indent = indentOf(line);
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const trimmed = line.trim();
    if (/^-(?:\s|$)/.test(trimmed)) {
      stack.push({ indent, key: LIST });
      return;
    }
    const key = KEY.exec(trimmed)?.[1];
    if (!key) return;
    stack.push({ indent, key });
    blocks.push({ path: stack.map((entry) => entry.key).join('.'), key, index, indent });
  });
  for (const block of blocks) {
    let end = block.index + 1;
    while (end < lines.length && (isBlank(lines[end]) || isComment(lines[end]) || indentOf(lines[end]) > block.indent)) end += 1;
    while (end > block.index + 1 && (isBlank(lines[end - 1]) || (isComment(lines[end - 1]) && indentOf(lines[end - 1]) <= block.indent))) end -= 1;
    let start = block.index;
    while (start > 0 && isComment(lines[start - 1]) && indentOf(lines[start - 1]) === block.indent) start -= 1;
    Object.assign(block, { start, end });
  }
  // a key inside a list item is part of a value, never a key of the map the update compares
  return blocks.filter((block) => !block.path.split('.').includes(LIST));
}

const parentOf = (path) => path.split('.').slice(0, -1).join('.');
const valueAt = (tree, path) => path.split('.').reduce((node, key) => (node && typeof node === 'object' && !Array.isArray(node) ? node[key] : undefined), tree);

function setAt(tree, path, value) {
  const keys = path.split('.');
  let node = tree;
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== 'object' || Array.isArray(node[key])) node[key] = {};
    node = node[key];
  }
  node[keys.at(-1)] = value;
}

const ending = (line) => (line.endsWith('\r') ? '\r' : '');
const withEnd = (line, eol) => (isBlank(line) ? eol : `${line.replace(/\r$/, '')}${eol}`);

export class UpdateError extends Error {}

/** The keys of `template` that `text` lacks, each its dotted path, the topmost one of a missing branch alone; null when `text` cannot be read. */
export function missingKeys(text, template) {
  try {
    readYaml(text);
  } catch (error) {
    if (error instanceof YamlError) return null;
    throw error;
  }
  const held = new Set(keyBlocks(String(text).split('\n')).map((block) => block.path));
  const missing = [];
  for (const { path } of keyBlocks(String(template).split('\n'))) {
    if (held.has(path) || missing.some((top) => path.startsWith(`${top}.`))) continue;
    missing.push(path);
  }
  return missing;
}

/**
 * The text with every key of `template` it lacks, each with the template's comment above it and its children, at the
 * indent of its siblings, after the sibling the template puts before it, else before the one it puts after it, else
 * at the end of its parent; a key the template puts at the top is set off by a blank line. Nothing else changes: the
 * rewrite must read, read every key it held as before and every key it adds as the template has it, and `check` must
 * take it, or it throws UpdateError and writes nothing.
 */
export function addMissingKeys(text, template, { check = () => {} } = {}) {
  const before = readYaml(text);
  const paths = missingKeys(text, template);
  if (!paths.length) return { added: [], text: String(text) };
  const model = String(template).split('\n');
  const modelBlocks = keyBlocks(model);
  const source = String(text);
  const eol = ending(source.split('\n').find((line) => line !== '') ?? '');
  // a file without a final line end takes one while the keys go in, so its last line keeps its own, and loses it after
  const whole = source === '' || source.endsWith('\n');
  const lines = (whole ? source : `${source}${eol}\n`).split('\n');
  for (const path of paths) {
    const own = modelBlocks.find((block) => block.path === path);
    const parent = parentOf(path);
    const siblings = modelBlocks.filter((block) => parentOf(block.path) === parent);
    const at = siblings.indexOf(own);
    const blocks = keyBlocks(lines);
    const find = (wanted) => blocks.find((block) => block.path === wanted.path);
    const previous = siblings.slice(0, at).reverse().map(find).find(Boolean);
    const next = siblings.slice(at + 1).map(find).find(Boolean);
    const home = parent ? blocks.find((block) => block.path === parent) : null;
    const held = blocks.filter((block) => parentOf(block.path) === parent);
    const indent = held.length ? held[0].indent : home ? home.indent + (own.indent - (modelBlocks.find((block) => block.path === parent)?.indent ?? 0)) : 0;
    const shift = indent - own.indent;
    const body = model.slice(own.start, own.end).map((line) => (isBlank(line) ? '' : `${' '.repeat(Math.max(0, indentOf(line) + shift))}${line.trimStart()}`));
    let where;
    if (previous) where = previous.end;
    else if (next) where = next.start;
    else if (home) where = home.end;
    else {
      where = lines.length;
      while (where > 0 && isBlank(lines[where - 1])) where -= 1;
    }
    // a key at the top stands between blank lines, as the template sets its keys apart
    const inserted = parent ? body : [...(where > 0 && !isBlank(lines[where - 1]) ? [''] : []), ...body, ...(where < lines.length && !isBlank(lines[where]) ? [''] : [])];
    lines.splice(where, 0, ...inserted.map((line) => withEnd(line, eol)));
  }
  const joined = lines.join('\n');
  const out = whole ? joined : joined.slice(0, joined.length - eol.length - 1);
  let after;
  try {
    after = readYaml(out);
  } catch (error) {
    if (error instanceof YamlError) throw new UpdateError(`the rewrite would not read (${String(error.message).split('\n')[0]})`);
    throw error;
  }
  const wanted = structuredClone(before);
  const shaped = readYaml(template);
  for (const path of paths) setAt(wanted, path, valueAt(shaped, path));
  if (!isDeepStrictEqual(after, wanted)) throw new UpdateError('the rewrite would change a key it keeps, or not read a key it adds as the template has it');
  try {
    check(out);
  } catch (error) {
    // A schema's refusal names its problems on the lines after its first: every line counts, on one line.
    const said = String(error.message ?? error).split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
    throw new UpdateError(`the rewrite would not pass the file's check (${said})`);
  }
  return { added: paths, text: out };
}
