// managed by the flow -- an update replaces this file
/**
 * The plan (PLAN.json) on the coordination branch: reads it, writes each change as one coordination commit, and keeps
 * the reserved ticket numbers (RESERVED.json) in step with it. Every write goes through `writeCoordination`, which reads the
 * files anew on each try and throws `CoordinationRefusal` when the push fails. Re-exports `plan-file.mjs`.
 *
 * readPlan(root, { cached })
 *   The plan, the branch tip and the branch's files at it, fetched from origin; with `cached`, read at the last tip
 *   seen, without a fetch.
 * writePlan(root, change, { label, now, push, sleep })
 *   Applies `change(plan, files)` to the plan read anew; a result without a `message` writes nothing.
 *   Returns { changed, plan, tip, message }.
 * ticketsOnBase(root, ref = baseRef(root))
 *   The tickets as they stand on `ref`.
 * placeLanded(root, ids, { tickets, ...writePlan options })
 *   Moves each landed ticket in its block to where its finish time puts it, one write per ID, and returns the
 *   results. Nothing is written when the block already stands in that order, or the ticket is in no block or not
 *   finished. The finish times of the IDs' blocks are read once, before the writes, so two landings in one block at
 *   the same moment may keep the order they were written in until the next landing or `plan-edit.mjs sort`.
 * reserveAndPlace(root, { floor, landed, count, lane, block, now, push, sleep })
 *   Reserves the next ticket number for `lane` and appends it to the end of `block`, in one commit,
 *   `coordination: <lane> reserves <ID> for <block>`. `count()`, when given, yields { floor, landed } on each try.
 *   Returns { id, block, tip }.
 * dropReservation(root, id, { machine, now, push, sleep, fetch })
 *   Drops the reservation of `id` and its pending entry in the plan, after a fetch of origin unless `fetch` is false,
 *   in one commit, `coordination: the operator drops the reservation <ID>, on <machine>`.
 *   Returns { status: 'refused', reason } when `id` is on the base branch, has a ticket on an origin branch, has no
 *   entry in RESERVED.json or is already dropped; throws `CoordinationRefusal` when the base branch cannot be read.
 *   Otherwise returns { status, planned, tip }: `dropped` removes the line, `marked` keeps it as the mark that leaves
 *   the highest number spent.
 */
import {
  RESERVED_FILE,
  branchesCarrying,
  dropReserved,
  refreshOrigin,
  ticketIdsOnBase,
  formatReserved,
  parseReserved,
  readCachedCoordination,
  readCoordination,
  reserveNumber,
  CoordinationRefusal,
  writeCoordination,
} from '../lanes/coordination.mjs';
import { finishedTimes } from './finished-at.mjs';
import {
  PLAN_FILE,
  appendTicket,
  dropPending,
  findBlock,
  formatPlanFile,
  parsePlanFile,
  placeFinished,
  positionOf,
} from './plan-file.mjs';
import { baseRef } from './base-branch.mjs';
import { ticketsAtRef } from './tickets-at-ref.mjs';

export * from './plan-file.mjs';

export function readPlan(root, { cached = false } = {}) {
  if (cached) {
    const { files, tip } = readCachedCoordination(root);
    return { plan: parsePlanFile(files[PLAN_FILE]), tip, files, cached: true };
  }
  const { files, tip } = readCoordination(root, { strict: [PLAN_FILE] });
  return { plan: parsePlanFile(files[PLAN_FILE]), tip, files, cached: false };
}

export function writePlan(
  root,
  change,
  { label = 'the plan', now, push, sleep } = {},
) {
  const result = writeCoordination(
    root,
    (files) => {
      const outcome = change(parsePlanFile(files[PLAN_FILE]), files);
      if (!outcome?.message) return null;
      return { files: { [PLAN_FILE]: formatPlanFile(outcome.plan) }, message: outcome.message };
    },
    {
      strict: [PLAN_FILE],
      label,
      again: 'run the command again, it reads the plan anew and applies its change once.',
      ...(now && { now }),
      ...(push && { push }),
      ...(sleep && { sleep }),
    },
  );
  return {
    changed: result.changed,
    plan: parsePlanFile(result.files[PLAN_FILE]),
    tip: result.tip,
    message: result.outcome?.message ?? null,
  };
}

