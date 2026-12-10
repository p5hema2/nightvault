// managed by the flow -- an update replaces this file
import { icon } from './actions.js';
import { dismiss, give, originSlot } from './commands.js';
import { tellOutcome } from './overlay-rules.mjs';
import { ago, el, hostOf, lanesOf, request, stampText, text, when } from './shared.js';
import { INBOX_WORDS, laneLabel, reasonWords, sessionState, shortName, transcriptName } from './words.mjs';

const EVERY_MS = 4000;
const ANSWER_WITHIN_MS = 15_000;
const TELL_WITHIN_MS = 90_000;
const NEAR_BOTTOM_PX = 48;
const KIND_LABEL = { user: 'user', assistant: 'assistant' };

const sessionEl = document.getElementById('ticket-session');

let state = null;
let view = null;
let timer = null;
const lastLive = new Map();

const laneOf = (id) =>
  (state ? lanesOf(state) : [])
    .filter((lane) => lane.session?.ticket === id && lane.session.paneAlive)
    .sort((a, b) => String(b.session.started ?? '').localeCompare(String(a.session.started ?? '')))[0] ?? null;

const foreignClaim = (id) =>
  (state?.coordination?.claims ?? []).find((claim) => claim.id === id && hostOf(claim.lane) && hostOf(claim.lane) !== state.machine) ?? null;

function entryNode(entry) {
  const time = entry.t ? when(entry.t) : null;
  if (entry.kind === 'user' || entry.kind === 'assistant') {
    return el(
      'li',
      { class: `turn ${entry.kind}`, dataset: { key: entry.key } },
      el('span', { class: 'who', title: time }, KIND_LABEL[entry.kind]),
      el('div', { class: 'said' }, entry.text),
    );
  }
  const [mark, name] =
    entry.kind === 'agent' ? ['agent', entry.type] : entry.kind === 'notice' ? ['notice', null] : ['tool', entry.name];
  return el(
    'li',
    { class: `call ${entry.kind}`, dataset: { key: entry.key }, title: [time, entry.text].filter(Boolean).join('\n') || null },
    el('span', { class: 'cmark' }, mark),
    name ? el('span', { class: 'cname' }, name) : null,
    el('span', { class: 'carg' }, entry.text || '–'),
  );
}

function nearBottom(node) {
  return node.scrollHeight - node.scrollTop - node.clientHeight < NEAR_BOTTOM_PX;
}

function append(v, entries) {
  if (!entries.length) return;
  const follow = nearBottom(v.refs.log);
  v.refs.list.append(...entries.map(entryNode));
  v.refs.empty.hidden = true;
  if (follow) v.refs.log.scrollTop = v.refs.log.scrollHeight;
}

function prepend(v, entries) {
  if (!entries.length) return;
  const log = v.refs.log;
  const from = log.scrollHeight - log.scrollTop;
  v.refs.list.prepend(...entries.map(entryNode));
  v.refs.empty.hidden = true;
  log.scrollTop = log.scrollHeight - from;
}

function resetTranscript(v) {
  v.cursor = null;
  v.start = null;
  v.session = null;
  v.loadingEarlier = null;
  v.refs.earlier.disabled = false;
  v.refs.list.replaceChildren();
  v.refs.empty.hidden = false;
  v.refs.earlier.hidden = true;
  v.refs.empty.textContent = 'Reading the transcript…';
}

function setEarlier(v) {
  v.refs.earlier.hidden = !(v.start > 0);
  v.refs.earlier.textContent = v.start > 0 ? `Load earlier (${Math.ceil(v.start / 1024)} KiB before)` : 'Load earlier';
}

function factRow(name, ...value) {
  return [el('dt', {}, name), el('dd', {}, ...value)];
}

function syncInput(v) {
  const { refs } = v;
  const running = Boolean(laneOf(v.id) || v.session);
  const claim = running ? null : foreignClaim(v.id);
  refs.input.disabled = Boolean(claim);
  refs.send.disabled = Boolean(claim) || !refs.input.value.trim();
  refs.sendWord.data = running ? 'Send to the session' : 'Leave in the inbox';
  refs.input.placeholder = claim ? 'another machine’s session' : running ? 'one line, typed through the guard' : 'one line, for its next session';
}

