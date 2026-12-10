// managed by the flow -- an update replaces this file
import { give, liveEl, mountCard, sendAction, unmountCard, confirm, judgeVerb } from './commands.js';
import { STARTED_WITHIN_MS } from './commands.mjs';
import { nextWords } from './next-words.mjs';
import { PAGE_ID, commandId, el } from './shared.js';
import {
  FLOW_BAR,
  LANE_BAR,
  SECTION_BAR,
  TICKET_BAR,
  TIPS,
  VERBS,
  WALKS,
  asksFirst,
  availability,
  flowShows,
  laneShows,
  sectionOfTicket,
  slotOf,
  targetKey,
  tipCommand,
  verbLabel,
} from './verbs.mjs';
import { walkNow } from './waiting-view.mjs';
import {
  walkLabel,
  walkWord,
} from './words.mjs';

const ANSWER_WITHIN_MS = 30_000;

let state = null;
let openTicket = null;
let focusedVerb = null;
let focusedWhere = null;

export async function call(path, body, command = null) {
  const init = { cache: 'no-store', signal: AbortSignal.timeout(body ? STARTED_WITHIN_MS : ANSWER_WITHIN_MS) };
  if (body) Object.assign(init, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Board-Command': command ?? commandId(), 'Board-Page': PAGE_ID }, body: JSON.stringify(body) });
  try {
    const answer = await fetch(path, init);
    let json = null;
    try {
      json = await answer.json();
    } catch {}
    return { ok: answer.ok, status: answer.status, json: json ?? { error: `${answer.status} ${answer.statusText}`.trim() } };
  } catch (error) {
    return { ok: false, status: 0, json: { error: `The board server did not answer: ${error?.message ?? error}` } };
  }
}

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  playlist_add: 'M120-320v-80h280v80H120Zm0-160v-80h440v80H120Zm0-160v-80h440v80H120Zm520 480v-160H480v-80h160v-160h80v160h160v80H720v160h-80Z',
  more_vert:
    'M480-160q-33 0-56.5-23.5T400-240q0-33 23.5-56.5T480-320q33 0 56.5 23.5T560-240q0 33-23.5 56.5T480-160Zm0-240q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm0-240q-33 0-56.5-23.5T400-720q0-33 23.5-56.5T480-800q33 0 56.5 23.5T560-720q0 33-23.5 56.5T480-640Z',
  schedule:
    'm612-292 56-56-148-148v-184h-80v216l172 172ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Z',
  warning: 'm40-120 440-760 440 760H40Zm138-80h604L480-720 178-200Zm302-40q17 0 28.5-11.5T520-280q0-17-11.5-28.5T480-320q-17 0-28.5 11.5T440-280q0 17 11.5 28.5T480-240Zm-40-120h80v-200h-80v200Zm40-100Z',
  monitoring: 'M160-160v-240h120v240H160Zm260 0v-400h120v400H420Zm260 0v-560h120v560H680Z',
  sync: 'M160-160v-80h110l-16-14q-52-46-73-105t-21-119q0-111 66.5-197.5T400-790v84q-72 26-116 88.5T240-478q0 45 17 87.5t53 78.5l10 10v-98h80v240H160Zm400-10v-84q72-26 116-88.5T720-482q0-45-17-87.5T650-648l-10-10v98h-80v-240h240v80H690l16 14q49 49 71.5 106.5T800-482q0 111-66.5 197.5T560-170Z',
  done: 'm424-296 282-282-56-56-226 226-114-114-56 56 170 170Zm56 216q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  failed:
    'M480-280q17 0 28.5-11.5T520-320q0-17-11.5-28.5T480-360q-17 0-28.5 11.5T440-320q0 17 11.5 28.5T480-280Zm-40-160h80v-240h-80v240Zm40 360q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  choose:
    'M478-240q21 0 35.5-14.5T528-290q0-21-14.5-35.5T478-340q-21 0-35.5 14.5T428-290q0 21 14.5 35.5T478-240Zm-36-154h74q0-33 7.5-52t42.5-52q26-26 41-49.5t15-56.5q0-56-41-86t-97-30q-57 0-92.5 30T342-618l66 26q5-18 22.5-39t53.5-21q32 0 48 17.5t16 38.5q0 20-12 37.5T506-526q-44 39-54 59t-10 73Zm38 314q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  more: 'M480-120 300-300l58-58 122 122 122-122 58 58-180 180ZM358-598l-58-58 180-180 180 180-58 58-122-122-122 122Z',
  less: 'm356-160-56-56 180-180 180 180-56 56-124-124-124 124Zm124-404L300-744l56-56 124 124 124-124 56 56-180 180Z',
  close: 'm256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z',
  history:
    'M480-120q-138 0-240.5-91.5T122-440h82q14 104 92.5 172T480-200q117 0 198.5-81.5T760-480q0-117-81.5-198.5T480-760q-69 0-129 32t-101 88h110v80H120v-240h80v94q51-64 124.5-99T480-840q75 0 140.5 28.5t114 77q48.5 48.5 77 114T840-480q0 75-28.5 140.5t-77 114q-48.5 48.5-114 77T480-120Zm112-192L440-464v-216h80v184l128 128-56 56Z',
  person_add:
    'M720-400v-120H600v-80h120v-120h80v120h120v80H800v120h-80Zm-360-80q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm80-80h480v-32q0-11-5.5-20T580-306q-54-27-109-40.5T360-360q-56 0-111 13.5T140-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T440-640q0-33-23.5-56.5T360-720q-33 0-56.5 23.5T280-640q0 33 23.5 56.5T360-560Zm0-80Zm0 400Z',
  play_arrow:
    'M320-200v-560l440 280-440 280Zm80-280Zm0 134 210-134-210-134v268Z',
  pause:
    'M520-200v-560h240v560H520Zm-320 0v-560h240v560H200Zm400-80h80v-400h-80v400Zm-320 0h80v-400h-80v400Zm0-400v400-400Zm320 0v400-400Z',
  play_circle:
    'm380-300 280-180-280-180v360ZM480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  flag:
    'M200-120v-680h360l16 80h224v400H520l-16-80H280v280h-80Zm300-440Zm86 160h134v-240H510l-16-80H280v240h290l16 80Z',
  stop:
    'M320-640v320-320Zm-80 400v-480h480v480H240Zm80-80h320v-320H320v320Z',
  delete_forever:
    'm376-300 104-104 104 104 56-56-104-104 104-104-56-56-104 104-104-104-56 56 104 104-104 104 56 56Zm-96 180q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520Zm-400 0v520-520Z',
  person_remove:
    'M640-520v-80h240v80H640Zm-280 40q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm80-80h480v-32q0-11-5.5-20T580-306q-54-27-109-40.5T360-360q-56 0-111 13.5T140-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T440-640q0-33-23.5-56.5T360-720q-33 0-56.5 23.5T280-640q0 33 23.5 56.5T360-560Zm0-80Zm0 400Z',
  chat:
    'M240-400h320v-80H240v80Zm0-120h480v-80H240v80Zm0-120h480v-80H240v80ZM80-80v-720q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240L80-80Zm126-240h594v-480H160v525l46-45Zm-46 0v-480 480Z',
  help:
    'M478-240q21 0 35.5-14.5T528-290q0-21-14.5-35.5T478-340q-21 0-35.5 14.5T428-290q0 21 14.5 35.5T478-240Zm-36-154h74q0-33 7.5-52t42.5-52q26-26 41-49.5t15-56.5q0-56-41-86t-97-30q-57 0-92.5 30T342-618l66 26q5-18 22.5-39t53.5-21q32 0 48 17.5t16 38.5q0 20-12 37.5T506-526q-44 39-54 59t-10 73Zm38 314q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  fact_check:
    'M160-120q-33 0-56.5-23.5T80-200v-560q0-33 23.5-56.5T160-840h640q33 0 56.5 23.5T880-760v560q0 33-23.5 56.5T800-120H160Zm0-80h640v-560H160v560Zm40-80h200v-80H200v80Zm382-80 198-198-57-57-141 142-57-57-56 57 113 113Zm-382-80h200v-80H200v80Zm0-160h200v-80H200v80Zm-40 400v-560 560Z',
  lock:
    'M240-80q-33 0-56.5-23.5T160-160v-400q0-33 23.5-56.5T240-640h40v-80q0-83 58.5-141.5T480-920q83 0 141.5 58.5T680-720v80h40q33 0 56.5 23.5T800-560v400q0 33-23.5 56.5T720-80H240Zm0-80h480v-400H240v400Zm240-120q33 0 56.5-23.5T560-360q0-33-23.5-56.5T480-440q-33 0-56.5 23.5T400-360q0 33 23.5 56.5T480-280ZM360-640h240v-80q0-50-35-85t-85-35q-50 0-85 35t-35 85v80ZM240-160v-400 400Z',
  article:
    'M280-280h280v-80H280v80Zm0-160h400v-80H280v80Zm0-160h400v-80H280v80Zm-80 480q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h560q33 0 56.5 23.5T840-760v560q0 33-23.5 56.5T760-120H200Zm0-80h560v-560H200v560Zm0-560v560-560Z',
  terminal:
    'M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-400H160v400Zm140-40-56-56 103-104-104-104 57-56 160 160-160 160Zm180 0v-80h240v80H480Z',
  edit:
    'M200-200h57l391-391-57-57-391 391v57Zm-80 80v-170l528-527q12-11 26.5-17t30.5-6q16 0 31 6t26 18l55 56q12 11 17.5 26t5.5 30q0 16-5.5 30.5T817-647L290-120H120Zm640-584-56-56 56 56Zm-141 85-28-29 57 57-29-28Z',
  chevron_right:
    'M504-480 320-664l56-56 240 240-240 240-56-56 184-184Z',
  info:
    'M440-280h80v-240h-80v240Zm40-320q17 0 28.5-11.5T520-640q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640q0 17 11.5 28.5T480-600Zm0 520q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z',
  publish:
    'M440-160v-326L336-382l-56-58 200-200 200 200-56 58-104-104v326h-80ZM160-600v-120q0-33 23.5-56.5T240-800h480q33 0 56.5 23.5T800-720v120h-80v-120H240v120h-80Z',
  block:
    'M480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q54 0 104-17.5t92-50.5L228-676q-33 42-50.5 92T160-480q0 134 93 227t227 93Zm252-124q33-42 50.5-92T800-480q0-134-93-227t-227-93q-54 0-104 17.5T284-732l448 448Z',
  drive_file_move:
    'm488-400-65 65 56 56 161-161-161-161-56 56 65 65H320v80h168ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640v400q0 33-23.5 56.5T800-160H160Zm0-80h640v-400H447l-80-80H160v480Zm0 0v-480 480Z',
  vertical_align_top:
    'M160-760v-80h640v80H160Zm280 640v-408L336-424l-56-56 200-200 200 200-56 56-104-104v408h-80Z',
  vertical_align_bottom:
    'M160-120v-80h640v80H160Zm320-160L280-480l56-56 104 104v-408h80v408l104-104 56 56-200 200Z',
  inventory_2:
    'M200-80q-33 0-56.5-23.5T120-160v-451q-18-11-29-28.5T80-680v-120q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v120q0 23-11 40.5T840-611v451q0 33-23.5 56.5T760-80H200Zm0-520v440h560v-440H200Zm-40-80h640v-120H160v120Zm200 280h240v-80H360v80Zm120 20Z',
  move_down:
    'm280-120-56-56 63-66q-106-12-176.5-91.5T40-520q0-117 81.5-198.5T320-800h120v80H320q-83 0-141.5 58.5T120-520q0 72 46 127t117 69l-59-59 56-57 160 160-160 160Zm240-40v-280h360v280H520Zm0-360v-280h360v280H520Zm80-80h200v-120H600v120Z',
  arrow_back:
    'm313-440 224 224-57 56-320-320 320-320 57 56-224 224h487v80H313Z',
  search:
    'M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z',
  check:
    'M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z',
  resume: 'M200-240v-480h80v480h-80Zm160 0v-480l400 240-400 240Zm80-141 151-99-151-99v198Z',
  send: 'M120-160v-640l760 320-760 320Zm80-120 474-200-474-200v140l240 60-240 60v140Zm0 0v-400 400Z',
  open_in_new:
    'M200-120q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h280v80H200v560h560v-280h80v280q0 33-23.5 56.5T760-120H200Zm188-212-56-56 372-372H560v-80h280v280h-80v-144L388-332Z',
};

