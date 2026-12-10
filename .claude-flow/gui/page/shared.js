// managed by the flow -- an update replaces this file
import { claimChipOf } from './who.mjs';
import { STATUS_ORDER, STATUS_WORDS, TONES, phaseText, spanText, statusTip, statusWord } from './words.mjs';

export * from './words.mjs';
export * from './attention.mjs';

export const tabs = [];
export function registerTab(tab) {
  if (!tabs.some((known) => known.id === tab.id)) tabs.push(tab);
}

let drawingHold = false;
export const drawingHeld = () => drawingHold;
export function holdDrawing(on) {
  drawingHold = on;
  if (!on) document.dispatchEvent(new CustomEvent('board:release'));
}
export const pollNow = () => document.dispatchEvent(new CustomEvent('board:poll'));

const NOTE_KEPT_MS = 12_000;
let noteTimer = null;

export function hideNote() {
  const noteEl = document.getElementById('plan-note');
  clearTimeout(noteTimer);
  noteEl.hidden = true;
  noteEl.replaceChildren();
}

const NOTE_TONES = { ok: 'ok', bad: 'bad', attn: 'attn' };

export function say(kind, words, { lead = null, show = null } = {}) {
  const noteEl = document.getElementById('plan-note');
  clearTimeout(noteTimer);
  const tone = NOTE_TONES[kind] ?? 'attn';
  const close = el(
    'button',
    { type: 'button', class: 'btn icon plan-note-x', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: () => hideNote() },
    useIcon('close'),
  );
  noteEl.className = `plan-note ${kind} tone-${tone}`;
  noteEl.setAttribute('role', tone === 'bad' ? 'alert' : 'status');
  noteEl.replaceChildren(
    toneIcon(tone, { size: 16, label: false }),
    el(
      'span',
      { class: 'plan-note-text' },
      lead ? el('b', {}, lead, ' ') : null,
      words,
      show ? [' ', el('button', { type: 'button', class: 'btn lk', onclick: () => show() }, 'Show it')] : null,
      kind === 'ok' ? el('span', { class: 'muted' }, ' · hides in 12 s') : null,
    ),
    close,
  );
  noteEl.hidden = false;
  if (kind === 'ok') noteTimer = setTimeout(hideNote, NOTE_KEPT_MS);
}

const CHOICES_KEY = 'board-choices';
const choices = new Map(readChoices());
function readChoices() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CHOICES_KEY) ?? 'null');
    return kept && typeof kept === 'object' ? Object.entries(kept) : [];
  } catch {
    return [];
  }
}
export function stored(key, fallback = null) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
export function remember(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
  }
}

export const choice = (key) => choices.get(key);
export function setChoice(key, value) {
  choices.set(key, value);
  try {
    sessionStorage.setItem(CHOICES_KEY, JSON.stringify(Object.fromEntries(choices)));
  } catch {
  }
}

export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') for (const [name, data] of Object.entries(value)) node.dataset[name] = String(data);
    else if (key === 'style') for (const [name, css] of Object.entries(value)) node.style.setProperty(name, String(css));
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
}

const SVG = 'http://www.w3.org/2000/svg';
const SIZES = { 12: 's12', 14: 's14', 16: null, 18: 's18', 20: 's20' };

export function useIcon(name, { size = 16, cls = null, label = null, spin = false } = {}) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', ['ic', SIZES[size], spin ? 'spin' : null, cls].filter(Boolean).join(' '));
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    const title = document.createElementNS(SVG, 'title');
    title.textContent = label;
    svg.append(title);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#${String(name).startsWith('i-') ? name : `i-${name}`}`);
  svg.append(use);
  return svg;
}

export function toneIcon(tone, { size = 16, label = true, cls = null } = {}) {
  const known = TONES[tone] ?? TONES.unknown;
  return useIcon(known.icon, {
    size,
    cls: ['t-ic', cls].filter(Boolean).join(' '),
    label: label === true ? known.word : label || null,
    spin: tone === 'run',
  });
}

export const toneClass = (tone) => (TONES[tone] ? TONES[tone].class : null);

export function cnt(value, { tone = null, st = null, kind = null, icon = null, label = null, cls = null } = {}) {
  const shown = typeof value === 'number' ? value.toLocaleString('en') : value;
  return el(
    'span',
    {
      class: ['cnt', kind, tone ? toneClass(tone) : null, st ? `st-${st}` : null, cls].filter(Boolean).join(' '),
      'aria-label': label,
    },
    icon ? useIcon(icon, { size: 12 }) : null,
    shown,
  );
}

