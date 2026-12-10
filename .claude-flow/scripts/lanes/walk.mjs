#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Opens and ends the worktree of a walk (needs-input or uat), and tells a UAT which environment it runs against, or
 * that it runs locally, and whether a deploy has reset it.
 *
 * open <needs-input|uat> [<subject>]
 *   Fetches origin. Makes ../<project>-walk-<walk>-<subject slug> next to the main
 *   checkout, or a time stamp in place of the slug when there is no subject, on a new branch
 *   docs/<walk>-<YYYY-MM-DD-HHMMSS> from origin/<base>. Copies .claude/settings.local.json, runs the setup hook,
 *   starts no sandbox instance, and prints `EnterWorktree path: <dir>`. The worktree's marker holds the walk, the
 *   subject, the branch, the calling session, the start time and, when FLOW_LANE is unset, the caller's lane.
 *
 * run <needs-input|uat> <subject> --session <uuid> --name <name>
 *   Opens the walk like `open`, keeps the session, the name and this tmux window in the marker, then runs
 *   `claude --dangerously-skip-permissions --remote-control <name> --name <name> --session-id <uuid>
 *   /flow:<walk> <subject>` in the worktree without FLOW_LANE and exits with its status. A bad argument or a failed
 *   step prints the error and holds the window until Enter (exit 1). If claude does not start, the worktree stays,
 *   to be ended with `end <dir>`.
 *
 * end [<walk worktree>] [--force]
 *   Ends the walk in the named worktree, or in the current directory. It refuses and removes nothing when FLOW_LANE
 *   is set, outside a walk's worktree, when another user owns folders in it, on uncommitted changes, or on work not
 *   merged into origin/<base>. A pull request merged at the tip counts as merged. --force discards the changes and
 *   the unmerged work. Otherwise end removes the worktree and the local branch. It deletes the branch on origin, with
 *   a lease, when the branch's tip there heads a pull request merged into the base branch, and it releases the
 *   merge-queue line of the worktree's lane. Anything it cannot remove or release prints as
 *   `left: <what> <why> -- <command that settles it>` (exit 1). Without a left: line, end closes the tmux window
 *   `run` started when it runs in that window. It tells any other session that `run` started to close, and tells a
 *   session that used `open` to go on.
 *
 * uat [--since <iso time>]
 *   `uat:` in config.project.yaml names the environment a UAT runs against; it is a setting, not the ticket status of
 *   that name. With it, uat prints `a UAT runs against <environment>: <url>`. If `uat.deploy` names a `workflow` and
 *   what it `resets`, uat asks `gh run list` for a run of that workflow that is running now or has finished since
 *   --since. Without --since it uses the start time in this worktree's marker; with no marker, only a running deploy
 *   counts. Its last line is `checked: <time> -- pass it as --since before the next point`. Without `uat:`, or
 *   without config.project.yaml, uat prints `a UAT runs locally -- ...`, asks gh nothing and exits 0: the acceptance
 *   runs in the walk's worktree, which has no instance.
 *
 * A subject is a ticket ID <prefix>-<n>, or a block name; never an option (`-` first). open and run refuse while the
 * walk's folder exists. If a step fails, they remove what they made.
 *
 * Exit codes: 0 done (uat: no deploy, or a local UAT); 1 a refusal, a failed step or a left: line (uat: an unreadable
 * config.project.yaml, a `uat:` without environment and url, not inside the repository, or gh failed); 2 an unknown
 * verb or a bad --since; 3 uat: a deploy is running or has run since --since.
 */
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { envOf, withoutFlowEnv } from '../lib/names.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { sessionIdOf } from '../lib/lane-store.mjs';
import { flowCommand } from '../lib/roots.mjs';
import { configFileOf, hasFlowConfig, readFlowConfig } from '../lib/flow-config.mjs';
import { TargetError, canonical, gitPaths, isLinkedWorktree, mainCheckoutRoot } from '../lib/slots.mjs';
import { baseBranch } from '../lib/base-branch.mjs';
import { askGitHub, planSteps, readMarker, runPlanStep, targetDirFor, teardownWorktree, writeMarker } from '../lib/worktrees.mjs';
import { RefusalError as SlotRefusalError, laneOf, releaseSlot, slotState } from './merge-slot.mjs';
import { remoteNamed } from './session.mjs';
import { RefusalError } from './ticket-start.mjs';

export const WALKS = ['needs-input', 'uat'];
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEPLOY_RUNS = 20;
const USAGE = [
  `usage: ${flowCommand('lanes/walk.mjs')} open <needs-input|uat> [<ticket-id>|<block name>]`,
  `       ${flowCommand('lanes/walk.mjs')} run <needs-input|uat> <ticket-id>|<block name> --session <uuid> --name <name>`,
  `       ${flowCommand('lanes/walk.mjs')} end [<walk worktree>] [--force]`,
  `       ${flowCommand('lanes/walk.mjs')} uat [--since <iso time>]`,
].join('\n');

