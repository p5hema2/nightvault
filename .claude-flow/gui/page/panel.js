// managed by the flow -- an update replaces this file
import { splitTicket } from './frontmatter.js';
import { renderMarkdown } from './markdown.js';
import { icon } from './actions.js';
import { dismiss, drafts, dropDraft, entriesOf, give, keepDraft, originSlot } from './commands.js';
import { SAVE_FOOT, saveActionLabels, saveDraftId, saveFailure, unsentOffers } from './overlay-rules.mjs';
import { statusOf } from './plan-view.mjs';
import { DONE_LINES, baseName, el, listWords, request, stampText, statusPill } from './shared.js';


const LONG_MS = 10 * 60_000;
const BOARD_PARTS = 'header.top, #banner, #plan-note, #plan-filter, .layout';

const rootEl = document.getElementById('ticket-overlay');
const dialogEl = rootEl.querySelector('.ov-dialog');
const scrimEl = rootEl.querySelector('.ov-scrim');
const idEl = document.getElementById('ticket-overlay-tid');
const statusEl = document.getElementById('ticket-overlay-status');
const titleEl = document.getElementById('ticket-overlay-title');
const markEl = document.getElementById('ticket-overlay-mark');
const busyEl = document.getElementById('ticket-overlay-busy');
const noteEl = document.getElementById('ticket-overlay-note');
const closeEl = document.getElementById('ticket-overlay-close');
const leftEl = document.getElementById('ticket-overlay-left');
const panelsEl = document.getElementById('panels');

let state = null;
let session = null;
let opener = null;
let confirming = null;
let urlTicket = new URLSearchParams(location.search).get('ticket');
const known = new Set();

closeEl.append(icon('close', 'ov-glyph'));


const listOf = (value) => (Array.isArray(value) ? value : value ? [String(value)] : []);

function versionOf(data) {
  return data.board ?? data.tip;
}

function adopt(s, data) {
  s.data = data;
  const parts = splitTicket(versionOf(data).text);
  s.orig = { ok: parts.ok, fields: parts.fields, body: parts.body };
}

// The plan fields the overlay edits beside Save, each free text in an input of its own (`key` names it in the refs and
// in a kept draft); released_in is typed as names separated by commas. An empty input empties the field.
const PLAN_INPUTS = [
  { key: 'version', field: 'target_version', label: 'Version', title: 'target_version: the version the ticket is meant for, any text; empty empties it' },
  { key: 'milestone', field: 'milestone', label: 'Milestone', title: 'milestone: the milestone the ticket belongs to, any text; empty empties it' },
  { key: 'releases', field: 'released_in', label: 'Releases', title: 'released_in: the releases the ticket came in with, separated by commas; empty empties it' },
];
const namesOf = (text) => text.split(',').map((one) => one.trim()).filter(Boolean);
// The releases are compared as typed ones are read back, so a name with a comma in it marks nothing dirty on its own.
const ownOf = (s, input) => {
  const value = s.orig?.fields?.[input.field] ?? '';
  return Array.isArray(value) ? namesOf(value.join(', ')).join(', ') : value;
};
const typedOf = (s, input) => {
  const text = s.refs[input.key].value.trim();
  return input.field === 'released_in' ? namesOf(text).join(', ') : text;
};
const planDirty = (s, input) => Boolean(s?.refs) && typedOf(s, input) !== ownOf(s, input);
const anyPlanDirty = (s) => PLAN_INPUTS.some((input) => planDirty(s, input));
/** The inputs' raw values, each kept or null when `only` is a predicate that leaves it out. */
const planValues = (s, only = () => true) => Object.fromEntries(PLAN_INPUTS.map((input) => [input.key, only(input) ? s.refs[input.key].value : null]));
function setPlanValues(s, values) {
  for (const input of PLAN_INPUTS) if (typeof values?.[input.key] === 'string') s.refs[input.key].value = values[input.key];
}
const textDirty = (s) => Boolean(s?.refs) && s.refs.raw.value !== s.orig.body;
const isDirty = (s) => textDirty(s) || anyPlanDirty(s);

function stampNode(iso) {
  return el('time', { datetime: iso, title: iso }, stampText(iso));
}

