// managed by the flow -- an update replaces this file
/**
 * A lane's parked tickets: `<lane-id>.parked.json` in `.claude-flow/runtime/` of the main checkout, a JSON array with one
 * record per ticket, read and written through its schema lane-parked (lib/lane-files.mjs). A library with no command line.
 *
 * A record holds `ticket` (required), `title`, `branch`, `dir`, `session` (the Claude session id), `transcript`, `name`,
 * `head`, `position` and `parkedAt`. The lane adds `model`. `held` says why the
 * lane does not land the ticket in this run: a stacked hold (with `heldKind: 'stacked'`, `heldBase`, `heldReason`,
 * `heldAt`, `heldPosted`), `'worktree-gone'`, `'no-mark'`, `'park-failed'` (lib/take-refusal.mjs) or an abort's
 * `'aborting'`; RETIRED_HOLDS are those of older versions, lifted at every start and re-exec. `problem` is the last
 * failure of a take or of the park at needs-input, `refused` a refused take (lib/take-refusal.mjs; its state
 * `needs-input` means the lane parks the ticket at needs-input, lanes/park-at-needs-input.mjs), and `renew: 'rebuild'`
 * a rebuild verdict not yet renewed. end.mjs and lane.mjs write the records; the schema checks each write.
 *
 * `lane` is a lane id or a path that ends in one. A name that is no lane id throws. A read gives [] for a missing file and
 * for one that is no JSON; a record that does not match is said on stderr and left out, the others kept. A write holds a
 * file lock, replaces the file through a temp file and removes the file when no record is left.
 *
 *   readParked(root, lane)                    the records, oldest `parkedAt` first, then by ticket
 *   isParked(root, lane, ticket)              whether the lane has a record of the ticket
 *   hasParkedFile(root, lane)                 whether the file exists
 *   addParked(root, lane, record)             adds the record, replacing any record of the same ticket; stamps
 *                                             `parkedAt` unless the record has one; throws on a record that does not match
 *   updateParked(root, lane, ticket, fields)  merges `fields` into the ticket's record (an undefined field is removed);
 *                                             without such a record nothing changes
 *   dropParked(root, lane, ticket)            removes the ticket's record
 *   parkedPath(root, lane)                    the file's path
 *   laneIdOf(lane)                            the lane id: the last part of `lane`
 *   returnRanks({ blocks, tickets, closed })  rankOf(id): 0 for a P0, 1 for a ticket that a ticket of another block
 *                                             depends on whose status is not in `closed`, 2 for any other
 *   returnOrder(records, rankOf)              the records by rank, then `parkedAt`, then ticket
 *   stackedHoldFields(reason, base, now)      the fields of a stacked hold, with `heldPosted: false`
 *   clearedHoldFields()                       every `held…` field and `problem`, set to undefined
 *   isStackedHold(rec)                        whether `rec` is held as stacked and `held` still equals `heldReason`
 *   stackedLift(rec, stacked)                 { reason, base, fields } that lift a stacked hold once the judged state
 *                                             `stacked` no longer holds it (`stacked.held` empty); otherwise null
 *   holdOf(rec)                               { reason, since } of a stacked hold; otherwise null
 *
 * PARK_EXIT (11) is the exit code of `merge-slot.mjs take --park` when the ticket's line is behind another.
 * STACKED_HOLD is the `heldKind` of a stacked hold, 'stacked'.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { LANE_FILES, laneFilePath } from './lane-files.mjs';
import { mainCheckoutOf } from './main-checkout.mjs';
import { runtimeOf } from './runtime.mjs';
import { withFileLock } from './slots.mjs';
import { readTypedEntries, writeTyped } from './typed.mjs';

export const PARK_EXIT = 11;

const LANE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const laneIdOf = (lane) => String(lane ?? '').split('/').pop();

export function parkedPath(root, lane) {
  const id = laneIdOf(lane);
  if (!LANE_ID.test(id)) throw new Error(`"${lane}" names no lane, so it has no parked tickets.`);
  return laneFilePath(runtimeOf(mainCheckoutOf(root)), id, 'parked');
}

const readFile = (path) => readTypedEntries(path, LANE_FILES.parked);

export function readParked(root, lane) {
  return readFile(parkedPath(root, lane)).sort(
    (a, b) => (Date.parse(a.parkedAt) || 0) - (Date.parse(b.parkedAt) || 0) || a.ticket.localeCompare(b.ticket),
  );
}

export const isParked = (root, lane, ticket) => readParked(root, lane).some((record) => record.ticket === ticket);

function change(root, lane, edit) {
  const path = parkedPath(root, lane);
  mkdirSync(join(path, '..'), { recursive: true });
  return withFileLock(path, () => {
    const before = readFile(path);
    const after = edit(before);
    if (after === before) return before;
    if (!after.length) {
      rmSync(path, { force: true });
      return after;
    }
    writeTyped(path, LANE_FILES.parked, after);
    return after;
  });
}

export function addParked(root, lane, record) {
  if (typeof record?.ticket !== 'string') throw new Error('a parked record names its ticket.');
  const stamped = { parkedAt: new Date().toISOString(), ...record };
  return change(root, lane, (records) => [...records.filter((one) => one.ticket !== record.ticket), stamped]);
}

export function updateParked(root, lane, ticket, fields) {
  return change(root, lane, (records) =>
    records.some((one) => one.ticket === ticket)
      ? records.map((one) => (one.ticket === ticket ? { ...one, ...fields, ticket } : one))
      : records,
  );
}

export function dropParked(root, lane, ticket) {
  return change(root, lane, (records) =>
    records.some((one) => one.ticket === ticket) ? records.filter((one) => one.ticket !== ticket) : records,
  );
}

export const hasParkedFile = (root, lane) => existsSync(parkedPath(root, lane));

export function returnRanks({ blocks = [], tickets = new Map(), closed = [] } = {}) {
  const blockOf = new Map();
  for (const block of blocks) for (const id of block.tickets ?? []) blockOf.set(id, block.name);
  const blockers = new Set();
  for (const [id, fields] of tickets) {
    if (!fields?.status || closed.includes(fields.status)) continue;
    for (const dep of fields?.depends ?? []) {
      if (blockOf.has(dep) && blockOf.get(dep) !== blockOf.get(id)) blockers.add(dep);
    }
  }
  return (id) => (tickets.get(id)?.prio === 'P0' ? 0 : blockers.has(id) ? 1 : 2);
}

export function returnOrder(records, rankOf = () => 2) {
  const at = (record) => Date.parse(record.parkedAt) || 0;
  return [...records].sort(
    (a, b) => rankOf(a.ticket) - rankOf(b.ticket) || at(a) - at(b) || a.ticket.localeCompare(b.ticket),
  );
}

export const STACKED_HOLD = 'stacked';

/** The holds of older versions of the flow, which no code sets any more: the lane lifts them at every start and re-exec. */
export const RETIRED_HOLDS = Object.freeze(['take-refused']);

const HELD_CLEARED = Object.freeze({
  held: undefined,
  heldKind: undefined,
  heldBase: undefined,
  heldReason: undefined,
  heldAt: undefined,
  heldPosted: undefined,
  problem: undefined,
});

export const stackedHoldFields = (reason, base, now = new Date()) => ({
  held: reason,
  heldKind: STACKED_HOLD,
  heldBase: base,
  heldReason: reason,
  heldAt: new Date(now).toISOString(),
  heldPosted: false,
});

export const clearedHoldFields = () => ({ ...HELD_CLEARED });

export const isStackedHold = (rec) => Boolean(rec?.held) && rec.heldKind === STACKED_HOLD && rec.held === rec.heldReason;

export function stackedLift(rec, stacked) {
  if (!isStackedHold(rec)) return null;
  if (stacked?.held) return null;
  return { reason: rec.held, base: rec.heldBase ?? '-', fields: clearedHoldFields() };
}

export const holdOf = (rec) =>
  isStackedHold(rec) ? { reason: rec.held, since: rec.heldAt ?? new Date().toISOString() } : null;