const stamp = (at) => at.toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '');
const clock = (iso) => new Date(iso).toTimeString().slice(0, 5);
const slugOf = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const walkFolder = (walk, subject, at = new Date()) => `walk-${walk}-${subject ? slugOf(subject) : stamp(at)}`;
export const walkDirOf = (mainRoot, walk, subject) => targetDirFor(mainRoot, walkFolder(walk, subject));
export const subjectOk = (subject) => typeof subject === 'string' && subject.trim() !== '' && subject === subject.trim() && !subject.startsWith('-');
export const walkBranch = (walk, at = new Date()) => `docs/${walk}-${stamp(at)}`;

const say = (line) => process.stdout.write(`${line}\n`);

function git(root, args) {
  return spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
}

function openerLane(mainRoot) {
  if (envOf('LANE')) return null;
  try {
    return laneOf(mainRoot);
  } catch (error) {
    if (error instanceof SlotRefusalError) return null;
    throw error;
  }
}

export function openWalk(mainRoot, walk, subject, { session = null, opener = false, name = null, window = null, at = new Date() } = {}) {
  if (!WALKS.includes(walk)) throw new TargetError(`no walk "${walk}" -- a walk is ${WALKS.join(' or ')}.\n${USAGE}`);
  if (subject && !subjectOk(subject)) throw new TargetError(`"${subject}" is no ticket ID and no block name.\n${USAGE}`);
  const folder = walkFolder(walk, subject, at);
  const dir = targetDirFor(mainRoot, folder);
  if (existsSync(dir)) {
    throw new TargetError(
      `${dir} exists already -- a walk${subject ? ` of ${subject}` : ''} works there, or ended without \`walk.mjs end\`. Finish it there, or end it with: ${flowCommand('lanes/walk.mjs')} end ${dir}`,
    );
  }
  const branch = walkBranch(walk, at);
  const { steps } = planSteps({ mainRoot, name: folder, branch, instance: false });
  let created = false;
  const undo = () => {
    if (!created) return;
    git(mainRoot, ['worktree', 'remove', '--force', dir]);
    git(mainRoot, ['branch', '-D', branch]);
    process.stderr.write(`removed the half-made worktree ${dir} and its branch ${branch}\n`);
  };
  for (const step of steps) {
    let outcome;
    try {
      outcome = runPlanStep(step);
      if (outcome.ok && step.creates) {
        created = true;
        writeMarker(dir, { walk, subject: subject ?? null, branch, session, lane: opener ? openerLane(mainRoot) : null, name, window, started: at.toISOString() });
      }
    } catch (error) {
      undo();
      throw error;
    }
    if (!outcome.ok) {
      undo();
      throw new TargetError(`\`${step.cmd} ${step.args.join(' ')}\` failed (exit ${outcome.status ?? 'without a status'}) -- nothing is left of the walk.`);
    }
  }
  return { dir, branch };
}

export const walkClaudeArgs = ({ walk, subject, session, name }) => [
  '--dangerously-skip-permissions',
  ...remoteNamed(name),
  '--session-id',
  session,
  `/flow:${walk} ${subject}`,
];

function claude(dir, { walk, subject, session, name }) {
  const env = withoutFlowEnv(process.env, 'LANE');
  return spawnSync('claude', walkClaudeArgs({ walk, subject, session, name }), { cwd: dir, env, stdio: 'inherit' });
}

function waitForEnter() {
  process.stderr.write('\nPress Enter to close this window.\n');
  spawnSync('sh', ['-c', 'read _'], { stdio: 'inherit' });
}

function ownWindow() {
  const pane = process.env.TMUX_PANE;
  if (!pane) return null;
  const shown = spawnSync('tmux', ['display-message', '-p', '-t', pane, '#{window_id}'], { encoding: 'utf8' });
  return shown.status === 0 ? shown.stdout.trim() || null : null;
}

