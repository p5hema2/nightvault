// managed by the flow -- an update replaces this file
import { feedState } from './commands.js';
import * as live from './live.js';
import './flow.js';
import './usage.js';
import './panel.js';
import './landing.js';
import * as plan from './plan.js';
import './session.js';
import './moves.js';
import './menu.js';
import './tour.js';
import { startStream } from './stream.js';
import { failureBannerShown, mergeParts, pillKind } from './stream.mjs';
import { agoText, clock, drawingHeld, noteBase, el, jumpHandlerOf, refreshAges, refreshBarTip, registerTab, reveal, tabs, timeText, useIcon } from './shared.js';
import { needsInput, uat } from './waiting.js';
import { boardTitles } from './project-name.mjs';

const EVERY_MS = 5000;
const ANSWER_WITHIN_MS = 10_000;
const STALE_AFTER_S = 120;
const THEMES = ['system', 'light', 'dark'];

for (const tab of [plan, live, needsInput, uat]) registerTab(tab);

const tabsEl = document.getElementById('tabs');
const panelsEl = document.getElementById('panels');
const freshEl = document.getElementById('fresh');
const refreshedEl = document.getElementById('refreshed');
const freshPopEl = document.getElementById('fresh-pop');
const versionEl = document.getElementById('flow-version');
const titleEl = document.querySelector('.tr-title');
const PAGE_TITLE = document.title;
const bannerEl = document.getElementById('banner');
const themeEl = document.getElementById('theme');

let state = null;
let lastKey = null;
let lastOk = null;
let refreshedAt = null;
let stream = null;
let failure = null;
let active = tabs.some((tab) => tab.id === location.hash.slice(1)) ? location.hash.slice(1) : tabs[0].id;
let rendered = null;
let owed = false;
let again = false;
const dirty = new Set();
let lastTry = Date.now();

function readTheme() {
  try {
    const stored = localStorage.getItem('board-theme');
    return THEMES.includes(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}
function applyTheme(theme) {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  const words = `Theme: ${theme}. Switch to ${next}`;
  themeEl.replaceChildren(useIcon('theme', { size: 18 }));
  themeEl.title = words;
  themeEl.setAttribute('aria-label', words);
}
let theme = readTheme();
applyTheme(theme);
themeEl.addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  try {
    localStorage.setItem('board-theme', theme);
  } catch {
  }
  applyTheme(theme);
});

function select(id, { focus = false, keepHash = false } = {}) {
  active = id;
  if (!keepHash && location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  if (!rendered) return;
  for (const [tabId, { button, panel }] of Object.entries(rendered)) {
    const on = tabId === id;
    button.setAttribute('aria-selected', String(on));
    button.tabIndex = on ? 0 : -1;
    panel.hidden = !on;
    if (on && dirty.has(tabId)) drawTab(tabId);
    if (on && focus) button.focus();
    if (on) button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  document.dispatchEvent(new CustomEvent('board:tab', { detail: { tab: id } }));
}
document.addEventListener('board:select-tab', (event) => {
  const id = event.detail?.tab;
  if (tabs.some((tab) => tab.id === id)) select(id, { keepHash: event.detail?.keepHash === true });
});
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (tabs.some((tab) => tab.id === id)) select(id);
});

const fallbackName = (tab) => tab.id.charAt(0).toUpperCase() + tab.id.slice(1);

function setLabel(tab, button) {
  let label = null;
  try {
    label = tab.label(state);
  } catch {
    label = null;
  }
  let words = null;
  try {
    words = tab.labelText?.(state) ?? null;
  } catch {
    words = null;
  }
  if (label instanceof Element && label.hasAttribute('aria-label')) {
    words ??= label.getAttribute('aria-label');
    label.removeAttribute('aria-label');
  }
  if (label instanceof Node || Array.isArray(label)) button.replaceChildren(...[label].flat().filter((one) => one !== null && one !== undefined));
  else if (label !== null && label !== undefined && label !== '') button.textContent = String(label);
  else if (!button.textContent) button.textContent = fallbackName(tab);
  if (words) button.setAttribute('aria-label', words);
  else button.removeAttribute('aria-label');
}

