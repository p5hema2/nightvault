// managed by the flow -- an update replaces this file
import { el, remember, stored } from './shared.js';

const SEEN_KEY = 'board-tour';
const NARROW_PX = 600;
const GAP = 12;
const PAD = 6;
const TALL = 0.6;

const parentOf = (id) => document.getElementById(id)?.closest('section, .ah')?.parentElement?.closest('section') ?? null;
const headOf = (id) => document.getElementById(id)?.closest('header.ah') ?? null;
const firstBlock = () => document.querySelector('#panel-plan .plan-section[data-section-id]');

const STEPS = [
  {
    title: 'Welcome',
    question: 'What is this board for?',
    text: 'The board shows the plan and steers the lanes that work it. This tour takes about a minute; skip it at any time.',
  },
  {
    title: 'Overview',
    question: 'Where does the work stand?',
    text: 'The header shows how far the plan is, what the lanes on this machine are doing and how much of the account’s usage is spent. An icon means the same wherever it appears.',
    targets: [() => document.getElementById('overview'), () => headOf('overview-h')],
  },
  {
    title: 'Commands',
    question: 'What runs, what waits, and what needs you?',
    text: 'Every command you give shows where you gave it and in this one list, from accepted to done. Open it to see what runs, what waits and what needs you.',
    targets: [() => document.getElementById('cmd-chip')],
  },
  {
    title: 'Plan',
    question: 'What is planned, and how far is it?',
    text: 'Every ticket stands in a block. The bar counts the tickets by status, from not started to done.',
    tab: 'plan',
    targets: [() => headOf('plan-q')],
  },
  {
    title: 'Blocks',
    question: 'Which tickets make one feature?',
    text: 'A block is one feature with its tickets in working order, finished ones first. Open a block to see its tickets, open a ticket to read and edit it.',
    tab: 'plan',
    targets: [firstBlock, () => firstBlock()?.querySelector('.sectionhead')],
  },
  {
    title: 'Pools',
    question: 'What do the lanes take next?',
    text: 'A lane takes its tickets from its ordered list of pools. Only what stands in a pool is worked. The handles between the columns set their widths.',
    tab: 'plan',
    targets: [() => parentOf('pools-h'), () => headOf('pools-h')],
  },
  {
    title: 'Lanes',
    question: 'What is each lane doing?',
    text: 'A lane works one ticket at a time, in a Claude session of its own, in its own worktree and sandbox. Start, pause, stop or finish a lane here. The handle between the pools and the lanes sets their widths.',
    tab: 'plan',
    targets: [() => parentOf('lanes-h'), () => headOf('lanes-h')],
  },
  {
    title: 'Live',
    question: 'Does anything here need a person?',
    text: 'Sessions waiting at a dialog, the merge queue to the base branch, warnings, worktrees and sandboxes are listed here.',
    tab: 'live',
    targets: [() => headOf('live-h')],
  },
  {
    title: 'Needs input',
    question: 'Which ticket waits for an answer?',
    text: 'A session stopped on a question only a person can answer. Answer it in a walk and the ticket goes back to work.',
    tab: 'needs-input',
    targets: [() => document.getElementById('w-ni-h')?.closest('section'), () => headOf('w-ni-h')],
  },
  {
    title: 'UAT',
    question: 'Which landed tickets wait for sign-off?',
    text: 'Tickets landed on the base branch wait for their acceptance test. A walk signs each one off or reopens it.',
    tab: 'uat',
    targets: [() => document.getElementById('w-uat-h')?.closest('section'), () => headOf('w-uat-h')],
  },
  {
    title: 'Done',
    question: 'Where do I find this again?',
    text: 'The help button in the header opens this tour again, from any tab.',
    targets: [() => document.getElementById('tour')],
  },
];

const button = document.getElementById('tour');
let open = null;

const shown = (node) => node instanceof Element && node.isConnected && node.getClientRects().length > 0;

function targetOf(step) {
  const found = (step.targets ?? []).map((find) => find()).filter(shown);
  if (!found.length) return null;
  return found.find((node) => node.getBoundingClientRect().height <= innerHeight * TALL) ?? found.at(-1);
}

function selectTab(id) {
  if (!id || location.hash === `#${id}`) return;
  document.getElementById(`tab-${id}`)?.click();
}

function dots(at) {
  return el(
    'span',
    { class: 'tour-dots', 'aria-hidden': 'true' },
    STEPS.map((_, index) => el('i', { class: index === at ? 'cur' : index < at ? 'seen' : null })),
  );
}

function card(at) {
  const step = STEPS[at];
  const last = at === STEPS.length - 1;
  return [
    el(
      'div',
      { class: 'tour-top' },
      el('span', { class: 'tour-count' }, `${at + 1} of ${STEPS.length}`),
      dots(at),
    ),
    el('h2', { class: 'tour-title', id: 'tour-title' }, step.title),
    el('p', { class: 'tour-q' }, step.question),
    el('p', { class: 'tour-text', id: 'tour-text' }, step.text),
    el(
      'div',
      { class: 'tour-acts' },
      el('button', { type: 'button', class: 'btn lk tour-skip', onclick: () => close() }, 'Skip tour'),
      el('button', { type: 'button', class: 'btn tour-back', disabled: at === 0, onclick: () => go(at - 1) }, 'Back'),
      el('button', { type: 'button', class: 'btn primary tour-next', onclick: () => (last ? close() : go(at + 1)) }, at === 0 ? 'Start' : last ? 'Done' : 'Next'),
    ),
  ];
}

