#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Checks a session's outcome against origin/<base> and here (merged, needs-input, parked, waits-for, filing), then
 * writes the lane's end mark; each refusal names what is missing.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { envOf } from '../lib/names.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { placeLanded, ticketsOnBase } from '../lib/plan.mjs';
import { flowCommand, flowFile, flowScript, mainRoot } from '../lib/roots.mjs';
import { DELIVERED_STATUSES, STARTABLE_STATUSES } from '../lib/board-vocabulary.mjs';
import { ID_PATTERN as TICKET_ID, readFrontmatter, ticketPathOf } from '../lib/read-tickets.mjs';
import { appendWorkLogLine, logStamp } from '../lib/take-refusal.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { ticketTempOf } from '../lib/temp-dirs.mjs';
import { statusReader, sweepInboxes, sweptFileWords, sweptLineWords } from '../lib/inboxes.mjs';
import { fastForwardMain } from '../lib/main-checkout.mjs';
import { addParked, updateParked } from '../lib/parked.mjs';
import { askGitHub, findWorktree, slotOfWorktree, teardownWorktree, worktreesOf } from '../lib/worktrees.mjs';
import { callerCheckout, fetchQueue, laneOf } from './merge-slot.mjs';
import { canonical, comparablePath, gitPaths, registeredInstances } from '../lib/slots.mjs';
import { landingEndPath, landingPath } from './session.mjs';
import { LANE_FILES, laneFilePath } from '../lib/lane-files.mjs';
import { readTypedOr, writeTyped } from '../lib/typed.mjs';
import { endFilingTakes } from './filing-session.mjs';
import { readRecords, writeMark } from '../lib/filing-records.mjs';
import { filingWords, judgeBranch, landingStep, openFilings } from '../lib/filings.mjs';
import { sessionIdOf } from '../lib/lane-store.mjs';
import { claimCommit, forgetClaim, isKeptBranchName, keptFromOf, keptOnOriginState, laneState, listClaims, restoreKept } from './ticket-start.mjs';
import { hookText } from '../lib/sandbox.mjs';

const LANE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ANALYSE = () => flowFile('.claude-flow/rules/flow/5-worker/07-analyse.md');
const LANDING = () =>
  `${flowFile('.claude-flow/rules/flow/5-worker/16-slot-and-gate.md')} to ${flowFile('.claude-flow/rules/flow/5-worker/18-merge.md')}`;
const USAGE = () =>
  `usage: ${flowCommand('lanes/end.mjs')} <ticket-id> [--parked]\n` +
  `       ${flowCommand('lanes/end.mjs')} <ticket-id> --waits-for <other ticket-id> --note '<what the next taker needs>'   (hands the ticket back to its pool; run it twice, see ${ANALYSE()} "Handing back")\n` +
  `       ${flowCommand('lanes/end.mjs')} <first ticket of the filing> --filing [--note '<why it cannot land>']   (only the lane's filing session; with --note it leaves the filing open)`;

export class EndRefusal extends Error {}

function fail(message) {
  throw new EndRefusal(message);
}

function git(root, args) {
  return spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
}

const NOT_ON_BASE = 'not on the base branch';
const statusOf = (text) => text.match(/^status: (\S+)/m)?.[1] ?? '?';

function statusOnBase(main, id) {
  const show = git(main, ['show', `${baseRef(main)}:${ticketPathOf(id)}`]);
  return show.status === 0 ? statusOf(show.stdout) : NOT_ON_BASE;
}

function readRecord(path, id) {
  const record = readTypedOr(path, LANE_FILES.session);
  return record?.ticket === id ? record : null;
}

export function readSession(state, lane, id) {
  const current = laneFilePath(state, lane, 'session');
  const session = readRecord(current, id);
  if (session) return finishRecord({ ...session, landing: false }, current, id);
  const landing = landingPath(state, lane);
  const resumed = readRecord(landing, id);
  if (resumed) return finishRecord({ ...resumed, landing: true }, landing, id);
  if (!existsSync(current) && !existsSync(landing)) {
    fail(`${current} is missing -- this lane has no session to end; it is started by the lane script.`);
  }
  const works = [current, landing]
    .filter((path) => existsSync(path))
    .map((path) => readTypedOr(path, LANE_FILES.session)?.ticket)
    .filter(Boolean);
  if (!works.length) fail(`${current} cannot be read.`);
  return fail(`the session of lane ${lane} works ${works.join(' and ')}, not ${id}.`);
}

function finishRecord(session, path, id) {
  if (!session.branch) fail(`${path} names no branch -- the lane could not tell the claim branch of ${id}.`);
  return session;
}

function worktreeGone(main, session, id) {
  if (existsSync(session.dir) || findWorktree(main, { id })) {
    fail(
      `the worktree of ${id} still exists (${session.dir}). Run ${hookText('teardown', { args: [id] })} from ${main}, then run this again.`,
    );
  }
}