function fmItem(name, value, className = '') {
  return el('div', { class: className }, el('dt', {}, name), el('dd', {}, value));
}

function dependsNodes(ids) {
  return ids.flatMap((id, index) => [
    index ? ' ' : null,
    el('button', { type: 'button', class: 'link', dataset: { openTicket: id }, title: `Open ${id}` }, id),
  ]);
}

function textStatus(s) {
  const own = s.orig?.fields?.status;
  const edited = Number(state?.edits?.tickets?.[s.id]) > 0;
  return edited ? own : (state?.tickets?.[s.id]?.status ?? own);
}

function scopeItem(f) {
  const own = listOf(f.scope);
  return own.length ? fmItem('scope', own.join(', ')) : null;
}

function fillFrontmatter(s) {
  const f = s.orig.fields;
  const has = (key) => f[key] !== undefined && f[key] !== '' && listOf(f[key]).length > 0;
  const depends = listOf(f.depends);
  const touches = listOf(f.touches);
  s.refs.fm.replaceChildren(
    ...[
      has('type') ? fmItem('type', f.type) : null,
      scopeItem(f),
      fmItem('status', (s.refs.fmStatus = el('span', {}, statusPill(textStatus(s))))),
      has('prio') ? fmItem('prio', f.prio) : null,
      has('effort') ? fmItem('effort', f.effort) : null,
      has('target_version') ? fmItem('version', el('span', { title: 'target_version: the version the ticket is meant for' }, f.target_version)) : null,
      has('milestone') ? fmItem('milestone', el('span', { title: 'milestone: the milestone the ticket belongs to' }, f.milestone)) : null,
      has('released_in') ? fmItem('releases', el('span', { title: 'released_in: the releases the ticket came in with' }, listOf(f.released_in).join(', '))) : null,
      listOf(f.covers).length ? fmItem('covers', listOf(f.covers).join(', '), 'span2') : null,
      depends.length ? fmItem('depends', dependsNodes(depends), 'span2') : null,
      touches.length ? fmItem('touches', touches.map((path, index) => [index ? ', ' : null, el('code', {}, path)]), 'span2 wide') : null,
      has('statusnote') ? fmItem('statusnote', f.statusnote, 'span4 wide') : null,
      has('created') ? fmItem('created', stampNode(f.created)) : null,
      has('statusdate') ? fmItem('status date', stampNode(f.statusdate)) : null,
      has('touched') ? fmItem('touched', stampNode(f.touched)) : null,
    ].filter(Boolean),
  );
}

function buildEditor(s) {
  const raw = el('textarea', { id: 'ticket-raw', class: 'raw', spellcheck: 'false', 'aria-label': 'Ticket text after its fields' });
  raw.value = s.orig.body;
  const rendered = el('div', { class: 'rendered', id: 'ticket-rendered' });
  const edit = el('button', { type: 'button', class: 'plain ov-edit', 'aria-pressed': 'false' }, icon('edit'), 'Edit');
  const save = el('button', { type: 'button', class: 'primary' }, 'Save');
  const plan = Object.fromEntries(
    PLAN_INPUTS.map((input) => [
      input.key,
      el('input', { type: 'text', class: 'ov-plan-in', id: `ticket-${input.key}`, placeholder: 'none', spellcheck: 'false', maxlength: input.field === 'released_in' ? '400' : '100' }),
    ]),
  );
  const planFields = PLAN_INPUTS.map((input) => el('label', { class: 'ov-plan', title: input.title }, `${input.label} `, plan[input.key]));
  const hint = el('span', { class: 'hint', role: 'status' });
  const message = el('div', { class: 'msg', hidden: true });
  const conflict = el('section', { class: 'conflict', hidden: true, 'aria-label': 'The current version' });
  const showRendered = el('button', { type: 'button', class: 'plain' }, 'Rendered');
  const showRaw = el('button', { type: 'button', class: 'plain' }, 'Raw');
  const tools = el('div', { class: 'switch', role: 'group', 'aria-label': 'Ticket view', hidden: true }, showRendered, showRaw);
  const rawbox = el('div', { class: 'rawbox' }, raw);
  const actions = el('div', { class: 'actions', hidden: true }, ...planFields, save, hint);
  const lines = el('div', { class: 'ov-cmds' }, originSlot(`ticket:${s.id}`));
  const fm = el('dl', { class: 'fm' });
  save.dataset.key = `ticket-save ${s.id}`;

  s.refs = { raw, rendered, edit, save, hint, message, conflict, showRendered, showRaw, tools, rawbox, actions, fm, ...plan, fmStatus: null };
  s.editing = false;

  raw.addEventListener('input', () => sync(s));
  for (const input of Object.values(plan)) input.addEventListener('input', () => sync(s));
  showRendered.addEventListener('click', () => setView(s, 'rendered'));
  showRaw.addEventListener('click', () => setView(s, 'raw'));
  save.addEventListener('click', () => send(s));
  edit.addEventListener('click', () => toggleEditing(s));

  s.body.replaceChildren(
    el(
      'section',
      { class: 'ov-part', 'aria-labelledby': 'ticket-fm-title' },
      el('div', { class: 'part-title' }, icon('lock'), el('h3', { id: 'ticket-fm-title' }, 'Ticket fields'), el('span', { class: 'ro' }, 'read only')),
      fm,
    ),
    el(
      'section',
      { class: 'ov-part ov-text', 'aria-labelledby': 'ticket-text-title' },
      el('div', { class: 'part-title' }, icon('article'), el('h3', { id: 'ticket-text-title' }, 'Text'), edit),
      message,
      conflict,
      tools,
      rendered,
      rawbox,
      actions,
      lines,
    ),
  );
  fill(s);
  applyView(s);
}

