// managed by the flow -- an update replaces this file
/**
 * Finds the open filings of a checkout, judges a filing branch against `origin/<base>`, and keeps the marker a filing
 * session stamps. A library, with no command line.
 *
 * A filing is a worktree on a `docs/tasks-*` branch that holds a commit `origin/<base>` lacks by patch (`git cherry`).
 * Its tickets are the ticket files `<id>/<id>.md` the branch adds. Its owner is the lane and session of its marker;
 * without a marker, the lane that reserved one of its tickets in RESERVED.json, with no session. A worktree stopped in a
 * rebase is read by the branch in `rebase-merge/head-name` or `rebase-apply/head-name`.
 *
 * FILING_BRANCH                   The pattern of a filing branch.
 * markerPath(gitDir)              The marker file, `flow-filing.json` in the worktree's git directory.
 * readMarker(gitDir)              The marker, through its schema `flow-filing`; null when missing, unreadable or not
 *                                 matching (said on stderr).
 * stampFiling(worktree, { lane, session, ticket })
 *                                 Writes the marker atomically and returns it; null when the git directory cannot be
 *                                 read. It keeps the marker's earlier tickets when lane and session are the same.
 * isFilingWorktree(worktree)      Whether the worktree's current branch is a filing branch.
 * sameLane(full, lane, host)      Whether `full` is `lane` or `<host>/<lane>`; `host` defaults to FLOW_TICKET_HOST or
 *                                 the machine's hostname.
 * judgeBranch(root, branch)       'landed' when every commit is on `origin/<base>` by patch, 'gone' when the branch no
 *                                 longer exists, 'open' when a commit is not, 'unknown' when git fails or
 *                                 `origin/<base>` does not resolve. Only 'landed' and 'gone' close a filing.
 * openFilings(root, { lane, session, fetch, host })
 *                                 Returns { filings, note }, each filing { worktree, branch, tickets, pushed, owner,
 *                                 unknown? }, owner { lane, session, source: 'marker' | 'reserved' | null }. `unknown`
 *                                 marks a branch judged 'unknown', kept open. `pushed`: `origin/<branch>` holds the tip.
 *                                 `fetch` fetches the base first; a failed fetch goes to `note` and the base is judged as
 *                                 it stands. `lane` keeps the filings that lane owns; `session` drops those whose marker
 *                                 names another session. No filings when `origin/<base>` does not resolve (said in
 *                                 `note`) or the worktree list fails.
 * filingWords(one)                One line naming a filing: worktree, branch, tickets, pushed or not.
 * landingStep(one)                The steps that land a filing: its own pull request, without the merge slot and the
 *                                 gate.
 * withoutOwner(filings, { handled, liveSession })
 *                                 The filings with tickets that nothing works on: not in `handled` and not owned by
 *                                 `liveSession`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { baseBranch, baseRef } from './base-branch.mjs';
import { NEW_FILES } from './names.mjs';
import { ID_PATTERN, TICKETS_PATH, TICKETS_PATH_SOURCE } from './read-tickets.mjs';
import { cleanGitEnvironment } from './slots.mjs';
import { readTypedOr, writeTyped } from './typed.mjs';
import { RESERVED_FILE, parseReserved, readCachedCoordination } from '../lanes/coordination.mjs';
import { machineName } from './queue-owners.mjs';

export const FILING_BRANCH = /^docs\/tasks-[a-z0-9][a-z0-9-]*$/;
const TICKET_FILE = new RegExp(`^${TICKETS_PATH_SOURCE}/([^/]+)/\\1\\.md$`);

function git(dir, args) {
  return spawnSync('git', ['--no-optional-locks', '-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...cleanGitEnvironment(process.env), GIT_TERMINAL_PROMPT: '0' },
    timeout: 60e3,
  });
}

const out = (dir, args) => {
  const run = git(dir, args);
  return run.status === 0 ? run.stdout.trim() : null;
};

export const markerPath = (gitDir) => join(gitDir, NEW_FILES.filing);

export const readMarker = (gitDir) => readTypedOr(markerPath(gitDir), 'flow-filing');

export function stampFiling(worktree, { lane, session, ticket }) {
  const gitDir = out(worktree, ['rev-parse', '--absolute-git-dir']);
  if (!gitDir) return null;
  const kept = readMarker(gitDir);
  const same = kept?.lane === lane && kept.session === (session ?? null);
  const mark = {
    lane,
    session: session ?? null,
    tickets: [...new Set([...(same ? kept.tickets : []), ticket])],
    at: new Date().toISOString(),
  };
  return writeTyped(markerPath(gitDir), 'flow-filing', mark);
}

export const isFilingWorktree = (worktree) => FILING_BRANCH.test(out(worktree, ['branch', '--show-current']) ?? '');

export const sameLane = (full, lane, host = machineName()) => full === lane || full === `${host}/${lane}`;

function reservedBy(root) {
  try {
    const text = readCachedCoordination(root).files[RESERVED_FILE] ?? '';
    return new Map(parseReserved(text).filter((entry) => entry.id).map((entry) => [entry.id, entry.lane]));
  } catch {
    return new Map();
  }
}

export function judgeBranch(root, branch) {
  if (out(root, ['rev-parse', '--verify', '-q', `${baseRef(root)}^{commit}`]) === null) return 'unknown';
  const ref = git(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
  if (ref.error || ref.status === null) return 'unknown';
  if (ref.status !== 0) return 'gone';
  const run = git(root, ['cherry', baseRef(root), `refs/heads/${branch}`]);
  if (run.error || run.status !== 0) return 'unknown';
  return run.stdout.split('\n').some((line) => line.startsWith('+')) ? 'open' : 'landed';
}

function rebasingBranch(path) {
  const gitDir = out(path, ['rev-parse', '--absolute-git-dir']);
  if (!gitDir) return undefined;
  for (const folder of ['rebase-merge', 'rebase-apply']) {
    try {
      return readFileSync(join(gitDir, folder, 'head-name'), 'utf8').trim().replace(/^refs\/heads\//, '');
    } catch {
      continue;
    }
  }
  return undefined;
}

function worktreesOf(root) {
  const run = git(root, ['worktree', 'list', '--porcelain']);
  if (run.status !== 0) return [];
  return run.stdout
    .split(/\n\n+/)
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)?.[1],
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1],
      detached: /^detached$/m.test(block),
    }))
    .map((one) => (one.path && !one.branch && one.detached ? { ...one, branch: rebasingBranch(one.path) } : one))
    .filter((one) => one.path && FILING_BRANCH.test(one.branch ?? ''));
}

export function openFilings(root, { lane = null, session = null, fetch = false, host = machineName() } = {}) {
  let note = null;
  if (fetch) {
    const fetched = git(root, ['fetch', '-q', 'origin', baseBranch(root)]);
    if (fetched.status !== 0) note = `git fetch origin ${baseBranch(root)} failed (${fetched.stderr.trim().split('\n')[0]}) -- judged against ${baseRef(root)} as it stands`;
  }
  if (out(root, ['rev-parse', '--verify', '-q', `${baseRef(root)}^{commit}`]) === null) return { filings: [], note: note ?? `${baseRef(root)} is unknown here` };
  const reserved = reservedBy(root);
  const filings = [];
  for (const { path, branch } of worktreesOf(root)) {
    if (!existsSync(path)) continue;
    const judged = judgeBranch(root, branch);
    if (judged === 'landed' || judged === 'gone') continue;
    const added = (out(root, ['diff', '--name-only', '--diff-filter=A', `${baseRef(root)}...refs/heads/${branch}`, '--', TICKETS_PATH]) ?? '')
      .split('\n')
      .map((file) => TICKET_FILE.exec(file)?.[1])
      .filter((id) => id && ID_PATTERN.test(id));
    const gitDir = out(path, ['rev-parse', '--absolute-git-dir']);
    const marker = gitDir ? readMarker(gitDir) : null;
    const tickets = [...new Set([...added, ...(marker?.tickets ?? []).filter((id) => added.includes(id))])];
    const reservedLane = tickets.map((id) => reserved.get(id)).find(Boolean) ?? null;
    const owner = marker?.lane
      ? { lane: marker.lane, session: marker.session, source: 'marker' }
      : reservedLane
        ? { lane: reservedLane, session: null, source: 'reserved' }
        : { lane: null, session: null, source: null };
    const tip = out(root, ['rev-parse', `refs/heads/${branch}`]);
    const remote = out(root, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`]);
    const pushed = Boolean(remote) && (remote === tip || git(root, ['merge-base', '--is-ancestor', tip, remote]).status === 0);
    filings.push({ worktree: path, branch, tickets, pushed, owner, ...(judged === 'unknown' ? { unknown: true } : {}) });
  }
  const mine = filings.filter((one) => {
    if (lane && !(one.owner.lane && sameLane(one.owner.lane, lane, host))) return false;
    if (session && one.owner.source === 'marker' && one.owner.session !== session) return false;
    return true;
  });
  return { filings: mine, note };
}

export const filingWords = (one) =>
  `${one.worktree} on ${one.branch}, ${one.tickets.length ? `tickets ${one.tickets.join(', ')}` : 'no ticket file of its own'}, ${one.pushed ? 'pushed' : 'not pushed'}`;

export function landingStep(one) {
  return (
    `from ${one.worktree}: \`git push -u origin HEAD\`, \`gh pr create --fill\`, then ` +
    '`git switch --detach && gh pr merge <number> --rebase --delete-branch --match-head-commit "$(git rev-parse HEAD)"` ' +
    '(.claude-flow/rules/flow/2-tickets/01-filing.md); no merge slot, no gate: the push takes the ticket check'
  );
}

export function withoutOwner(filings, { handled = new Set(), liveSession = null } = {}) {
  return filings.filter((one) => one.tickets.length && !handled.has(one.worktree) && !(liveSession && one.owner.session === liveSession));
}