function cleanWorktree(session) {
  const dirty = git(session.dir, ['status', '--porcelain']);
  if (dirty.status !== 0) fail(`the state of the worktree ${session.dir} cannot be read -- ${dirty.stderr.trim()}`);
  if (dirty.stdout.trim()) fail(`the worktree ${session.dir} has uncommitted changes. Commit them, then run this again.`);
  const head = git(session.dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).stdout.trim();
  if (!head) fail(`the worktree ${session.dir} has no commit at HEAD.`);
  const branch = git(session.dir, ['branch', '--show-current']).stdout.trim();
  if (branch !== session.branch) {
    fail(`the worktree ${session.dir} is on ${branch || 'a detached HEAD'}, not on ${session.branch}. Switch back, then run this again.`);
  }
  const underway = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].find(
    (ref) => git(session.dir, ['rev-parse', '--verify', '--quiet', ref]).status === 0,
  );
  if (underway) fail(`the worktree ${session.dir} is in the middle of a git operation (${underway}). Finish or abort it, then run this again.`);
  return head;
}

export function parkMark(session, id, { status, queue, lane }) {
  const fix = Boolean(session.fix);
  if (session.landing && !fix) {
    fail(`${id} runs as a landing session -- its line is first and the slot is held for it. Land it as ${LANDING()} say; --parked is for the session that waits.`);
  }
  if (DELIVERED_STATUSES.includes(status) || status === 'needs-input') {
    fail(`${id} is \`${status}\` on ${baseRef()} -- it has landed or is parked. End without --parked.`);
  }
  if (!existsSync(session.dir)) fail(`the worktree ${session.dir} is gone -- nothing to park.`);
  const head = cleanWorktree(session);
  const at = queue.findIndex((entry) => entry.lane === lane && entry.ticket === id);
  if (!fix && at === -1) fail(`the merge queue holds no line of ${lane} for ${id}. Run take --ticket ${id} --park again.`);
  if (!fix && at === 0) {
    fail(`the line of ${id} is first in the merge queue -- the slot is yours: land it as ${LANDING()} say instead of parking it.`);
  }
  return { outcome: 'parked', status, position: at === -1 ? null : at + 1, head };
}

export function parkedRecordWrite(session, found) {
  if (session.fix) return { update: { head: found.head, position: found.position } };
  return {
    add: {
      ticket: session.ticket,
      title: session.title,
      branch: session.branch,
      dir: session.dir,
      session: session.session,
      transcript: session.transcript,
      name: session.name,
      head: found.head,
      position: found.position,
    },
  };
}

function remoteTip(root, branch) {
  const asked = git(root, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]);
  if (asked.status !== 0) fail(`whether origin has ${branch} cannot be read -- ${asked.stderr.trim()}`);
  return asked.stdout.split(/\s/)[0];
}

function newestMerged(main, session, id, status) {
  const asked = askGitHub(main, session.branch);
  if (asked.pulls) {
    const pull = asked.pulls
      .filter((one) => one.state === 'MERGED' && one.mergeCommit?.oid)
      .sort((a, b) => (Date.parse(b.mergedAt ?? '') || 0) - (Date.parse(a.mergedAt ?? '') || 0))
      .find((one) => git(main, ['merge-base', '--is-ancestor', one.mergeCommit.oid, baseRef(main)]).status === 0);
    if (!pull) fail(`no merged pull request of ${session.branch} on ${baseRef(main)}. Land it first, as ${LANDING()} say.`);
    return { outcome: 'merged', status, pr: pull.number, commit: pull.mergeCommit.oid };
  }
  const path = ticketPathOf(id);
  const log = git(main, ['log', baseRef(main), '--format=%H%x09%s', '--', path]).stdout.split('\n');
  const [sha] = (log.find((line) => line.endsWith(`(${id})`)) ?? '').split('\t');
  const copy = sha ? git(main, ['show', `${sha}:${path}`]) : null;
  if (copy?.status === 0 && DELIVERED_STATUSES.includes(statusOf(copy.stdout))) {
    return { outcome: 'merged', status, pr: null, commit: sha, gh: asked.unavailable };
  }
  return fail(`no merged pull request and no landing commit of ${id} on ${baseRef(main)} (${asked.unavailable}).`);
}

export function verdict(main, session, id) {
  const status = statusOnBase(main, id);
  if (status === 'uat' || status === 'done') {
    worktreeGone(main, session, id);
    return newestMerged(main, session, id, status);
  }
  if (status === 'needs-input') {
    worktreeGone(main, session, id);
    keptOnOrigin(main, session.branch, id);
    return { outcome: 'needs-input', status };
  }
  return fail(
    `${id} is \`${status}\` on ${baseRef(main)} -- neither landed (uat) nor parked (needs-input). ` +
      `Land it as ${LANDING()} say and run ${hookText('teardown', { args: [id] })} first. A ticket that cannot go on parks at needs-input or is handed back (--waits-for), as ${ANALYSE()} says.`,
  );
}

/**
 * A needs-input end leaves the ticket's code on its branch on origin: refused while the local branch holds a commit
 * origin's lacks, naming the push -- the one push that skips the gate, onto the ticket's own branch only, with a lease
 * on the tip it read -- or, when another lane's claim stands there now, naming no push at all.
 */