const REMOTE_TIMEOUT_MS = 60_000;
const remoteGit = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: REMOTE_TIMEOUT_MS });
const reasonOf = (run) => {
  if (run.error) return run.error.code === 'ETIMEDOUT' ? `no answer within ${REMOTE_TIMEOUT_MS / 1000} s` : run.error.message;
  const lines = String(run.stderr ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.find((line) => /^(!|error:|fatal:)/.test(line)) ?? lines.at(-1) ?? `exit ${run.status ?? 'without a status'}`;
};

export function dropMergedRemote(root, branch, { gh = 'gh' } = {}) {
  const nothing = { done: [], left: [] };
  if (!branch) return nothing;
  const listed = remoteGit(root, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]);
  if (listed.status !== 0 || listed.error) {
    const seen = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]);
    if (seen.status !== 0) return nothing;
    return {
      done: [],
      left: [
        `the branch ${branch} on origin could not be read (git ls-remote: ${reasonOf(listed)}), so it stays -- once origin answers: git push origin --delete ${branch}, if its pull request merged at its tip`,
      ],
    };
  }
  const tip = listed.stdout.trim().split(/\s+/)[0] ?? '';
  if (!tip) return nothing;
  const keep = (why) => ({
    done: [],
    left: [`the branch ${branch} on origin (${tip.slice(0, 8)}) stays: ${why} -- once that is settled: git push origin --delete ${branch}`],
  });
  const reply = askGitHub(root, branch, { gh });
  if (reply.unavailable) return keep(`could not ask GitHub (${reply.unavailable})`);
  const baseName = baseBranch(root);
  const merged = reply.pulls.filter((pull) => pull.state === 'MERGED' && pull.baseRefName === baseName);
  const pull = merged.find((candidate) => candidate.headRefOid === tip);
  if (!pull) {
    if (!merged.length) return keep(`GitHub knows no merged pull request of it into ${baseName}`);
    const heads = merged.map((other) => `#${other.number} at ${String(other.headRefOid).slice(0, 8)}`).join(', ');
    return keep(`its tip is the head of no pull request merged into ${baseName} (${heads})`);
  }
  const pushed = remoteGit(root, ['push', '-q', `--force-with-lease=refs/heads/${branch}:${tip}`, 'origin', '--delete', branch]);
  if (pushed.status !== 0 || pushed.error) return keep(`the delete was refused (${reasonOf(pushed)})`);
  return { done: [`deleted the branch ${branch} on origin, the head of merged pull request #${pull.number}`], left: [] };
}

export async function endWalk(dir, { force = false, log = say, gh = 'gh' } = {}) {
  if (envOf('LANE')) {
    throw new TargetError(`FLOW_LANE=${envOf('LANE')} is set: a walk runs without a lane, and only the walk's own session ends it.`);
  }
  const here = gitPaths(dir);
  if (!here || !isLinkedWorktree(here)) {
    throw new TargetError(`${dir} is no walk's worktree -- run it inside the walk's worktree, or name that worktree.\n${USAGE}`);
  }
  const root = canonical(here.root);
  const marker = readMarker(root);
  if (!marker?.walk) throw new TargetError(`${root} is no walk's worktree: its marker names no walk.`);
  const mainRoot = mainCheckoutRoot(root);
  const lane = laneOf(root);
  process.chdir(mainRoot);
  const result = teardownWorktree({ mainRoot, commonDir: here.commonDir, dir: root, branch: marker.branch, slot: null, force, gh, log });
  if (result.refusal) throw new TargetError(result.refusal);
  const remote = dropMergedRemote(mainRoot, marker.branch, { gh });
  for (const line of remote.done) log(line);
  result.left.push(...remote.left);
  try {
    if (slotState(mainRoot, lane).position !== -1) {
      const released = await releaseSlot(mainRoot, { lane, all: true });
      log(`${lane} ${released.status === 'released' ? 'released the merge slot' : 'left the merge queue'}`);
    }
  } catch (error) {
    if (!(error instanceof SlotRefusalError)) throw error;
    result.left.push(`the merge queue line of ${lane}: ${error.message.split('\n')[0]} -- ${flowCommand('lanes/merge-slot.mjs')} release --all`);
  }
  return { ...result, marker };
}

// Only a session the walk started itself (`walk.mjs run`, which names it) is told to close; one that opened the walk
// by hand (`walk.mjs open`) goes on with its own work.
export function endWords(marker, window) {
  if (!marker?.name) return { line: 'the walk is ended; its worktree is gone -- this session goes on.', kill: null };
  if (marker.window && window === marker.window) return { line: `the walk is ended; closing its tmux window "${marker.name}".`, kill: marker.window };
  return { line: 'the walk is ended; this session has nothing left to do -- close it.', kill: null };
}

/** The project's UAT environment, `uat` of config.project.yaml; null without that file or without `uat:`, when a UAT runs locally. */
export function readUatSetting(root) {
  const path = configFileOf(root);
  if (!hasFlowConfig(root)) return null;
  let uat;
  try {
    uat = readFlowConfig(root)?.uat;
  } catch (error) {
    throw new TargetError(`${path} cannot be read (${error.message}): it names the environment a UAT runs against.`);
  }
  return uat ?? null;
}

