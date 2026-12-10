#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Removes what a ticket's worktree leaves behind: its sandbox (sandbox_down of config.project.yaml), the worktree and
 * its local branch, its slot, its temp folders, its merge slot or merge-queue line and its entry in TICKET-CLAIMS.json, then
 * runs the project's instance_sweep unless it refused. It runs in the starting checkout; inside a linked worktree it
 * refuses. The `teardown` hook (hook.mjs teardown) is always this script; runTeardown is its library entry.
 *
 *   teardown.mjs <ticket-id|slot> [--force]
 *
 * <ticket-id|slot>  A ticket ID, or a slot number from 1 to 99. When git lists no worktree of it, the folder of it
 *                   next to the main checkout that git no longer knows is removed instead.
 * --force           Discards uncommitted and unmerged work, removes such a folder even when it has no .git, records
 *                   a sandbox that would not go down as a leftover, and leaves a sandbox that belongs to another
 *                   folder standing, forgets its slot here and records that as a leftover. It never removes a
 *                   worktree another lane started.
 *
 * Work counts as merged when its commits are ancestors of origin/<base>, all found there by git cherry, or its head is
 * the head of a pull request GitHub reports merged into the base, its merge commit on origin/<base>. A branch that
 * keeps a needs-input ticket's code (keptVerdict) needs no merge: it stays on origin, once origin holds its tip and
 * origin/<base> has read needs-input for the ticket since the branch left it.
 *
 * Every leftover is a `left: ` line on stderr that says what stays and why.
 *
 * Exit 0: nothing of the target is left.
 * Exit 1: something is left; git cannot list the worktrees; the folder has no .git and --force was not given; or a
 *         branch that keeps a needs-input ticket's code is not yet on origin, not on its worktree, its ticket's
 *         update not on origin/<base>, a branch on origin or here whose claim is not this one's (moved, taken
 *         over, or none), not the ticket's own branch, or origin unreadable for it.
 * Exit 2: refused before anything was removed: a usage error, a run outside the repository or inside a worktree,
 *         another lane's worktree, uncommitted or unmerged work, a sandbox that would not go down or belongs to
 *         another folder, or folders in it that are not the user's.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { envOf } from '../lib/names.mjs';
import { ID_PATTERN } from '../lib/read-tickets.mjs';
import { flowCommand } from '../lib/roots.mjs';
import {
  TargetError,
  canonical,
  comparablePath,
  gitPaths,
  isLinkedWorktree,
  mainCheckoutRoot,
  MAX_SLOT,
  registeredInstances,
} from '../lib/slots.mjs';
import { sweepInstances } from '../lib/sweep.mjs';
import { removeClaudeTemp, removeShortTemp } from '../lib/temp-dirs.mjs';
import {
  describeBytes,
  findLeftover,
  findWorktree,
  folderBytes,
  readMarker,
  slotOfWorktree,
  teardownWorktree,
  worktreeList,
} from '../lib/worktrees.mjs';
import { RefusalError as SlotRefusalError, releaseAfterLanding } from './merge-slot.mjs';
import { KEPT_STATUS, RefusalError, claimsThatStay, forgetClaim, keptOnOriginState, laneState } from './ticket-start.mjs';
import { spawnSync } from 'node:child_process';
import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { ticketPathOf } from '../lib/read-tickets.mjs';

export const defaultCommand = () => flowCommand('lanes/teardown.mjs');
export const usageOf = (command) => `usage: ${command} <ticket-id|slot> [--force]`;

export function argumentRefusal(argv, { command = defaultCommand(), usage = usageOf(command) } = {}) {
  const flags = argv.filter((arg) => arg.startsWith('--'));
  const bare = argv.filter((arg) => !arg.startsWith('--'));
  const targetOk = (arg) =>
    ID_PATTERN.test(arg) || (/^[0-9]+$/.test(arg) && Number(arg) >= 1 && Number(arg) <= MAX_SLOT);
  if (flags.some((flag) => flag !== '--force') || bare.length !== 1 || !targetOk(bare[0])) {
    return `${command} takes one ticket ID or one slot number, and --force. ${usage}`;
  }
  return null;
}

