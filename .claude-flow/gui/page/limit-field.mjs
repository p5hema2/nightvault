// managed by the flow -- an update replaces this file

export const LIMIT_MAX = 999;
export const WARNING_MAX = 9999;
export const LIMIT_WORDS = {
  typed: 'Typed, not saved: Enter or Save sends it.',
  bad: 'A whole number from 0 to 999.',
  badWarning: 'A whole number from 1 to 9999, or empty.',
};

export const WARNING_FIELDS = Object.freeze({ memoryGb: 'GB', cpuPercent: '% CPU' });
export const isWarning = (which) => Object.hasOwn(WARNING_FIELDS, which);

const WHOLE = /^\d+$/;
export const validLimit = (text, which = 'machine') => {
  const value = String(text);
  if (!isWarning(which)) return WHOLE.test(value) && Number(value) <= LIMIT_MAX;
  return value === '' || (WHOLE.test(value) && Number(value) >= 1 && Number(value) <= WARNING_MAX);
};
export const valueOfText = (text) => (String(text) === '' ? null : Number(text));

const LIVE = new Set(['accepted', 'waits', 'running', 'noreply']);

export const limitWord = (value, which = 'machine') =>
  !isWarning(which) ? `Lane limit ${value}` : value === null || value === undefined ? `Load warning in ${WARNING_FIELDS[which]} emptied` : `Load warning ${value} ${WARNING_FIELDS[which]}`;
export const limitKind = (which) => (isWarning(which) ? 'Load warning' : 'Lane limit');
export const limitWhat = (which) =>
  which === 'memoryGb' ? 'the load warning in GB' : which === 'cpuPercent' ? 'the load warning in % CPU' : which === 'machine' ? 'the machine limit' : 'the account limit';

export function limitTarget({ which, name = null, value, now = null }) {
  const number = (one) => (one === null || one === undefined || one === '' ? null : Number(one));
  const target = { which, name, value: number(value) };
  if (now !== null && now !== undefined) target.now = Number(now);
  return target;
}

export const holding = (entry) => Boolean(entry) && (LIVE.has(entry.phase) || (entry.phase === 'done' && entry.taking === true));

export function fieldLook({ typed = false, bad = false, entry = null, which = 'machine' } = {}) {
  const waiting = Boolean(entry) && entry.phase === 'waits' && !typed && !bad;
  return {
    save: typed || bad,
    saveOff: bad,
    border: bad ? 'bad' : typed ? 'typed' : waiting ? 'waits' : null,
    message: bad ? (isWarning(which) ? 'badWarning' : 'bad') : typed ? 'typed' : null,
    editable: true,
  };
}

export function conflictReason(which, current) {
  return `${limitWhat(which)} became ${current === '' ? 'empty' : current} on another board meanwhile`;
}

export const isConflict = (status, current, which = 'machine') =>
  status === 409 && (typeof current === 'number' || (typeof current === 'string' && current !== '') || (isWarning(which) && current === ''));

export function expectAtSend(own, gave, fallback = null) {
  let last = null;
  for (const one of gave ?? []) {
    if (one === own || one.phase !== 'done' || one.seq >= own.seq) continue;
    if (one.target?.which !== own.target?.which || (one.target?.name ?? null) !== (own.target?.name ?? null)) continue;
    if (last === null || one.seq > last.seq) last = one;
  }
  return last ? (last.target.value ?? null) : fallback;
}
