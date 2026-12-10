// managed by the flow -- an update replaces this file
import { STATUS_ORDER } from './words.mjs';
import { countOf, sectionStatuses, statusOf } from './plan-view.mjs';

export const BLOCK_SORTS = [
  { key: 'standard', name: 'Plan order' },
  { key: 'name', name: 'Name', words: 'by name, A to Z' },
  { key: 'progress', name: 'Progress', words: 'by progress, least done first' },
];

export const blockSortFrom = (key) => (BLOCK_SORTS.some((one) => one.key === key) ? key : 'standard');

const PRIO_RANK = { P0: 4, P1: 3, P2: 2, P3: 1 };
const SIZE_RANK = { XS: 1, S: 2, M: 3, L: 4, XL: 5 };
const ticketNumber = (id) => Number(/(\d+)$/.exec(String(id))?.[1] ?? 0);
export const timeOf = (iso) => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? -Infinity : at;
};
const rankIn = (list, value) => (list.includes(value) ? list.indexOf(value) : list.length);
const byNumber = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
const collator = () => new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const SORT_VALUES = {
  id: () => (a, b) => ticketNumber(a.id) - ticketNumber(b.id),
  title: () => {
    const words = collator();
    return (a, b) => words.compare(a.ticket?.title ?? '', b.ticket?.title ?? '');
  },
  prio: () => (a, b) => (PRIO_RANK[a.ticket?.prio] ?? 0) - (PRIO_RANK[b.ticket?.prio] ?? 0),
  effort: () => (a, b) => (SIZE_RANK[a.ticket?.effort] ?? 6) - (SIZE_RANK[b.ticket?.effort] ?? 6),
  version: () => {
    const words = collator();
    return (a, b) => {
      const [x, y] = [a.ticket?.targetVersion, b.ticket?.targetVersion];
      if (!x || !y) return Boolean(y) - Boolean(x);
      return words.compare(x, y);
    };
  },
  status: (state) => (a, b) => rankIn(STATUS_ORDER, statusOf(state, a)) - rankIn(STATUS_ORDER, statusOf(state, b)),
  created: () => (a, b) => byNumber(timeOf(a.ticket?.created), timeOf(b.ticket?.created)),
  statusdate: () => (a, b) => byNumber(timeOf(a.ticket?.statusdate), timeOf(b.ticket?.statusdate)),
  touched: () => (a, b) => byNumber(timeOf(a.ticket?.touched), timeOf(b.ticket?.touched)),
};

export function sortRows(state, rows, sort) {
  const compare = SORT_VALUES[sort?.key]?.(state);
  if (!compare) return rows;
  const sign = sort.dir === 'descending' ? -1 : 1;
  return rows
    .map((row, at) => ({ row, at, id: row.id, status: row.status, ticket: state.tickets?.[row.id] }))
    .sort((a, b) => sign * compare(a, b) || a.at - b.at)
    .map((one) => one.row);
}

export function doneShare(state, section) {
  const statuses = sectionStatuses(state, { ...section, tickets: (section?.tickets ?? []).filter((row) => !row.was) });
  if (!statuses.length) return 0;
  const counts = countOf(statuses);
  const counted = statuses.length - (counts.dropped ?? 0);
  return counted ? (counts.done ?? 0) / counted : 1;
}

const BLOCK_VALUES = {
  name: () => {
    const words = collator();
    return (a, b) => words.compare(String(a.id ?? ''), String(b.id ?? ''));
  },
  progress: (state) => (a, b) => byNumber(doneShare(state, a), doneShare(state, b)),
};

export function orderBlocks(state, view, key) {
  const compare = BLOCK_VALUES[key]?.(state);
  if (!compare) return view;
  const blocks = view.filter((one) => !one.was && !one.adding);
  const adding = view.filter((one) => one.adding);
  return [
    ...blocks
      .map((section, at) => ({ section, at }))
      .sort((a, b) => compare(a.section, b.section) || a.at - b.at)
      .map((one) => one.section),
    ...adding,
  ];
}