export function checkoutRefusal(paths, { command = defaultCommand() } = {}) {
  if (!isLinkedWorktree(paths)) return null;
  let main = 'the starting checkout';
  try {
    main = mainCheckoutRoot(paths.root);
  } catch {}
  return `${command} runs in the starting checkout, not inside the worktree it removes -- this is a worktree; leave it with ExitWorktree (action keep), then run it from ${main}`;
}

export function forgetClaudeTemp(dir, say, options) {
  try {
    for (const { path, bytes } of removeClaudeTemp(dir, options))
      say(`removed ${path} (${Math.ceil(bytes / 1024)} kB)`);
    return null;
  } catch (error) {
    return `Claude Code's temp files of ${dir} could not be removed (${error.message})`;
  }
}

export function forgetShortTemp(main, ticket, say, options) {
  if (!ticket) return null;
  try {
    const path = removeShortTemp(main, ticket, options);
    if (path) say(`removed ${path}, the TMPDIR of ${ticket}`);
    return null;
  } catch (error) {
    return `the TMPDIR of ${ticket} could not be removed (${error.message})`;
  }
}

async function releaseMergeSlot(root, ticket, say) {
  if (!ticket) return null;
  try {
    const result = await releaseAfterLanding(root, { ticket });
    if (result.status === 'released') say(`released the merge slot that ${result.entry.lane} held for ${ticket}`);
    if (result.main) say(result.main.line);
    for (const line of result.branches?.done ?? []) say(line);
    for (const line of result.branches?.problems ?? []) process.stderr.write(`${line}\n`);
    if (result.status === 'left') {
      say(
        `left the merge queue: ${result.entry.lane} stood at number ${result.position} for ${ticket}, not at the front, and holds no slot`,
      );
    }
    return null;
  } catch (error) {
    if (!(error instanceof SlotRefusalError)) throw error;
    return `the merge slot of ${ticket}: ${error.message.split('\n')[0]} -- release it with: ${flowCommand('lanes/merge-slot.mjs')} release --ticket ${ticket}`;
  }
}

export function stillThere(dir, command = defaultCommand()) {
  return existsSync(dir)
    ? `${dir} is still there (${describeBytes(folderBytes(dir))}) -- remove what is left of it, then run ${command} again`
    : null;
}

function slotOfLeftover(commonDir, dir) {
  const key = comparablePath(canonical(dir));
  return registeredInstances(commonDir).find((one) => comparablePath(canonical(one.root)) === key)?.slot ?? null;
}

function staysClaimed(ticket, staying, command) {
  return staying.map(
    (claim) =>
      `${ticket} stays claimed: ${claim.branch} on origin claims it${claim.lane ? ` for ${claim.lane}` : ''}, and ${claim.why} -- ` +
      `the next ticket-start.mjs --claims would put it back into CLAIMS, so CLAIMS is left as it is. Land that work ` +
      `and run ${command} ${ticket} again; only if it is not wanted, deleting the branch throws it away: ` +
      `git push origin --delete ${claim.branch}`,
  );
}

function forgetTheClaim(root, ticket, say, command) {
  if (!ticket) return [];
  let staying;
  try {
    staying = claimsThatStay(root, ticket);
  } catch (error) {
    const reason = String(error?.message ?? error).split('\n')[0];
    return [
      `whether a branch on origin still claims ${ticket} could not be read (${reason}) -- CLAIMS is left as it is; run ${command} ${ticket} again`,
    ];
  }
  if (staying.length) {
    let mine = null;
    try {
      if (envOf('LANE')?.trim()) mine = laneState(root).lane;
    } catch {}
    const others = staying.filter((claim) => mine !== null && claim.lane !== null && claim.lane !== mine);
    for (const claim of others)
      say(`${ticket} is claimed by ${claim.lane} on ${claim.branch} now (${claim.why}) -- its line in CLAIMS stays`);
    return staysClaimed(
      ticket,
      staying.filter((claim) => !others.includes(claim)),
      command,
    );
  }
  const left = forgetClaim(root, ticket, 'is done here');
  if (!left) {
    say(`took ${ticket} out of CLAIMS on the coordination branch`);
    return [];
  }
  return [`CLAIMS on the coordination branch still names ${ticket}: ${left}`];
}

