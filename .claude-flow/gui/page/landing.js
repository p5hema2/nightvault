// managed by the flow -- an update replaces this file
import { mountCard, unmountCard } from './actions.js';
import { confirm, give, openPanel } from './commands.js';
import { baseName, clockSpan, durationText, el, landingStepWord, plural, pollNow, reasonWords, refusalLine, request, useIcon } from './shared.js';

const STARTING_MS = 15_000;
const AUTO_FOLD_MS = 8000;
const LANDED_SHOWN_MS = 8000;
const STEP_COUNT = 11;

const editsEl = document.getElementById('edits');
const textEl = document.getElementById('edits-text');
const landButton = document.getElementById('land');
const discardButton = document.getElementById('discard');
const showButton = el('button', { type: 'button', class: 'btn', id: 'edits-show', hidden: true });
landButton.before(showButton);
landButton.dataset.key = 'land';
discardButton.dataset.key = 'discard';

let state = null;
let mounted = false;
const landing = {
  noticeDismissed: null,
  noticeSeen: null,
  visible: false,
  starting: false,
  startedAt: null,
  posted: false,
  commits: 0,
  pendingCommits: 0,
  commitsOf: null,
  ignore: null,
  error: null,
  discardError: null,
  dismissed: null,
  folded: false,
  autoFolded: null,
  autoShown: new Set(),
  failedSeen: null,
  landedSeen: null,
  key: null,
};
const node = el('div', { class: 'ce landing-ce ph-running', tabindex: -1, role: 'group', onkeydown: onKey });

const editsWords = (count) => plural(count, 'board edit');
const landingRuns = () => state?.edits?.landing?.result === 'running';

function currentRun() {
  const run = state?.edits?.landing ?? null;
  return run && run.started !== landing.ignore ? run : null;
}

function visibleRun() {
  const run = landing.visible ? currentRun() : null;
  return landing.error && run?.result !== 'running' ? null : run;
}

const foldedNow = (kind) => landing.folded && !landing.error && kind !== 'notice';

function noticeOf() {
  const notice = state?.edits?.notice;
  return typeof notice === 'string' && notice && notice !== landing.noticeDismissed ? notice : null;
}