function syncChip(v, s, running) {
  const minutes = s?.started ? durationText(s.started, new Date().toISOString()) : null;
  const label = running ? `live${minutes ? ` · ${minutes}` : ''}` : 'not running';
  if (label === v.chipText) return;
  v.chipText = label;
  v.refs.chip.className = running ? 'chip' : 'chip off';
  v.refs.chip.replaceChildren(el('span', { class: 'dot' }), label);
}

function renderFacts(v) {
  const active = document.activeElement;
  drawFacts(v);
  if (sessionEl.contains(active) && (!active.isConnected || active.closest('[hidden]'))) v.refs.title.focus({ preventScroll: true });
}

function drawFacts(v) {
  const { refs } = v;
  const lane = laneOf(v.id);
  const s = lane?.session;
  const running = Boolean(s || v.session);
  if (s) lastLive.set(v.id, Date.now());
  const claim = running ? null : foreignClaim(v.id);
  const { minutes: _minutes, lastWrite, byAgent, activity, check: _check, ...steady } = s ?? {};
  steady.activity = activity ? { word: activity.word, urgent: activity.urgent } : null;
  const key = JSON.stringify([lane?.id, steady, v.remote, claim, running, v.inbox, v.others]);
  syncInput(v);
  syncChip(v, s, running);
  refs.log.hidden = !(running || v.reading);
  refs.history.hidden = running || Boolean(v.reading);
  refs.reader.hidden = !v.reading;
  sessionEl.classList.toggle('is-live', running);
  const wrote = JSON.stringify([lastWrite, byAgent]);
  if (wrote !== v.wroteKey) {
    v.wroteKey = wrote;
    refs.lastWrite.replaceChildren(lastWrite ? ago(lastWrite) : '–', byAgent ? ', by an agent' : '');
  }
  if (key === v.factsKey) return;
  v.factsKey = key;
  const read = lane ? sessionState(lane) : null;
  refs.state.replaceChildren(...(read ? [el('span', { class: `pill ${read.class}`, title: read.why ?? read.meaning }, read.word)] : []));
  if (s) {
    const remote = v.remote
      ? el('a', { href: v.remote, target: '_blank', rel: 'noopener noreferrer' }, 'open it there')
      : el('span', { class: 'muted' }, 'its address is not in the transcript yet');
    const name = shortName(state, s.name);
    refs.facts.replaceChildren(
      ...factRow('Name', text(name)),
      ...factRow('Lane', lane.id),
      ...factRow('Started', s.started ? ago(s.started) : '–'),
      ...factRow('Last activity', refs.lastWrite),
      ...factRow('Transcript', el('code', { class: 'path', title: 'the transcript file of this session' }, transcriptName(s.transcript))),
      ...factRow('Remote Control', remote, name ? el('span', { class: 'muted' }, ` · listed as “${name}”`) : null),
      ...factRow(
        'Terminal',
        el(
          'details',
          { class: 'sess-details' },
          el('summary', {}, 'Details'),
          el('span', { class: 'muted' }, `tmux pane ${text(s.pane)}${s.window ? ` of the window ${shortName(state, s.window)}` : ''}`),
        ),
      ),
    );
    refs.facts.hidden = false;
  } else {
    refs.facts.replaceChildren();
    refs.facts.hidden = true;
  }
  refs.dialog.hidden = !s?.asks;
  if (s?.asks) {
    const said = 'A dialog is open in its session; the lane goes on once someone answers it there. A text sent now is refused by the guard. The screen, as the board reads it:';
    const screen = s.screen ? s.screen.replace(/\s+$/, '') : '(the screen could not be read)';
    if (refs.dialogText.textContent !== said) refs.dialogText.textContent = said;
    if (refs.screen.textContent !== screen) {
      refs.screen.textContent = screen;
      refs.screen.scrollTop = refs.screen.scrollHeight;
    }
  }
  refs.others.hidden = !(v.others > 0);
  refs.others.textContent = v.others > 0 ? `${v.others + 1} sessions of ${v.id} run on this machine; Tell refuses until the older one ends. The newest is shown.` : '';
  let where = null;
  if (claim) {
    where = el(
      'p',
      { class: 'note' },
      `${v.id} is claimed by ${laneLabel(state, claim.lane)} since `,
      ago(claim.since),
      ` (${text(claim.state)}): its session runs on that machine, and the board reads and tells only this machine's sessions.`,
    );
  } else if (!running) {
    const inbox = v.inbox;
    where = el(
      'p',
      { class: inbox?.refusal ? 'msg error' : 'note' },
      inbox?.refusal
        ? `No session of ${v.id} runs on this machine, and its inbox is refused: ${reasonWords(inbox.refusal, { state })}.`
        : inbox?.lane
          ? `No session of ${v.id} runs on this machine: a text goes to the inbox of ${inbox.lane}, which its next session reads at its start.`
          : `No session of ${v.id} runs on this machine.`,
    );
  }
  refs.where.replaceChildren(...(where ? [where] : []));
}