function build() {
  rendered = {};
  tabsEl.replaceChildren();
  panelsEl.replaceChildren();
  for (const tab of tabs) {
    const button = el('button', { type: 'button', class: 'tab', role: 'tab', id: `tab-${tab.id}`, 'aria-controls': `panel-${tab.id}` });
    button.addEventListener('click', () => select(tab.id));
    button.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      select(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length].id, { focus: true });
    });
    const panel = el('div', { role: 'tabpanel', id: `panel-${tab.id}`, 'aria-labelledby': `tab-${tab.id}`, tabindex: 0 });
    setLabel(tab, button);
    tabsEl.append(button);
    panelsEl.append(panel);
    rendered[tab.id] = { button, panel };
  }
  select(active);
}

const shownNode = (node) => node.getClientRects().length > 0;

function focusMemo() {
  const at = document.activeElement;
  if (!at || at === document.body || !panelsEl.contains(at)) return null;
  const verb = at.closest('button.verb');
  const keyed = at.closest('[data-focus]');
  if (!verb && !keyed) return null;
  return {
    panel: at.closest('[role="tabpanel"]')?.id ?? null,
    key: verb?.dataset.key ?? null,
    where: verb?.dataset.where ?? null,
    focus: keyed?.dataset.focus ?? null,
    caret: at instanceof HTMLInputElement && typeof at.selectionStart === 'number' ? at.selectionStart : null,
  };
}

function restoreFocus(memo) {
  if (!memo) return;
  const now = document.activeElement;
  if (now && now !== document.body) return;
  const scope = (memo.panel && document.getElementById(memo.panel)) || panelsEl;
  let target = null;
  if (memo.key) {
    const all = [...scope.querySelectorAll('button.verb')].filter((one) => one.dataset.key === memo.key);
    target = all.find((one) => one.dataset.where === memo.where && shownNode(one)) ?? all.find(shownNode) ?? null;
  }
  if (!target && memo.focus) target = [...scope.querySelectorAll('[data-focus]')].find((one) => one.dataset.focus === memo.focus && shownNode(one)) ?? null;
  if (!target) return;
  target.focus({ preventScroll: true });
  if (memo.caret !== null && target instanceof HTMLInputElement) {
    try {
      target.setSelectionRange(memo.caret, memo.caret);
    } catch {
    }
  }
}

function drawTab(id) {
  const tab = tabs.find((one) => one.id === id);
  const slot = rendered?.[id];
  if (!tab || !slot || !state) return;
  dirty.delete(id);
  const { button, panel } = slot;
  const memo = focusMemo();
  try {
    const view = tab.render(state);
    if (panel.childNodes.length !== 1 || panel.firstChild !== view) panel.replaceChildren(view);
  } catch (error) {
    if (!button.textContent) button.textContent = fallbackName(tab);
    panel.replaceChildren(el('p', { class: 'empty' }, `This view could not be drawn: ${error.message}`));
  }
  document.dispatchEvent(new CustomEvent('board:rendered', { detail: { state, tab: id } }));
  if (memo?.panel === panel.id) restoreFocus(memo);
}

function draw() {
  if (!rendered) build();
  for (const tab of tabs) {
    const { button } = rendered[tab.id];
    try {
      setLabel(tab, button);
    } catch {
      if (!button.textContent) button.textContent = fallbackName(tab);
    }
    if (tab.id === active) drawTab(tab.id);
    else dirty.add(tab.id);
  }
  refreshAges(panelsEl);
  refreshBarTip();
}

function panelOf(tab) {
  return rendered?.[tab]?.panel ?? null;
}

function findTarget(target) {
  const scopes = [panelOf(active), document].filter(Boolean);
  const wanted = String(target);
  const [kind, ...rest] = wanted.split(':');
  const id = rest.join(':');
  const tries = [`[data-jump-id="${CSS.escape(wanted)}"]`, `#${CSS.escape(wanted)}`];
  if (id && kind === 'section') tries.push(`[data-section-id="${CSS.escape(id)}"]`);
  if (id && kind === 'ticket') tries.push(`[data-ticket-id="${CSS.escape(id)}"]`);
  if (id && kind === 'lane') tries.push(`[data-lane-id="${CSS.escape(id)}"]`, `[data-lane="${CSS.escape(id)}"]`);
  for (const scope of scopes) {
    for (const selector of tries) {
      const found = [...scope.querySelectorAll(selector)].find((one) => one.isConnected && !one.closest('[role="tabpanel"][hidden]'));
      if (found) return found;
    }
  }
  return null;
}

