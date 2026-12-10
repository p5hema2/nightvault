// managed by the flow -- an update replaces this file
import { el } from './shared.js';
import { ticketLinkPatternOf } from './verbs.mjs';


const PREFIX = /^[A-Z][A-Za-z]+$/;
const TICKET_PREFIX = /^([A-Z][A-Za-z]+)-[1-9]\d*$/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})\s*[\w-]*\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|svg)$/i;

const INLINE = [
    '\\\\([\\\\`*_{}\\[\\]()#+.!|<>-])',
    '`([^`]+)`',
    '!\\[([^\\]]*)\\]\\(([^)\\s]+)\\)',
    '\\[((?:[^\\]\\\\]|\\\\.)+)\\]\\(([^)\\s]+)\\)',
    '\\*\\*(.+?)\\*\\*',
    '(?<![\\w*])\\*(?![\\s*])(.+?)(?<![\\s*])\\*(?![\\w*])',
    '(?<!\\w)_(?![\\s_])(.+?)(?<![\\s_])_(?!\\w)',
].join('|');

const slugOf = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

export const ticketFileUrl = (ticketId, path) =>
  `/api/ticket-file?id=${encodeURIComponent(ticketId)}&path=${encodeURIComponent(path)}`;

function image(alt, target, ctx) {
  const path = target.replace(/^\.\//, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/') || !IMAGE_EXTENSIONS.test(path) || !ctx.ticketId) {
    return el('span', { class: 'md-plain', title: target }, alt ? `[image: ${alt}]` : '[image]');
  }
  const node = el('img', { class: 'md-img', src: ticketFileUrl(ctx.ticketId, path), alt, loading: 'lazy' });
  node.addEventListener('error', () => node.replaceWith(el('span', { class: 'md-plain', title: target }, `[image not found: ${alt || path}]`)));
  return node;
}

const ticketLinkOf = (ctx) => ticketLinkPatternOf(PREFIX.test(ctx.prefix ?? '') ? ctx.prefix : TICKET_PREFIX.exec(ctx.ticketId ?? '')?.[1]);

function link(label, target, ctx) {
  const children = inline(label, ctx);
  if (/^https?:\/\//i.test(target)) {
    return el('a', { href: target, target: '_blank', rel: 'noopener noreferrer' }, children);
  }
  const ticket = ticketLinkOf(ctx).exec(target);
  if (ticket && !/^[a-z][a-z0-9+.-]*:/i.test(target)) {
    return el('a', { href: '#', dataset: { openTicket: ticket[1] }, title: `Open ${ticket[1]}` }, children);
  }
  const path = target.replace(/^\.\//, '').replace(/#.*$/, '');
  if (ctx.ticketId && !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.startsWith('/') && IMAGE_EXTENSIONS.test(path)) {
    return el('a', { href: ticketFileUrl(ctx.ticketId, path), target: '_blank', rel: 'noopener noreferrer' }, children);
  }
  if (target.startsWith('#')) {
    return el('a', { href: '#', dataset: { anchor: target.slice(1) } }, children);
  }
  return el('span', { class: 'md-plain', title: target }, children);
}

export function inline(source, ctx = {}) {
  const out = [];
  let last = 0;
  const pattern = new RegExp(INLINE, 'g');
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match.index > last) out.push(source.slice(last, match.index));
    last = match.index + match[0].length;
    const [, escaped, code, alt, imageTarget, label, target, bold, star, underscore] = match;
    if (escaped !== undefined) out.push(escaped);
    else if (code !== undefined) out.push(el('code', {}, code));
    else if (imageTarget !== undefined) out.push(image(alt, imageTarget, ctx));
    else if (target !== undefined) out.push(link(label, target, ctx));
    else if (bold !== undefined) out.push(el('strong', {}, inline(bold, ctx)));
    else out.push(el('em', {}, inline(star ?? underscore, ctx)));
  }
  if (last < source.length) out.push(source.slice(last));
  return out;
}

const widthOf = (spaces) => spaces.replace(/\t/g, '    ').length;
const indentOf = (line) => widthOf(/^\s*/.exec(line)[0]);