export function seg({ n, word, tone = null, st = null, hollow = false, pressed = null, title = null, label = null, focus = null, dataset = null, onclick = null, cls = null } = {}) {
  return el(
    'button',
    {
      type: 'button',
      class: ['seg', tone ? toneClass(tone) : null, st ? `st-${st}` : null, cls].filter(Boolean).join(' '),
      'aria-pressed': pressed === null ? null : String(Boolean(pressed)),
      'aria-label': label,
      title,
      'data-focus': focus,
      dataset,
      onclick,
    },
    el('span', { class: hollow ? 'dot hollow' : 'dot', 'aria-hidden': 'true' }),
    el('span', { class: 'n' }, typeof n === 'number' ? n.toLocaleString('en') : n),
    word ? el('span', { class: 'w' }, word) : null,
  );
}

export function segs(children, { lead = null, attn = false, tail = null, cls = null, label = null } = {}) {
  return el(
    'div',
    { class: ['segs', cls].filter(Boolean).join(' '), role: label ? 'group' : null, 'aria-label': label },
    lead ? el('span', { class: attn ? 'segs-lead attn' : 'segs-lead' }, lead) : null,
    children,
    tail ? el('span', { class: 'seg-tail' }, tail) : null,
  );
}

function foldButton({ open = true, controls = null, name = 'the area', labels = null, focus = null, hide = true, onToggle = null }) {
  const words = (shown) => (labels ? labels[shown ? 0 : 1] : `${shown ? 'Fold' : 'Unfold'} ${name}`);
  const button = el(
    'button',
    {
      type: 'button',
      class: 'ah-fold',
      'aria-expanded': String(Boolean(open)),
      'aria-controls': controls,
      'aria-label': words(open),
      title: words(open),
      'data-focus': focus ?? (controls ? `fold:${controls}` : null),
    },
    useIcon('chev'),
  );
  button.addEventListener('click', (event) => {
    const next = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(next));
    button.setAttribute('aria-label', words(next));
    button.title = words(next);
    const body = controls && hide ? document.getElementById(controls) : null;
    if (body) body.hidden = !next;
    onToggle?.(next, event);
  });
  return button;
}

const asNodes = (value) => (value === null || value === undefined || value === false ? null : value);

export function areaHead({
  level = 1,
  name,
  question = null,
  count = null,
  tools = null,
  tone = null,
  answer = null,
  answerClass = null,
  facts = null,
  more = null,
  explain = null,
  after = null,
  fold = null,
  folded = null,
  headingId = null,
  cls = null,
  dataset = null,
} = {}) {
  const title = el(
    level === 1 ? 'h2' : 'h3',
    { class: 'ah-title', id: headingId, tabindex: '-1' },
    el('span', {}, name),
    question ? el('span', { class: 'ah-q' }, question) : null,
  );
  const countNode = count === null || count === undefined ? null : count instanceof Node ? count : cnt(count, { tone: 'idle' });
  const toolNodes = asNodes(tools);
  const foldedNodes = [asNodes(folded)].flat().filter(Boolean);
  const moreNode = asNodes(more);
  const headId = headingId ? `${headingId}-head` : null;
  const headFold = fold?.head
    ? {
        ...fold,
        hide: false,
        controls: fold.controls ?? headId,
        onToggle: (next, event) => {
          event.currentTarget.closest('.ah')?.setAttribute('data-fold', next ? 'open' : 'folded');
          fold.onToggle?.(next, event);
        },
      }
    : fold;
  return el(
    'header',
    {
      id: fold?.head ? headId : null,
      class: ['ah', fold ? 'has-fold' : null, cls].filter(Boolean).join(' '),
      'data-level': String(level),
      'data-fold': fold?.head ? (fold.open === false ? 'folded' : 'open') : null,
      dataset,
    },
    headFold ? foldButton(headFold) : null,
    el(
      'div',
      { class: 'ah-row' },
      title,
      countNode,
      toolNodes ? el('div', { class: 'ah-tools' }, toolNodes) : null,
      foldedNodes.length ? el('div', { class: 'ah-folded' }, foldedNodes[0]) : null,
      foldedNodes.length > 1 ? el('div', { class: 'ah-folded' }, foldedNodes.slice(1)) : null,
    ),
    answer === null || answer === undefined
      ? null
      : el(
          'div',
          {
            class: ['ah-answer', tone ? toneClass(tone) : null, answerClass].filter(Boolean).join(' '),
            title: fold?.head ? (typeof answer === 'string' ? answer : answer.title || answer.textContent) : null,
          },
          tone ? toneIcon(tone, { size: 18 }) : null,
          typeof answer === 'string' ? el('span', {}, answer) : answer,
        ),
    moreNode
      ? moreNode instanceof Element && moreNode.classList.contains('ah-more')
        ? moreNode
        : el('div', { class: 'ah-more' }, moreNode)
      : null,
    asNodes(facts) ? el('p', { class: 'ah-facts' }, facts) : null,
    asNodes(explain) ? el('p', { class: 'ah-explain' }, useIcon('info', { size: 14 }), el('span', {}, explain)) : null,
    asNodes(after),
  );
}