export function deployLines(uat, runs, since) {
  const name = uat.environment;
  const reset = uat.deploy.resets;
  const running = runs.filter((run) => run.status !== 'completed');
  const ran = runs.filter(
    (run) => run.status === 'completed' && run.conclusion !== 'skipped' && since && Date.parse(run.updatedAt) >= Date.parse(since),
  );
  if (running.length) {
    const run = running[0];
    return [`a deploy of ${name} runs now (started ${clock(run.createdAt)}, ${run.url}): ${reset} -- wait for it, then repeat the point.`];
  }
  if (ran.length) {
    const run = ran[0];
    return [
      `a deploy of ${name} ran since ${clock(since)} (finished ${clock(run.updatedAt)}, ${run.conclusion}, ${run.url}): ${reset} -- repeat the point on the fresh state; it does not count as failed.`,
    ];
  }
  return [];
}

function deployRuns(root, workflow) {
  const run = spawnSync(
    'gh',
    ['run', 'list', '--workflow', workflow, '--limit', String(DEPLOY_RUNS), '--json', 'status,conclusion,createdAt,updatedAt,url'],
    { cwd: root, encoding: 'utf8', env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
  );
  if (run.status !== 0) throw new TargetError(`gh run list --workflow '${workflow}' failed: ${(run.stderr || run.error?.message || '').trim()}`);
  return JSON.parse(run.stdout);
}

export const LOCAL_UAT = 'a UAT runs locally -- config.project.yaml names no UAT environment (uat:), so no deploy is checked.';

function uat(root, sinceOf) {
  const setting = readUatSetting(root);
  if (!setting) {
    say(LOCAL_UAT);
    return 0;
  }
  const checked = new Date().toISOString();
  say(`a UAT runs against ${setting.environment}: ${setting.url}`);
  if (!setting.deploy?.workflow || !setting.deploy.resets) return 0;
  const since = sinceOf();
  const lines = deployLines(setting, deployRuns(root, setting.deploy.workflow), since);
  for (const line of lines) say(line);
  if (!lines.length) say(`no deploy of ${setting.environment} runs${since ? `, none ran since ${clock(since)}` : ''}.`);
  say(`checked: ${checked} -- pass it as --since before the next point.`);
  return lines.length ? 3 : 0;
}

const optionOf = (args, name) => {
  const at = args.indexOf(name);
  return at === -1 ? null : (args[at + 1] ?? null);
};

async function main([command, ...args]) {
  migrateFlowState();
  const fail = (message, code = 1) => {
    process.stderr.write(`[walk] ${message}\n`);
    process.exit(code);
  };
  try {
    if (command === 'open') {
      const [walk, subject] = args;
      const { dir } = openWalk(mainCheckoutRoot(process.cwd()), walk, subject ?? null, { session: sessionIdOf(), opener: true });
      say(`EnterWorktree path: ${dir}`);
      return;
    }
    if (command === 'run') {
      const held = (message) => {
        process.stderr.write(`[walk] ${message}\n`);
        waitForEnter();
        process.exit(1);
      };
      const [walk, subject] = args;
      const session = optionOf(args, '--session');
      const name = optionOf(args, '--name');
      if (!subjectOk(subject) || !SESSION_ID.test(session ?? '') || !name) held(USAGE);
      let dir;
      try {
        ({ dir } = openWalk(mainCheckoutRoot(process.cwd()), walk, subject, { session, name, window: ownWindow() }));
      } catch (error) {
        held(error instanceof TargetError ? error.message : (error.stack ?? String(error)));
      }
      const ran = claude(dir, { walk, subject, session, name });
      if (ran.error) held(`claude did not start (${ran.error.message}); the worktree ${dir} stays -- end it with: ${flowCommand('lanes/walk.mjs')} end ${dir}`);
      process.exit(ran.status ?? 1);
    }
    if (command === 'end') {
      const [dir] = args.filter((arg) => arg !== '--force');
      const result = await endWalk(dir ?? process.cwd(), { force: args.includes('--force') });
      for (const line of result.left) process.stderr.write(`left: ${line}\n`);
      if (result.left.length) process.exit(1);
      const { line, kill } = endWords(result.marker, ownWindow());
      say(line);
      if (kill) spawnSync('tmux', ['kill-window', '-t', kill]);
      return;
    }
    if (command === 'uat') {
      const since = optionOf(args, '--since');
      if (since !== null && Number.isNaN(Date.parse(since))) fail(`--since takes a time like 2026-10-20T16:00:00Z, not "${since}".`, 2);
      const here = gitPaths(process.cwd());
      if (!here) fail('walk.mjs uat runs inside the repository');
      process.exit(uat(here.root, () => since ?? readMarker(here.root)?.started ?? null));
    }
    fail(USAGE, 2);
  } catch (error) {
    if (error instanceof TargetError || error instanceof RefusalError) fail(error.message);
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