export function icon(name, className = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `gl-icon ${className}`.trim());
  if (!ICONS[name] && /^i-/.test(String(name))) {
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `#${name}`);
    svg.append(use);
    return svg;
  }
  svg.setAttribute('viewBox', '0 -960 960 960');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name] ?? ICONS.help);
  svg.append(path);
  return svg;
}

const visible = (button) => button.offsetParent !== null;

function findVerb(key, where) {
  const all = [...document.querySelectorAll('button.verb')].filter((button) => button.dataset.key === key);
  return all.find((button) => button.dataset.where === where && visible(button)) ?? all.find(visible) ?? all[0] ?? null;
}

export { mountCard, unmountCard, liveEl };

export function run(verb, target, origin = null) {
  return give(verb, target, origin, sendAction);
}

function act(current, verb, target, origin, originEl) {
  const key = typeof origin === 'string' ? origin : `${verb} ${targetKey(verb, target)}`;
  const where = originEl?.dataset?.where ?? 'row';
  const from = { key, where: originWords(where) };
  if (asksFirst(current, verb, target)) {
    confirm({ verb, target, origin: key, originEl, onGo: () => run(verb, target, from) });
    return;
  }
  run(verb, target, from);
}

const WHERE_WORDS = { flow: 'from All lanes at once', lane: 'from its lane row', section: 'from its block head', row: 'from its row', ticket: 'from its row', overlay: 'from its overlay' };
const originWords = (where) => WHERE_WORDS[where] ?? 'from its row';