async function poll(v) {
  if (v.busy || v !== view) return;
  v.busy = true;
  try {
    const query = new URLSearchParams({ id: v.id });
    if (v.cursor !== null) query.set('from', String(v.cursor));
    if (v.session) query.set('bind', v.session);
    const res = await request(`/api/session?${query}`, { timeout: ANSWER_WITHIN_MS });
    if (v !== view) return;
    if (!res.ok) {
      v.refs.error.textContent = res.json.error ?? `The board server answered ${res.status}.`;
      v.refs.error.hidden = false;
      return;
    }
    const data = res.json;
    v.refs.error.hidden = !data.error;
    v.refs.error.textContent = data.error ?? '';
    v.inbox = data.running ? null : (data.inbox ?? null);
    if (!data.running) setHistory(v, Array.isArray(data.history) ? data.history : []);
    v.others = data.others ?? 0;
    v.remote = data.remote ?? v.remote;
    if (!data.running) {
      if (v.session) resetTranscript(v);
    } else {
      v.loadingLog = null;
      v.refs.readError.hidden = true;
      v.refs.readError.textContent = '';
      if (v.reading) {
        v.reading = null;
        resetTranscript(v);
      }
      if (v.session !== data.bind) {
        resetTranscript(v);
        v.session = data.bind;
        v.remote = data.remote ?? null;
      }
      const chunk = data.chunk;
      if (chunk) {
        if (chunk.reset || v.cursor === null) {
          v.refs.list.replaceChildren();
          v.start = chunk.start;
        }
        append(v, chunk.entries ?? []);
        if (v.cursor === null) v.refs.log.scrollTop = v.refs.log.scrollHeight;
        v.cursor = chunk.end;
        setEarlier(v);
        if (chunk.more) setTimeout(() => poll(v), 0);
      }
    }
    renderFacts(v);
  } finally {
    v.busy = false;
  }
}

async function loadEarlier(v) {
  if (v.loadingEarlier || !(v.start > 0)) return;
  const token = {};
  v.loadingEarlier = token;
  const had = document.activeElement === v.refs.earlier;
  v.refs.earlier.disabled = true;
  const session = v.reading ? v.reading.name : v.session;
  const before = v.start;
  const query = v.reading ? { id: v.id, before: String(before), log: session } : { id: v.id, before: String(before), bind: session };
  const res = await request(`/api/session?${new URLSearchParams(query)}`, { timeout: ANSWER_WITHIN_MS });
  if (v !== view || v.loadingEarlier !== token) return;
  v.loadingEarlier = null;
  v.refs.earlier.disabled = false;
  if ((v.reading ? v.reading.name : v.session) !== session || v.start !== before) return;
  if (!res.ok || !res.json.chunk || (v.reading ? res.json.log : res.json.bind) !== session || res.json.chunk.end !== before) {
    const target = v.reading ? v.refs.readError : v.refs.error;
    target.textContent = res.json.error ?? 'The earlier part could not be read.';
    target.hidden = false;
    return;
  }
  prepend(v, res.json.chunk.entries ?? []);
  v.start = res.json.chunk.start;
  setEarlier(v);
  if (had && v.refs.earlier.hidden) v.refs.title.focus({ preventScroll: true });
}

