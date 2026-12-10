#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Records the agents' API calls in the tickets. In pre-commit it reads Claude Code's session transcripts on this
 * machine and adds every complete API call made on the branch being committed to that branch's ticket, in its
 * `## Agent Breakdown`, staged with the commit; a commit changes no other ticket.
 *
 *   record-agent-tokens.mjs                         pre-commit run
 *   record-agent-tokens.mjs --post-commit           post-commit run
 *
 * Pre-commit run:
 * - A call on another branch that still exists waits for a commit on that branch; one on a deleted branch is counted
 *   and written nowhere; one on a branch without a ticket ID belongs to no ticket.
 * - A run whose account cannot be determined is recorded with `—` as its account.
 * - A partial commit records nothing; its calls wait for the next full commit.
 * - The ledger `.git/flow-agent-tokens.json`, shared by every worktree of the clone, keeps what was counted, read and
 *   written through its schema `flow-agent-tokens`: one that does not match records nothing, naming the file and the
 *   field. The first run only starts it: the calls already in the transcripts count as recorded.
 * - A run holds the ledger under the lock `.git/flow-agent-tokens.json.lock`, taken over once older than five minutes.
 *   A run that waits longer than a minute records nothing; its calls wait for the next commit.
 * - The rows a commit adds stay pending in the ledger until a commit holds them, also after a later hook step refused
 *   the commit. A pending write of another ticket is taken out of the index and the working tree, unless its branch is
 *   checked out in another worktree: there it stays, so that worktree's next commit books none of its calls twice.
 *
 * --post-commit  Marks the calls of every pending write that HEAD holds as recorded.
 *
 * Environment: CLAUDE_CONFIG_DIR is where the transcripts and the account are read; FLOW_AGENT_TRANSCRIPTS names the
 * transcripts folder instead; FLOW_AGENT_NOW sets the clock (an ISO time).
 *
 * Exit 0, also on an error: the pre-commit run never blocks.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, envOf, stateFileExists } from '../lib/names.mjs';
import { readTyped, writeTyped } from '../lib/typed.mjs';
import { ticketIdsFromBranch } from '../lib/branch-tickets.mjs';
import { ticketPathOf } from '../lib/read-tickets.mjs';
import { accountAt, noteAccount, readAccount, readTimeline } from '../lanes/usage.mjs';
import { RUNTIME_FOLDER } from '../lib/runtime.mjs';
import { listRuns, readRun, transcriptsDir } from '../lib/agent-transcripts.mjs';
import { TargetError, withFileLock } from '../lib/slots.mjs';
import {
  canonical,
  entriesFromCalls,
  mergeEntries,
  readBreakdown,
  withoutBreakdown,
  writeBreakdown,
} from '../lib/agent-breakdown.mjs';

export const LEDGER_NAME = FILES.agentTokens;
export const LOCK_TIMEOUT_MS = 60_000;
const LOCK_STALE_MS = 5 * 60_000;
const say = (message) => process.stdout.write(`[agent-tokens] ${message}\n`);