function fill(s) {
  const { refs } = s;
  refs.raw.value = s.orig.body;
  for (const input of PLAN_INPUTS) refs[input.key].value = ownOf(s, input);
  fillFrontmatter(s);
  renderRendered(s);
  sync(s);
}

function renderRendered(s) {
  s.refs.rendered.replaceChildren(renderMarkdown(s.refs.raw.value, { ticketId: s.id, prefix: state?.ticketPrefix }));
}

function setView(s, view) {
  s.view = view;
  applyView(s);
}

function applyView(s) {
  const { refs } = s;
  if (!refs) return;
  const shown = s.editing ? s.view : 'rendered';
  if (shown === 'rendered') renderRendered(s);
  refs.rendered.hidden = shown !== 'rendered';
  refs.rawbox.hidden = shown !== 'raw';
  refs.showRendered.setAttribute('aria-pressed', String(shown === 'rendered'));
  refs.showRaw.setAttribute('aria-pressed', String(shown === 'raw'));
}

function setEditing(s, on) {
  s.editing = on;
  const { refs } = s;
  refs.edit.replaceChildren(...(on ? ['Read'] : [icon('edit'), 'Edit']));
  refs.edit.setAttribute('aria-pressed', String(on));
  refs.tools.hidden = !on;
  refs.actions.hidden = !on;
  applyView(s);
}

function toggleEditing(s) {
  if (s !== session || !s.refs) return;
  if (!s.editing) {
    s.view = 'raw';
    setEditing(s, true);
    s.refs.raw.focus();
    return;
  }
  guard(() => {
    s.conflict = null;
    s.refs.conflict.hidden = true;
    clearMessage(s);
    fill(s);
    setEditing(s, false);
    s.refs.edit.focus();
  });
}

const saveOpen = (id) => entriesOf('board-branch').some((entry) => entry.verb === 'ticket-save' && entry.target?.id === id);
const covered = (s) =>
  Boolean(s.refs) && s.sentBody === s.refs.raw.value && PLAN_INPUTS.every((input) => s.sentPlan?.[input.key] === typedOf(s, input)) && saveOpen(s.id);
const unsaved = (s) => isDirty(s) && !covered(s);

function sync(s) {
  const { refs } = s;
  if (!refs) return;
  const dirty = isDirty(s);
  const readable = s.orig.ok;
  refs.save.disabled = !dirty || !readable;
  refs.save.title = !readable ? 'The fields of this ticket cannot be read' : !dirty ? 'Nothing changed' : '';
  const what = listWords([textDirty(s) ? 'text' : null, ...PLAN_INPUTS.map((input) => (planDirty(s, input) ? input.label.toLowerCase() : null))]);
  refs.hint.textContent = saveOpen(s.id) ? SAVE_FOOT : dirty ? `unsaved: ${what}` : '';
}