function tell() {
  document.dispatchEvent(new CustomEvent('board:ticket-part', { detail: { part: 'session' } }));
  const input = document.getElementById('ticket-session-input');
  input?.scrollIntoView({ block: 'nearest' });
  input?.focus();
}

function explain(button, text) {
  const why = button.closest('.verbs, li')?.querySelector('.why');
  if (!why) return;
  why.textContent = text;
  why.title = text;
}

export function whyText(current, verb, target, label = null) {
  const can = availability(current, verb, target);
  const text = label ?? VERBS[verb]?.label ?? verbLabel(verb);
  return can.ok ? (TIPS[verb]?.what ?? text) : `${text} is not possible now: ${can.why}.`;
}

export function verbButton(current, verb, target, { label } = {}) {
  const entry = VERBS[verb];
  const can = availability(current, verb, target);
  const text = label ?? entry.label;
  const said = whyText(current, verb, target, text);
  const rest = can.ok ? '' : said;
  const button = el(
    'button',
    {
      type: 'button',
      class: entry.danger ? 'danger verb' : 'plain verb',
      'aria-disabled': can.ok ? null : 'true',
      title: said,
      dataset: { verb, key: `${verb} ${targetKey(verb, target)}` },
      onfocus: (event) => explain(event.currentTarget, said),
      onmouseenter: (event) => explain(event.currentTarget, said),
      onmouseleave: (event) => explain(event.currentTarget, rest),
      onblur: (event) => explain(event.currentTarget, rest),
      onclick: (event) => {
        event.stopPropagation();
        if (!can.ok) {
          explain(event.currentTarget, said);
          return;
        }
        if (entry.page) tell();
        else act(state ?? current, verb, target);
      },
    },
    text,
  );
  if (!can.ok) queueMicrotask(() => button.isConnected && explain(button, said));
  return button;
}