export const ticketsOnBase = (root, ref = baseRef(root)) => ticketsAtRef(root, ref);

export function placeLanded(root, ids, { tickets = ticketsOnBase(root), ...options } = {}) {
  const { plan } = readPlan(root);
  const own = new Set(ids.map((id) => positionOf(plan, id)?.block.name));
  const placed = plan.blocks.filter((block) => own.has(block.name)).flatMap((block) => block.tickets);
  const finished = finishedTimes(root, { tickets, ids: placed });
  return ids.map((id) => writePlan(root, (current) => placeFinished(current, id, finished), options));
}

export function reserveAndPlace(
  root,
  { floor, landed, count, lane, block, now = Date.now, push, sleep },
) {
  const result = writeCoordination(
    root,
    (files, at) => {
      const plan = parsePlanFile(files[PLAN_FILE]);
      const target = findBlock(plan, block);
      const counted = count ? count() : { floor, landed };
      const reserved = reserveNumber(parseReserved(files[RESERVED_FILE]), { floor: counted.floor, lane, now: at, landed: counted.landed });
      const placed = appendTicket(plan, reserved.id, target.name);
      return {
        files: { [RESERVED_FILE]: formatReserved(reserved.entries), [PLAN_FILE]: formatPlanFile(placed.plan) },
        message: `coordination: ${lane} reserves ${reserved.id} for ${target.name}`,
        id: reserved.id,
        block: target.name,
      };
    },
    {
      strict: [RESERVED_FILE, PLAN_FILE],
      label: 'the reserved ticket numbers and the plan',
      again:
        'run the command again -- a number this run reserved stays spent, and the next run reserves the one after it.',
      now,
      ...(push && { push }),
      ...(sleep && { sleep }),
    },
  );
  return { id: result.outcome.id, block: result.outcome.block, tip: result.tip };
}

const DROP_REFUSALS = {
  absent: (id) => `${id} has no entry in RESERVED.json.`,
  mark: (id) => `${id} is already dropped: its line is the mark that keeps the number spent.`,
};

export function dropReservation(
  root,
  id,
  { machine, now = Date.now, push, sleep, fetch = true } = {},
) {
  if (fetch) refreshOrigin(root);
  const onBase = ticketIdsOnBase(root);
  if (!onBase) throw new CoordinationRefusal(`${baseRef(root)} cannot be read here, so nothing is dropped.`);
  if (onBase.has(id)) {
    return { status: 'refused', reason: `${id} is on ${baseRef(root)}: its line goes by itself at the next release or sweep.` };
  }
  const branches = branchesCarrying(root, [id]).get(id);
  if (branches.length) {
    return { status: 'refused', reason: `${id} has a ticket on origin/${branches[0]}: its line goes once that lands.` };
  }
  const result = writeCoordination(
    root,
    (files, at) => {
      const dropped = dropReserved(parseReserved(files[RESERVED_FILE]), id, at);
      if (dropped.status === 'absent' || dropped.status === 'mark') return { status: dropped.status };
      const named = { [RESERVED_FILE]: formatReserved(dropped.entries) };
      const plan = parsePlanFile(files[PLAN_FILE]);
      const planned = positionOf(plan, id) !== null;
      if (planned) named[PLAN_FILE] = formatPlanFile(dropPending(plan, [id]).plan);
      return {
        files: named,
        message: `coordination: the operator drops the reservation ${id}, on ${machine}`,
        status: dropped.status,
        planned,
      };
    },
    {
      strict: [RESERVED_FILE, PLAN_FILE],
      label: 'the reserved ticket numbers and the plan',
      again: 'run the command again, it finds the line gone or drops it once.',
      now,
      ...(push && { push }),
      ...(sleep && { sleep }),
    },
  );
  const status = result.outcome?.status ?? 'absent';
  if (status === 'absent' || status === 'mark') return { status: 'refused', reason: DROP_REFUSALS[status](id) };
  return { status, planned: result.outcome.planned, tip: result.tip };
}