function buildShell(s) {
  s.body = leftEl;
  idEl.textContent = s.id;
  closeEl.setAttribute('aria-label', `Close ${s.id}`);
  leftEl.replaceChildren(el('p', { class: 'muted ov-loading' }, 'Reading the ticket…'));
  leftEl.scrollTop = 0;
  refreshHeader(s);
}

function refreshHeader(s) {
  if (!s) return;
  const title = s.orig?.fields?.title || state?.tickets?.[s.id]?.title || '';
  titleEl.title = title;
  titleEl.textContent = title || (s.failed ? 'The ticket could not be read' : 'Reading the ticket…');
  const current = s.orig ? textStatus(s) : state?.tickets?.[s.id]?.status;
  const shown = current && current === state?.tickets?.[s.id]?.status ? statusOf(state, { id: s.id }) : current;
  statusEl.replaceChildren(shown ? statusPill(shown) : '');
  s.refs?.fmStatus?.replaceChildren(current ? statusPill(current) : '');
  const count = Number(state?.edits?.tickets?.[s.id]) || 0;
  markEl.replaceChildren(
    count ? el('span', { class: 'mark edited', title: `${count} board edit${count === 1 ? '' : 's'} of this ticket wait on the board branch until Land` }, `board edit · ${count}`) : '',
  );
  busyEl.textContent = state?.edits?.busy ? `${state.edits.busy}…` : '';
  const notes = [];
  if (state?.edits?.foreign) notes.push(`Saving is refused: ${state.edits.foreign}`);
  if (s.stale) notes.push(s.stale);
  noteEl.textContent = notes.join(' ');
  noteEl.hidden = notes.length === 0;
}


function message(s, kind, title, { findings, output } = {}) {
  const node = s.refs?.message;
  if (!node) return;
  node.className = `msg ${kind}`;
  node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  node.replaceChildren(
    ...[
      el('p', { class: 'msg-title' }, title),
      findings?.length ? el('ul', {}, findings.map((finding) => el('li', {}, String(finding)))) : null,
      output ? el('pre', {}, String(output)) : null,
    ].filter(Boolean),
  );
  node.hidden = false;
}
function clearMessage(s) {
  if (s.refs?.message) {
    s.refs.message.hidden = true;
    s.refs.message.replaceChildren();
  }
}


async function load(s, { quiet = false } = {}) {
  const res = await request(`/api/ticket?id=${encodeURIComponent(s.id)}`);
  if (s !== session) return;
  if (!res.ok || !res.json.tip) {
    if (quiet) return;
    const text =
      res.status === 404 && /^404\b/.test(res.json.error ?? '')
        ? 'This board server answers no ticket routes (404); it may be older than the page.'
        : (res.json.error ?? 'The ticket could not be read.');
    s.failed = true;
    s.body.replaceChildren(el('p', { class: 'msg error', role: 'alert' }, text));
    refreshHeader(s);
    return;
  }
  if (quiet && isDirty(s)) return;
  s.failed = false;
  adopt(s, res.json);
  s.seenEdits = Number(state?.edits?.tickets?.[s.id]) || 0;
  s.seenBlob = res.json.tip?.blob ?? null;
  s.stale = false;
  if (s.refs) fill(s);
  else buildEditor(s);
  refreshHeader(s);
  const ready = s.whenReady;
  s.whenReady = null;
  ready?.(s);
}


function basesOf(s) {
  return { tip: s.data.tip.blob, board: s.data.board?.blob ?? null };
}

function adoptSaved(id, json) {
  const s = session;
  if (s?.id !== id || !s.refs || !json?.ticket) return;
  const typed = s.refs.raw.value;
  const typedPlan = planValues(s);
  adopt(s, json.ticket);
  s.seenEdits = Number(json.ticket.edits) || s.seenEdits;
  s.stale = false;
  s.conflict = null;
  s.refs.conflict.hidden = true;
  fill(s);
  s.refs.raw.value = typed;
  setPlanValues(s, typedPlan);
  sync(s);
  refreshHeader(s);
}