export function keptOnOrigin(root, branch, id) {
  const local = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]).stdout.trim();
  if (!local) return null;
  const head = `${id} is \`needs-input\`, and its code is kept on its branch, never dropped`;
  const state = keptOnOriginState(root, branch, id, local);
  if (state.held) return local;
  if (state.push) {
    fail(
      [
        `${head}: the local ${branch} holds commits origin's lacks. Push it from ${root} (the one push that skips the gate, onto the ticket's own branch only): ${state.push}, then run this again.`,
        ...commitsAhead(root, state.tip ?? baseRef(root), local),
      ].join('\n'),
    );
  }
  return fail(`${head}: ${state.moved ?? state.unknown}.`);
}

function commitsAhead(root, from, to) {
  const log = git(root, ['log', '--format=%h %s', `${from}..${to}`]);
  return (log.status === 0 ? log.stdout.split('\n').filter(Boolean) : []).slice(0, 10).map((line) => `      ${line}`);
}

const keptOn = (root, ref, id) => {
  const show = git(root, ['show', `${ref}:${ticketPathOf(id)}`]);
  return show.status === 0 && statusOf(show.stdout) === 'needs-input';
};

function commitsBaseLacks(root, ref) {
  const log = git(root, ['log', '--format=%h %s', `${baseRef(root)}..${ref}`]);
  const lines = log.status === 0 ? log.stdout.split('\n').filter(Boolean) : [];
  return [...lines.slice(0, 10).map((line) => `      ${line}`), ...(lines.length > 10 ? [`      ... and ${lines.length - 10} more`] : [])];
}

export function dropLandedBranch(root, branch, id) {
  const tip = git(root, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]);
  if (tip.status !== 0) return `[end] whether ${branch} is still on origin cannot be read -- ${tip.stderr.trim()}`;
  if (!tip.stdout.split(/\s/)[0]) return null;
  const landed = [];
  let claims;
  try {
    claims = listClaims(root, { landed });
  } catch (error) {
    return `[end] ${branch} is still on origin, and whether it holds anything the base branch lacks cannot be read -- ${String(error.message).split('\n')[0]}`;
  }
  const ref = `origin/${branch}`;
  const judged = claims.some((claim) => claim.branch === ref) ? null : landed.find((claim) => claim.branch === ref);
  if (!judged) {
    const why = claims.some((claim) => claim.branch === ref)
      ? `it is still a claim: it holds what ${baseRef(root)} lacks`
      : keptOn(root, ref, id)
        ? `it keeps the code of ${id} at needs-input, no claim; the next claim of ${id} takes it over, and it goes when ${id} lands`
        : 'it carries no claim of the ticket that --claims could judge';
    return [
      `[end] ${branch} stays on origin -- ${why}; nothing is deleted. Its commits ${baseRef(root)} does not contain (a squash may hold some of them):`,
      ...commitsBaseLacks(root, ref),
    ].join('\n');
  }
  const pushed = git(root, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${judged.tip}`, 'origin', `:refs/heads/${branch}`]);
  if (pushed.status !== 0) {
    return `[end] ${branch} held nothing the base branch lacks at ${judged.tip.slice(0, 9)}, but origin refused its delete (it moved, or origin said no) -- ${pushed.stderr.trim().split('\n')[0]}`;
  }
  const local = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).stdout.trim();
  const within = Boolean(local) && git(root, ['merge-base', '--is-ancestor', local, judged.tip]).status === 0;
  const checkedOut = git(root, ['worktree', 'list', '--porcelain']).stdout.split('\n').includes(`branch refs/heads/${branch}`);
  const localGone = within && !checkedOut && git(root, ['update-ref', '-d', `refs/heads/${branch}`, local]).status === 0;
  process.stdout.write(
    `[end] deleted ${branch} on origin${localGone ? ' and here' : ''}: everything on it is on ${baseRef(root)}, so it is no claim\n`,
  );
  if (!local || localGone) return null;
  if (checkedOut) return `[end] the local branch ${branch} stays: a worktree has it checked out`;
  return within
    ? `[end] the local branch ${branch} moved while it was deleted -- it stays`
    : `[end] the local branch ${branch} carries commits origin had not -- it stays`;
}

function placeInBlock(root, id) {
  try {
    const [placed] = placeLanded(root, [id]);
    process.stdout.write(`[end] ${placed.changed ? placed.message : `${id} stands in its place in its block`}\n`);
  } catch (error) {
    process.stdout.write(
      `[end] ${id} did not move behind its block's finished tickets: ${error.message}\n` +
        `      the landing stands; repeat with: ${flowCommand('tickets/plan-edit.mjs')} landed ${id}\n`,
    );
  }
}

export function filingsOf(root, lane, session = sessionIdOf()) {
  return openFilings(root, { lane, session });
}

export function filingRefusal(id, filings, { filing = false } = {}) {
  return [
    `${id} cannot end: this session has ${filings.length === 1 ? 'a filing' : `${filings.length} filings`} it has not landed. Land ${filings.length === 1 ? 'it' : 'each'} first, as ${flowFile('.claude-flow/rules/flow/2-tickets/01-filing.md')} says:`,
    ...filings.flatMap((one) => [`  - ${filingWords(one)}`, `    ${landingStep(one)}`]),
    filing
      ? `Then run this again. If it cannot land (a conflict you cannot settle, a merge refused), leave the worktree as it is and run ${flowCommand('lanes/end.mjs')} ${id} --filing --note '<why it cannot land>': it leaves the filing open, and the lane names it.`
      : "Then run this again. A session that ends with --parked hands it to the lane's runner, which lands the filing before it claims another ticket.",
  ].join('\n');
}