function gitIn(root, env) {
  const run = (args, input) =>
    execFileSync('git', args, {
      cwd: root,
      env,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  const attempt = (args, input) => {
    try {
      return run(args, input);
    } catch {
      return null;
    }
  };
  return { run, attempt };
}

const toLf = (text) => text.replace(/\r\n/g, '\n');
const rowsOf = (text) => {
  if (text === null) return null;
  try {
    return canonical(readBreakdown(toLf(text)));
  } catch {
    return null;
  }
};

function addIds(target, rel, ids) {
  target[rel] = [...new Set([...(target[rel] ?? []), ...ids])];
}

function mergeIdMaps(target, source) {
  for (const [rel, ids] of Object.entries(source)) addIds(target, rel, ids);
}

// The ledger through its schema 'flow-agent-tokens'; one that is no JSON or does not match throws, and nothing is recorded.
const readLedger = (path) => (stateFileExists(path) ? readTyped(path, 'flow-agent-tokens') : null);

const saveLedger = (path, ledger) => writeTyped(path, 'flow-agent-tokens', ledger);

function collectCalls(dir, now) {
  const runs = listRuns(dir);
  const byId = new Map();
  const occurrences = [];
  for (const run of runs) {
    let result;
    try {
      result = readRun(run, { now });
    } catch (err) {
      say(`${run.rel} not readable (${err.message}) -- its calls wait`);
      continue;
    }
    result.notices.forEach(say);
    for (const call of result.calls) {
      occurrences.push([run.rel, call.id]);
      if (byId.has(call.id)) continue;
      byId.set(call.id, {
        ...call,
        run: run.run,
        rel: run.rel,
        kind: run.kind,
        description: result.description,
        workflow: run.workflow,
      });
    }
  }
  return { calls: [...byId.values()], occurrences, liveRels: new Set(runs.map((r) => r.rel)) };
}

function idsOf(calls) {
  const ids = {};
  for (const call of calls) addIds(ids, call.rel, [call.id]);
  return ids;
}

function registerCopies(occurrences, countMap) {
  const sets = new Map(Object.entries(countMap).map(([rel, ids]) => [rel, new Set(ids)]));
  const all = new Set(Object.values(countMap).flat());
  for (const [rel, id] of occurrences) {
    if (!all.has(id)) continue;
    if (!sets.has(rel)) sets.set(rel, new Set());
    sets.get(rel).add(id);
  }
  for (const [rel, set] of sets) countMap[rel] = [...set];
}

function counted(ledger, dir) {
  if (!ledger.dirs[dir]) ledger.dirs[dir] = { counted: {} };
  return ledger.dirs[dir].counted;
}

function commitHolds(git, pending) {
  const refs = [];
  if (git.attempt(['rev-parse', '--verify', '--quiet', `refs/heads/${pending.branch}`]) !== null) {
    refs.push(pending.branch);
  }
  refs.push('HEAD');
  const recent = git.attempt([
    'log',
    '--branches',
    '--tags',
    '--remotes',
    '-n',
    '30',
    '--format=%H',
    '--',
    pending.path,
  ]);
  refs.push(...(recent ?? '').split('\n').filter(Boolean));
  return refs.some((ref) => rowsOf(git.attempt(['show', `${ref}:${pending.path}`])) === pending.rows);
}

function stage(git, path, text) {
  const listed = git.attempt(['ls-files', '-s', '--', path])?.trim();
  if (!listed) return;
  const sha = git.run(['hash-object', '-w', '--stdin'], text).trim();
  git.run(['update-index', '--cacheinfo', `${listed.split(/\s+/)[0]},${sha},${path}`]);
}

function writeWorktree(file, additions) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  const crlf = text.includes('\r\n');
  const body = toLf(text);
  let updated;
  try {
    updated = writeBreakdown(body, mergeEntries(readBreakdown(body), additions));
    if (withoutBreakdown(updated) !== withoutBreakdown(body)) throw new Error('the rest of the ticket would change');
  } catch (err) {
    say(`${file}: working tree left as it is (${err.message}); the index holds the new rows`);
    return;
  }
  writeFileSync(file, crlf ? updated.replace(/\n/g, '\r\n') : updated);
}

function confirmCommitted(git, ledger) {
  const open = [];
  for (const p of ledger.pending) {
    if (rowsOf(git.attempt(['show', `HEAD:${p.path}`])) === p.rows) {
      mergeIdMaps(counted(ledger, p.dir), p.ids);
    } else open.push(p);
  }
  ledger.pending = open;
}

const ticketOfPath = (path) => basename(path, '.md');

function withoutWrite(head, current) {
  const body = toLf(current);
  try {
    if (head !== null && writeBreakdown(toLf(head), readBreakdown(body)) === body) {
      return { exact: true, text: toLf(head) };
    }
    return { exact: false, text: writeBreakdown(body, head === null ? [] : readBreakdown(toLf(head))) };
  } catch {
    return null;
  }
}

function stageHead(git, path) {
  const listed = git.attempt(['ls-files', '-s', '--', path])?.trim();
  const sha = git.attempt(['rev-parse', `HEAD:${path}`])?.trim();
  if (!listed || !sha) return;
  git.run(['update-index', '--cacheinfo', `${listed.split(/\s+/)[0]},${sha},${path}`]);
}

function withdraw(git, root, branch, p) {
  const head = git.attempt(['show', `HEAD:${p.path}`]);
  const stays = [];
  let withdrawn = false;
  const inIndex = git.attempt(['show', `:${p.path}`]);
  if (rowsOf(inIndex) === p.rows) {
    const back = withoutWrite(head, inIndex);
    if (back === null) stays.push('staged');
    else {
      if (back.exact) stageHead(git, p.path);
      else stage(git, p.path, back.text);
      withdrawn = true;
    }
  }
  const file = join(root, p.path);
  const inWorktree = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (rowsOf(inWorktree) === p.rows) {
    const back = withoutWrite(head, inWorktree);
    if (back === null) stays.push('in the working tree');
    else {
      writeFileSync(file, inWorktree.includes('\r\n') ? back.text.replace(/\n/g, '\r\n') : back.text);
      withdrawn = true;
    }
  }
  const ticket = ticketOfPath(p.path);
  if (stays.length) {
    say(
      `${ticket}: a pending write of ${p.branch} stays ${stays.join(' and ')} -- its breakdown at HEAD is not in shape; check what ${branch} stages`,
    );
  } else if (withdrawn) {
    say(`${ticket}: a pending write of ${p.branch} withdrawn -- not staged for ${branch}`);
  }
}

function branchesCheckedOut(git) {
  const listed = git.attempt(['worktree', 'list', '--porcelain']) ?? '';
  const branches = new Set();
  for (const block of listed.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (path && branch && !/^prunable\b/m.test(block) && existsSync(path)) branches.add(branch);
  }
  return branches;
}

function reconcile(git, ledger, branch, root, ownTicket) {
  const kept = [];
  const elsewhere = [];
  const checkedOut = branchesCheckedOut(git);
  for (const p of ledger.pending) {
    if (commitHolds(git, p)) {
      mergeIdMaps(counted(ledger, p.dir), p.ids);
      continue;
    }
    if (p.branch !== branch && checkedOut.has(p.branch)) {
      elsewhere.push(p);
      continue;
    }
    if (ticketOfPath(p.path) !== ownTicket) {
      withdraw(git, root, branch, p);
      continue;
    }
    const inIndex = git.attempt(['show', `:${p.path}`]);
    if (rowsOf(inIndex) === p.rows) {
      kept.push({ ...p, branch });
      continue;
    }
    const file = join(root, p.path);
    const inWorktree = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (inIndex !== null && rowsOf(inWorktree) === p.rows) {
      stage(git, p.path, writeBreakdown(toLf(inIndex), readBreakdown(toLf(inWorktree))));
      kept.push({ ...p, branch });
    }
  }
  return { kept, elsewhere };
}

function branchExistsChecker(git) {
  const cache = new Map();
  return (name) => {
    if (!cache.has(name)) {
      cache.set(name, git.attempt(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]) !== null);
    }
    return cache.get(name);
  };
}