function withEditor(id, body, then, typed = {}) {
  const ready = (s) => {
    setPart('text');
    if (!s.editing) {
      s.view = 'raw';
      setEditing(s, true);
    }
    const otherPlan = PLAN_INPUTS.some((input) => typeof typed[input.key] === 'string' && s.refs[input.key].value !== typed[input.key]);
    if (!isDirty(s) && (s.refs.raw.value !== body || otherPlan)) {
      s.refs.raw.value = body;
      setPlanValues(s, typed);
      applyView(s);
      sync(s);
    }
    then(s);
  };
  if (session?.id === id && session.refs) {
    ready(session);
    return;
  }
  if (session?.id === id) {
    session.whenReady = ready;
    return;
  }
  guard(() => {
    start(id, null);
    session.whenReady = ready;
  });
}

function dropMine(id, entry, body) {
  dropDraft(saveDraftId(id));
  known.add(saveDraftId(id));
  dismiss(entry.id);
  const s = session;
  if (s?.id === id && s.refs && s.refs.raw.value === body) {
    fill(s);
    clearMessage(s);
  }
  offerDrafts();
}

function saveActions(id, body, failed, entry, typed = {}) {
  if (!failed) return [];
  const labels = saveActionLabels(failed.kind);
  const by = {
    Compare: () => withEditor(id, body, (s) => showConflict(s, failed.current), typed),
    'Apply mine': () =>
      withEditor(
        id,
        body,
        (s) => {
          showConflict(s, failed.current);
          applyMine(s);
          dismiss(entry.id, { focus: false });
        },
        typed,
      ),
    'Drop my text': () => dropMine(id, entry, body),
    'Show them': () =>
      withEditor(id, body, (s) => message(s, 'error', failed.reason, { findings: failed.findings, output: failed.output }), typed),
    'Discard the board edits': () =>
      document.dispatchEvent(
        new CustomEvent('board:discard', {
          detail: {
            anchor: document.querySelector(`[data-focus="cmd:${entry.id}:discard-edits"]`),
            refused: (why) => session?.refs && message(session, 'error', `Not discarded: ${why}.`),
          },
        }),
      ),
  };
  const ids = { Compare: 'compare', 'Apply mine': 'apply', 'Drop my text': 'drop', 'Show them': 'show', 'Discard the board edits': 'discard-edits' };
  return labels.map((label) => ({ id: ids[label], label, run: by[label] }));
}

function send(s) {
  if (!s.refs || s !== session) return;
  const id = s.id;
  const body = s.refs.raw.value;
  const typed = Object.fromEntries(PLAN_INPUTS.map((input) => [input.key, typedOf(s, input)]));
  clearMessage(s);
  const changed = PLAN_INPUTS.filter((input) => planDirty(s, input));
  const fields = Object.fromEntries(changed.map((input) => [input.field, input.field === 'released_in' ? namesOf(typed[input.key]) : typed[input.key]]));
  const payload = { id, base: basesOf(s), fields, body };
  const changedPlan = Object.fromEntries(PLAN_INPUTS.map((input) => [input.key, changed.includes(input) ? typed[input.key] : null]));
  const kept = { body, ...changedPlan };
  const draft = saveDraftId(id);
  let failed = null;
  const running = entriesOf('board-branch').some((entry) => entry.verb === 'ticket-save' && entry.target?.id === id && entry.sent);
  known.add(draft);
  if (!running) {
    s.sentBody = body;
    s.sentPlan = typed;
  }
  give(
    'ticket-save',
    { id },
    { key: [`ticket-save ${id}`], cmds: `ticket:${id}`, where: 'from its overlay', overlay: { ticket: id, part: 'text' } },
    (one) => request('/api/ticket/save', { method: 'POST', body: payload, timeout: LONG_MS, command: one.id }),
    {
      key: 'board-branch',
      label: 'Save',
      title: `Save ${id}`,
      spoken: `Save of ${id}`,
      quick: false,
      again: false,
      doneText: DONE_LINES.save,
      sig: [body, ...PLAN_INPUTS.map((input) => typed[input.key])].join('\u0000'),
      draft: { id: draft, data: kept },
      refuse: (got) => {
        failed = saveFailure(got, id);
        return failed.reason;
      },
      after: (_one, got) => {
        adoptSaved(id, got.json);
        return { result: DONE_LINES.save };
      },
      actions: (one) => saveActions(id, body, failed, one, changedPlan),
    },
  );
  if (!running) keepDraft(draft, kept);
  sync(s);
}

