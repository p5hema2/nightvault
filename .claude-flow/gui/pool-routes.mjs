// managed by the flow -- an update replaces this file
/**
 * The board's routes that edit the pools and the lanes' pool lists. server.mjs hands each POST here with its JSON body;
 * every edit runs as a command on the key `pools`.
 *
 * POST /api/pools/create { name, entry? }    a new pool, empty or holding the ticket ID or block name `entry`.
 * POST /api/pools/delete { name }            removes the pool and takes it out of every lane's list of this machine.
 * POST /api/pools/place { pool, entry, at }  puts the ticket or block at the 0-based place `at`, counted in the list
 *                                            without it, past the end meaning last: an add and a move are one route.
 * POST /api/pools/remove { pool, entry }     takes the entry out.
 * POST /api/lanes/add {}                     opens the next free `lane-<n>`, not running, with an empty list.
 * POST /api/lanes/name { lane, name }        writes the display name with whitespace folded, at most 40 characters
 *                                            and no control character; an empty name removes it.
 * POST /api/lanes/list { lane, verb, pools } edits the lane's list as `worker.mjs assign <lane> <verb> <pools>` does;
 *                                            `verb` is replace, append, prepend or remove.
 *
 * `lane` is a lane id `lane-<n>` in lower case; `name`, `pool` and `pools` hold pool names, free text on one
 * line. Adding a ticket or a block is judged from the board's tickets and plan in memory: a ticket that does not exist
 * is refused, and so is a block name that matches no block or starts more than one.
 *
 * A place or remove joins a batch that pool-write.mjs commits to the coordination branch once the edits go quiet. The
 * other edits on the key do not wait for a batched one; a delete does.
 *
 * Answers: a body that is no JSON object, or a field that does not fit its route, is 400 `invalid` with its `error`.
 * Anything else is 202 with the command. A `done` command's result holds `pools`, `assignments` (each lane with a
 * list file or a display name: `lane`, `pools`, `pool`, its first existing pool, and `name`),
 * `revision` and `message`; a shared-pool edit whose batch was merged with another machine's edit adds `notes`
 * ([{ pool, text }]). A refused edit ends with reason `unavailable` and its `error`, writes nothing and sends the
 * board the pools as they stand.
 *
 * Exports POOL_ROUTES (route to kind), LANE_NAME_MAX, laneLists(runtime) and createPoolEdits(deps), which gives change(path, body, meta), revision(), saving() and flush().
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { matchBlock } from '../scripts/lib/plan-file.mjs';
import {
  LIST_VERBS,
  NAME_SUFFIX,
  createPool,
  decideSharedEdit,
  deletePool,
  editLanePools,
  isPoolLaneId,
  lanePools,
  listAssignments,
  listPools,
  openLane,
  poolNameError,
  primeSharedPools,
  readLaneName,
  sharedPools,
  writeLaneName,
} from '../scripts/lanes/pools.mjs';
import { POOLS_FILE } from '../scripts/lanes/coordination.mjs';
import { laneFilePath } from '../scripts/lib/lane-files.mjs';
import { rootOfRuntime } from '../scripts/lib/runtime.mjs';
import { Refusal } from './edit.mjs';
import { createPoolBatch, runPoolWriter } from './pool-batch.mjs';

export const POOL_ROUTES = {
  '/api/pools/create': 'create',
  '/api/pools/delete': 'delete',
  '/api/pools/place': 'place',
  '/api/pools/remove': 'remove',
  '/api/lanes/add': 'lane-add',
  '/api/lanes/name': 'lane-name',
  '/api/lanes/list': 'lane-list',
};

export const LANE_NAME_MAX = 40;

const laneNumber = (id) => Number(/\d+$/.exec(id)?.[0] ?? 0);

export function laneLists(runtime) {
  const rows = listAssignments(runtime).map((row) => ({ ...row }));
  const named = existsSync(runtime)
    ? readdirSync(runtime)
        .filter((file) => file.endsWith(NAME_SUFFIX))
        .map((file) => file.slice(0, -NAME_SUFFIX.length))
        .filter((lane) => isPoolLaneId(lane) && lane === lane.toLowerCase())
    : [];
  for (const lane of named) {
    if (!rows.some((row) => row.lane === lane)) rows.push({ lane, pool: null, pools: lanePools(runtime, lane) });
  }
  return rows.map((row) => ({ ...row, name: readLaneName(runtime, row.lane) })).sort((a, b) => laneNumber(a.lane) - laneNumber(b.lane));
}

const readPools = (runtime) => listPools(runtime).map(({ name, pool }) => ({ name, items: pool.items }));

export function createPoolEdits({
  runtime,
  plan,
  tickets,
  lanes = () => [],
  claims = () => [],
  commands,
  onChange = () => {},
  write = (request) => runPoolWriter(rootOfRuntime(runtime), request),
  quietMs,
  waits,
  log = () => {},
}) {
  let revision = Date.now();
  const batched = new Set();
  const batch = createPoolBatch({
    write,
    quietMs,
    log,
    request: (names) => {
      const { pools, tip } = sharedPools(runtime);
      return {
        runtime,
        seen: tip,
        before: Object.fromEntries(names.filter((name) => pools.has(name)).map((name) => [name, pools.get(name).items])),
        ...(waits ? { waits } : {}),
      };
    },
    written: (answer) => {
      if (answer.tip && typeof answer.text === 'string') primeSharedPools(runtime, { tip: answer.tip, files: { [POOLS_FILE]: answer.text } });
    },
  });
  const blocksOf = () => plan()?.blocks ?? [];

  const truth = (extra = {}) => ({
    pools: readPools(runtime),
    assignments: laneLists(runtime),
    revision,
    ...extra,
  });

  const rules = () => {
    const rows = tickets() ?? {};
    const planned = new Set(blocksOf().flatMap((block) => block.tickets ?? block.rows?.map((row) => row.id) ?? []));
    return {
      knownTicket: (id) => Object.hasOwn(rows, id) || planned.has(id),
      knownBlock: (word) => {
        const match = matchBlock(blocksOf(), word);
        return match.name ?? (match.ambiguous ? { ambiguous: match.ambiguous } : null);
      },
    };
  };

  const refuse = (status, error) => {
    if (status !== 400) {
      const now = truth();
      onChange({ pools: now.pools, assignments: now.assignments });
    }
    return new Refusal(status, { error, reason: status === 400 ? 'invalid' : 'unavailable', revision });
  };
  const text = (value) => typeof value === 'string' && value.length > 0;
  const poolName = (value) => text(value) && !poolNameError(value);
  const laneId = (value) => typeof value === 'string' && isPoolLaneId(value) && value === value.toLowerCase();
  const HELD_FILES = ['starting', 'session', 'parked', 'removing', 'ticket-start'];
  const taken = (id) =>
    (lanes() ?? []).some((lane) => lane.id === id) ||
    (claims() ?? []).some((claim) => String(claim.lane ?? '').endsWith(`/${id}`)) ||
    existsSync(join(runtime, `${id}.pid`)) ||
    HELD_FILES.some((kind) => existsSync(laneFilePath(runtime, id, kind)));
  const listWord = (pools) => (pools.length ? pools.join(' → ') : 'no pool');

  function problemOf(kind, body) {
    if (kind === 'lane-add') return null;
    if (kind.startsWith('lane-')) {
      if (!laneId(body.lane)) return `${kind.slice('lane-'.length)} needs lane (lane-<n>)`;
      if (kind === 'lane-name') {
        if (typeof body.name !== 'string') return 'name must be a text; an empty one removes the display name';
        const own = body.name.replace(/\s+/g, ' ').trim();
        if (own.length > LANE_NAME_MAX) return `a display name has at most ${LANE_NAME_MAX} characters`;
        if (/[\u0000-\u001f\u007f]/.test(own)) return 'a display name holds no control character';
      }
      if (kind === 'lane-list') {
        if (!LIST_VERBS.includes(body.verb)) return `verb must be one of ${LIST_VERBS.join(', ')}`;
        if (!Array.isArray(body.pools) || !body.pools.every(poolName)) return 'pools must be a list of pool names';
      }
      return null;
    }
    if (kind === 'create') {
      if (!poolName(body.name)) return 'name must be a pool name: free text on one line';
      if (body.entry !== undefined && !text(body.entry)) return 'entry must be a ticket ID or a block name';
    } else if (kind === 'delete') {
      if (!poolName(body.name)) return 'name must be a pool name';
    } else if (kind === 'place') {
      if (!poolName(body.pool) || !text(body.entry) || !Number.isInteger(body.at) || body.at < 0) {
        return 'place needs pool (a pool name), entry (a ticket ID or a block name) and at (a whole number from 0 on)';
      }
    } else if (kind === 'remove') {
      if (!poolName(body.pool) || !text(body.entry)) return 'remove needs pool (a pool name) and entry (a ticket ID or a block name)';
    }
    return null;
  }

  function laneChange(kind, body) {
    if (kind === 'lane-add') {
      const lane = openLane(runtime, taken, []);
      return done(`${lane}: added, not running; its list is empty`);
    }
    if (kind === 'lane-name') {
      const own = body.name.replace(/\s+/g, ' ').trim();
      const written = writeLaneName(runtime, body.lane, own);
      return done(written ? `${body.lane}: named ${written}` : `${body.lane}: display name removed`);
    }
    const edited = editLanePools(runtime, body.lane, body.verb, body.pools);
    if (edited.error) throw refuse(409, edited.error);
    return done(`${body.lane}: ${listWord(edited.pools)}, from its next claim on`);
  }

  function done(message, extra = {}) {
    revision++;
    const now = truth({ message, ...extra });
    onChange({ pools: now.pools, assignments: now.assignments });
    return now;
  }

  function apply(kind, body) {
    if (kind.startsWith('lane-')) return laneChange(kind, body);
    if (kind === 'create') {
      const made = createPool(runtime, body.name, { ...rules(), word: body.entry ?? null });
      if (made.error) throw refuse(409, made.error);
      return done(`${body.name}: pool created`);
    }
    const gone = deletePool(runtime, body.name);
    if (gone.error) throw refuse(409, gone.error);
    return done(
      gone.moved.length
        ? `${body.name}: pool removed -- it left the list${gone.moved.length === 1 ? '' : 's'} of ${gone.moved.join(', ')} from the next claim on`
        : `${body.name}: pool removed`,
    );
  }

  const wordOf = (item) => item.block ?? item.ticket;

  function viewOf(name) {
    const { pools, tip } = sharedPools(runtime);
    const one = pools.get(name);
    if (!one) return null;
    let items = one.items;
    const waiting = batch.queued().filter((edit) => edit.pool === name).length;
    for (const edit of batch.queued({ tip })) {
      if (edit.pool !== name) continue;
      const decided = decideSharedEdit({ items }, edit, {}, { onTip: false });
      if (!decided.error) items = decided.items;
    }
    return { items, waiting };
  }

  async function sharedChange(kind, body, ctx) {
    const one = viewOf(body.pool);
    if (!one) throw refuse(409, `"${body.pool}" is no pool`);
    const decided = decideSharedEdit(one, { kind, pool: body.pool, entry: body.entry, at: body.at }, rules(), { onTip: false });
    if (decided.error) throw refuse(409, decided.error);
    const entry = wordOf(decided.entry);
    const said = kind === 'place' ? `${body.pool}: ${entry} placed` : `${body.pool}: ${entry} removed`;
    if (decided.noop && !one.waiting) return done(said);
    const move = one.items.some((item) => wordOf(item) === entry);
    ctx.step('saving');
    const outcome = await batch.add({ kind, pool: body.pool, entry, ...(kind === 'place' ? { at: body.at, move } : {}) });
    if (!outcome.ok) throw refuse(409, outcome.error);
    if (outcome.result.error) throw refuse(409, outcome.result.error);
    const notes = outcome.notes.filter((note) => note.pool === body.pool);
    return done(said, notes.length ? { notes } : {});
  }

  const targetOf = (kind, body) => {
    if (kind === 'lane-add') return {};
    if (kind.startsWith('lane-')) return { lane: body.lane };
    return { pool: body.pool ?? body.name, ...(body.entry ? { entry: body.entry } : {}) };
  };

  function change(path, body, meta) {
    const kind = POOL_ROUTES[path];
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw refuse(400, 'the request is no JSON object');
    const found = problemOf(kind, body);
    if (found) throw refuse(400, found);
    const command = commands.give(
      {
        kind,
        key: 'pools',
        target: targetOf(kind, body),
        steps: ['writing'],
        passes: kind === 'delete' ? null : (other) => batched.has(other.id),
        run: async (rec, ctx) => {
          if (kind !== 'place' && kind !== 'remove') return { exit: 0, result: apply(kind, body) };
          batched.add(rec.id);
          try {
            return { exit: 0, result: await sharedChange(kind, body, ctx) };
          } finally {
            batched.delete(rec.id);
          }
        },
      },
      meta,
    );
    return { status: 202, body: { command } };
  }

  return {
    change,
    revision: () => revision,
    saving: () => batch.pending(),
    flush: () => batch.flush(),
  };
}