function bookedEntries(ticket, calls, timeline, hookAccount) {
  const booked = calls.map((call) => ({
    ...(call.kind === 'main' ? { ...call, description: ticket } : call),
    account: accountAt(timeline, Date.parse(call.at), hookAccount),
  }));
  const unknown = booked.filter((call) => !call.account);
  if (unknown.length) {
    const runs = [...new Set(unknown.map((call) => call.run))].join(', ');
    say(`${ticket}: the account of the session cannot be determined -- run(s) ${runs} recorded with "—" as the account`);
  }
  return entriesFromCalls(booked);
}

function plan(git, calls, done, branch, branchExists, timeline, hookAccount) {
  const byTicket = new Map();
  const dropped = new Map();
  for (const call of calls) {
    if (!call.complete || done.has(call.id)) continue;
    const [ticket] = ticketIdsFromBranch(call.branch);
    if (!ticket) continue;
    if (call.branch !== branch) {
      if (branchExists(call.branch)) continue;
      const key = `${ticket}\u0000${call.branch}`;
      if (!dropped.has(key)) dropped.set(key, { ticket, branch: call.branch, calls: [] });
      dropped.get(key).calls.push(call);
      continue;
    }
    if (!byTicket.has(ticket)) byTicket.set(ticket, []);
    byTicket.get(ticket).push(call);
  }
  const writes = [];
  for (const [ticket, ticketCalls] of byTicket) {
    const path = ticketPathOf(ticket);
    const current = git.attempt(['show', `:${path}`]);
    if (current === null) {
      say(`${ticket}: not in the index -- ${ticketCalls.length} calls wait for a commit where it is`);
      continue;
    }
    const additions = bookedEntries(ticket, ticketCalls, timeline, hookAccount);
    try {
      const merged = mergeEntries(readBreakdown(toLf(current)), additions);
      const next = writeBreakdown(toLf(current), merged);
      if (rowsOf(next) !== canonical(merged)) {
        throw new Error('the written entries do not read back');
      }
      if (withoutBreakdown(next) !== withoutBreakdown(toLf(current))) {
        throw new Error('the rest of the ticket would change');
      }
      writes.push({ ticket, path, next, additions, ids: idsOf(ticketCalls), count: ticketCalls.length });
    } catch (err) {
      say(`${ticket}: not recorded (${err.message})`);
    }
  }
  return { writes, dropped: [...dropped.values()] };
}

export function accountIdOf(env) {
  try {
    return readAccount(env)?.id;
  } catch {
    return undefined;
  }
}

