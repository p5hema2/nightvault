// managed by the flow -- an update replaces this file
export const SPLIT_KEY = 'board-pool-width';
export const LANE_KEY = 'board-lane-width';
export const PANEL_DEFAULT = 340;
export const PANEL_MIN = 280;
export const PLAN_MIN = 420;
export const HANDLE = 12;
export const STEP = 24;

export function panelMax(layoutWidth, besides = 0) {
  const room = Math.floor(layoutWidth) - PLAN_MIN - HANDLE - besides;
  return Math.max(PANEL_MIN, Number.isFinite(room) ? room : PANEL_MIN);
}

export function clampPanel(width, layoutWidth, besides = 0) {
  const value = Number.isFinite(width) ? Math.round(width) : PANEL_DEFAULT;
  return Math.min(panelMax(layoutWidth, besides), Math.max(PANEL_MIN, value));
}

export function parseStored(raw) {
  if (typeof raw !== 'string' || !/^\d{1,5}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= PANEL_MIN ? value : null;
}

export function widthAt(pointerX, layoutRight, layoutWidth, besides = 0) {
  return clampPanel(layoutRight - pointerX - HANDLE / 2 - besides, layoutWidth, besides);
}

export function widthAfterKey(key, current, layoutWidth, { large = false, besides = 0 } = {}) {
  const step = large ? STEP * 4 : STEP;
  if (key === 'ArrowLeft') return clampPanel(current + step, layoutWidth, besides);
  if (key === 'ArrowRight') return clampPanel(current - step, layoutWidth, besides);
  return null;
}

export const besidePools = (lanes) => lanes + HANDLE;

export function fitColumns({ pools, lanes }, layoutWidth) {
  const lane = clampPanel(lanes, layoutWidth, PANEL_MIN + HANDLE);
  return { pools: clampPanel(pools, layoutWidth, besidePools(lane)), lanes: lane };
}

function share(lanes, pair) {
  const value = Number.isFinite(lanes) ? Math.round(lanes) : PANEL_DEFAULT;
  const lane = Math.min(Math.max(PANEL_MIN, pair - PANEL_MIN), Math.max(PANEL_MIN, value));
  return { pools: pair - lane, lanes: lane };
}

export function lanesAt(pointerX, layoutRight, { pools, lanes }) {
  return share(layoutRight - pointerX - HANDLE / 2, pools + lanes);
}

export function lanesAfterKey(key, { pools, lanes }, { large = false } = {}) {
  const step = large ? STEP * 4 : STEP;
  if (key === 'ArrowLeft') return share(lanes + step, pools + lanes);
  if (key === 'ArrowRight') return share(lanes - step, pools + lanes);
  return null;
}

export function thirds(layoutWidth) {
  const room = Math.floor(layoutWidth) - 2 * HANDLE;
  const third = Number.isFinite(room) ? Math.floor(room / 3) : PANEL_DEFAULT;
  return fitColumns({ pools: third, lanes: third }, layoutWidth);
}

export function columnsFor({ pools = null, lanes = null } = {}, layoutWidth) {
  const base = thirds(layoutWidth);
  return fitColumns({ pools: pools ?? base.pools, lanes: lanes ?? base.lanes }, layoutWidth);
}

export const NARROW_KEY = 'board-narrow-column';
export const NARROW_COLUMNS = [
  { key: 'plan', name: 'Plan' },
  { key: 'pools', name: 'Pools' },
  { key: 'lanes', name: 'Lanes' },
];
export const NARROW_FOLD = 1099;

export function narrowColumn(raw) {
  return NARROW_COLUMNS.some(({ key }) => key === raw) ? raw : 'plan';
}

export function columnOfClasses(classes) {
  if (classes.includes('pool-col')) return 'pools';
  if (classes.includes('lane-col')) return 'lanes';
  if (classes.includes('plan-col')) return 'plan';
  return null;
}