function place() {
  if (!open) return;
  const { spot, box, scrim } = open;
  const target = open.target?.isConnected ? open.target : (open.target = targetOf(STEPS[open.at]));
  const narrow = innerWidth <= NARROW_PX;
  box.classList.toggle('docked', narrow);
  if (!target || !shown(target)) {
    spot.hidden = true;
    scrim.classList.add('dim');
    box.classList.toggle('centre', !narrow);
    box.style.removeProperty('left');
    box.style.removeProperty('top');
    return;
  }
  scrim.classList.remove('dim');
  box.classList.remove('centre');
  const rect = target.getBoundingClientRect();
  const top = Math.min(Math.max(rect.top - PAD, -PAD), innerHeight + PAD);
  const bottom = Math.max(Math.min(rect.bottom + PAD, innerHeight + PAD), top);
  spot.hidden = false;
  spot.style.left = `${rect.left - PAD}px`;
  spot.style.top = `${top}px`;
  spot.style.width = `${rect.width + PAD * 2}px`;
  spot.style.height = `${Math.max(bottom - top, 0)}px`;
  if (narrow) {
    box.style.removeProperty('left');
    box.style.removeProperty('top');
    return;
  }
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  let y;
  if (bottom + GAP + height <= innerHeight - GAP) y = bottom + GAP;
  else if (top - GAP - height >= GAP) y = top - GAP - height;
  else y = innerHeight - GAP - height;
  let x = rect.left - PAD;
  if (y === innerHeight - GAP - height && rect.right + PAD + GAP + width <= innerWidth - GAP) {
    x = rect.right + PAD + GAP;
    y = Math.min(Math.max(top, GAP), innerHeight - GAP - height);
  }
  x = Math.min(Math.max(x, GAP), innerWidth - GAP - width);
  box.style.left = `${x}px`;
  box.style.top = `${Math.max(Math.min(y, innerHeight - GAP - height), GAP)}px`;
}

function loop() {
  if (!open) return;
  place();
  open.frame = requestAnimationFrame(loop);
}

function go(at) {
  if (!open || at < 0 || at >= STEPS.length) return;
  const step = STEPS[at];
  open.at = at;
  selectTab(step.tab);
  open.box.replaceChildren(...card(at));
  open.live.textContent = `${at + 1} of ${STEPS.length}: ${step.title}. ${step.question}`;
  open.target = targetOf(step);
  if (open.target) {
    const narrow = innerWidth <= NARROW_PX;
    const tall = open.target.getBoundingClientRect().height > innerHeight * TALL;
    open.target.scrollIntoView({ block: narrow || tall ? 'start' : 'center', behavior: 'auto' });
  }
  place();
  open.box.querySelector('.tour-next')?.focus({ preventScroll: true });
}

function trap(event) {
  if (!open) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
    return;
  }
  const onButton = event.target instanceof HTMLButtonElement;
  if (event.key === 'ArrowRight' || (event.key === 'Enter' && !onButton && !event.shiftKey)) {
    event.preventDefault();
    if (open.at === STEPS.length - 1) close();
    else go(open.at + 1);
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    go(open.at - 1);
    return;
  }
  if (event.key !== 'Tab') return;
  const stops = [...open.box.querySelectorAll('button:not(:disabled)')];
  if (!stops.length) return;
  const first = stops[0];
  const last = stops.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function keepFocus(event) {
  if (open && !open.box.contains(event.target)) open.box.querySelector('.tour-next')?.focus({ preventScroll: true });
}

export function start() {
  if (open) return;
  const scrim = el('div', { class: 'tour-scrim', 'aria-hidden': 'true' });
  const spot = el('div', { class: 'tour-spot', 'aria-hidden': 'true', hidden: true });
  const box = el('section', {
    class: 'tour-card',
    role: 'dialog',
    'aria-modal': 'false',
    'aria-labelledby': 'tour-title',
    'aria-describedby': 'tour-text',
    tabindex: '-1',
  });
  const live = el('p', { class: 'tour-live', 'aria-live': 'polite' });
  const root = el('div', { class: 'tour', id: 'tour-root' }, scrim, spot, live, box);
  document.body.append(root);
  open = { root, scrim, spot, live, box, at: 0, target: null, frame: 0 };
  document.addEventListener('keydown', trap, true);
  document.addEventListener('focusin', keepFocus);
  go(0);
  loop();
}

export function close() {
  if (!open) return;
  cancelAnimationFrame(open.frame);
  document.removeEventListener('keydown', trap, true);
  document.removeEventListener('focusin', keepFocus);
  open.root.remove();
  open = null;
  remember(SEEN_KEY, 'seen');
  button?.focus({ preventScroll: true });
}

button?.addEventListener('click', start);

if (stored(SEEN_KEY) !== 'seen' && !new URLSearchParams(location.search).has('ticket')) {
  const first = (event) => {
    if (!event.detail?.state) return;
    document.removeEventListener('board:rendered', first);
    if (stored(SEEN_KEY) === 'seen' || !document.getElementById('ticket-overlay')?.hidden) return;
    requestAnimationFrame(() => start());
  };
  document.addEventListener('board:rendered', first);
}
