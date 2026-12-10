// managed by the flow -- an update replaces this file
/**
 * What a refused merge-slot take of a parked ticket leads to: whether the take was refused, the record that follows,
 * the line for the ticket's work log, and which parked ticket the lane takes or wakes next. This file is a library for
 * lane.mjs and lanes/park-at-needs-input.mjs and has no command line. Every export is pure except gitLocked, which runs
 * git, and localText, which reads the home folder by default.
 *
 * takeRefusal(segment, code): the refusal text of a take's log segment, or null. A take that exits 0 is never a
 *   refusal, and neither is a segment that shows a Node crash (a `Node.js v<n>` line or a stack
 *   frame). The text is the run of lines indented by two spaces that ends the segment, with the indent removed. Empty
 *   text, or text that starts with BASE IS RED (also BASE RED or BASE-RED, with or without a leading `[merge-slot]`),
 *   gives null.
 * refusedRecord(prior, text, at = now): { refused, cause }. refused is { text, line, at, state, wakes, cause? }: line is
 *   the first line of text, at is an ISO time, and wakes is taken from prior (0 when there is none). state is
 *   NEEDS_INPUT_STATE when prior is fixed with the same text (cause 'the same refusal after a fix'), or when prior has
 *   woken FIX_WAKES times (cause 'the third refusal in a row'); refused then carries the cause too. Otherwise state is
 *   fixing and cause is null. With a cause the lane wakes no session: it parks the ticket at needs-input itself.
 * refusalState(prior, text): just the { state, cause } part of refusedRecord.
 * refusedLogLine({ line, cause, at }): the work-log line
 *   `- <YYYY-MM-DD HH:MM> — the lane's merge-slot take was refused: <line>; <then>`. <then> is
 *   `<cause>: the lane parks it at needs-input, the refusal its question` when there is a cause, else
 *   `the lane wakes its session to fix the branch`. logStamp(at) gives the stamp in local time.
 * appendWorkLogLine(content, line): content with line added at the end of its `## Work log` section, after a blank
 *   line and in the file's own line ending. Null when the content has no such section.
 * firstLineOf(text): the first line that is not blank, trimmed. '' when there is none.
 * localText(text, main, home): text with the folder above the main checkout cut to `../` and the home folder to `~`,
 *   either separator: what the lane writes into a ticket carries no local path.
 * waitsForFix(rec): true when rec.refused.state is fixing.
 * parksAtNeedsInput(rec): true when rec.refused.state is NEEDS_INPUT_STATE: the lane runs park-at-needs-input.mjs for it
 *   and neither takes nor wakes it.
 * refusalFields(refused): the fields the lane writes into the parked record for a refusal; needsInputFields(refused,
 *   cause): those that park it at needs-input. Neither holds the record: a refusal sets no `held`.
 * gitLocked(dir, { env, timeout = 10 s }): { locked } says whether the git dir of dir (rev-parse --absolute-git-dir)
 *   holds index.lock. When git cannot answer it gives { locked: false, error }, so the wake goes ahead.
 * mayWake(rec, { noting, exists, locked }): true when the lane may wake rec's session. The ticket must wait for a
 *   fix, must not be in noting, exists(rec.dir) must be true and locked(rec.dir) false.
 * readyRecord(records, { confirmed, waking }): looks only at records that are not held. Gives the first one confirmed
 *   accepts, else the first one waking accepts, else null.
 * takeCandidate(ordered, { landing, entryOf, inQueue, now }): the first record, in order, whose take the lane starts.
 *   It passes over a record that is held, waits for a fix, parks at needs-input or is the landing ticket. It passes
 *   over one whose take entry is confirmed or not yet due (now < retryAt), and one whose take is running and in the
 *   queue. A running take that is not in the queue yet gives null.
 * parkCandidate(ordered, { landing, entryOf, now }): the first record, in order, that parks at needs-input, is not
 *   held, is not the landing ticket and whose park entry is neither running nor before its retryAt; null while any
 *   park runs, so the lane runs one at a time.
 *
 * parkExit(code, fails, { reachable }): { act, fails } after a park run: 'drop' on exit 0, 'retry' after the backoff (a
 *   failure while origin does not answer counts none), 'hold' as PARK_FAILED_HOLD ('park-failed') on the PARK_FAILS-th (3rd) failure in a row. A held record
 *   is no more waited for; the lane's next start lifts the hold and the park runs again.
 *
 * NEEDS_INPUT_STATE is 'needs-input'. FIX_WAKES is 2: the fix wakes before the lane parks the ticket at needs-input.
 * COMMIT_UNFINISHED is the cause the lane parks a ticket at needs-input for when the work-log commit of a refusal did
 * not finish and the file could not be restored.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const NEEDS_INPUT_STATE = 'needs-input';
export const FIX_WAKES = 2;

const INDENT = '  ';
const BASE_RED = /^\[?(?:merge-slot\]\s*)?BASE[ -](?:IS )?RED/;
const CRASHED = /^Node\.js v\d|^\s+at .+[(:]/m;

export function takeRefusal(segment, code) {
  if (code === 0 || CRASHED.test(segment)) return null;
  const lines = String(segment).trimEnd().split('\n');
  const block = [];
  for (let at = lines.length - 1; at >= 0 && lines[at].startsWith(INDENT); at--) block.unshift(lines[at].slice(INDENT.length));
  const text = block.join('\n').trim();
  return text && !BASE_RED.test(text) ? text : null;
}

export const firstLineOf = (text) => String(text).split('\n').find((line) => line.trim())?.trim() ?? '';

const SAME_AGAIN = 'the same refusal after a fix';
const THIRD = 'the third refusal in a row';

export function refusalState(prior, text) {
  if (prior?.state === 'fixed' && String(prior.text).trim() === String(text).trim()) return { state: NEEDS_INPUT_STATE, cause: SAME_AGAIN };
  if ((prior?.wakes ?? 0) >= FIX_WAKES) return { state: NEEDS_INPUT_STATE, cause: THIRD };
  return { state: 'fixing', cause: null };
}

export function refusedRecord(prior, text, at = new Date().toISOString()) {
  const { state, cause } = refusalState(prior, text);
  return { refused: { text, line: firstLineOf(text), at, state, wakes: prior?.wakes ?? 0, ...(cause ? { cause } : {}) }, cause };
}

export const waitsForFix = (rec) => rec.refused?.state === 'fixing';

export const parksAtNeedsInput = (rec) => rec.refused?.state === NEEDS_INPUT_STATE;

export const refusalFields = (refused) => ({ refused, problem: undefined });

export const PARK_FAILED_HOLD = 'park-failed';
export const PARK_FAILS = 3;

/**
 * What the lane does when park-at-needs-input.mjs exits `code` after `fails` failures in a row: 'drop' the record on
 * 0; 'retry' after the backoff, a failure while origin does not answer (reachable false) counted none; 'hold' it as PARK_FAILED_HOLD on the PARK_FAILS-th
 * failure, so the lane does not wait for it forever and the status names it for a person.
 */
