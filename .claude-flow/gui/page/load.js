// managed by the flow -- an update replaces this file
import { el, lanesOf, loadMarks, loadText, loadTipNote, useIcon } from './shared.js';

const GIB = 1024 ** 3;
const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
const cpuText = (value) => (isNum(value) ? `${Math.round(value)} %` : '–');
const memoryText = (bytes) => (isNum(bytes) ? `${(bytes / GIB).toFixed(1)} GB` : '–');
const pair = (part) => `CPU ${cpuText(part.cpu)} · ${memoryText(part.memory)}`;

export function loadOf(state, kind, id) {
  const loads = state?.loads;
  if (!loads) return null;
  if (kind === 'ticket') return loads.tickets?.[id] ?? null;
  const own = lanesOf(state)
    .filter((one) => one.kind === 'section' && (one.block ?? one.section) === id)
    .map((one) => loads.lanes?.[one.id])
    .filter(Boolean);
  return own.sort((a, b) => b.memory - a.memory)[0] ?? null;
}

function markOf(state, kind, id, load) {
  const marks = loadMarks(state);
  if (!marks.size) return null;
  const ids = kind === 'ticket' ? [id] : (load?.tickets ?? []);
  for (const one of ids) {
    const mark = marks.get(one);
    if (mark?.words) return mark.words;
  }
  return null;
}

function tipOf(state, load, kind) {
  const { parts = {} } = load;
  const lines = [];
  if (kind === 'section' && load.tickets?.length) lines.push(`Tickets: ${load.tickets.join(', ')}`);
  lines.push(parts.processes ? `Worktree: ${pair(parts.processes)}` : 'Worktree: not read');
  lines.push(parts.containers ? `Sandbox (${parts.containers.count} parts): ${pair(parts.containers)}` : 'Sandbox: not read, or none');
  lines.push(parts.session ? `Session: ${pair(parts.session)}` : 'Session: none running');
  lines.push(loadTipNote(state));
  return lines.join('\n');
}

function fill(node, state) {
  const { loadKind: kind, loadId: id } = node.dataset;
  const load = loadOf(state, kind, id);
  const text = load ? loadText(load) : '';
  const mark = load ? markOf(state, kind, id, load) : null;
  const tip = load ? tipOf(state, load, kind) : '';
  const shown = JSON.stringify([text, mark, tip]);
  if (node.dataset.shown === shown) return;
  node.dataset.shown = shown;
  node.classList.toggle('marked', Boolean(mark));
  node.classList.toggle('tone-attn', Boolean(mark));
  if (tip) node.title = tip;
  else node.removeAttribute('title');
  node.replaceChildren(
    ...(load
      ? [
          mark ? useIcon('attn', { size: 12, cls: 'load-ic' }) : null,
          el('span', { class: 'load-num' }, text),
          mark ? el('span', { class: 'load-mark' }, ` · ${mark}`) : null,
        ].filter(Boolean)
      : []),
  );
  if (load) node.setAttribute('aria-label', `Load: ${text.replace(/^load /, '')}${mark ? `; ${mark}` : ''}`);
  else node.removeAttribute('aria-label');
}

export function loadCell(state, kind, id, className) {
  const node = el('span', { class: `load ${className}`, dataset: { loadKind: kind, loadId: id } });
  fill(node, state);
  return node;
}

document.addEventListener('board:state', (event) => {
  for (const node of document.querySelectorAll('.load[data-load-kind]')) fill(node, event.detail.state);
});