const targetFor = (current, verb, target) => (Object.hasOwn(WALKS, verb) ? { ...target, root: current?.board?.root } : target);

function tellTicket(id) {
  if (openTicket !== id) document.querySelector(`#panels [data-ticket-id="${id}"]`)?.click();
  let tries = 0;
  const focusField = () => {
    if (openTicket === id) document.dispatchEvent(new CustomEvent('board:ticket-part', { detail: { part: 'session' } }));
    const input = document.getElementById('ticket-session-input');
    if (input && !input.closest('[hidden]') && openTicket === id) {
      input.scrollIntoView({ block: 'nearest' });
      input.focus();
      return;
    }
    tries += 1;
    if (tries < 25) setTimeout(focusField, 100);
  };
  focusField();
}

const PULSE_MS = 1600;
const pulsePhase = () => `-${Date.now() % PULSE_MS}ms`;

export function showState(button, name, read) {
  button.classList.toggle('vb-pending', read?.state === 'pending');
  button.classList.toggle('vb-holds', read?.state === 'holds');
  button.setAttribute('aria-label', read ? `${name} (${read.words})` : name);
  if (read?.state === 'pending') button.style.setProperty('--pulse-phase', pulsePhase());
  else button.style.removeProperty('--pulse-phase');
  if (read) button.dataset.shows = read.state;
  else delete button.dataset.shows;
}

const WALK_GAP_MS = 2 * 60_000;