export function filingGate(root, lane, id, { plain, session = sessionIdOf() }) {
  const { filings } = filingsOf(root, lane, session);
  const started = filings.filter((one) => one.owner.source === 'marker');
  if (plain && started.length) fail(filingRefusal(id, started));
  if (!plain) return filingHandover(filings);
  return filings.map(
    (one) =>
      `[end] a filing of this lane that no session of its own started stands open: ${filingWords(one)} -- the lane's runner lands it before it claims a new ticket`,
  );
}

export function filingHandover(filings) {
  return filings.map(
    (one) =>
      `[end] handed to the lane's runner, which lands it before it claims a new ticket: ${filingWords(one)} -- it stays in ${one.worktree}; commit nothing more there`,
  );
}

function endFiling(id, lane, root, state, note) {
  const reason = note;
  const session = sessionIdOf();
  const record = readRecords(state, lane).find((one) => one.ticket === id && (!session || !one.session || one.session === session));
  if (!record) fail(`the lane ${lane} has no filing session of ${id} in ${state} -- only a session the lane's runner opened to land a filing ends by --filing.`);
  if (reason === null) {
    const fetched = git(root, ['fetch', '-q', 'origin', baseBranch(root)]);
    if (fetched.status !== 0) fail(`git fetch origin ${baseBranch(root)} failed -- ${fetched.stderr.trim()}`);
    const open = openFilings(root, { lane: null }).filings.find((one) => canonical(one.worktree) === canonical(record.dir));
    if (open) fail(filingRefusal(id, [open], { filing: true }));
  }
  const mark = {
    ticket: id,
    outcome: reason === null ? 'filed' : 'left',
    ...(reason === null ? {} : { reason }),
    branch: record.branch,
    session: record.session,
    at: new Date().toISOString(),
  };
  writeMark(state, lane, record.dir, mark);
  process.stdout.write(
    reason === null
      ? `end mark: ${id} filed (${record.branch} is on ${baseBranch(root)}) -- the lane closes this pane once your report is written.\n`
      : `end mark: ${id} left open (${reason}) -- the lane closes this pane once your report is written.\n`,
  );
}

const writeEnd = (path, mark) => writeTyped(path, LANE_FILES.end, mark);

const textOnBase = (main, id) => {
  const show = git(main, ['show', `${baseRef(main)}:${ticketPathOf(id)}`]);
  return show.status === 0 ? show.stdout : null;
};

export const handBackBranch = (id) => `docs/tasks-handback-${id.toLowerCase()}`;
export const handBackDir = (main, id) => join(dirname(main), `${basename(main)}-board-handback-${id.toLowerCase()}`);

export function handBackText(content, { other, otherStatus, lane, note, at = new Date() }) {
  const { fields } = readFrontmatter(content.replace(/^﻿/, '').replace(/\r\n/g, '\n'), 'the ticket');
  if (!STARTABLE_STATUSES.includes(fields.status)) {
    throw new EndRefusal(`the ticket is \`${fields.status}\`, not an open status a lane starts (${STARTABLE_STATUSES.join(' or ')}) -- nothing to hand back.`);
  }
  if (!/^depends: *\[.*\] *\r?$/m.test(content)) throw new EndRefusal('the ticket has no `depends: […]` line in flow-list form to add the other ticket to.');
  const depends = [...new Set([...(fields.depends ?? []), other])];
  const text = content.replace(/^depends: *\[.*\] *(\r?)$/m, `depends: [${depends.join(', ')}]$1`);
  const words = String(note).replace(/\s+/g, ' ').trim();
  const line = `- ${logStamp(at)} — handed back by ${lane}: it waits for ${other} (\`${otherStatus}\` on ${baseBranch()}); ${words}`;
  const logged = appendWorkLogLine(text, line);
  if (logged === null) throw new EndRefusal('the ticket has no "## Work log" section to write the hand-back line into.');
  return logged;
}

const dependsOf = (content) => readFrontmatter(content.replace(/^﻿/, '').replace(/\r\n/g, '\n'), 'the ticket').fields.depends ?? [];

export const handBackRecordPath = (state, lane, id) => laneFilePath(state, lane, `handback-${id}`);

export const readHandBackRecord = (path) => readTypedOr(path, 'lane-handback');

export const handBackRecordOf = ({ id, other, session, line, branch, dir, at = new Date() }) => ({
  ticket: id,
  waitsFor: other,
  session: session?.session ?? null,
  line,
  branch,
  worktree: dir,
  at: new Date(at).toISOString(),
});

const handBackIsOurs = (record, { id, other, session }) =>
  Boolean(record) &&
  record.ticket === id &&
  record.waitsFor === other &&
  typeof record.session === 'string' &&
  record.session !== '' &&
  record.session === session?.session &&
  typeof record.line === 'string' &&
  record.line !== '';