function splitRow(line) {
  const cells = [];
  let buffer = '';
  let inCode = false;
  const trimmed = line.trim().replace(/^\|/, '');
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (c === '\\' && trimmed[i + 1] === '|') {
      buffer += '|';
      i++;
    } else if (c === '`') {
      inCode = !inCode;
      buffer += c;
    } else if (c === '|' && !inCode) {
      cells.push(buffer.trim());
      buffer = '';
    } else buffer += c;
  }
  if (buffer.trim() || !/\|\s*$/.test(line)) cells.push(buffer.trim());
  return cells;
}

const startsBlock = (line, next) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  RULE.test(line) ||
  LIST.test(line) ||
  /^\s*>/.test(line) ||
  (line.trim().startsWith('|') && next !== undefined && TABLE_SEPARATOR.test(next));

function parseList(lines, start, ctx) {
  const first = LIST.exec(lines[start]);
  const baseIndent = widthOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const list = el(ordered ? 'ol' : 'ul');
  if (ordered && Number.parseInt(first[2], 10) !== 1) list.setAttribute('start', String(Number.parseInt(first[2], 10)));
  let i = start;
  while (i < lines.length) {
    const match = LIST.exec(lines[i]);
    if (!match || widthOf(match[1]) < baseIndent || /\d/.test(match[2]) !== ordered) break;
    let text = match[3];
    const item = el('li');
    let nested = false;
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && indentOf(lines[j]) > baseIndent) {
          i = j;
          continue;
        }
        break;
      }
      const sub = LIST.exec(line);
      if (sub && widthOf(sub[1]) > baseIndent) {
        if (text) item.append(el('span', {}, inline(text, ctx)));
        text = '';
        const parsed = parseList(lines, i, ctx);
        item.append(parsed.node);
        nested = true;
        i = parsed.next;
        continue;
      }
      if (sub || FENCE.test(line) || HEADING.test(line)) break;
      if (indentOf(line) <= baseIndent && !text && !nested) break;
      if (nested) {
        if (indentOf(line) <= baseIndent) break;
        item.append(el('p', {}, inline(line.trim(), ctx)));
      } else text = text ? `${text} ${line.trim()}` : line.trim();
      i++;
    }
    if (text) item.prepend(...(nested ? [el('span', {}, inline(text, ctx))] : inline(text, ctx)));
    list.append(item);
  }
  return { node: list, next: i };
}

function parseTable(lines, start, ctx) {
  const header = splitRow(lines[start]);
  let i = start + 2;
  const rows = [];
  while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(splitRow(lines[i++]));
  const table = el(
    'table',
    {},
    el('thead', {}, el('tr', {}, header.map((cell) => el('th', { scope: 'col' }, inline(cell, ctx))))),
    el(
      'tbody',
      {},
      rows.map((row) => el('tr', {}, header.map((_, column) => el('td', {}, inline(row[column] ?? '', ctx))))),
    ),
  );
  return { node: el('div', { class: 'scroll' }, table), next: i };
}

export function renderMarkdown(source, ctx = {}) {
  const root = el('div', { class: 'md' });
  const lines = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const code = [];
      i++;
      const closes = (text) => {
        const close = FENCE.exec(text);
        return close !== null && close[1][0] === fence[1][0] && close[1].length >= fence[1].length && text.replace(/[\s`~]/g, '') === '';
      };
      while (i < lines.length && !closes(lines[i])) code.push(lines[i++]);
      i++;
      root.append(el('pre', {}, el('code', {}, code.join('\n'))));
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      root.append(el(`h${heading[1].length}`, { id: `md-${slugOf(heading[2])}` }, inline(heading[2], ctx)));
      i++;
      continue;
    }
    if (RULE.test(line) && !LIST.test(line)) {
      root.append(el('hr'));
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const parsed = parseTable(lines, i, ctx);
      root.append(parsed.node);
      i = parsed.next;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ''));
      const inner = renderMarkdown(quoted.join('\n'), ctx);
      inner.className = '';
      root.append(el('blockquote', {}, ...inner.childNodes));
      continue;
    }
    if (LIST.test(line)) {
      const parsed = parseList(lines, i, ctx);
      root.append(parsed.node);
      i = parsed.next;
      continue;
    }
    const paragraph = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) paragraph.push(lines[i++].trim());
    root.append(el('p', {}, inline(paragraph.join(' '), ctx)));
  }
  return root;
}