export function parkExit(code, fails, { reachable = true } = {}) {
  if (code === 0) return { act: 'drop', fails: 0 };
  if (!reachable) return { act: 'retry', fails };
  return fails + 1 >= PARK_FAILS ? { act: 'hold', fails: fails + 1 } : { act: 'retry', fails: fails + 1 };
}

export const needsInputFields = (refused, cause) => ({ refused: { ...refused, state: NEEDS_INPUT_STATE, cause }, problem: undefined });

export function readyRecord(records, { confirmed, waking }) {
  const open = records.filter((rec) => !rec.held);
  return open.find(confirmed) ?? open.find(waking) ?? null;
}

export function appendWorkLogLine(content, line) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const heading = /^## Work log[ \t]*\r?$/m.exec(content);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const next = /^## /m.exec(content.slice(start));
  const end = next ? start + next.index : content.length;
  const before = content.slice(0, end).replace(/\s+$/, '');
  return `${before}${eol}${eol}${line}${eol}${next ? eol : ''}${content.slice(end)}`;
}

export function logStamp(at = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export function refusedLogLine({ line, cause = null, at = new Date() }) {
  const stamp = logStamp(at);
  const then = cause ? `${cause}: the lane parks it at needs-input, the refusal its question` : 'the lane wakes its session to fix the branch';
  return `- ${stamp} — the lane's merge-slot take was refused: ${line}; ${then}`;
}

export const COMMIT_UNFINISHED = "the lane's work-log commit did not finish";

export function gitLocked(dir, { env = process.env, timeout = 10e3 } = {}) {
  const asked = spawnSync('git', ['-C', dir, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8', env, timeout });
  if (asked.status !== 0) return { locked: false, error: asked.error?.message ?? (asked.stderr.trim() || `exit ${asked.status}`) };
  return { locked: existsSync(join(asked.stdout.trim(), 'index.lock')) };
}

export const mayWake = (rec, { noting, exists, locked }) => waitsForFix(rec) && !noting.has(rec.ticket) && exists(rec.dir) && !locked(rec.dir);

export function takeCandidate(ordered, { landing, entryOf, inQueue, now }) {
  for (const rec of ordered) {
    if (rec.held || waitsForFix(rec) || parksAtNeedsInput(rec) || rec.ticket === landing) continue;
    const entry = entryOf(rec.ticket);
    if (entry && !entry.exited) {
      if (!inQueue(rec)) return null;
      continue;
    }
    if (entry && (entry.confirmed || now < entry.retryAt)) continue;
    return rec;
  }
  return null;
}

export function parkCandidate(ordered, { landing, entryOf, now }) {
  const parking = ordered.filter((rec) => !rec.held && parksAtNeedsInput(rec) && rec.ticket !== landing);
  if (parking.some((rec) => entryOf(rec.ticket) && !entryOf(rec.ticket).exited)) return null;
  return parking.find((rec) => !(entryOf(rec.ticket) && now < entryOf(rec.ticket).retryAt)) ?? null;
}

/**
 * The refusal with the folder above the main checkout cut to `../` and the home folder to `~`, either separator, so no
 * local path lands on the base branch.
 */
export function localText(text, main, home = homedir()) {
  const cut = (value, folder, to) => {
    if (!folder || folder === '/') return value;
    return [folder, folder.replace(/\//g, '\\')].reduce((out, one) => out.split(`${one}/`).join(`${to}/`).split(`${one}\\`).join(`${to}\\`), value);
  };
  return cut(cut(String(text), dirname(main), '..'), home, '~');
}