export function walkShows(current, verb, target) {
  const walk = WALKS[verb];
  if (!walk || !current) return null;
  const subject = target?.ticket ?? target?.section;
  const key = targetKey(verb, target);
  const runs = [...(current.actions?.running ?? []), ...(current.actions?.recent ?? [])].filter(
    (one) => one.verb === verb && (one.key === key || one.key === `${verb} ${key}` || (one.target?.ticket ?? one.target?.section) === subject),
  );
  const remote = runs.find((one) => one.walk?.remote)?.walk.remote ?? null;
  const tree = (current.worktrees ?? []).find((one) => one.marker?.walk === walk && one.marker?.subject === subject);
  if (tree) {
    if (remote) return { state: 'open', remote };
    const age = Date.now() - (Date.parse(tree.marker.at ?? '') || Date.now());
    return age > WALK_GAP_MS ? { state: 'open', remote: null, stale: true } : { state: 'connecting', remote: null };
  }
  const recent = runs.find((one) => one.ended && one.walk && one.exit === 0 && Date.now() - Date.parse(one.ended) < WALK_GAP_MS);
  if (runs.some((one) => !one.ended) || recent) return { state: 'running', remote };
  return null;
}

const SCOPES = { lane: 'this lane', flow: 'every lane', ticket: 'this ticket', section: 'this block', worktree: 'this worktree', folder: 'this folder', instance: 'this sandbox', none: 'this machine' };

function walkAria(verb, target, count, shows) {
  const base = walkLabel(verb, target.ticket ?? target.section, count) ?? TIPS[verb].name;
  if (shows?.state === 'connecting') return `${base}: its walk is open; its session link appears once it has connected`;
  if (shows?.state === 'open') return shows.remote ? `${base}: its walk is open; open its session` : `${base}: its walk is open; this board has no link to its session`;
  return base;
}

export function verbIcon(current, verb, target, where, { word = null, slot = true, look = null, label = null, count = 1 } = {}) {
  const tip = TIPS[verb];
  const judged = judgeVerb(verb, target);
  const can = { ok: judged.fits, why: judged.why };
  const key = `${verb} ${targetKey(verb, target)}`;
  const shows = Object.hasOwn(WALKS, verb) ? walkShows(current, verb, target) : null;
  const open = shows && shows.state !== 'running' ? shows : null;
  const shown = open ? (open.state === 'connecting' ? 'Walk open · connecting' : 'Walk open') : word;
  const off = open ? !open.remote : !can.ok;
  const name = label ?? (Object.hasOwn(WALKS, verb) ? walkAria(verb, target, count, open) : tip.name);
  const button = el(
    'button',
    {
      type: 'button',
      class: [`verb vbtn vb-${verb.replace(/^(?:section|ticket|lane)-/, '')}`, shown ? 'has-word' : null, open ? 'w-open' : null, look].filter(Boolean).join(' '),
      'aria-label': name,
      'aria-disabled': off ? 'true' : null,
      dataset: { verb, key, where },
      style: slot ? { 'grid-column': slotOf(verb) + 1, 'grid-row': 1 } : null,
      onclick: (event) => {
        event.stopPropagation();
        if (open) {
          if (open.remote) window.open(open.remote, '_blank', 'noopener');
          else openTip(event.currentTarget, 'click');
          return;
        }
        if (!can.ok) {
          openTip(event.currentTarget, 'click');
          return;
        }
        closeTip();
        if (VERBS[verb].page) tellTicket(target.ticket);
        else act(state ?? current, verb, targetFor(state ?? current, verb, target), key, event.currentTarget);
      },
    },
    icon(open ? 'open_in_new' : tip.icon, 'vb-glyph'),
    shown ? el('span', { class: 'vb-word' }, shown) : null,
  );
  button.verbTip = { verb, target, word: shown, open, judged };
  if (VERBS[verb].object === 'lane') showState(button, tip.name, laneShows(current, verb, target));
  if (judged.suffix && !open) button.setAttribute('aria-label', `${button.getAttribute('aria-label')} ${judged.suffix}`);
  return button;
}

const laneIdOf = (lane) => String(lane ?? '').slice(String(lane ?? '').lastIndexOf('/') + 1);

export function verbBar(current, scope, id, { where = 'row', words = scope === 'lane' } = {}) {
  const target = scope === 'section' ? { section: id } : scope === 'lane' ? { lane: id } : { ticket: id };
  const list = scope === 'section' ? SECTION_BAR : scope === 'lane' ? LANE_BAR : TICKET_BAR;
  const named = scope === 'lane' ? `Actions of ${laneIdOf(id)}` : scope === 'section' ? `Walks of ${id}` : `Actions of ${id}`;
  return el(
    'div',
    { class: `vbar vbar-${scope}`, role: 'group', 'aria-label': named, dataset: { where } },
    list.map((verb) => verbIcon(current, verb, target, where, { word: words ? TIPS[verb].name : null })),
  );
}

