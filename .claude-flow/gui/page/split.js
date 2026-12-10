// managed by the flow -- an update replaces this file
import { remember, stored as storedValue } from './shared.js';
import { LANE_KEY, NARROW_COLUMNS, NARROW_FOLD, NARROW_KEY, PANEL_MIN, SPLIT_KEY, besidePools, columnsFor, columnOfClasses, lanesAfterKey, lanesAt, narrowColumn, panelMax, parseStored, widthAfterKey, widthAt } from './split.mjs';

function readStored() {
  try {
    return parseStored(localStorage.getItem(SPLIT_KEY));
  } catch {
    return null;
  }
}

function readLanes() {
  try {
    return parseStored(localStorage.getItem(LANE_KEY));
  } catch {
    return null;
  }
}

function store({ pools, lanes }) {
  try {
    localStorage.setItem(SPLIT_KEY, String(pools));
    localStorage.setItem(LANE_KEY, String(lanes));
  } catch {
  }
}

function forget() {
  try {
    localStorage.removeItem(SPLIT_KEY);
    localStorage.removeItem(LANE_KEY);
  } catch {
  }
}

let stored = { pools: readStored(), lanes: readLanes() };
let drag = null;
let focusBack = null;
let observed = null;

function separator(className, title) {
  const node = document.createElement('div');
  node.className = className;
  node.tabIndex = 0;
  node.setAttribute('role', 'separator');
  node.setAttribute('aria-orientation', 'vertical');
  node.title = title;
  return node;
}

const handle = separator('plan-split', 'Drag, or focus and press arrow left or right, to resize the plan against the pools');
handle.setAttribute('aria-label', 'Resize the plan against the pools');
const laneSplit = separator('plan-split lane-split', 'Drag, or focus and press arrow left or right, to resize the pools against the lanes');
laneSplit.setAttribute('aria-label', 'Resize the pools against the lanes');
const handles = { pools: handle, lanes: laneSplit };

const layoutOf = () => handle.closest('.plan-layout');
const widthOfRow = () => layoutOf()?.clientWidth || document.getElementById('panels')?.clientWidth || 0;
const shown = () => {
  const width = widthOfRow();
  return width ? columnsFor(stored, width) : null;
};

function paint() {
  const now = shown();
  if (!now) return null;
  document.documentElement.style.setProperty('--pool-w', `${now.pools}px`);
  document.documentElement.style.setProperty('--lane-w', `${now.lanes}px`);
  return now;
}

function apply(next) {
  stored = next;
  describe();
}

function reset() {
  stored = { pools: null, lanes: null };
  forget();
  describe();
}

function describe() {
  const layout = layoutOf();
  const now = paint();
  if (!now) return;
  const poolsMax = layout ? panelMax(layout.clientWidth, besidePools(now.lanes)) : Math.max(now.pools, PANEL_MIN);
  handle.setAttribute('aria-valuemin', String(PANEL_MIN));
  handle.setAttribute('aria-valuemax', String(poolsMax));
  handle.setAttribute('aria-valuenow', String(now.pools));
  handle.setAttribute('aria-valuetext', `Pools column ${now.pools} pixels wide`);
  laneSplit.setAttribute('aria-valuemin', String(PANEL_MIN));
  laneSplit.setAttribute('aria-valuemax', String(Math.max(PANEL_MIN, now.pools + now.lanes - PANEL_MIN)));
  laneSplit.setAttribute('aria-valuenow', String(now.lanes));
  laneSplit.setAttribute('aria-valuetext', `Lanes column ${now.lanes} pixels wide`);
}

function end(event) {
  if (!drag || (event && event.pointerId !== drag.pointer)) return;
  const moved = drag.moved;
  drag = null;
  document.documentElement.classList.remove('plan-resizing');
  window.removeEventListener('pointermove', move);
  window.removeEventListener('pointerup', end);
  window.removeEventListener('pointercancel', end);
  if (moved) store(shown() ?? stored);
}

function move(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const layout = layoutOf();
  if (!layout?.isConnected || !(event.buttons & 1)) return end();
  const box = layout.getBoundingClientRect();
  const now = columnsFor(stored, box.width);
  const next = drag.which === 'lanes' ? lanesAt(event.clientX - drag.offset, box.right, now) : { ...now, pools: widthAt(event.clientX - drag.offset, box.right, box.width, besidePools(now.lanes)) };
  if (next.pools !== now.pools || next.lanes !== now.lanes) drag.moved = true;
  apply(next);
}

for (const [which, node] of Object.entries(handles)) {
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !layoutOf()) return;
    event.preventDefault();
    node.focus({ preventScroll: true });
    const box = node.getBoundingClientRect();
    drag = { which, moved: false, pointer: event.pointerId, offset: event.clientX - (box.left + box.width / 2) };
    document.documentElement.classList.add('plan-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  node.addEventListener('keydown', (event) => {
    const layout = layoutOf();
    if (!layout) return;
    const now = columnsFor(stored, layout.clientWidth);
    const next =
      which === 'lanes'
        ? lanesAfterKey(event.key, now, { large: event.shiftKey })
        : (() => {
            const pools = widthAfterKey(event.key, now.pools, layout.clientWidth, { large: event.shiftKey, besides: besidePools(now.lanes) });
            return pools === null ? null : { ...now, pools };
          })();
    if (next === null) return;
    event.preventDefault();
    apply(next);
    store(next);
  });
  node.addEventListener('dblclick', (event) => {
    if (!layoutOf()) return;
    event.preventDefault();
    reset();
  });
}

describe();
window.addEventListener('resize', describe);
document.addEventListener('board:tab', describe);

document.addEventListener('board:rendered', (event) => {
  if (event.detail?.tab !== 'plan') return;
  describe();
  if ('ResizeObserver' in window && layoutOf() && observed !== layoutOf()) {
    observed = layoutOf();
    new ResizeObserver(describe).observe(observed);
  }
  if (focusBack) focusBack.focus({ preventScroll: true });
  focusBack = null;
});


export function splitHandle() {
  if (document.activeElement === handle) focusBack = handle;
  return handle;
}

export function laneHandle() {
  if (document.activeElement === laneSplit) focusBack = laneSplit;
  return laneSplit;
}

let column = narrowColumn(storedValue(NARROW_KEY));
const switchButtons = NARROW_COLUMNS.map(({ key, name }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.column = key;
  button.textContent = name;
  button.addEventListener('click', () => showColumn(key, { keep: true }));
  return button;
});
const switchNode = document.createElement('div');
switchNode.className = 'col-switch switch';
switchNode.setAttribute('role', 'group');
switchNode.setAttribute('aria-label', 'Column shown');
switchNode.append(...switchButtons);

function paintColumn() {
  for (const button of switchButtons) button.setAttribute('aria-pressed', String(button.dataset.column === column));
  const layout = layoutOf();
  if (layout) layout.dataset.col = column;
}

export function showColumn(key, { keep = false } = {}) {
  if (!window.matchMedia(`(max-width: ${NARROW_FOLD}px)`).matches) return;
  column = narrowColumn(key);
  if (keep) remember(NARROW_KEY, column);
  paintColumn();
}

document.addEventListener('board:reveal', (event) => {
  const node = event.detail?.node;
  const at = node instanceof Element ? node.closest('.pool-col, .lane-col, .plan-col') : null;
  if (at) showColumn(columnOfClasses([...at.classList]) ?? column, { keep: true });
});

document.addEventListener('board:rendered', paintColumn);

export function columnSwitch() {
  paintColumn();
  return switchNode;
}