const refuse = (message, code = 2) => ({ message, code });

const gitIn = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

/**
 * The code kept at needs-input: a branch whose ticket reads `needs-input` at its tip. Its teardown leaves it on origin
 * and needs no merge, but only once origin holds that tip -- else it is refused, naming the push. Null for any other
 * branch.
 */
export function keptVerdict(mainRoot, dir, { ticket, branch }) {
  if (!ticket || !branch) return null;
  const tip = gitIn(mainRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]).stdout.trim();
  if (!tip) return null;
  const text = gitIn(mainRoot, ['show', `${tip}:${ticketPathOf(ticket)}`]);
  const head = text.status === 0 ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.stdout) : null;
  if (!head || !new RegExp(`^status: *['"]?${KEPT_STATUS}['"]? *\\r?$`, 'm').test(head[1])) return null;
  const why = `${ticket} reads \`${KEPT_STATUS}\` on ${branch}, so its code is kept on that branch on origin`;
  if (existsSync(dir)) {
    const at = gitIn(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).stdout.trim();
    const on = gitIn(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']).stdout.trim();
    if (at !== tip || on !== branch) {
      return { refusal: `${why}, but the worktree ${dir} stands on ${on || 'a detached HEAD'} at ${at.slice(0, 9) || 'no commit'}, not on ${branch} at ${tip.slice(0, 9)} -- nothing was removed. Switch it back to ${branch} with everything committed there, then run this again.` };
    }
  }
  gitIn(mainRoot, ['fetch', '-q', 'origin', baseBranch(mainRoot)]);
  const onBase = gitIn(mainRoot, ['show', `${baseRef(mainRoot)}:${ticketPathOf(ticket)}`]);
  const baseHead = onBase.status === 0 ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(onBase.stdout) : null;
  const fork = gitIn(mainRoot, ['merge-base', tip, baseRef(mainRoot)]).stdout.trim();
  const parkedNow = Boolean(baseHead) && new RegExp(`^status: *['"]?${KEPT_STATUS}['"]? *\\r?$`, 'm').test(baseHead[1]);
  const parkedSince = Boolean(fork) &&
    gitIn(mainRoot, ['log', '--format=%H', `-G^status: *['"]?${KEPT_STATUS}`, `${fork}..${baseRef(mainRoot)}`, '--', ticketPathOf(ticket)]).stdout.trim() !== '';
  const parked = parkedNow || parkedSince;
  if (!parked) {
    return { refusal: `${why} -- but ${baseRef(mainRoot)} has not read \`${KEPT_STATUS}\` for ${ticket} since this branch left it: land the ticket's update first, so no lane takes the ticket while its question is off the base branch; nothing was removed.` };
  }
  const state = keptOnOriginState(mainRoot, branch, ticket, tip);
  if (state.held) return { kept: true, tip };
  if (state.push) {
    return { refusal: `${why}, but origin does not hold its tip ${tip.slice(0, 9)} -- nothing was removed. Push it first, from ${mainRoot} (the one push that skips the gate, onto the ticket's own branch only): ${state.push}` };
  }
  return { refusal: `${why}, but ${state.moved ?? state.unknown} -- nothing was removed.` };
}

export async function runTeardown(
  argv,
  {
    command = defaultCommand(),
    usage = usageOf(command),
    cwd = process.cwd(),
    say = (line) => process.stdout.write(`${line}\n`),
    warn = (line) => process.stderr.write(`${line}\n`),
    sweep = sweepInstances,
  } = {},
) {
  const run = await teardown(argv, { command, usage, cwd, say, warn });
  if (run.message) warn(run.message);
  if (run.swept) sweep(run.swept, { warn });
  return run.code;
}