function giveTell(id, words, { inbox = false } = {}) {
  const note = view?.id === id ? view.refs.note : null;
  if (note) note.hidden = true;
  const live = Boolean(laneOf(id) || (view?.id === id && view.session));
  give(
    'ticket-tell',
    { ticket: id },
    { key: [`ticket-tell ticket:${id}`], cmds: `ticket:${id}`, where: 'from its overlay', overlay: { ticket: id, part: 'session' } },
    (entry) => {
      const body = { id, text: words, ...(inbox ? { inbox: true } : {}) };
      return request('/api/session/tell', { method: 'POST', body, timeout: TELL_WITHIN_MS, command: entry.id });
    },
    {
      label: 'Tell',
      sig: words,
      spoken: `Tell of ${id}`,
      quick: false,
      again: false,
      outcome: (got) => tellOutcome(got, { id, live, endedAt: lastLive.get(id) ?? null, state }),
      refuse: (got) => got.json.error,
      actions: (entry) =>
        entry.phase === 'refused' && entry.reasonCode === 'guard' && !inbox && !entry.dismissed
          ? [
              {
                id: 'inbox',
                label: INBOX_WORDS,
                aria: `${INBOX_WORDS}: ${entry.title}`,
                run: () => {
                  dismiss(entry.id);
                  giveTell(id, words, { inbox: true });
                },
              },
            ]
          : [],
      after: (_entry, got) => ({ result: got.line }),
      onDone: () => {
        const v = view;
        if (v?.id !== id) return;
        if (v.refs.input.value === words) v.refs.input.value = '';
        syncInput(v);
        poll(v);
      },
    },
  );
}

function tell(v) {
  const words = v.refs.input.value;
  if (!words.trim()) return;
  giveTell(v.id, words);
}

const pad2 = (n) => String(n).padStart(2, '0');

function startText(started, name) {
  const date = started ? new Date(started) : null;
  if (!date || Number.isNaN(date.getTime())) return name;
  return stampText(started);
}

function durationText(started, ended) {
  const ms = Date.parse(ended) - Date.parse(started);
  if (!started || !ended || !(ms >= 0)) return null;
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${pad2(minutes % 60)} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

function tokensText(tokens) {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens)) return null;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)} M tokens`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)} k tokens`;
  return `${tokens} tokens`;
}

function historyRow(v, entry) {
  const duration = durationText(entry.started, entry.ended);
  const tokens = tokensText(entry.tokens);
  const label = startText(entry.started, entry.name);
  const meta = entry.gone ? 'transcript gone' : tokens;
  return el(
    'li',
    { dataset: { log: entry.name } },
    el('span', { class: 'when' }, label, duration ? ` · ${duration}` : ''),
    meta ? el('span', { class: entry.gone ? 'meta gone' : 'meta' }, meta) : null,
    entry.gone
      ? null
      : el('button', { type: 'button', class: 'plain open', 'aria-label': `Read the session of ${label}`, onclick: () => readLog(v, entry) }, 'Read', icon('chevron_right')),
  );
}

function setHistory(v, history) {
  const key = JSON.stringify(history);
  if (key === v.historyKey) return;
  v.historyKey = key;
  v.history = history;
  drawHistory(v);
}

function drawHistory(v, focusName = null) {
  const node = v.refs.history;
  const focused = focusName ?? (node.contains(document.activeElement) ? document.activeElement.closest('li')?.dataset.log : null);
  node.replaceChildren(
    el('h3', { id: 'ticket-session-history-title', class: 'sub-title' }, 'Earlier sessions, newest first'),
    v.history.length ? el('ol', { class: 'old' }, v.history.map((entry) => historyRow(v, entry))) : el('p', { class: 'muted' }, 'No earlier sessions are recorded.'),
  );
  if (focused) node.querySelector(`li[data-log="${CSS.escape(focused)}"] button`)?.focus({ preventScroll: true });
}

async function readLog(v, entry) {
  if (v.reading) return;
  const token = {};
  v.loadingLog = token;
  v.refs.readError.hidden = true;
  const res = await request(`/api/session?${new URLSearchParams({ id: v.id, log: entry.name })}`, { timeout: ANSWER_WITHIN_MS });
  if (v !== view || v.loadingLog !== token || v.reading || v.session) return;
  v.loadingLog = null;
  if (!res.ok || res.json.error || !res.json.chunk) {
    v.refs.readError.textContent = res.json.error ?? 'The transcript could not be read.';
    v.refs.readError.hidden = false;
    return;
  }
  const chunk = res.json.chunk;
  resetTranscript(v);
  const title = startText(entry.started, entry.name);
  v.reading = { name: entry.name, title };
  const back = el('button', { type: 'button', class: 'plain', onclick: () => leaveLog(v) }, 'Back to the list');
  v.refs.reader.replaceChildren(back, el('span', { class: 'reader-title' }, `Session of ${title}`));
  v.start = chunk.start;
  append(v, chunk.entries ?? []);
  if (!(chunk.entries ?? []).length) v.refs.empty.textContent = 'This transcript has no entries.';
  v.refs.log.scrollTop = v.refs.log.scrollHeight;
  setEarlier(v);
  renderFacts(v);
  back.focus({ preventScroll: true });
}