export function partsNode(parts) {
  if (parts === null || parts === undefined || parts === false) return null;
  if (Array.isArray(parts)) return parts.map(partsNode);
  if (parts instanceof Node) return parts;
  if (typeof parts !== 'object') return String(parts);
  if ('span' in parts) return spanTime(parts.span);
  if ('ago' in parts) return ago(parts.ago);
  if ('b' in parts) return el('b', {}, String(parts.b));
  if ('ticket' in parts) return el('b', { class: 'tref' }, String(parts.ticket));
  if ('folder' in parts) {
    const folder = parts.folder ?? {};
    return el('span', { class: 'fold-name', title: folder.title ?? null }, useIcon('folder', { size: 12 }), String(folder.name ?? folder));
  }
  return null;
}

const FLASH_MS = 1500;
const flashTimers = new WeakMap();
export function flash(node) {
  if (!(node instanceof Element)) return;
  clearTimeout(flashTimers.get(node));
  node.classList.remove('flash');
  if (node.offsetWidth >= 0) node.classList.add('flash');
  flashTimers.set(
    node,
    setTimeout(() => node.classList.remove('flash'), FLASH_MS),
  );
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

function unfold(node) {
  for (let at = node.parentElement; at; at = at.parentElement) {
    if (at instanceof HTMLDetailsElement && !at.open && !node.closest('summary')) at.open = true;
    if (at.hidden && at.id) {
      const opener = [...document.querySelectorAll('[aria-controls][aria-expanded="false"]')].find((one) =>
        one.getAttribute('aria-controls').split(/\s+/).includes(at.id),
      );
      opener?.click();
    }
  }
}

export function reveal(target, { focus = true, block = 'center' } = {}) {
  const find = typeof target === 'function' ? target : () => target;
  const node = find();
  if (!(node instanceof Element)) return null;
  unfold(node);
  document.dispatchEvent(new CustomEvent('board:reveal', { detail: { node } }));
  const shown = node.isConnected ? node : find();
  if (!(shown instanceof Element) || !shown.isConnected) return null;
  shown.scrollIntoView({ block, behavior: 'auto' });
  if (focus) {
    const target = shown.matches(FOCUSABLE) ? shown : shown.querySelector(FOCUSABLE);
    if (target) target.focus({ preventScroll: true });
    else {
      shown.setAttribute('tabindex', '-1');
      shown.focus({ preventScroll: true });
    }
  }
  flash(shown);
  return shown;
}

const jumpHandlers = new Map();
export function onJump(kind, handler, { tab = null } = {}) {
  jumpHandlers.set(kind, { handler, tab });
}
export const jumpHandlerOf = (target) => jumpHandlers.get(String(target ?? '').split(':')[0]) ?? null;
export const jump = (tab, target = null) => document.dispatchEvent(new CustomEvent('board:jump', { detail: { tab, target } }));

export const commandId = () => (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export const PAGE_ID = commandId();

export async function request(path, { method = 'GET', body, timeout = 30_000, command = null } = {}) {
  const init = { method, cache: 'no-store', signal: AbortSignal.timeout(timeout) };
  if (method === 'POST') {
    init.headers = { 'Content-Type': 'application/json', 'Board-Command': command ?? commandId(), 'Board-Page': PAGE_ID };
    init.body = JSON.stringify(body ?? {});
  }
  let answer;
  try {
    answer = await fetch(path, init);
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const limit = timeout >= 60_000 ? `${timeout / 60_000} min` : `${timeout / 1000} s`;
    return {
      ok: false,
      status: 0,
      json: { error: timedOut ? `The board server did not answer within ${limit}.` : `The request failed: ${error?.message ?? error}` },
    };
  }
  let json = null;
  try {
    json = await answer.json();
  } catch {
    json = null;
  }
  if (!json || typeof json !== 'object') json = { error: `${answer.status} ${answer.statusText}`.trim() || 'no answer' };
  return { ok: answer.ok, status: answer.status, json };
}

export const text = (value) => (value === null || value === undefined || value === '' ? '–' : String(value));


const pad = (n) => String(n).padStart(2, '0');
export const clock = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
export const when = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : `${date.toLocaleDateString()} ${clock(date)}`;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const NO_SCOPE = '(none)';
// An empty plan field in a row's dataset: a single space, which no value of the field can be (it is trimmed).
export const NO_VERSION = ' ';
export const NO_MILESTONE = ' ';
export const NO_RELEASE = ' ';

export const stampText = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : `${date.getDate()} ${MONTHS[date.getMonth()]} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const timeText = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export const agoText = (seconds) => `${spanText(seconds)} ago`;
const secondsSince = (iso) => (Date.now() - Date.parse(iso)) / 1000;

export function ago(iso, { short = false } = {}) {
  if (!iso || Number.isNaN(Date.parse(iso))) return el('span', { class: 'muted' }, text(iso));
  const seconds = secondsSince(iso);
  return el(
    'time',
    { datetime: iso, 'data-ago': iso, 'data-short': short, title: stampText(iso) },
    short ? spanText(seconds) : agoText(seconds),
  );
}
export function spanTime(iso) {
  if (!iso || Number.isNaN(Date.parse(iso))) return el('span', { class: 'muted' }, text(iso));
  return el('time', { datetime: iso, 'data-span': iso, title: `since ${stampText(iso)}` }, spanText(secondsSince(iso)));
}
const sayTime = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

export function refreshAges(root = document) {
  for (const node of root.querySelectorAll('time[data-ago]')) {
    const seconds = secondsSince(node.dataset.ago);
    sayTime(node, node.hasAttribute('data-short') ? spanText(seconds) : agoText(seconds));
  }
  for (const node of root.querySelectorAll('time[data-span]')) sayTime(node, spanText(secondsSince(node.dataset.span)));
}


const colours = new Map();
function hueOf(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) % 360;
  return hash;
}
export function statusColour(name) {
  const key = String(name);
  if (!colours.has(key)) {
    const defined = /^[\w-]+$/.test(key)
      ? getComputedStyle(document.documentElement).getPropertyValue(`--status-${key}`).trim()
      : '';
    colours.set(key, defined ? `var(--status-${key})` : `hsl(${hueOf(key)} 55% var(--fallback-l))`);
  }
  return colours.get(key);
}

export function statusPill(status, { word = null, title = null, cls = null } = {}) {
  const known = Boolean(STATUS_WORDS[status]);
  return el(
    'span',
    {
      class: ['pill st', known ? `st-${status}` : null, cls].filter(Boolean).join(' '),
      style: known ? null : { '--st': statusColour(status ?? 'unknown') },
      title: title ?? statusTip(status),
    },
    el('span', { class: 'dot', 'aria-hidden': 'true' }),
    word ?? statusWord(status),
  );
}
export function editMark(state, id) {
  const count = Number(state?.edits?.tickets?.[id]) || 0;
  if (!count) return null;
  return el(
    'span',
    { class: 'mark edited', title: `${count} unlanded edit${count === 1 ? '' : 's'} on the board branch` },
    'edited',
  );
}

export const ticketsText = (count) => `${count} ticket${count === 1 ? '' : 's'}`;

const statusRank = (status) => (STATUS_ORDER.includes(status) ? STATUS_ORDER.indexOf(status) : STATUS_ORDER.length);
export const byStatusOrder = (statuses) => [...statuses].sort((a, b) => statusRank(a) - statusRank(b));

function shareText(count, total) {
  const percent = (count / total) * 100;
  return `${count} of ${total}, ${percent > 0 && percent < 1 ? '<1' : Math.round(percent)} %`;
}

export function stackedBar(statuses, { name, kind = 'section' }) {
  const counts = new Map();
  for (const status of statuses) {
    const key = status ?? 'unknown';
    if (key !== 'dropped') counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const order = byStatusOrder(counts.keys());
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const listed = order.map((status) => `${counts.get(status)} ${statusWord(status)}`).join(', ');
  return el(
    'span',
    {
      class: `stack stack-${kind}`,
      role: 'group',
      'aria-label': total ? `${name}: ${ticketsText(total)}, ${listed}` : `${name}: no tickets`,
    },
    order.map((status, index) => {
      const tip = `${statusWord(status)}: ${shareText(counts.get(status), total)}`;
      const known = Boolean(STATUS_WORDS[status]);
      return el('span', {
        class: known ? `part st-${status}` : 'part',
        role: 'img',
        tabindex: index === 0 ? 0 : -1,
        'aria-label': tip,
        dataset: { tip, key: `${name} ${status}`, bar: name },
        style: known ? { 'flex-grow': counts.get(status) } : { '--st': statusColour(status), 'flex-grow': counts.get(status) },
      });
    }),
  );
}

const barTipEl = el('div', { class: 'bar-tip', role: 'tooltip', id: 'bar-tip', hidden: true });
document.body.append(barTipEl);
let barTip = null;
let focusedSeg = null;
let restoring = false;
const barPointer = { x: -1, y: -1, type: null };

const segOf = (target) => (target instanceof Element ? target.closest('.stack .part') : null);
const shownSegs = () => [...document.querySelectorAll('.stack .part')].filter((seg) => seg.offsetParent !== null);
const findSeg = (key) => shownSegs().find((seg) => seg.dataset.key === key) ?? null;
const firstSegOf = (bar) => shownSegs().find((seg) => seg.dataset.bar === bar) ?? null;

function pointerOnSeg(seg) {
  const rect = seg.getBoundingClientRect();
  return barPointer.x >= rect.left && barPointer.x <= rect.right && barPointer.y >= rect.top && barPointer.y <= rect.bottom;
}

function placeBarTip(seg) {
  const rect = seg.getBoundingClientRect();
  const width = barTipEl.offsetWidth;
  const height = barTipEl.offsetHeight;
  const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 8) top = rect.top - height - 6;
  barTipEl.style.left = `${left}px`;
  barTipEl.style.top = `${Math.max(8, top)}px`;
}

function openBarTip(seg, by) {
  barTip = { seg, key: seg.dataset.key, by };
  barTipEl.textContent = seg.dataset.tip;
  barTipEl.hidden = false;
  placeBarTip(seg);
}

function closeBarTip() {
  barTip = null;
  barTipEl.hidden = true;
}

function focusSeg(seg) {
  for (const other of seg.parentElement.children) other.tabIndex = other === seg ? 0 : -1;
  seg.focus({ preventScroll: true });
}

export function refreshBarTip() {
  const shown = barTip;
  if (shown && !shown.seg.isConnected) closeBarTip();
  if (focusedSeg && (!document.activeElement || document.activeElement === document.body)) {
    const again = findSeg(focusedSeg.key) ?? firstSegOf(focusedSeg.bar);
    if (again) {
      restoring = true;
      focusSeg(again);
      restoring = false;
      if (shown?.by === 'focus') openBarTip(again, 'focus');
    } else {
      focusedSeg = null;
    }
  }
  if ((shown?.by === 'pointer' || shown?.by === 'tap') && !shown.seg.isConnected) {
    const again = findSeg(shown.key);
    if (again && (shown.by === 'tap' || pointerOnSeg(again))) openBarTip(again, shown.by);
  }
}

document.addEventListener('pointermove', (event) => {
  barPointer.x = event.clientX;
  barPointer.y = event.clientY;
});
document.addEventListener('pointerover', (event) => {
  const seg = segOf(event.target);
  if (seg && event.pointerType !== 'touch') openBarTip(seg, 'pointer');
});
document.addEventListener('pointerout', (event) => {
  const seg = segOf(event.target);
  if (seg && barTip?.seg === seg && barTip.by === 'pointer') closeBarTip();
});
document.addEventListener('pointerdown', (event) => {
  barPointer.type = event.pointerType;
});
document.addEventListener('mousedown', (event) => {
  if (segOf(event.target)) event.preventDefault();
});
document.addEventListener('click', (event) => {
  if (barPointer.type !== 'touch') return;
  const seg = segOf(event.target);
  if (seg) openBarTip(seg, 'tap');
  else if (barTip?.by === 'tap') closeBarTip();
});
document.addEventListener('focusin', (event) => {
  const seg = segOf(event.target);
  focusedSeg = seg ? { key: seg.dataset.key, bar: seg.dataset.bar } : null;
  if (seg && !restoring && seg.matches(':focus-visible')) openBarTip(seg, 'focus');
});
document.addEventListener('focusout', (event) => {
  const seg = segOf(event.target);
  if (!seg) return;
  queueMicrotask(() => {
    if (!seg.isConnected) return;
    if (!segOf(document.activeElement)) focusedSeg = null;
    if (barTip?.seg === seg && document.activeElement !== seg) closeBarTip();
  });
});
document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || !barTip) return;
    if (!document.activeElement?.closest('#action')) event.preventDefault();
    closeBarTip();
  },
  true,
);
document.addEventListener('keydown', (event) => {
  const seg = segOf(event.target);
  if (!seg) return;
  const all = [...seg.parentElement.children];
  const at = all.indexOf(seg);
  const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (next === undefined || !all[next]) return;
  event.preventDefault();
  focusSeg(all[next]);
});
const keepBarTip = () => barTip?.seg.isConnected && placeBarTip(barTip.seg);
window.addEventListener('resize', keepBarTip);
document.addEventListener('scroll', keepBarTip, true);

const EVIDENCE_PLACES = { agent: 'the session', transcript: 'the session', session: 'the session', worktree: 'the ticket in its worktree' };

function phaseTitle(progress) {
  const evidence = progress?.evidence ?? {};
  const place = EVIDENCE_PLACES[evidence.read] ?? EVIDENCE_PLACES[evidence.source] ?? 'the session';
  const at = Date.parse(evidence.at ?? '');
  return `Read from ${place}${Number.isNaN(at) ? '' : ` at ${timeText(new Date(at))}`}.`;
}

export function phaseBar(progress, phases, { since = 'for' } = {}) {
  const list = phases?.list ?? [];
  const of = progress.of ?? list.length;
  const steps = list.length
    ? list.map((phase) =>
        el('span', {
          class: phase.place < progress.place ? 'step done' : phase.place === progress.place ? 'step current' : 'step',
          title: phase.label,
        }),
      )
    : Array.from({ length: of }, (_, index) =>
        el('span', { class: index + 1 <= progress.place ? 'step done' : 'step' }),
      );
  const words = phaseText({ ...progress, of });
  return el(
    'div',
    { class: 'phasebar', title: phaseTitle(progress) },
    el('span', { class: ['phasename', progress.tone && progress.tone !== 'ok' ? TONES[progress.tone]?.class : null].filter(Boolean).join(' ') }, words),
    progress.note ? el('span', { class: 'phasenote' }, progress.note) : null,
    progress.since && since === 'ago' ? el('span', { class: 'muted' }, 'since ', ago(progress.since)) : null,
    progress.since && since !== 'ago' ? el('span', { class: 'muted' }, 'for ', spanTime(progress.since)) : null,
    el(
      'span',
      { class: 'steps', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': of, 'aria-valuenow': progress.place ?? 0, 'aria-valuetext': words.replace(' · ', ', ') },
      steps,
    ),
    progress.here === false ? el('span', { class: 'badge other' }, 'another machine') : null,
  );
}


export function table(columns, rows, { empty = 'empty', caption = null } = {}) {
  if (!rows.length) return el('p', { class: 'empty' }, empty);
  return el(
    'div',
    { class: 'scroll' },
    el(
      'table',
      {},
      caption ? el('caption', { class: 'sr' }, caption) : null,
      el('thead', {}, el('tr', {}, columns.map((name) => el('th', { scope: 'col' }, name)))),
      el(
        'tbody',
        {},
        rows.map((row) => el('tr', { ...row.attrs, class: row.class }, row.cells.map((cell) => el('td', {}, cell)))),
      ),
    ),
  );
}

export function sectionBlock(title, ...children) {
  return el('section', { class: 'block' }, el('h2', {}, title), ...children);
}


export const hostOf = (lane) => (typeof lane === 'string' && lane.includes('/') ? lane.split('/')[0] : null);
export const workerOf = (lane) => (typeof lane === 'string' ? lane.split('/').slice(1).join('/') || lane : null);
export const lanesOf = (state) => (Array.isArray(state.lanes) ? state.lanes : []);

export const parkedOf = (state) =>
  lanesOf(state).flatMap((lane) => (Array.isArray(lane.parked) ? lane.parked : []).map((one) => ({ ...one, lane: lane.id })));

export const landingLaneOf = (lane) =>
  lane.landing ? { id: lane.id, landing: true, kind: lane.kind, block: lane.block ?? lane.section, section: lane.block ?? lane.section, session: lane.landing, marks: { end: lane.landing.end ?? null } } : null;

export const firstLine = (value) => String(value ?? '').split('\n')[0];

export function claimChip(state, ticket) {
  const chip = claimChipOf(state, ticket);
  return chip ? el('span', { class: 'wchip', title: chip.title, 'data-claim-person': chip.text }, chip.text) : null;
}