const JUMP_TABS = { lane: 'plan', section: 'plan' };

function jumpTo({ tab = null, target = null, own = null } = {}) {
  const handler = target ? jumpHandlerOf(target) : null;
  const tabId = tab ?? handler?.tab ?? JUMP_TABS[String(target ?? '').split(':')[0]] ?? own ?? null;
  if (tabId && tabs.some((one) => one.id === tabId) && tabId !== active) select(tabId);
  if (!target) {
    const head = panelOf(active)?.querySelector('.ah-title, h2');
    if (head) reveal(head, { block: 'start' });
    else rendered?.[active]?.button.focus();
    return;
  }
  if (handler && handler.handler(target, { tab: tabId }) !== false) return;
  reveal(() => findTarget(target));
}

function jumpOf(node) {
  const value = node.dataset.jump ?? '';
  if (value.startsWith('tab:')) {
    const parts = value.slice(4).split(':');
    return { tab: parts[0] || null, target: parts.length > 1 ? parts.slice(1).join(':') : null };
  }
  const own = node.closest('[role="tabpanel"]')?.id?.replace(/^panel-/, '') ?? null;
  return { tab: node.dataset.tab ?? null, target: value || null, own };
}

document.addEventListener('board:jump', (event) => jumpTo(event.detail ?? {}));
document.addEventListener('click', (event) => {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const node = event.target.closest('[data-jump], button[data-tab]');
  if (!node || node.closest('[aria-disabled="true"]')) return;
  event.preventDefault();
  jumpTo(node.hasAttribute('data-jump') ? jumpOf(node) : { tab: node.dataset.tab, target: null });
});

function remoteAgeSeconds() {
  const remote = state?.refreshed?.remote;
  if (!remote || !refreshedAt) return null;
  const since = (Date.now() - refreshedAt.getTime()) / 1000;
  if (remote.ok === true && typeof remote.ageSeconds === 'number') return remote.ageSeconds + since;
  const last = Date.parse(remote.lastOk);
  return Number.isNaN(last) ? null : (Date.now() - last) / 1000;
}

const hm = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : timeText(date);
};

const ERROR_WORDS = [
  [/timed? ?out|did not answer|timeout/i, 'The remote did not answer in time.'],
  [/could not resolve|name or service|network is unreachable|connection refused|failed to connect|no route/i, 'The remote could not be reached from this machine.'],
  [/authenticat|permission denied|access denied|\b40[13]\b/i, 'The remote refused the login of this machine.'],
];

function errorWords(error) {
  const line = String(error ?? '').split('\n')[0].trim();
  if (!line) return null;
  for (const [pattern, words] of ERROR_WORDS) if (pattern.test(line)) return words;
  const plain = line
    .replace(/\b\w+:\/\/\S+/g, 'the remote')
    .replace(/(?:~|\/home|\/Users)\/\S*/g, 'a folder')
    .replace(/\borigin\b/g, 'the remote')
    .replace(/^(?:fatal|error):\s*/i, '');
  return `The remote answered: ${plain}`;
}

function freshness() {
  const remote = state?.refreshed?.remote;
  const age = remoteAgeSeconds();
  const kind = pillKind({ failed: Boolean(failure), hasState: state !== null, pill: streamDecision().pill });
  if (kind === 'reconnecting') return { tone: 'attn', icon: 'sync-problem', word: 'Reconnecting', long: age === null ? '' : ` · checked ${agoText(age)}` };
  if (kind === 'no-connection') return { tone: 'bad', icon: 'sync-problem', word: 'No connection', long: lastOk ? ` · showing ${hm(lastOk)}` : '' };
  if (kind === 'reading') return { tone: 'unknown', icon: 'unknown', word: 'Reading', wordLong: ' the state', wordEnd: '…', long: '' };
  if (age === null) return { tone: 'attn', icon: 'attn', word: 'Not current', long: ' · never checked' };
  if (age > STALE_AFTER_S) return { tone: 'attn', icon: 'attn', word: 'Not current', long: ` · checked ${agoText(age)}` };
  return { tone: 'ok', icon: null, word: 'Up to date', long: ` · checked ${agoText(age)}` };
}