const sectionCount = (current, section, verb) => {
  const rows = (current?.plan ?? []).find((one) => one.id === section)?.tickets ?? [];
  if (verb === 'section-uat') return rows.filter((row) => row.status === 'uat').length;
  return rows.filter((row) => row.status === 'needs-input' && current?.tickets?.[row.id]?.needsInput).length;
};

const WALK_LOOK = { 'section-uat': 'btn w-wb st-uat', 'section-needs-input': 'btn w-wb st-needs-input', 'ticket-uat': 'btn w-wb st-uat', 'ticket-needs-input': 'btn w-wb st-needs-input' };

export function sectionWalks(current, section, { where = 'section', all = false, short = false } = {}) {
  const target = { section };
  const buttons = SECTION_BAR.map((verb) => {
    const count = sectionCount(current, section, verb);
    const shows = walkShows(current, verb, target);
    if (!all && !count && !shows) return null;
    return verbIcon(current, verb, target, where, { word: walkWord(verb, count, { short }), slot: false, look: WALK_LOOK[verb], count });
  }).filter(Boolean);
  return buttons.length ? el('div', { class: 'vbar vbar-section sverbs', role: 'group', 'aria-label': `Walks of ${section}`, dataset: { where } }, buttons) : null;
}

export function walkButton(current, verb, target, { where = 'row', look = null, count = 1 } = {}) {
  return verbIcon(current, verb, target, where, { word: walkWord(verb, count), slot: false, look: look ?? WALK_LOOK[verb], count });
}

const nextText = (words, warn = false, tip = '') => el('span', { class: warn ? 'tn-text tn-warn' : 'tn-text', ...(tip ? { title: tip } : {}) }, words);

export function nextStep(current, id, { where = 'ticket' } = {}) {
  const ticket = current?.tickets?.[id] ?? null;
  const section = sectionOfTicket(current, id);
  const status = section?.tickets?.find((row) => row.id === id)?.status ?? ticket?.status ?? null;
  const target = { ticket: id };
  for (const verb of ['ticket-uat', 'ticket-needs-input']) {
    const shows = walkShows(current, verb, target);
    if (shows && shows.state !== 'running') return walkButton(current, verb, target, { where });
  }
  if (status === 'uat') return walkButton(current, 'ticket-uat', target, { where });
  if (status === 'needs-input' && ticket?.needsInput) return walkButton(current, 'ticket-needs-input', target, { where });
  if (availability(current, 'ticket-resume', target).ok) return verbIcon(current, 'ticket-resume', target, where, { word: 'Resume', slot: false, look: 'btn' });
  const next = nextWords(current, id);
  if (next.kind === 'steer') {
    const lane = next.lane;
    return el(
      'button',
      {
        type: 'button',
        class: 'btn lk steer',
        title: next.tip,
        dataset: { jump: `lane:${lane}`, where },
        'aria-label': `Steer ${id} with ${lane} in the Lanes panel`,
        onclick: (event) => {
          event.stopPropagation();
          document.dispatchEvent(new CustomEvent('board:jump', { detail: { tab: 'plan', target: `lane:${lane}` } }));
        },
      },
      lane,
      icon('i-arrow', 'tn-arrow'),
    );
  }
  return nextText(next.word, next.warn, next.tip);
}

const flowKey = (verb) => `${verb} ${targetKey(verb, {})}`;

function flowButton(verb) {
  const info = TIPS[verb];
  const key = flowKey(verb);
  const lane = `lane-${verb.slice('flow-'.length)}`;
  const button = el(
    'button',
    {
      type: 'button',
      class: `plain verb vbtn flow-btn fb-${verb.replace(/^flow-/, '')}`,
      'aria-label': info.name,
      dataset: { verb, key, where: 'flow' },
      style: { 'grid-column': slotOf(lane) + 1, 'grid-row': 1 },
      onclick: (event) => {
        event.stopPropagation();
        if (button.getAttribute('aria-disabled') === 'true') {
          openTip(button, 'click');
          return;
        }
        closeTip();
        act(state, verb, {}, key, button);
      },
    },
    icon(info.icon, 'vb-glyph'),
    el('span', { class: 'fb-word' }, VERBS[lane]?.label ?? info.name),
    el('span', { class: 'fb-all' }, 'all'),
  );
  button.verbTip = { verb, target: {} };
  return button;
}

export function flowBar() {
  return el(
    'div',
    { class: 'flow-bar', role: 'group', 'aria-label': 'All lanes at once' },
    el('p', { class: 'fb-cap', 'aria-hidden': 'true' }, 'All lanes at once'),
    el('div', { class: 'vbar vbar-flow' }, FLOW_BAR.map(flowButton)),
  );
}