export function waitsForSession(session, id) {
  if (session.landing) {
    fail(`${id} runs as a landing session -- it lands the ticket, or parks it at needs-input as ${ANALYSE()} says. --waits-for is for the session that works the ticket.`);
  }
}

export function waitsForVerdict(main, id, other, { record = null, session = null } = {}) {
  if (id === other) fail(`${id} cannot wait for itself.`);
  const own = textOnBase(main, id);
  if (own === null) fail(`${id} is not on ${baseRef(main)} -- there is no ticket to hand back.`);
  const status = statusOf(own);
  if (!STARTABLE_STATUSES.includes(status)) {
    fail(
      `${id} is \`${status}\` on ${baseRef(main)}, not an open status a lane starts (${STARTABLE_STATUSES.join(' or ')}) -- on ${baseBranch(main)} a claimed ticket still has its open status, so there is nothing to hand back.`,
    );
  }
  if (handBackIsOurs(record, { id, other, session }) && own.split(/\r?\n/).includes(record.line) && dependsOf(own).includes(other)) {
    return { phase: 2, status, otherStatus: statusOnBase(main, other) };
  }
  const otherStatus = statusOnBase(main, other);
  if (otherStatus === NOT_ON_BASE) fail(`${other} is not on ${baseRef(main)} -- name the ticket ${id} waits for.`);
  if (otherStatus === 'dropped') fail(`${other} is \`dropped\` on ${baseRef(main)} -- it will never be delivered, so ${id} cannot wait for it.`);
  if (DELIVERED_STATUSES.includes(otherStatus)) {
    fail(`${other} is delivered (\`${otherStatus}\` on ${baseRef(main)}): rebase onto ${baseRef(main)} and carry on -- there is nothing to wait for.`);
  }
  return { phase: 1, status, otherStatus };
}

const commitOf = (dir, message) =>
  spawnSync('git', ['-C', dir, 'commit', '-q', '-F', '-'], { encoding: 'utf8', input: `${message}\n` });