function popLines() {
  const age = remoteAgeSeconds();
  const remoteWords = age === null ? 'never checked' : `checked ${agoText(age)}`;
  return [
    el(
      'p',
      {},
      el('b', {}, 'This machine'),
      streamDecision().pollEveryMs === null
        ? ': live'
        : lastOk
          ? `: read at ${clock(lastOk)}; the board asks every 5 s.`
          : ': not read yet; the board asks every 5 s.',
    ),
    el(
      'p',
      {},
      el('b', {}, 'The remote'),
      ` (the base branch and the coordination branch, which holds the plan, the merge queue and the claims): ${remoteWords}; every 30 s.`,
    ),
    el('p', { class: 'muted' }, 'After 2 minutes without a check the pill says Not current.'),
    state?.flow?.text ? el('p', {}, el('b', {}, 'The flow'), `: ${state.flow.text}, read when the board started.`) : null,
  ].filter(Boolean);
}

function drawVersion() {
  const flow = state?.flow;
  const text = flow?.text ? `flow ${flow.version ?? '?'}` : '';
  const tip = flow?.text ? `The flow: ${flow.text}, read when the board started` : '';
  if (versionEl.textContent !== text) versionEl.textContent = text;
  if (versionEl.title !== tip) versionEl.title = tip;
  versionEl.hidden = !text;
}

let pillKey = null;
function drawPill() {
  const pill = freshness();
  const key = JSON.stringify(pill);
  if (key !== pillKey) {
    pillKey = key;
    freshEl.className = `fresh tone-${pill.tone}`;
    refreshedEl.replaceChildren(
      ...[
        pill.icon ? useIcon(pill.icon, { size: 14 }) : el('span', { class: 'dot', 'aria-hidden': 'true' }),
        el('b', {}, pill.word, pill.wordLong ? el('span', { class: 'f-l' }, pill.wordLong) : null, pill.wordEnd ?? null),
        pill.long ? el('span', { class: 'f-l' }, pill.long) : null,
      ].filter(Boolean),
    );
  }
  if (freshEl.open || !freshPopEl.childElementCount) freshPopEl.replaceChildren(...popLines());
}

freshEl.addEventListener('toggle', () => {
  if (freshEl.open) freshPopEl.replaceChildren(...popLines());
});
freshEl.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !freshEl.open) return;
  event.preventDefault();
  event.stopPropagation();
  freshEl.open = false;
  freshEl.querySelector('summary')?.focus();
});
document.addEventListener('pointerdown', (event) => {
  if (freshEl.open && !(event.target instanceof Node && freshEl.contains(event.target))) freshEl.open = false;
});

function bannerCase() {
  const remote = state?.refreshed?.remote;
  const age = remoteAgeSeconds();
  if (failureBannerShown({ failed: Boolean(failure), hasState: state !== null, pill: streamDecision().pill })) {
    return {
      tone: 'bad',
      icon: 'sync-problem',
      head: lastOk
        ? `No connection to the board server: showing the state of ${clock(lastOk)}.`
        : 'No connection to the board server: nothing is read yet.',
      rest: ' Nothing you press reaches the board until it answers; the page tries again every 5 s.',
      more: 'Its answer',
      body: [failure],
      action: true,
    };
  }
  if (!state) return null;
  if (age === null || age > STALE_AFTER_S) {
    const error = errorWords(remote?.error);
    return {
      tone: 'attn',
      icon: 'attn',
      head: age === null ? 'The remote has not been checked yet.' : `The remote was last checked ${agoText(age)}.`,
      rest: ' The plan, the merge queue and the claims may be out of date; the board tries again every 30 s.',
      more: error ? 'Last error' : null,
      body: error ? [error] : [],
    };
  }
  return null;
}