function leaveLog(v) {
  const name = v.reading?.name ?? null;
  v.reading = null;
  v.loadingLog = null;
  v.refs.readError.hidden = true;
  resetTranscript(v);
  renderFacts(v);
  drawHistory(v, name);
}

function build(id) {
  const n = (name) => `ticket-session-${name}`;
  const input = el('input', { id: n('input'), type: 'text', autocomplete: 'off', spellcheck: 'true' });
  const sendWord = document.createTextNode('Send');
  const send = el('button', { type: 'button', class: 'primary', dataset: { key: `ticket-tell ticket:${id}` } }, sendWord);
  const earlier = el('button', { type: 'button', class: 'plain earlier', hidden: true }, 'Load earlier');
  const list = el('ol', { class: 'convo', 'aria-label': 'Transcript' });
  const empty = el('p', { class: 'muted empty-log' }, 'Reading the transcript…');
  const log = el('div', { class: 'log', role: 'log', 'aria-live': 'polite', tabindex: 0, hidden: true }, earlier, empty, list);
  const refs = {
    state: el('span', { class: 'flags' }),
    chip: el('span', { class: 'chip off' }),
    title: el('h3', { id: n('title'), tabindex: -1 }, 'Session'),
    readError: el('p', { class: 'msg error', role: 'alert', hidden: true }),
    lastWrite: el('span', {}),
    facts: el('dl', { class: 'stamps session-facts', hidden: true }),
    dialogText: el('p', { class: 'msg-title' }),
    screen: el('pre', { class: 'screen', tabindex: 0, 'aria-label': 'The session’s screen' }),
    others: el('p', { class: 'note', hidden: true }),
    where: el('div', {}),
    error: el('p', { class: 'msg error', role: 'alert', hidden: true }),
    note: el('p', { class: 'msg error', role: 'alert', hidden: true }),
    input,
    send,
    sendWord,
    earlier,
    list,
    empty,
    log,
    history: el('section', { class: 'history', 'aria-labelledby': n('history-title'), hidden: true }),
    reader: el('div', { class: 'reader', hidden: true }),
  };
  refs.dialog = el('div', { class: 'msg error dialog', role: 'alert', hidden: true }, refs.dialogText, refs.screen);
  const v = { id, refs, factsKey: null, wroteKey: null, cursor: null, start: null, session: null, reading: null, history: [], historyKey: null, remote: null, inbox: null, others: 0, busy: false, loadingEarlier: null, loadingLog: null, chipText: null };
  input.addEventListener('input', () => syncInput(v));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      send.click();
    }
  });
  send.addEventListener('click', () => {
    if (!send.disabled) tell(v);
  });
  earlier.addEventListener('click', () => loadEarlier(v));
  sessionEl.replaceChildren(
    el('div', { class: 'part-title' }, icon('terminal'), refs.title, refs.chip, refs.state),
    el('div', { class: 'sess-body' }, refs.facts, refs.others, refs.dialog, refs.error, refs.where, refs.readError, refs.reader, log, refs.history),
    el(
      'form',
      { class: 'tell', 'aria-label': `Tell ${id}`, onsubmit: (event) => event.preventDefault() },
      el('label', { for: n('input') }, 'Tell the session'),
      el('div', { class: 'tell-row' }, input, send),
      refs.note,
      originSlot(`ticket:${id}`),
    ),
  );
  sessionEl.setAttribute('aria-labelledby', n('title'));
  return v;
}

function open(id) {
  if (view?.id === id) return;
  close();
  view = build(id);
  sessionEl.hidden = false;
  renderFacts(view);
  poll(view);
  timer = setInterval(() => view && poll(view), EVERY_MS);
}

function close() {
  clearInterval(timer);
  timer = null;
  view = null;
  sessionEl.replaceChildren();
  sessionEl.hidden = true;
}

document.addEventListener('board:ticket', (event) => {
  const id = event.detail?.id ?? null;
  if (id) open(id);
  else close();
});

document.addEventListener('board:state', (event) => {
  state = event.detail.state;
  if (view) renderFacts(view);
});
