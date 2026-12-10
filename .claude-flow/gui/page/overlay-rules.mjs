// managed by the flow -- an update replaces this file
import { DONE_LINES, baseName, plural, reasonWords } from './words.mjs';

export const SAVE_FOOT = "Closing is fine: the save goes on and shows on the ticket's row.";

const pad = (n) => String(n).padStart(2, '0');

export function clockHM(ms) {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? '' : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const saveDraftId = (ticket) => `ticket:${ticket}`;
export const isSaveDraft = (id) => typeof id === 'string' && id.startsWith('ticket:') && id.length > 'ticket:'.length;
export const ticketOfDraft = (id) => (isSaveDraft(id) ? id.slice('ticket:'.length) : null);

export const unsentText = (ticket, at) => `Unsent text of ${ticket}${at ? ` from ${clockHM(at)}` : ''}`;

const textOrNull = (value) => (typeof value === 'string' ? value : null);

// A kept save offered again after a reload: its text, and the version, milestone and releases it changed (null: left as they were).
export function unsentOffers(drafts, known = new Set()) {
  return (drafts ?? [])
    .filter((one) => isSaveDraft(one.id) && !known.has(one.id) && typeof one.data?.body === 'string')
    .map((one) => ({
      draft: one.id,
      ticket: ticketOfDraft(one.id),
      at: one.at ?? null,
      body: one.data.body,
      version: textOrNull(one.data.version),
      milestone: textOrNull(one.data.milestone),
      releases: textOrNull(one.data.releases),
      text: unsentText(ticketOfDraft(one.id), one.at),
    }))
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.ticket.localeCompare(b.ticket));
}

export function saveFailure(got, ticket) {
  const json = got?.json ?? {};
  const status = got?.status ?? 0;
  if (status === 409 && json.current) return { kind: 'conflict', reason: `${ticket} changed on ${baseName()} meanwhile`, current: json.current };
  if (status === 409 && Array.isArray(json.conflict)) {
    return { kind: 'edits', reason: `the board’s edits that are not landed conflict with ${baseName()} at ${json.conflict.join(', ')}; discard them and edit again`, where: json.conflict };
  }
  const findings = Array.isArray(json.findings) ? json.findings : [];
  if (status === 422 && findings.length) {
    return { kind: 'findings', reason: `the ticket check found ${plural(findings.length, 'problem')}`, findings, output: json.output ?? null };
  }
  return { kind: 'other', reason: json.error ?? `the board server answered ${status}`, findings, output: json.output ?? null };
}

export function saveActionLabels(kind) {
  if (kind === 'conflict') return ['Compare', 'Apply mine', 'Drop my text'];
  if (kind === 'findings') return ['Show them'];
  if (kind === 'edits') return ['Discard the board edits'];
  return [];
}

const lastLineOf = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1) ?? '';

const DIALOG_WORDS = 'a dialog is open in its session; only an answer there closes it';

export function tellRefusal(text, { id = '', endedAt = null, state = null } = {}) {
  const line = lastLineOf(text);
  if (/\bdialog\b/i.test(line)) return DIALOG_WORDS;
  if (/no session of it runs|no session of \S+ runs/i.test(line)) return `the session of ${id} ended${endedAt ? ` at ${clockHM(endedAt)}` : ''}`;
  if (/is paused, or asked to pause/i.test(line)) return 'its lane is paused; resume it first';
  return reasonWords(line, { state });
}

export function tellOutcome(res, { id, live = false, endedAt = null, state = null } = {}) {
  const json = res?.json ?? {};
  if (res?.ok && json.told) {
    const inbox = /\bleft in\b/i.test(String(json.stdout ?? '')) || (!live && !/\btold in\b/i.test(String(json.stdout ?? '')));
    return { ok: true, status: res.status, json, line: inbox ? DONE_LINES.tellInbox : DONE_LINES.tellTyped };
  }
  if (res?.ok) {
    const out = [json.stderr, json.stdout].filter((part) => part && String(part).trim()).join('\n');
    return { ok: false, status: 422, json: { ...json, error: tellRefusal(out, { id, endedAt, state }) } };
  }
  if (json.reason === 'guard' && json.error) return { ...res, json: { ...json, error: tellRefusal(json.error, { id, endedAt, state }) } };
  return { ...res, json: { ...json, error: json.error ? reasonWords(json.error, { state }) : `the board server answered ${res?.status ?? 0}` } };
}

export const notNowRecord = (label) => `Not now: ${label} runs for this record.`;

export function recordHold(buttons, entries) {
  const have = new Set((buttons ?? []).map((one) => one.key));
  const holder = (entries ?? []).find((entry) => (entry.keys ?? []).some((key) => have.has(key)));
  if (!holder) return null;
  const own = new Set(holder.keys);
  return { holder, off: (buttons ?? []).filter((one) => !own.has(one.key)).map((one) => one.key), why: notNowRecord(holder.label) };
}

export const isRepair = (verb) => String(verb ?? '').startsWith('repair-');
export const REPAIR_KEPT = 'Nothing was changed';
export const repairRefusal = (reason) => `${String(reason ?? '').replace(/[.\s]+$/, '')}. ${REPAIR_KEPT}`;
export const REPAIR_DONE = DONE_LINES.repair;