let bannerKey = null;
function drawBanner() {
  const shown = bannerCase();
  const key = JSON.stringify(shown);
  if (key === bannerKey) return;
  bannerKey = key;
  if (!shown) {
    bannerEl.hidden = true;
    bannerEl.replaceChildren();
    return;
  }
  const wasOpen = bannerEl.querySelector('details')?.open ?? false;
  const focusAt = bannerEl.contains(document.activeElement) ? (document.activeElement.matches('summary') ? 'summary' : 'button') : null;
  const details = shown.more
    ? el('details', { open: wasOpen }, el('summary', {}, shown.more), shown.body.map((line) => el('p', {}, line)))
    : null;
  bannerEl.className = `banner tone-${shown.tone}`;
  bannerEl.replaceChildren(
    ...[
      useIcon(shown.icon, { size: 18 }),
      el('div', {}, el('p', { class: 'banner-text' }, el('span', { class: 'banner-h' }, shown.head), shown.rest), details),
      shown.action
        ? el(
            'button',
            { type: 'button', class: 'btn', onclick: () => document.dispatchEvent(new CustomEvent('board:poll')) },
            useIcon('refresh'),
            'Try now',
          )
        : null,
    ].filter(Boolean),
  );
  bannerEl.hidden = false;
  if (focusAt) bannerEl.querySelector(focusAt)?.focus({ preventScroll: true });
}

function drawName() {
  const { title, header: text, tip } = boardTitles(state?.project?.name, PAGE_TITLE);
  if (document.title !== title) document.title = title;
  if (titleEl.textContent !== text) titleEl.textContent = text;
  if (titleEl.title !== tip) titleEl.title = tip;
}

function header() {
  drawName();
  drawVersion();
  drawPill();
  drawBanner();
}

function keyOf(next) {
  const { refreshed, ...rest } = next;
  delete rest.usage;
  delete rest.resources;
  delete rest.loads;
  return JSON.stringify([rest, refreshed?.local?.errors ?? null, refreshed?.remote?.ok ?? null]);
}

let busy = false;
async function poll() {
  if (busy) return;
  busy = true;
  lastTry = Date.now();
  const began = lastTry;
  try {
    const answer = await fetch('/api/state', { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    if (!answer.ok) throw new Error(`${answer.status} ${answer.statusText}`.trim());
    const next = await answer.json();
    if (!next || typeof next !== 'object') throw new Error('no state in the answer');
    applyState(next, began, true);
    stream?.relayState(next);
  } catch (error) {
    failure = error.message || String(error);
  } finally {
    busy = false;
    header();
    if (again) {
      again = false;
      poll();
    }
  }
}

function applyState(next, began, refreshedNew) {
  failure = null;
  lastOk = new Date();
  if (refreshedNew) refreshedAt = lastOk;
  const key = keyOf(next);
  state = next;
  feedState(next);
  noteBase(next);
  if (key !== lastKey) {
    lastKey = key;
    if (drawingHeld()) owed = true;
    else draw();
  }
  document.dispatchEvent(new CustomEvent('board:state', { detail: { state, began } }));
  header();
}

document.addEventListener('board:poll', () => {
  if (document.hidden) return;
  if (busy) again = true;
  else poll();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.dispatchEvent(new CustomEvent('board:poll'));
});
document.addEventListener('board:redraw', () => {
  if (!state) return;
  if (drawingHeld()) owed = true;
  else draw();
});
document.addEventListener('board:release', () => {
  if (!owed) return;
  owed = false;
  draw();
});

const streamDecision = () => stream?.decision() ?? { pollEveryMs: EVERY_MS, pill: null };

build();
header();
poll();
stream = startStream({
  hasState: () => state !== null,
  current: () => state,
  apply(kind, payload) {
    const began = Date.now();
    if (kind === 'snapshot') applyState(payload, began, true);
    else applyState(mergeParts(state, payload), began, 'refreshed' in payload);
  },
});
document.addEventListener('board:stream', header);
setInterval(() => {
  const now = Date.now();
  const every = streamDecision().pollEveryMs;
  if (every !== null && now - lastTry >= every - 50) {
    lastTry = now;
    poll();
  }
}, 1000);
setInterval(() => {
  refreshAges();
  header();
}, 1000);