export function handBackStart(main, { id, other, note, lane, otherStatus, at = new Date() }) {
  const branch = handBackBranch(id);
  const dir = handBackDir(main, id);
  const path = ticketPathOf(id);
  const listed = worktreesOf(main).find((entry) => comparablePath(entry.path) === comparablePath(dir));
  if (!listed) {
    if (existsSync(dir)) fail(`${dir} exists but is no worktree of this repository -- remove it, then run this again.`);
    const known = git(main, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
    const added = git(main, known ? ['worktree', 'add', '-q', dir, branch] : ['worktree', 'add', '-q', '-b', branch, dir, baseRef(main)]);
    if (added.status !== 0) fail(`the hand-back worktree ${dir} could not be made -- ${added.stderr.trim()}`);
  } else if (listed.branch !== branch) {
    fail(`${dir} stands on ${listed.branch ?? 'a detached HEAD'}, not on ${branch}. Switch back, then run this again.`);
  }
  const file = join(dir, path);
  const here = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const mark = ` — handed back by ${lane}: it waits for ${other} (`;
  const written =
    here && dependsOf(here).includes(other) && here.includes(mark) && git(dir, ['diff', '--quiet', baseRef(main), '--', path]).status !== 0;
  if (!written) {
    const own = textOnBase(main, id);
    writeFileSync(file, handBackText(own, { other, otherStatus, lane, note, at }));
  }
  const pending = git(dir, ['status', '--porcelain', '--', path]).stdout.trim();
  const message = `docs(tasks): hand back ${id}, it waits for ${other} (${id})`;
  let commit = null;
  if (pending) {
    const staged = git(dir, ['add', '--', path]);
    commit = staged.status === 0 ? commitOf(dir, message) : staged;
  }
  const failed = commit && commit.status !== 0 ? String(commit.stderr || commit.stdout).trim() : null;
  const line =
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .reverse()
      .find((one) => one.startsWith('- ') && one.includes(mark)) ?? null;
  return { dir, branch, message, committed: pending ? !failed : true, failed, line };
}

export function handBackRefusal(id, other, { dir, branch, failed, message }) {
  const merge = flowCommand('lanes/merge-slot.mjs');
  return [
    `${id} hands itself back, waiting for ${other}: ${failed ? `the rewrite of its ticket is in ${dir} on ${branch}, but its commit failed:\n${failed}\nCommit it there (git commit -m "${message}"), then` : `the rewrite of its ticket (depends, status as on ${baseBranch()}, one work-log line) is committed in ${dir} on ${branch}. Now`} land that branch through the merge slot as a board branch, by a rebase merge (${flowFile('.claude-flow/rules/flow/5-worker/18-merge.md')}), from ${dir}:`,
    `  1. \`${merge} take --ticket ${id}\` in the background (a board branch queues with the ticket it is about; if this lane still holds a line of ${id} for the ticket's own branch, release it first: \`${merge} release --ticket ${id}\`)`,
    `  2. \`${flowCommand('gate/rebase.mjs')}\`, the gate (\`${flowCommand('lanes/hook.mjs')} gate\`), the push, \`gh pr create\`, \`git switch --detach && gh pr merge <number> --rebase --delete-branch --match-head-commit "$(git rev-parse HEAD)"\`, then \`${merge} release --ticket ${id}\``,
    `Then run this command again: ${flowCommand('lanes/end.mjs')} ${id} --waits-for ${other} --note '<the same note>'. It writes no end mark until then.`,
  ].join('\n');
}

const bareBranch = (branch) => String(branch ?? '').replace(/^origin\//, '');

export function branchOwner(standing, { lane, branch }) {
  const on = standing.filter((claim) => bareBranch(claim.branch) === branch);
  if (!on.length) return null;
  return on.every((claim) => lane && claim.lane === lane) ? 'own' : 'other';
}

export function dropRemoteBranch(main, branch, { owner = null } = {}) {
  const tip = remoteTip(main, branch);
  if (!tip) return `${branch} is not on origin`;
  if (owner === 'other') return `${branch} on origin carries another lane's claim -- left on origin`;
  const ours = owner === 'own' || git(main, ['merge-base', '--is-ancestor', tip, `refs/heads/${branch}`]).status === 0;
  if (!ours) {
    return `${branch} on origin is at ${tip.slice(0, 9)}, which carries no claim of this lane and which this session's branch does not contain -- left on origin`;
  }
  const pushed = git(main, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${tip}`, 'origin', `:refs/heads/${branch}`]);
  if (pushed.status !== 0) {
    fail(`${branch} was not deleted on origin (it moved after it was read, or origin refused) -- ${pushed.stderr.trim().split('\n')[0]}. Nothing more is removed; run this again.`);
  }
  return `deleted ${branch} on origin`;
}

/**
 * A hand-back of a ticket whose claim took a kept branch over gives that branch its kept tip back, so the code kept at
 * needs-input is never dropped; the work since is thrown away, as with every hand-back.
 */
export function restoreKeptTip(main, branch, id, kept, { owner = null, lane = null } = {}) {
  if (!isKeptBranchName(main, branch, id)) return `${branch} is not ${id}'s own branch (<type>/${id.toLowerCase()}-…) -- left on origin, the kept tip ${kept.tip.slice(0, 9)} with it`;
  const tip = remoteTip(main, branch);
  if (owner === 'other') return `${branch} on origin carries another lane's claim -- left on origin, the kept tip ${kept.tip.slice(0, 9)} with it`;
  if (tip && tip !== kept.tip) {
    const within = git(main, ['merge-base', '--is-ancestor', tip, `refs/heads/${branch}`]).status === 0;
    const theirs = claimCommit(main, tip, [ticketPathOf(id)])?.lane ?? null;
    const mine = claimCommit(main, `refs/heads/${branch}`, [ticketPathOf(id)])?.lane ?? lane;
    if (!within && (!mine || theirs !== mine)) {
      return `${branch} on origin is at ${tip.slice(0, 9)}, which this session's branch does not hold and which carries ${theirs ? `the claim of ${theirs}` : 'no claim of this lane'} -- left on origin; the kept tip ${kept.tip.slice(0, 9)} is not put back`;
    }
  }
  if (!tip) fail(`${branch} is not on origin, so the code it kept at needs-input (${kept.tip.slice(0, 9)}) cannot be put back with a lease -- push it by hand: git push --no-verify --force-with-lease=refs/heads/${branch}: origin ${kept.tip}:refs/heads/${branch}`);
  if (tip === kept.tip) return `${branch} on origin keeps the code at needs-input (${kept.tip.slice(0, 9)}) -- left there`;
  try {
    restoreKept(main, id, branch, tip, kept);
  } catch (error) {
    fail(error.message);
  }
  return `put the code kept at needs-input (${kept.tip.slice(0, 9)}) back on ${branch} on origin -- the next claim takes it over again`;
}

export function claimVerdict(standing, { lane, branch }) {
  if (standing.length === 0) return { drop: true };
  const mine = (claim) => Boolean(lane) && claim.lane === lane && bareBranch(claim.branch) === branch;
  if (standing.every(mine)) return { drop: true };
  const other = standing.find((claim) => !mine(claim));
  return { drop: false, said: `the claim of ${other.id} on the coordination branch is ${other.lane}'s on ${other.branch}, not this session's -- left` };
}

export function ownClaimForget(main, id, session, { list = listClaims, forget = forgetClaim, laneOfSession = (root) => laneState(root).lane } = {}) {
  let standing;
  try {
    standing = list(main).filter((claim) => claim.id === id);
  } catch (error) {
    return { error: `the claims cannot be read -- ${String(error?.message ?? error).split('\n')[0]}` };
  }
  let lane = null;
  try {
    lane = laneOfSession(main);
  } catch {}
  const verdict = claimVerdict(standing, { lane, branch: session.branch });
  if (!verdict.drop) return { error: null, said: verdict.said };
  return { error: forget(main, id, 'hands itself back to its pool'), said: null };
}

function teardownHere(main, { dir, branch }) {
  const commonDir = gitPaths(main).commonDir;
  const present = existsSync(dir);
  const slot = present
    ? slotOfWorktree(gitPaths(dir))
    : (registeredInstances(commonDir).find((entry) => comparablePath(entry.root) === comparablePath(dir))?.slot ?? null);
  const result = teardownWorktree({ mainRoot: main, commonDir, dir, branch, slot, force: true, verifyMerged: false });
  if (result.refusal) return { done: [], left: [result.refusal] };
  return { done: result.done ?? [], left: result.left ?? [] };
}

function releaseLine(main, id) {
  const run = spawnSync(process.execPath, [flowScript('lanes/merge-slot.mjs'), 'release', '--ticket', id], { cwd: main, encoding: 'utf8', env: process.env });
  if (run.status !== 0) {
    const first = (text) => String(text ?? '').trim().split('\n').find((line) => line.trim()) ?? '';
    const why = first(run.stderr) || first(run.stdout) || first(run.error?.message);
    return { left: [`release --ticket ${id} exited ${run.status ?? 'without a status'}: ${why}`] };
  }
  return { done: [String(run.stdout).trim().split('\n')[0] || `the line of ${id} is released`] };
}

export const handBackSteps = {
  endTakes: (dir) => endFilingTakes(dir),
  release: releaseLine,
  teardown: teardownHere,
  dropRemote: (main, branch, id) => {
    let owner = null;
    let lane = null;
    try {
      lane = laneState(main).lane;
      owner = branchOwner(listClaims(main).filter((claim) => claim.id === id), { lane, branch });
    } catch {}
    const kept = keptFromOf(main, `refs/heads/${branch}`);
    if (kept && kept.branch === branch) return restoreKeptTip(main, branch, id, kept, { owner, lane });
    return dropRemoteBranch(main, branch, { owner });
  },
  forget: ownClaimForget,
};

export function handBackFinish(main, session, { id, other, status, steps = handBackSteps }) {
  const lines = [];
  const say = (line) => lines.push(`[end] ${line}`);
  const stop = (what, why) => {
    for (const line of lines) process.stdout.write(`${line}\n`);
    fail(`${what}: ${why}\nNothing more is removed and no end mark is written; fix that, then run this command again -- every step checks what is still there.`);
  };
  const handBack = { dir: handBackDir(main, id), branch: handBackBranch(id) };
  for (const dir of [session.dir, handBack.dir]) {
    const ended = steps.endTakes(dir);
    if (ended) say(`ended ${ended} background take${ended === 1 ? '' : 's'} in ${dir}`);
  }
  const released = steps.release(main, id);
  if (released.left?.length) stop(`the queue line of ${id} was not released`, released.left.join('; '));
  say(released.done?.[0] ?? `the queue line of ${id} is released`);
  try {
    say(steps.dropRemote(main, session.branch, id));
  } catch (error) {
    stop(`the branch ${session.branch} on origin`, error.message);
  }
  const worktree = steps.teardown(main, { dir: session.dir, branch: session.branch });
  if (worktree.left?.length) stop(`the worktree of ${id} (${session.dir}) was not removed`, worktree.left.join('; '));
  say(`removed the worktree ${session.dir}, its instance and the branch ${session.branch}${worktree.done?.length ? `: ${worktree.done.join('; ')}` : ''}`);
  const landed = judgeBranch(main, handBack.branch);
  const listed = worktreesOf(main).some((entry) => comparablePath(entry.path) === comparablePath(handBack.dir));
  if (landed === 'landed' || landed === 'gone') {
    if (listed || existsSync(handBack.dir) || landed === 'landed') {
      const hand = steps.teardown(main, handBack);
      if (hand.left?.length) stop(`the hand-back worktree ${handBack.dir} was not removed`, hand.left.join('; '));
      say(`removed the hand-back worktree ${handBack.dir} and its branch ${handBack.branch}`);
    }
  } else if (listed) {
    say(`the hand-back worktree ${handBack.dir} stays: its branch ${handBack.branch} ${landed === 'open' ? 'holds a change the base branch lacks' : 'cannot be judged'}`);
  }
  const forgot = steps.forget(main, id, session);
  if (forgot.error) stop(`the claim of ${id} on the coordination branch was not given up`, forgot.error);
  say(forgot.said ?? `the claim of ${id} is given up`);
  for (const line of lines) process.stdout.write(`${line}\n`);
  return { outcome: 'waits-for', waitsFor: other, status };
}

function endWaitsFor(root, state, lane, session, { id, other, note, filingLines }) {
  const recordPath = handBackRecordPath(state, lane, id);
  const verdict = waitsForVerdict(root, id, other, { record: readHandBackRecord(recordPath), session });
  if (verdict.phase === 1) {
    if (!note) fail(`--waits-for ${other} needs --note '<what the next taker needs>' -- the work is thrown away, the note is what survives.`);
    const started = handBackStart(root, { id, other, note, lane, otherStatus: verdict.otherStatus });
    if (started.line) writeTyped(recordPath, 'lane-handback', handBackRecordOf({ id, other, session, line: started.line, branch: started.branch, dir: started.dir }));
    fail(handBackRefusal(id, other, started));
  }
  const found = handBackFinish(root, session, { id, other, status: verdict.status });
  const mark = { ticket: id, ...found, session: session.session, at: new Date().toISOString() };
  writeEnd(laneFilePath(state, lane, 'end'), mark);
  rmSync(recordPath, { force: true });
  for (const line of filingLines) process.stdout.write(`${line}\n`);
  process.stdout.write(
    `end mark: ${id} waits-for (${other}) -- ${id} stands at \`${verdict.status}\` in its pool with ${other} in its depends; its claim, line, worktree, branch and instance are gone. ` +
      'The lane closes this pane once your report is written and goes on with its next ticket.\n',
  );
}

function sweepLandedInboxes(root, state) {
  try {
    const result = sweepInboxes(state, { files: false, lanes: new Set(), statusOf: statusReader(ticketsOnBase(root)) });
    for (const line of [...result.files.map(sweptFileWords), ...result.lines.map(sweptLineWords)]) process.stdout.write(`[end] ${line}\n`);
  } catch (error) {
    process.stderr.write(`[end] warning: the inboxes were not swept -- ${String(error?.message ?? error).split('\n')[0]}\n`);
  }
}

function main(argv) {
  migrateFlowState();
  try {
    end(argv);
  } catch (error) {
    if (!(error instanceof EndRefusal)) throw error;
    process.stderr.write(`[end] ${error.message}\n`);
    process.exit(1);
  }
}

const FLAGS = new Set(['--parked', '--filing', '--waits-for', '--note']);

const VALUED = new Set(['--waits-for', '--note']);

export function endArguments(argv) {
  const flags = [];
  const bare = [];
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) bare.push(arg);
    else {
      flags.push(arg);
      if (VALUED.has(arg)) {
        const value = argv[i + 1];
        values[arg] = value === undefined || value.startsWith('--') ? '' : value.trim();
        if (value !== undefined && !value.startsWith('--')) i++;
      }
    }
  }
  const id = bare[0];
  const other = values['--waits-for'] ?? null;
  const note = values['--note'] ?? null;
  const park = flags.includes('--parked');
  const filing = flags.includes('--filing');
  const usable =
    bare.length === 1 &&
    TICKET_ID.test(id) &&
    flags.every((flag) => FLAGS.has(flag)) &&
    new Set(flags).size === flags.length &&
    note !== '' &&
    (filing
      ? !park && other === null
      : other === null
        ? note === null
        : TICKET_ID.test(other) && !park);
  if (!usable) fail(USAGE());
  return { id, other, note, park, filing };
}

function end(argv) {
  const { id, other, note, park, filing } = endArguments(argv);
  const lane = envOf('LANE') ?? '';
  if (!LANE_ID.test(lane)) fail("only a lane's session ends by this command (FLOW_LANE is not set).");
  const root = mainRoot();
  const state = runtimeOf(root);
  if (filing) return endFiling(id, lane, root, state, note);
  const session = readSession(state, lane, id);
  if (other !== null) waitsForSession(session, id);
  const fetched = git(root, ['fetch', '-q', 'origin', baseBranch(root)]);
  if (fetched.status !== 0) fail(`git fetch origin ${baseBranch(root)} failed -- ${fetched.stderr.trim()}`);
  const filingLines = filingGate(root, lane, id, { plain: !park });
  if (other !== null) return endWaitsFor(root, state, lane, session, { id, other, note, filingLines });
  let found;
  if (park) {
    let queue;
    let queued;
    try {
      queue = fetchQueue(root).entries;
      queued = laneOf(existsSync(session.dir) ? session.dir : callerCheckout(root));
    } catch (error) {
      fail(`the merge queue cannot be read -- ${error.message}`);
    }
    found = parkMark(session, id, { status: statusOnBase(root, id), queue, lane: queued });
    const write = parkedRecordWrite(session, found);
    if (write.update) updateParked(root, lane, id, write.update);
    else addParked(root, lane, write.add);
  } else {
    found = verdict(root, session, id);
  }
  if (found.outcome === 'merged') {
    placeInBlock(root, id);
    process.stdout.write(`${fastForwardMain(root).line}\n`);
    sweepLandedInboxes(root, state);
  }
  if (found.outcome !== 'parked') {
    const left = dropLandedBranch(root, session.branch, id);
    if (left) process.stderr.write(`${left}\n`);
  }
  const temp = ticketTempOf(root, lane, id);
  const mark = {
    ticket: id,
    ...found,
    ...(found.outcome !== 'merged' && existsSync(temp) ? { temp } : {}),
    session: session.session,
    at: new Date().toISOString(),
  };
  const path = session.landing ? landingEndPath(state, lane) : laneFilePath(state, lane, 'end');
  writeEnd(path, mark);
  for (const line of filingLines) process.stdout.write(`${line}\n`);
  const what =
    found.outcome === 'parked'
      ? `number ${found.position} of the merge queue, ${found.head.slice(0, 9)}`
      : found.pr
        ? `pr #${found.pr}, ${found.commit.slice(0, 9)}`
        : found.commit?.slice(0, 9);
  if (found.outcome === 'merged') process.stdout.write(`[end] the lane removes ${temp} once it closes this pane.\n`);
  else if (mark.temp) process.stdout.write(`[end] ${temp} stays: the scratch of ${id} is kept for its next session.\n`);
  process.stdout.write(
    `end mark: ${id} ${found.outcome} (${what ?? found.status}) -- the lane closes this pane once your report is written.\n`,
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2).filter((arg) => arg !== '--'));
}