async function teardown(argv, { command, usage, cwd, say, warn }) {
  const args = argv.filter((arg) => arg !== '--');
  const byArguments = argumentRefusal(args, { command, usage });
  if (byArguments) return refuse(byArguments);
  const force = args.includes('--force');
  const target = args.find((arg) => !arg.startsWith('--'));
  const byId = ID_PATTERN.test(target);
  const paths = gitPaths(cwd);
  if (!paths) return refuse(`${command} runs inside the repository`);
  const byCheckout = checkoutRefusal(paths, { command });
  if (byCheckout) return refuse(byCheckout);
  const mainRoot = paths.root;
  const label = byId ? target : `slot ${Number(target)}`;
  const wanted = byId ? { id: target } : { slot: Number(target) };
  if (!worktreeList(mainRoot))
    return refuse(
      `git cannot list the worktrees of ${mainRoot}, so what is left of ${label} cannot be told -- nothing was removed`,
      1,
    );
  const entry = findWorktree(mainRoot, wanted) ?? findLeftover(mainRoot, wanted, { commonDir: paths.commonDir });

  const finish = (left) => {
    if (!left.length) return { code: 0, swept: mainRoot };
    for (const line of left) warn(`left: ${line}`);
    return { code: 1, swept: mainRoot };
  };

  if (!entry) {
    say(`No worktree of ${label} is left, and no folder of it next to ${mainRoot}.`);
    const ticket = byId ? target : null;
    const left = [
      forgetShortTemp(mainRoot, ticket, say),
      await releaseMergeSlot(mainRoot, ticket, say),
      ...forgetTheClaim(mainRoot, ticket, say, command),
    ].filter(Boolean);
    return finish(left);
  }
  try {
    if (entry.bare && !force) {
      return refuse(
        `${entry.path} has no .git, so nothing tells that it is what is left of ${label}'s worktree -- nothing was removed. Look at it; --force removes it.`,
        1,
      );
    }
    if (entry.leftover) say(`${entry.path} is a folder git no longer knows as a worktree -- removing it`);
    const marker = entry.leftover ? null : readMarker(entry.path);
    if (marker?.lane) {
      const me = laneState(mainRoot);
      if (marker.lane !== me.id) {
        return refuse(
          `${entry.path} was started by lane ${marker.lane}, and this lane is ${me.id} -- only the session that started a worktree removes it, not even with --force. Nothing was removed.`,
        );
      }
    }
    const wtPaths = !entry.leftover && existsSync(entry.path) ? gitPaths(entry.path) : null;
    const kept = marker ? keptVerdict(mainRoot, entry.path, marker) : null;
    if (kept?.refusal) return refuse(kept.refusal, 1);
    const result = teardownWorktree({
      mainRoot,
      commonDir: paths.commonDir,
      dir: entry.path,
      branch: marker?.branch ?? null,
      slot: entry.leftover ? slotOfLeftover(paths.commonDir, entry.path) : slotOfWorktree(wtPaths),
      force,
      verifyMerged: !kept,
      leftover: Boolean(entry.leftover),
      log: say,
    });
    if (result.refusal) return refuse(result.refusal);
    if (kept) say(`left ${marker.branch} standing on origin at ${kept.tip.slice(0, 9)}: it keeps the code of ${marker.ticket} at needs-input, and the next claim takes it over`);
    const named = [
      `${entry.path} is still there`,
      `${entry.path} is left:`,
      `the worktree ${entry.path} could not be removed`,
    ];
    const stays = result.left.some((line) => named.some((start) => line.startsWith(start)))
      ? null
      : stillThere(entry.path, command);
    if (stays) result.left.push(stays);
    if (!existsSync(entry.path)) {
      const tempLeft = forgetClaudeTemp(entry.path, say);
      if (tempLeft) result.left.push(tempLeft);
    }
    const ticket = byId ? target : (marker?.ticket ?? null);
    if (!existsSync(entry.path)) {
      const shortLeft = forgetShortTemp(mainRoot, ticket, say);
      if (shortLeft) result.left.push(shortLeft);
    }
    if (result.done.length === 0 && result.left.length === 0) say(`Nothing is left of ${label}.`);
    const slotLeft = await releaseMergeSlot(mainRoot, ticket, say);
    if (slotLeft) result.left.push(slotLeft);
    result.left.push(...forgetTheClaim(mainRoot, ticket, say, command));
    return finish(result.left);
  } catch (error) {
    if (error instanceof TargetError || error instanceof RefusalError) return refuse(error.message);
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  migrateFlowState();
  process.exit(await runTeardown(process.argv.slice(2)));
}