function showConflict(s, current) {
  s.conflict = current;
  const apply = el('button', { type: 'button', class: 'plain' }, 'Apply mine to the current version');
  apply.addEventListener('click', () => applyMine(s));
  const copy = el('textarea', { class: 'raw current', readonly: true, 'aria-label': 'Current version of the ticket file', spellcheck: 'false' });
  copy.value = versionOf(current).text;
  s.refs.conflict.replaceChildren(
    el('h3', {}, 'The ticket changed since you opened it'),
    el('p', {}, 'Your text stays in the editor. The current version is below; nothing was written.'),
    copy,
    apply,
  );
  s.refs.conflict.hidden = false;
}

function applyMine(s) {
  const current = s.conflict;
  if (!current) return;
  const { refs } = s;
  const keepBody = textDirty(s) ? refs.raw.value : null;
  const keepPlan = planValues(s, (input) => planDirty(s, input));
  const next = splitTicket(versionOf(current).text);
  adopt(s, current);
  s.seenEdits = Number(current.edits) || 0;
  s.conflict = null;
  refs.conflict.hidden = true;
  fill(s);
  if (keepBody !== null) refs.raw.value = keepBody;
  setPlanValues(s, keepPlan);
  if (!next.ok) refs.raw.value = keepBody ?? next.body;
  applyView(s);
  sync(s);
  refreshHeader(s);
  message(s, 'ok', isDirty(s) ? 'Applied. Save now writes your changes over the current version.' : 'Applied. Your text equals the current version; nothing is left to save.');
}


function rowOf(id) {
  const rows = [...panelsEl.querySelectorAll('[data-ticket-id]')].filter((row) => row.dataset.ticketId === id);
  const open = rows.filter((row) => !row.closest('[role="tabpanel"]')?.hidden);
  return open.find((row) => row.offsetParent !== null) ?? open[0] ?? null;
}

