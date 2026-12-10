#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Writes one change of the plan for the board as one commit on the coordination branch (through writePlan), and
 * prints the outcome as one JSON line. The board server runs it as a child, with its checkout as cwd.
 *
 *   node .claude-flow/gui/plan-write.mjs        (the change as JSON on stdin)
 *
 * The change, by its `kind`:
 *   move-ticket   { id, block, after, stamp }  moves ticket `id` into block `block` (null: the backlog), below
 *                 ticket `after` (null: the top; not read for the backlog).
 *   move-block    { id, after, stamp }  moves block `id` below block `after` (null: the top).
 *   add-block     { title }  adds a block at the end; `title` is `<name>` or `<name>: <about>`.
 *   remove-block  { id, stamp }  removes the empty block named `id` or a unique start of it, then drops it from the
 *                 pools.
 *
 * `stamp` is the planStampOf of the plan the board showed. `accept`, an optional array of stamps, names stamps that
 * count as current too: the ones the board's own writes replaced. A plan read that matches neither is `stale`.
 *
 * Success: { ok: true, changed, message, tip, stamp, before, pools? }. `changed` is false and `message` null when
 * nothing was written; otherwise `message` is the commit subject. `tip` is the coordination branch's tip, `before`
 * and `stamp` the plan's stamps before and after. `pools`, on remove-block only, names the pools the removal changed.
 *
 * Refusal: { ok: false, reason, error }, with `reason`:
 *   invalid       the change has the wrong shape, or the plan refuses it
 *   stale         the plan changed since `stamp`
 *   locked        the ticket keeps its place: it is not on the base branch yet
 *   coordination  the coordination branch refused the write, or origin has no base branch
 *   failed        anything else
 *
 * Exit code: 0, refusals included; 1 only for `failed`.
 *
 * Exports, for planning.mjs and the specs: requestProblem(request), decide(request, plan, baseTickets),
 * writeChange(root, request), planStampOf(plan) and PlanChangeRefusal.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { CoordinationRefusal, fetchBranch } from '../scripts/lanes/coordination.mjs';
import {
  PlanFileError,
  addBlock,
  blockFromHeading,
  blockNameProblems,
  formatPlanFile,
  moveBlock,
  moveTicket,
  removeBlock,
  ticketsOnBase,
  writePlan,
} from '../scripts/lib/plan.mjs';
import { baseBranch } from '../scripts/lib/base-branch.mjs';
import { dropBlockInPools } from '../scripts/lanes/pools.mjs';
import { ID_PATTERN } from '../scripts/lib/read-tickets.mjs';
import { runtimeOf } from '../scripts/lib/runtime.mjs';
import { mainCheckoutRoot } from '../scripts/lib/slots.mjs';

export const planStampOf = (plan) => createHash('sha1').update(formatPlanFile(plan)).digest('hex');

export class PlanChangeRefusal extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

const isTicketId = (value) => typeof value === 'string' && ID_PATTERN.test(value);
const blockProblem = (value, label) => (blockNameProblems(value)[0] ? `${label}: ${blockNameProblems(value)[0]}` : null);
const isStamp = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

export function requestProblem(request) {
  if (request === null || typeof request !== 'object') return 'the change is no object';
  if (request.kind === 'move-ticket') {
    if (!isTicketId(request.id)) return 'id is no ticket ID';
    if (request.block !== null && blockProblem(request.block, 'block')) return `${blockProblem(request.block, 'block')} (or null for the backlog)`;
    if (request.block !== null && request.after !== null && !isTicketId(request.after)) {
      return 'after is no ticket ID, nor null for the top';
    }
    if (!isStamp(request.stamp)) return 'stamp is no plan stamp';
    return null;
  }
  if (request.kind === 'move-block') {
    if (blockProblem(request.id, 'id')) return blockProblem(request.id, 'id');
    if (request.after !== null && blockProblem(request.after, 'after')) return `${blockProblem(request.after, 'after')} (or null for the top)`;
    if (!isStamp(request.stamp)) return 'stamp is no plan stamp';
    return null;
  }
  if (request.kind === 'remove-block') {
    if (blockProblem(request.id, 'id')) return blockProblem(request.id, 'id');
    if (!isStamp(request.stamp)) return 'stamp is no plan stamp';
    return null;
  }
  if (request.kind === 'add-block') {
    if (typeof request.title !== 'string') return 'title is no string';
    return blockProblem(blockFromHeading(request.title).name, 'title');
  }
  return `${JSON.stringify(request.kind ?? null)} is no plan change`;
}

function refusePending(id, tickets) {
  if (!tickets.has(id)) throw new PlanChangeRefusal('locked', `${id} is not on the base branch yet -- a pending entry keeps its place.`);
}

function blockArguments(heading) {
  const { name, about } = blockFromHeading(heading);
  return [name, { about }];
}

export function decide(request, plan, baseTickets) {
  if (request.kind === 'add-block') return addBlock(plan, ...blockArguments(request.title));
  const now = planStampOf(plan);
  if (now !== request.stamp && !(Array.isArray(request.accept) && request.accept.includes(now))) {
    const what = request.kind === 'remove-block' ? 'the block was not removed' : 'the move was not made';
    throw new PlanChangeRefusal('stale', `the plan changed since the board read it -- ${what}.`);
  }
  if (request.kind === 'move-block') return moveBlock(plan, request.id, { after: request.after });
  if (request.kind === 'remove-block') return removeBlock(plan, request.id);
  refusePending(request.id, baseTickets());
  return moveTicket(plan, request.id, { block: request.block, after: request.block === null ? undefined : request.after });
}

export function writeChange(root, request) {
  const problem = requestProblem(request);
  if (problem) throw new PlanChangeRefusal('invalid', problem);
  const baseTickets = () => {
    const name = baseBranch(root);
    const tip = fetchBranch(root, name);
    if (!tip) throw new PlanChangeRefusal('coordination', `origin has no ${name} branch.`);
    return ticketsOnBase(root, tip);
  };
  let before = null;
  let removed = request.kind === 'remove-block' ? request.id : null;
  const written = writePlan(
    root,
    (plan) => {
      before = planStampOf(plan);
      const outcome = decide(request, plan, baseTickets);
      if (outcome.name) removed = outcome.name;
      return outcome;
    },
    { label: 'the plan, from the board' },
  );
  const pools = written.changed && request.kind === 'remove-block' ? dropBlockInPools(runtimeOf(mainCheckoutRoot(root)), removed) : [];
  return { changed: written.changed, message: written.message, tip: written.tip, stamp: planStampOf(written.plan), before, ...(request.kind === 'remove-block' ? { pools } : {}) };
}

function main() {
  const say = (body) => process.stdout.write(`${JSON.stringify(body)}\n`);
  try {
    say({ ok: true, ...writeChange(process.cwd(), JSON.parse(readFileSync(0, 'utf8'))) });
  } catch (error) {
    if (error instanceof PlanChangeRefusal) return say({ ok: false, reason: error.reason, error: error.message });
    if (error instanceof PlanFileError) return say({ ok: false, reason: 'invalid', error: error.message });
    if (error instanceof CoordinationRefusal) return say({ ok: false, reason: 'coordination', error: error.message });
    say({ ok: false, reason: 'failed', error: String(error?.message ?? error).split('\n')[0] });
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