export function refreshFlowBar(group, current) {
  for (const button of group.querySelectorAll('button.flow-btn')) {
    const can = { ok: judgeVerb(button.dataset.verb, {}).fits };
    if (can.ok) button.removeAttribute('aria-disabled');
    else button.setAttribute('aria-disabled', 'true');
    const read = flowShows(current, button.dataset.verb);
    if (read?.state !== button.dataset.shows) showState(button, TIPS[button.dataset.verb].name, read);
  }
  refreshTip();
}

const tipEl = el('div', { class: 'verb-tip', role: 'tooltip', id: 'verb-tip', hidden: true });
document.body.append(tipEl);
let tip = null;
let tipTimer = null;

function fillTip(button) {
  const { verb, target, word, open } = button.verbTip;
  const info = TIPS[verb];
  const judged = judgeVerb(verb, target);
  const can = { ok: judged.fits, why: judged.why };
  const command = tipCommand(verb, target, state);
  const object = VERBS[verb].object;
  const shown = object === 'lane' ? laneShows(state, verb, target) : object === 'flow' ? flowShows(state, verb) : null;
  const now = open
    ? open.remote
      ? 'its walk is open; this button opens its session.'
      : open.stale
        ? 'its walk is open, but this board has no link to its session; it runs in its own window.'
        : 'its walk is open; its session link appears once it has connected.'
    : (shown?.words ?? walkNow(state, verb, target));
  const parts = [
    el(
      'div',
      { class: 'tip-head' },
      icon(info.icon, 'tip-icon'),
      el('span', { class: 'tip-name' }, word && !open ? word : info.name, el('span', { class: 'tip-scope' }, ` · ${SCOPES[object] ?? 'this machine'}`)),
    ),
    el('p', { class: 'tip-what' }, info.what),
    now ? el('p', { class: `tip-state tip-${shown?.state ?? 'holds'}` }, `Now: ${now}`) : null,
    judged.tip && !open ? el('p', { class: 'tip-state' }, judged.tip) : null,
    can.ok || open ? null : el('div', { class: 'tip-why' }, icon('block', 'tip-icon'), el('span', {}, judged.why && / · not now: /.test(judged.why) ? judged.why : el('span', {}, el('b', {}, 'Not now:'), ` ${can.why}.`))),
    command ? el('details', { class: 'tip-command' }, el('summary', {}, 'Command'), el('code', {}, command)) : null,
  ];
  const was = tipEl.querySelector('details.tip-command');
  const opened = Boolean(was?.open);
  const focused = Boolean(was?.contains(document.activeElement));
  tipEl.replaceChildren(...parts.filter(Boolean));
  const next = tipEl.querySelector('details.tip-command');
  if (next && opened) next.open = true;
  if (next && focused) next.querySelector('summary')?.focus({ preventScroll: true });
}