function markOpenRow() {
  for (const row of panelsEl.querySelectorAll('[data-ticket-id]')) {
    if (!row.hasAttribute('tabindex')) row.tabIndex = 0;
    if (session && row.dataset.ticketId === session.id) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
}

function setInert(on) {
  for (const node of document.querySelectorAll(BOARD_PARTS)) node.inert = on;
}

function syncUrl(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('ticket', id);
  else url.searchParams.delete('ticket');
  history.replaceState(null, '', url);
}

function setPart(part) {
  dialogEl.dataset.part = part;
  for (const button of dialogEl.querySelectorAll('.ov-switch [data-part]')) button.setAttribute('aria-pressed', String(button.dataset.part === part));
}


function endConfirm({ restore = true } = {}) {
  if (!confirming) return;
  const { box, before } = confirming;
  confirming = null;
  box.remove();
  for (const child of dialogEl.children) child.inert = false;
  if (restore) (before?.isConnected ? before : titleEl).focus({ preventScroll: true });
}

function askDiscard(s, proceed) {
  if (confirming) return;
  const before = document.activeElement;
  const keep = el('button', { type: 'button', class: 'primary' }, 'Keep editing');
  const drop = el('button', { type: 'button', class: 'danger' }, 'Discard changes');
  const box = el(
    'div',
    { class: 'ov-confirm' },
    el(
      'div',
      { class: 'ov-confirm-box', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'ticket-confirm-text' },
      el('p', { id: 'ticket-confirm-text' }, `Discard the unsaved changes to ${s.id}?`),
      el('div', { class: 'ov-confirm-actions' }, keep, drop),
    ),
  );
  for (const child of dialogEl.children) child.inert = true;
  dialogEl.append(box);
  confirming = { box, before };
  keep.addEventListener('click', () => endConfirm());
  drop.addEventListener('click', () => {
    dropDraft(saveDraftId(s.id));
    known.add(saveDraftId(s.id));
    endConfirm({ restore: false });
    proceed();
  });
  keep.focus();
}

function guard(proceed) {
  if (!session || !unsaved(session)) proceed();
  else askDiscard(session, proceed);
}

function openTicket(id, from = null) {
  if (session?.id === id) {
    titleEl.focus();
    return;
  }
  guard(() => start(id, from));
}

function start(id, from) {
  if (from) opener = from;
  const s = { id, view: 'rendered', editing: false, failed: false, data: null, orig: null, refs: null, whenReady: null, sentBody: null, conflict: null, stale: false, seenEdits: 0, seenBlob: state?.tickets?.[id]?.blob ?? null, body: null };
  session = s;
  rootEl.hidden = false;
  setInert(true);
  setPart('text');
  buildShell(s);
  syncUrl(id);
  document.dispatchEvent(new CustomEvent('board:ticket', { detail: { id } }));
  markOpenRow();
  titleEl.focus();
  load(s);
}

function closeTicket() {
  if (!session) return;
  const id = session.id;
  session = null;
  endConfirm({ restore: false });
  leftEl.replaceChildren();
  rootEl.hidden = true;
  setInert(false);
  syncUrl(null);
  document.dispatchEvent(new CustomEvent('board:ticket', { detail: { id: null } }));
  markOpenRow();
  const target = opener?.isConnected ? opener : rowOf(id);
  opener = null;
  target?.focus({ preventScroll: true });
}

const requestClose = () => guard(closeTicket);

function focusTell() {
  const input = document.getElementById('ticket-session-input');
  if (!input || input.closest('[hidden]')) return;
  input.scrollIntoView({ block: 'nearest' });
  input.focus();
}

export function openTicketAt(id, part = 'text', { from = null, focus = null } = {}) {
  if (!id) return;
  const show = () => {
    if (session?.id !== id) return;
    setPart(part);
    document.dispatchEvent(new CustomEvent('board:ticket-part', { detail: { part } }));
    if (focus === 'tell') focusTell();
  };
  if (session?.id === id) {
    show();
    return;
  }
  guard(() => {
    start(id, from);
    show();
  });
}

document.addEventListener('click', (event) => {
  const open = event.target instanceof Element ? event.target.closest('[data-open-ticket][data-part]') : null;
  if (!open || dialogEl.contains(open)) return;
  event.preventDefault();
  event.stopPropagation();
  openTicketAt(open.dataset.openTicket, open.dataset.part, { from: open, focus: open.dataset.focus ?? null });
});

panelsEl.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-open-ticket][data-part]')) return;
  const row = event.target instanceof Element ? event.target.closest('[data-ticket-id]') : null;
  if (!row || !row.dataset.ticketId) return;
  openTicket(row.dataset.ticketId, row);
});
panelsEl.addEventListener('keydown', (event) => {
  if (event.target !== event.target.closest?.('[data-ticket-id]')) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  openTicket(event.target.dataset.ticketId, event.target);
});
dialogEl.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const open = target?.closest('[data-open-ticket]');
  if (open) {
    event.preventDefault();
    openTicket(open.dataset.openTicket, opener);
    return;
  }
  const part = target?.closest('.ov-switch [data-part]');
  if (part) {
    setPart(part.dataset.part);
    return;
  }
  const anchor = target?.closest('[data-anchor]');
  if (anchor && session?.refs) {
    event.preventDefault();
    const heading = [...session.refs.rendered.querySelectorAll('[id]')].find((node) => node.id === `md-${anchor.dataset.anchor}`);
    heading?.scrollIntoView({ block: 'start' });
  }
});
closeEl.addEventListener('click', requestClose);
scrimEl.addEventListener('click', requestClose);
document.addEventListener('board:ticket-part', (event) => {
  if (session && event.detail?.part) setPart(event.detail.part);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !session) return;
  if (event.target instanceof Element && event.target.closest('#action')) return;
  event.preventDefault();
  if (confirming) endConfirm();
  else requestClose();
});
document.addEventListener('board:rendered', markOpenRow);
async function rebase(s) {
  const res = await request(`/api/ticket?id=${encodeURIComponent(s.id)}`);
  if (s !== session || !s.refs || !res.ok || !res.json.tip) return;
  const keep = textDirty(s) ? s.refs.raw.value : null;
  const keepPlan = planValues(s, (input) => planDirty(s, input));
  adopt(s, res.json);
  s.seenEdits = Number(res.json.edits) || 0;
  s.seenBlob = res.json.tip?.blob ?? null;
  s.stale = false;
  s.conflict = null;
  s.refs.conflict.hidden = true;
  clearMessage(s);
  fill(s);
  if (keep !== null) s.refs.raw.value = keep;
  setPlanValues(s, keepPlan);
  applyView(s);
  sync(s);
  refreshHeader(s);
}