const secondsBetween = (from, to = null) => Math.max(0, ((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000);

function stepWords(step) {
  if (step.state === 'ok') return step.started && step.ended ? `done in ${durationText(secondsBetween(step.started, step.ended))}` : 'done';
  if (step.state === 'failed') return step.started && step.ended ? `failed after ${durationText(secondsBetween(step.started, step.ended))}` : 'failed';
  if (step.state === 'running') return step.started ? `running ${clockSpan(secondsBetween(step.started))}` : 'running';
  if (step.state === 'skipped') return 'skipped';
  return 'waits';
}

function stepItem(step) {
  const output = String(step.output ?? '').trim();
  return el(
    'li',
    { class: `lstep ${step.state}`, dataset: { step: step.id, state: step.state } },
    el('span', { class: 'lmark', 'aria-hidden': 'true' }, step.state === 'ok' ? '✓' : step.state === 'failed' ? '✗' : step.state === 'running' ? '◐' : '○'),
    el('span', { class: 'llabel' }, landingStepWord(step.id)),
    el('span', { class: 'lword', dataset: step.state === 'running' && step.started ? { since: step.started } : null }, stepWords(step)),
    step.state === 'failed' && output
      ? el('details', {}, el('summary', {}, 'What it printed'), el('pre', { class: 'step-output', tabindex: 0 }, output))
      : null,
  );
}

function resultLine(run) {
  const warned = Boolean(run.warning);
  return {
    running: 'The landing is running.',
    landed: warned ? `Landed on ${baseName()}, with a warning.` : `Landed on ${baseName()}.`,
    failed: warned
      ? 'The landing failed. Read the warning below before pressing Land again.'
      : 'The landing failed; the board branch and its edits are as they were. Land can be pressed again.',
  }[run.result];
}

function prLine(pr) {
  if (!pr?.number) return null;
  const link = /^https:\/\//.test(pr.url ?? '') ? el('a', { href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, `#${pr.number}`) : `#${pr.number}`;
  return el('p', { class: 'ce-d' }, 'Pull request ', link);
}

function kindOf(run) {
  if (run?.result === 'running') return 'running';
  if (landing.error || landing.discardError || run?.result === 'failed') return 'failed';
  if (run?.result === 'landed') return 'done';
  if (run || landing.starting) return 'running';
  return 'notice';
}

const runsNow = (run) => landing.starting || run?.result === 'running';

function linkButton(label, onclick, role) {
  return el('button', { type: 'button', class: 'btn lk', dataset: { role }, onclick }, label);
}

const PHASE_OF = { running: 'running', done: 'done', failed: 'failed', notice: 'noreply' };

function markOf(kind) {
  const glyph = kind === 'running' ? useIcon('sync', { size: 12, cls: 'spin' }) : kind === 'done' ? useIcon('check', { size: 12 }) : kind === 'failed' ? '!' : 'i';
  return el('span', { class: `mk inl ph-${PHASE_OF[kind]}`, 'aria-hidden': 'true' }, glyph);
}

const PHASE_WORD = { running: 'running', done: 'landed', failed: 'failed', notice: 'a note' };

function metaOf(run) {
  if (!run) return '';
  const count = landing.commits > 0 && landing.commitsOf === run.started ? editsWords(landing.commits) : null;
  const took = run.started ? durationText(secondsBetween(run.started, run.ended)) : null;
  return [count, took].filter(Boolean).join(' · ');
}

function summaryOf(run) {
  if (!run?.pr?.number || run.result !== 'landed') return null;
  const steps = run.steps ?? [];
  return `Pull request #${run.pr.number} · ${steps.filter((step) => step.state === 'ok').length} of ${steps.length} steps done`;
}

function foldCard() {
  landing.folded = !landing.folded;
  landing.key = null;
  render();
}

const titleOf = (kind, notice) => (notice && kind === 'notice' ? 'A note about the board edits' : 'Landing the board edits');

function headOf(run, kind, notice) {
  const meta = metaOf(run);
  return [
    markOf(kind),
    el('div', {}, el('span', { class: 'ce-v' }, titleOf(kind, notice)), ' ', el('span', { class: 'ce-o' }, ['from the edits group', meta].filter(Boolean).join(' · '))),
    el(
      'div',
      { class: 'ce-r' },
      el('span', { class: 'ce-ph' }, PHASE_WORD[kind]),
      kind === 'notice' || landing.error ? null : linkButton(landing.folded ? 'Unfold' : 'Fold', foldCard, 'fold'),
      runsNow(run) ? null : linkButton('Dismiss', hideLanding, 'dismiss'),
    ),
  ];
}

const KEPT_LINE = /is kept in the merge queue on purpose: the merge of PR #(\S+) could not be confirmed/;
const LEFT_LINE = /was left in the merge queue by an earlier board; released it( \(failed)?/;

function boardWords(text) {
  const line = String(text ?? '');
  const kept = KEPT_LINE.exec(line);
  if (kept) {
    return `The board’s line is kept in the merge queue on purpose: the merge of pull request #${kept[1]} could not be confirmed. Look at the pull request, then release the line under Live › Warnings.`;
  }
  const left = LEFT_LINE.exec(line);
  if (left) {
    return left[1]
      ? 'An earlier board left its line in the merge queue, and releasing it failed; Live › Warnings offers to release it.'
      : 'An earlier board left its line in the merge queue; the board released it.';
  }
  const plain = line
    .replace(/;?\s*repeat with [\s\S]*$/, '')
    .replace(/\bPR #/g, 'pull request #')
    .replace(/`[^`]*`/g, '');
  const words = reasonWords(plain, { state });
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

function stepsLine(run) {
  const { steps, index, step } = currentStep(run);
  if (!step) return null;
  return el('p', { class: 'ce-d mu' }, segbar(steps, index), ` ${index + 1} of ${steps.length || STEP_COUNT} · ${landingStepWord(step.id)}`);
}

function bodyOf(run, notice) {
  const warned = Boolean(run?.warning);
  return [
    notice ? el('p', { class: 'note ce-d', role: 'status' }, boardWords(notice)) : null,
    landing.error ? el('p', { class: 'msg error ce-d', role: 'alert' }, landing.error) : null,
    landing.discardError ? el('p', { class: 'msg error ce-d', role: 'alert' }, landing.discardError) : null,
    warned ? el('p', { class: 'msg error warning ce-d', role: 'alert' }, el('strong', {}, 'Warning: '), boardWords(run.warning)) : null,
    !run && landing.starting ? el('p', { class: 'ce-d mu', role: 'status' }, 'The landing is starting…') : null,
    run ? el('p', { class: `result ${run.result} ce-d`, role: 'status' }, resultLine(run) ?? run.result) : null,
    run?.result === 'running' ? stepsLine(run) : null,
    prLine(run?.pr),
    run ? el('ol', { class: 'lsteps', 'aria-label': 'Steps of the landing' }, (run.steps ?? []).map(stepItem)) : null,
  ].filter(Boolean);
}

function scheduleFold(run) {
  if (run?.result !== 'landed' || run.warning || landing.autoFolded === run.started) return;
  const started = run.started;
  landing.autoFolded = started;
  const fold = () => {
    if (currentRun()?.started !== started || landing.folded || !landing.visible) return;
    if (node.matches(':hover') || node.contains(document.activeElement)) {
      setTimeout(fold, AUTO_FOLD_MS);
      return;
    }
    landing.folded = true;
    landing.key = null;
    render();
  };
  setTimeout(fold, AUTO_FOLD_MS);
}

function render() {
  const notice = landing.visible ? noticeOf() : null;
  if (!landing.visible) {
    if (mounted) unmountCard(node);
    mounted = false;
    return;
  }
  const run = visibleRun();
  if (!run && !landing.starting && !landing.error && !landing.discardError && !notice) {
    landing.visible = false;
    if (mounted) unmountCard(node);
    mounted = false;
    return;
  }
  const key = JSON.stringify([run, landing.starting, landing.error, landing.discardError, notice, landing.folded]);
  if (key !== landing.key) {
    landing.key = key;
    const kind = kindOf(run);
    const had = node.contains(document.activeElement);
    const head = headOf(run, kind, notice);
    const folded = foldedNow(kind);
    node.className = `ce landing-ce ph-${PHASE_OF[kind]}${kind === 'failed' ? ' tint' : ''}${folded ? ' folded' : ''}`;
    node.setAttribute('aria-label', titleOf(kind, notice));
    const summary = folded ? summaryOf(run) : null;
    node.replaceChildren(...head, ...(folded ? [summary && el('p', { class: 'ce-d mu' }, summary)] : bodyOf(run, notice)).filter(Boolean));
    if (had) node.focus({ preventScroll: true });
  }
  scheduleFold(run);
  if (!mounted) mountCard(node);
  mounted = true;
}

function onKey(event) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  event.preventDefault();
  const run = visibleRun();
  if (!landing.folded && !landing.error && kindOf(run) !== 'notice') foldCard();
  else if (!runsNow(run)) hideLanding();
  node.focus({ preventScroll: true });
}

function hideLanding() {
  const shown = visibleRun();
  if (runsNow(shown)) return;
  landing.visible = false;
  landing.dismissed = shown?.started ?? landing.dismissed;
  landing.noticeDismissed = state?.edits?.notice ?? landing.noticeDismissed;
  landing.error = null;
  landing.discardError = null;
  landing.key = null;
  render();
  syncLand();
}

function showCard() {
  const run = currentRun();
  if (run?.result === 'failed') landing.failedSeen = run.started;
  if (run?.result === 'landed') landing.landedSeen = run.started;
  if (noticeOf()) landing.noticeSeen = noticeOf();
  landing.visible = true;
  landing.folded = false;
  landing.key = null;
  render();
  syncLand();
  if (mounted) node.focus({ preventScroll: false });
}

function endStarting() {
  landing.starting = false;
  landing.startedAt = null;
  landing.pendingCommits = 0;
  landing.posted = false;
  landing.ignore = null;
  landing.key = null;
  render();
  syncLand();
}

const disabled = (button) => button.getAttribute('aria-disabled') === 'true';

const sendLand = (entry) => request('/api/land', { method: 'POST', body: {}, command: entry.id });

function land() {
  landing.starting = true;
  landing.startedAt = new Date().toISOString();
  landing.visible = true;
  landing.folded = false;
  landing.posted = false;
  landing.ignore = state?.edits?.landing?.started ?? null;
  landing.pendingCommits = Number(state?.edits?.commits) || 0;
  landing.error = null;
  landing.discardError = null;
  landing.key = null;
  render();
  syncLand();
  give('land', { count: landing.pendingCommits }, { key: 'land', cmds: 'edits', where: 'from the edits group' }, sendLand, {
    label: 'Land',
    title: 'Land',
    verbWord: 'Land',
    spoken: 'Land',
    quick: true,
    again: false,
    doneText: 'The landing runs; its steps stand on Land and in the Commands panel.',
    onDone: () => {
      landing.posted = true;
      setTimeout(() => landing.starting && endStarting(), STARTING_MS);
      render();
      syncLand();
      pollNow();
    },
    onRefused: (entry) => {
      landing.error = `${refusalLine('land', entry.reason, { state })} ${editsKept()}`;
      landing.visible = false;
      endStarting();
      pollNow();
    },
    onCancel: () => {
      landing.visible = false;
      endStarting();
    },
  });
}

function showLanding() {
  showCard();
  openPanel({ at: 'landing' });
}

landButton.addEventListener('click', () => {
  if (disabled(landButton)) return;
  if (landing.starting || landingRuns()) {
    showLanding();
    return;
  }
  land();
});

showButton.addEventListener('click', () => {
  const role = showButton.dataset.role;
  if (role === 'dismiss') {
    landing.error = null;
    landing.discardError = null;
    landing.key = null;
    render();
    syncLand();
    return;
  }
  showLanding();
});

function editsKept() {
  const commits = Number(state?.edits?.commits) || 0;
  return commits === 1 ? 'The 1 edit is kept.' : `The ${commits} edits are kept.`;
}

let discardWait = null;

function discardOff() {
  if (!discardWait) return false;
  if ((Number(state?.edits?.commits) || 0) < discardWait.commits) {
    discardWait = null;
    return false;
  }
  return true;
}

function discardBlock() {
  if (landing.starting || landingRuns()) return 'a landing runs';
  if (discardOff()) return 'the edits are being discarded';
  const busy = state?.edits?.busy;
  return busy ? `the board is busy: ${busy}` : null;
}

const sendDiscard = (entry) => request('/api/discard', { method: 'POST', body: {}, command: entry.id });

function giveDiscard() {
  const commits = Number(state?.edits?.commits) || 0;
  discardWait = { commits };
  syncLand();
  give('discard', { count: commits }, { key: 'discard', cmds: 'edits', where: 'from the edits group' }, sendDiscard, {
    label: 'Discard',
    title: `Discard ${editsWords(commits)}`,
    verbWord: 'Discard',
    spoken: `Discard of ${editsWords(commits)}`,
    quick: true,
    again: false,
    doneText: `The saved edits are gone from the board branch; ${baseName()} is not touched.`,
    onDone: () => {
      landing.error = null;
      landing.discardError = null;
      landing.key = null;
      render();
      syncLand();
      pollNow();
      document.dispatchEvent(new CustomEvent('board:discarded'));
    },
    onRefused: (entry) => {
      discardWait = null;
      landing.discardError = refusalLine('discard', entry.reason, { state, target: { count: commits } });
      landing.key = null;
      syncLand();
      pollNow();
    },
    onCancel: () => {
      discardWait = null;
      syncLand();
    },
  });
}

function discardEdits(refused = null, anchor = null) {
  const block = discardBlock() ?? (Number(state?.edits?.commits) ? null : 'there are no board edits to discard');
  if (block) {
    refused?.(block);
    return;
  }
  confirm({ verb: 'discard', target: {}, origin: 'discard', originEl: anchor ?? (discardButton.hidden ? null : discardButton), onGo: giveDiscard });
}

discardButton.addEventListener('click', () => {
  if (disabled(discardButton)) return;
  discardEdits();
});
document.addEventListener('board:discard', (event) => discardEdits(event.detail?.refused ?? null, event.detail?.anchor ?? null));

function currentStep(run) {
  const steps = run?.steps ?? [];
  const index = steps.findIndex((step) => step.state === 'running');
  const at = index >= 0 ? index : steps.findIndex((step) => step.state === 'pending');
  return { steps, index: at, step: at >= 0 ? steps[at] : null };
}

function segs(steps, index) {
  const count = steps.length || STEP_COUNT;
  return Array.from({ length: count }, (_, at) => {
    const one = steps[at];
    const done = one ? one.state === 'ok' || one.state === 'skipped' : at < index;
    return el('i', { class: done ? 'done' : at === index ? 'cur' : null });
  });
}

const stepBar = (steps, index) => el('span', { class: 'ed-steps', 'aria-hidden': 'true' }, segs(steps, index));
const segbar = (steps, index) => el('span', { class: 'segbar', 'aria-hidden': 'true' }, segs(steps, index));

function groupState() {
  const edits = state?.edits ?? null;
  const commits = Number(edits?.commits) || 0;
  const run = currentRun();
  if (landing.starting || run?.result === 'running') return { kind: 'landing', commits: landing.starting ? landing.pendingCommits || commits : commits, run };
  if (landing.error) return { kind: 'refused', words: landing.error };
  if (landing.discardError) return { kind: 'refused', words: landing.discardError };
  if (run?.result === 'failed' && landing.failedSeen !== run.started) return { kind: 'failed', commits, run };
  if (run?.result === 'landed' && landing.landedSeen !== run.started && run.ended && Date.now() - Date.parse(run.ended) < LANDED_SHOWN_MS) {
    return { kind: 'landed', run };
  }
  if (commits > 0 && edits?.busy) return { kind: 'busy', commits, busy: edits.busy };
  if (commits > 0) return { kind: 'wait', commits };
  const notice = noticeOf();
  if (notice && landing.noticeSeen !== notice) return { kind: 'notice' };
  return null;
}

function setButton(button, { shown = true, label = null, aria = null, title = null, off = false, primary = null, children = null, role = null }) {
  button.hidden = !shown;
  if (!shown) return;
  if (children) button.replaceChildren(...children);
  else if (label !== null) button.textContent = label;
  if (aria) button.setAttribute('aria-label', aria);
  else button.removeAttribute('aria-label');
  if (title) button.title = title;
  else button.removeAttribute('title');
  if (off) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
  if (primary !== null) button.classList.toggle('primary', primary);
  if (role) button.dataset.role = role;
  else delete button.dataset.role;
}

function text(icon, bold, rest = null, { spin = false, what = null, short = null } = {}) {
  textEl.replaceChildren(
    useIcon(icon, { spin }),
    el(
      'span',
      {},
      el('b', {}, bold),
      what ? el('span', { class: 'ed-what' }, what) : null,
      rest ? el('span', { class: 'ed-l' }, rest) : null,
      short ? el('span', { class: 'ed-s' }, short) : null,
    ),
  );
}

let groupKey = null;

function syncLand() {
  const shown = groupState();
  editsEl.classList.toggle('landing', shown?.kind === 'landing');
  editsEl.classList.toggle('landed', shown?.kind === 'landed');
  editsEl.classList.toggle('failed', shown?.kind === 'failed' || shown?.kind === 'refused');
  editsEl.hidden = !shown;
  if (!shown) {
    groupKey = null;
    return;
  }
  const landIcon = () => useIcon('publish');
  if (shown.kind === 'landing') {
    const { steps, index, step } = currentStep(shown.run);
    const word = landingStepWord(step?.id ?? 'take');
    const since = step?.started ?? landing.startedAt ?? shown.run?.started ?? null;
    const time = since ? clockSpan(secondsBetween(since)) : '0:00';
    const place = index >= 0 ? index + 1 : 1;
    const count = steps.length || STEP_COUNT;
    const key = JSON.stringify(['landing', shown.commits, place, word, time]);
    if (key === groupKey) return;
    groupKey = key;
    text('sync', `Landing ${editsWords(shown.commits)}`, ` · step ${place} of ${count}`, { spin: true });
    setButton(landButton, {
      children: [`Landing · ${word} ${time}`, stepBar(steps, index >= 0 ? index : 0)],
      aria: `Landing ${editsWords(shown.commits)}: ${word}, ${time}. Show it`,
      primary: false,
    });
    setButton(discardButton, { shown: false });
    setButton(showButton, { shown: false });
    return;
  }
  const waiting = discardOff();
  const key = JSON.stringify([shown.kind, shown.commits ?? null, shown.busy ?? null, shown.words ?? null, shown.run?.started ?? null, shown.run?.pr?.number ?? null, waiting]);
  if (key === groupKey) return;
  groupKey = key;
  if (shown.kind === 'refused') {
    const [head, ...rest] = shown.words.split(': ');
    text('failed', `${head}:`, null);
    textEl.lastChild.append(` ${rest.join(': ')}`);
    setButton(showButton, { label: 'Dismiss', role: 'dismiss' });
    setButton(landButton, { shown: false });
    setButton(discardButton, { shown: false });
    return;
  }
  if (shown.kind === 'failed') {
    const failed = (shown.run.steps ?? []).find((step) => step.state === 'failed');
    text('failed', 'Landing failed', ` · ${failed ? `${landingStepWord(failed.id)} · ` : ''}${shown.commits === 1 ? 'the 1 edit is' : `the ${shown.commits} edits are`} kept`);
    setButton(showButton, { label: 'Show', aria: 'Show the landing', role: 'show' });
    setButton(landButton, { children: [landIcon(), 'Land again'], aria: `Land ${editsWords(shown.commits)} on ${baseName()} again`, primary: true, off: shown.commits === 0, title: shown.commits === 0 ? 'Not now: no board edit waits' : null });
    setButton(discardButton, { shown: false });
    return;
  }
  if (shown.kind === 'landed') {
    text('ok', `Landed on ${baseName()}`, shown.run.pr?.number ? ` · pull request #${shown.run.pr.number}` : null);
    setButton(showButton, { label: 'Show', aria: 'Show the landing', role: 'show' });
    setButton(landButton, { shown: false });
    setButton(discardButton, { shown: false });
    return;
  }
  if (shown.kind === 'notice') {
    text('info', 'A note about the board edits');
    setButton(showButton, { label: 'Show', aria: 'Show the note about the board edits', role: 'show' });
    setButton(landButton, { shown: false });
    setButton(discardButton, { shown: false });
    return;
  }
  const n = editsWords(shown.commits);
  setButton(showButton, { shown: false });
  if (shown.kind === 'busy') {
    const why = `Not now: the board is busy ${shown.busy}`;
    text('schedule', n, ` wait · the board is busy: ${shown.busy}`, { short: ' · board busy' });
    setButton(landButton, { children: [landIcon(), 'Land'], aria: `Land ${n} on ${baseName()}`, title: why, off: true, primary: true });
    setButton(discardButton, { label: 'Discard', aria: `Discard ${n}`, title: why, off: true });
    return;
  }
  text('schedule', n, ` wait to land on ${baseName()}`, { what: ' (ticket texts)' });
  setButton(landButton, { children: [landIcon(), 'Land'], aria: `Land ${n} on ${baseName()}`, primary: true });
  setButton(discardButton, { label: 'Discard', aria: `Discard ${n}`, off: waiting, title: waiting ? 'Not now: the edits are being discarded' : null });
}

function onState(next) {
  state = next;
  if (landing.starting && landing.posted && currentRun()) {
    landing.commits = landing.pendingCommits;
    landing.commitsOf = currentRun().started;
    landing.starting = false;
    landing.posted = false;
  }
  const run = currentRun();
  if (run?.started && !landing.visible && landing.dismissed !== run.started && !landing.autoShown.has(run.started) && run.result === 'running') {
    landing.autoShown.add(run.started);
    landing.visible = true;
    landing.folded = false;
  }
  syncLand();
  render();
}

document.addEventListener('board:state', (event) => onState(event.detail.state));
setInterval(() => {
  if (landing.starting || landingRuns() || groupKey?.startsWith('["landed"')) syncLand();
  for (const one of node.querySelectorAll('[data-since]')) one.textContent = `running ${clockSpan(secondsBetween(one.dataset.since))}`;
}, 1000);
syncLand();