function placeTip() {
  if (!tip) return;
  const rect = tip.button.getBoundingClientRect();
  const wide = window.innerWidth;
  const narrow = wide <= 480;
  const width = narrow ? wide - 32 : Math.min(320, wide - 16);
  tipEl.style.width = `${width}px`;
  const height = tipEl.offsetHeight;
  const left = narrow ? 16 : Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, wide - width - 8));
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 8 && rect.top - height - 6 >= 8) top = rect.top - height - 6;
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${Math.max(8, top)}px`;
}

function openTip(button, by) {
  clearTimeout(tipTimer);
  if (!button?.verbTip) return;
  if (tip && tip.button !== button) tip.button.removeAttribute('aria-describedby');
  const kept = tip?.button === button && tip.by === 'focus' && document.activeElement === button;
  tip = { button, key: button.dataset.key, where: button.dataset.where, by: kept ? 'focus' : by };
  fillTip(button);
  button.setAttribute('aria-describedby', 'verb-tip');
  tipEl.hidden = false;
  placeTip();
}

export function closeTip() {
  clearTimeout(tipTimer);
  tip?.button.removeAttribute('aria-describedby');
  tip = null;
  tipEl.hidden = true;
}

const pointer = { x: -1, y: -1 };

function pointerOn(button) {
  const rect = button?.getBoundingClientRect();
  return Boolean(rect) && pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
}

const inTip = (node) => node instanceof Node && tipEl.contains(node);
const TIP_GRACE_MS = 250;

function closeTipSoon() {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    if (!tip || tip.by === 'focus' || pointerOn(tipEl) || pointerOn(tip.button) || inTip(document.activeElement)) return;
    closeTip();
  }, TIP_GRACE_MS);
}

function refreshTip() {
  if (!tip) return;
  const again = tip.button.isConnected ? tip.button : findVerb(tip.key, tip.where);
  if (!again || (tip.by !== 'focus' && !pointerOn(again) && !pointerOn(tipEl) && !inTip(document.activeElement) && !again.matches(':focus'))) {
    closeTip();
    return;
  }
  tip.button = again;
  fillTip(again);
  again.setAttribute('aria-describedby', 'verb-tip');
  placeTip();
}

const tipButton = (event) => (event.target instanceof Element ? event.target.closest('button.vbtn') : null);
const sameTip = (button) => tip && tip.key === button.dataset.key && tip.where === button.dataset.where;

document.addEventListener('pointermove', (event) => {
  pointer.x = event.clientX;
  pointer.y = event.clientY;
});
document.addEventListener('pointerover', (event) => {
  const button = tipButton(event);
  if (!button || button.contains(event.relatedTarget) || event.pointerType === 'touch') return;
  clearTimeout(tipTimer);
  const { key, where } = button.dataset;
  tipTimer = setTimeout(() => {
    const current = button.isConnected ? button : findVerb(key, where);
    if (current?.isConnected && (current === button || pointerOn(current))) openTip(current, 'pointer');
  }, 300);
});
document.addEventListener('pointerout', (event) => {
  const button = tipButton(event);
  if (!button || button.contains(event.relatedTarget)) return;
  clearTimeout(tipTimer);
  if (!sameTip(button) || tip.by === 'focus') return;
  if (inTip(event.relatedTarget)) return;
  closeTipSoon();
});
tipEl.addEventListener('toggle', () => placeTip(), true);
tipEl.addEventListener('pointerover', () => {
  if (tip) clearTimeout(tipTimer);
});
tipEl.addEventListener('pointerleave', (event) => {
  if (!tip || tip.by === 'focus' || tip.button.contains(event.relatedTarget) || inTip(document.activeElement)) return;
  closeTipSoon();
});
let quietButton = null;
document.addEventListener('focusin', (event) => {
  const button = tipButton(event);
  if (button && button === quietButton) {
    quietButton = null;
    return;
  }
  quietButton = null;
  if (button?.matches(':focus-visible')) openTip(button, 'focus');
  else if (!button && tip && !inTip(event.target) && event.target !== tip.button) closeTip();
});
document.addEventListener('focusout', (event) => {
  const button = tipButton(event);
  if (!button) return;
  clearTimeout(tipTimer);
  if (inTip(event.relatedTarget)) return;
  queueMicrotask(() => {
    if (tip?.button === button && button.isConnected && document.activeElement !== button && !inTip(document.activeElement)) closeTip();
  });
});
tipEl.addEventListener('focusout', (event) => {
  if (!tip || inTip(event.relatedTarget) || event.relatedTarget === tip.button) return;
  queueMicrotask(() => {
    if (tip && (!document.hasFocus() || (!inTip(document.activeElement) && document.activeElement !== tip.button))) closeTip();
  });
});
document.addEventListener(
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || !tip) return;
    if (!document.activeElement?.closest('#action')) event.preventDefault();
    const back = inTip(document.activeElement) && tip.button.isConnected ? tip.button : null;
    closeTip();
    if (back) {
      quietButton = back;
      back.focus({ preventScroll: true });
    }
  },
  true,
);
window.addEventListener('resize', placeTip);
document.addEventListener('scroll', placeTip, true);

document.addEventListener('focusin', (event) => {
  const key = event.target instanceof Element ? event.target.closest('button.verb')?.dataset.key : null;
  focusedVerb = key ?? null;
  focusedWhere = key ? event.target.closest('button.verb').dataset.where : null;
});
document.addEventListener('focusout', (event) => {
  const left = event.target;
  queueMicrotask(() => {
    if (left instanceof Element && left.isConnected) focusedVerb = null;
  });
});
document.addEventListener('pointerdown', (event) => {
  if (!(event.target instanceof Element && event.target.closest('button.verb'))) focusedVerb = null;
});
document.addEventListener('board:rendered', () => {
  refreshTip();
  if (!focusedVerb || (document.activeElement && document.activeElement !== document.body)) return;
  findVerb(focusedVerb, focusedWhere)?.focus({ preventScroll: true });
});

document.addEventListener('board:ticket', (event) => {
  openTicket = event.detail?.id ?? null;
});
document.addEventListener('board:state', (event) => {
  state = event.detail.state;
});