document.addEventListener('board:discarded', () => {
  if (!session?.refs) return;
  if (isDirty(session)) rebase(session);
  else load(session, { quiet: true });
});


function onState(next) {
  state = next;
  if (urlTicket) {
    const id = urlTicket;
    urlTicket = null;
    setTimeout(() => !session && start(id, null), 0);
  }
  const s = session;
  if (!s) return;
  refreshHeader(s);
  if (s.refs) {
    sync(s);
    const seen = Number(state.edits?.tickets?.[s.id]) || 0;
    const blob = state.tickets?.[s.id]?.blob ?? null;
    const blobMoved = blob !== null && blob !== s.seenBlob;
    if ((seen !== s.seenEdits || blobMoved) && !saveOpen(s.id)) {
      s.seenEdits = seen;
      if (blobMoved) s.seenBlob = blob;
      if (isDirty(s)) {
        s.stale = blobMoved
          ? `This ticket changed on ${baseName()}. Saving will show you the new version.`
          : 'This ticket changed on the board branch since you opened it. Save will show the current version.';
        refreshHeader(s);
      } else load(s, { quiet: true });
    }
  }
}

document.addEventListener('board:state', (event) => onState(event.detail.state));


function draftNode(offer) {
  const button = (id, label, run) =>
    el(
      'button',
      {
        type: 'button',
        class: 'btn lk',
        'aria-label': `${label} · ${offer.text}`,
        dataset: { focus: `draft:${offer.ticket}:${id}` },
        onclick: (event) => {
          event.stopPropagation();
          run(event.currentTarget);
        },
      },
      label,
    );
  return el(
    'div',
    { class: 'cmdl ph-choose cl-draft', role: 'group', 'aria-label': offer.text, dataset: { draft: offer.draft } },
    el('span', { class: 'mk inl ph-choose', 'aria-hidden': 'true' }, '?'),
    el('span', { class: 'cl-verb' }, offer.text),
    el(
      'span',
      { class: 'cl-acts' },
      button('open', 'Open it', (from) => {
        known.add(offer.draft);
        withEditor(offer.ticket, offer.body, () => {}, { version: offer.version, milestone: offer.milestone, releases: offer.releases });
        if (session?.id !== offer.ticket) opener = from;
        offerDrafts();
      }),
      button('drop', 'Drop it', () => {
        dropDraft(offer.draft);
        known.add(offer.draft);
        offerDrafts();
      }),
    ),
  );
}

function offerDrafts() {
  const offers = unsentOffers(drafts(), known);
  const wanted = new Set();
  for (const offer of offers) {
    for (const slot of panelsEl.querySelectorAll(`.cmds[data-cmds="${CSS.escape(`ticket:${offer.ticket}`)}"]`)) {
      wanted.add(slot);
      if (!slot.querySelector(`.cl-draft[data-draft="${CSS.escape(offer.draft)}"]`)) slot.append(draftNode(offer));
    }
  }
  for (const node of panelsEl.querySelectorAll('.cl-draft')) {
    const slot = node.parentElement;
    const gone = !wanted.has(slot) || !offers.some((offer) => offer.draft === node.dataset.draft);
    if (gone) node.remove();
  }
}

document.addEventListener('board:rendered', offerDrafts);
document.addEventListener('board:commands', () => {
  if (session?.refs) sync(session);
  offerDrafts();
});