function stateOf(root, git, env) {
  const hookAccount = accountIdOf(env);
  const state = join(dirname(resolve(root, git.run(['rev-parse', '--git-common-dir']).trim())), RUNTIME_FOLDER);
  if (hookAccount) noteAccount(state, readAccount(env));
  return { hookAccount, timeline: readTimeline(state) };
}

export function record({ argv = process.argv.slice(2), env = process.env, cwd = process.cwd(), lockTimeoutMs = LOCK_TIMEOUT_MS } = {}) {
  const root = gitIn(cwd, env).run(['rev-parse', '--show-toplevel']).trim();
  const git = gitIn(root, env);
  const ledgerPath = join(resolve(root, git.run(['rev-parse', '--git-common-dir']).trim()), LEDGER_NAME);
  let locked = false;
  try {
    return withFileLock(
      ledgerPath,
      () => {
        locked = true;
        return recordLocked({ argv, env, root, git, ledgerPath });
      },
      { timeoutMs: lockTimeoutMs, staleMs: LOCK_STALE_MS },
    );
  } catch (err) {
    if (locked || !(err instanceof TargetError)) throw err;
    say(`the ledger is in use by another commit -- the calls wait for the next commit (${err.message})`);
    return 0;
  }
}

function recordLocked({ argv, env, root, git, ledgerPath }) {
  const dir = transcriptsDir(root, env);
  const ledger = readLedger(ledgerPath);
  const now = envOf('AGENT_NOW', env) ? Date.parse(envOf('AGENT_NOW', env)) : Date.now();

  if (argv.includes('--post-commit')) {
    if (!ledger?.pending.length) return 0;
    confirmCommitted(git, ledger);
    saveLedger(ledgerPath, ledger);
    return 0;
  }
  if (!existsSync(dir)) return 0;
  if (env.GIT_INDEX_FILE && basename(env.GIT_INDEX_FILE).startsWith('next-index')) {
    say('partial commit -- the calls wait for the next full commit');
    return 0;
  }

  const { calls, occurrences, liveRels } = collectCalls(dir, now);
  if (!ledger) {
    const startedAt = new Date(now).toISOString();
    saveLedger(ledgerPath, { version: 2, startedAt, dirs: { [dir]: { counted: idsOf(calls) } }, pending: [] });
    say(`ledger started for this clone: the ${calls.length} agent calls already in the transcripts count as recorded, so only later calls reach a ticket's Agent Breakdown; nothing to do.`);
    return 0;
  }
  if (!ledger.dirs[dir]) ledger.dirs[dir] = { counted: idsOf(calls.filter((c) => c.at < ledger.startedAt)) };

  const symbolicRef = git.attempt(['symbolic-ref', '-q', 'HEAD'])?.trim();
  const branch = symbolicRef?.startsWith('refs/heads/') ? symbolicRef.slice('refs/heads/'.length) : 'HEAD';
  const [ownTicket] = ticketIdsFromBranch(branch);
  const { kept, elsewhere } = reconcile(git, ledger, branch, root, ownTicket);
  registerCopies(occurrences, counted(ledger, dir));
  const done = new Set(Object.values(counted(ledger, dir)).flat());
  for (const p of kept) for (const ids of Object.values(p.ids)) ids.forEach((id) => done.add(id));
  const { hookAccount, timeline } = stateOf(root, git, env);
  const { writes, dropped } = plan(git, calls, done, branch, branchExistsChecker(git), timeline, hookAccount);
  for (const d of dropped) {
    mergeIdMaps(counted(ledger, dir), idsOf(d.calls));
    say(`${d.ticket}: ${d.calls.length} calls of ${d.branch}, a branch that no longer exists, dropped`);
  }

  for (const rel of Object.keys(counted(ledger, dir))) if (!liveRels.has(rel)) delete counted(ledger, dir)[rel];
  const pending = kept.filter((p) => !writes.some((w) => w.path === p.path));
  for (const w of writes) {
    const ids = {};
    const previous = kept.find((p) => p.path === w.path);
    if (previous) mergeIdMaps(ids, previous.ids);
    mergeIdMaps(ids, w.ids);
    pending.push({ dir, branch, path: w.path, rows: rowsOf(w.next), ids });
  }
  ledger.pending = [...elsewhere, ...pending];
  saveLedger(ledgerPath, ledger);

  for (const w of writes) {
    stage(git, w.path, w.next);
    writeWorktree(join(root, w.path), w.additions);
    const runs = new Set(w.additions.map((a) => a.run)).size;
    say(`${w.ticket}: ${w.count} calls from ${runs} runs recorded`);
  }
  return 0;
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    process.exitCode = record() ?? 0;
  } catch (err) {
    say(`not recorded: ${err.message}`);
  }
}
