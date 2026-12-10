// managed by the flow -- an update replaces this file
/**
 * The board's plan routes. Each change becomes a command on the key `plan`, so plan writes run one at a time.
 * Each runs `plan-write.mjs` as a child, so the push does not hold the board's read loop.
 *
 * Routes (server.mjs hands a POST with a JSON body here):
 *   POST /api/plan/move-ticket   { id, block, after, stamp }  moveTicket. block: a block name, or null for the backlog.
 *                                after: a ticket ID, or null for the top; not read for the backlog.
 *   POST /api/plan/move-block    { id, after, stamp }         moveBlock. id: a block name. after: a block name, or null for the top.
 *   POST /api/plan/add-block     { title }                    addBlock at the end. title: `<name>` or `<name>: <about>`.
 *   POST /api/plan/remove-block  { id, stamp }                removeBlock, then dropBlockInPools on the pools.
 * `stamp` is the planStamp of the plan the page showed. A body's own `accept` is dropped.
 *
 * Answers: 400 `invalid` for a body of another shape (requestProblem), else 202 `{ command }`, steps `writing` and
 * `reading`. The child gets the request plus `accept`: the stamps this board's own writes led to from that stamp
 * (the last 200 writes remembered), so moves queued behind each other all apply. A changed write waits through up to
 * three refreshes for the new tip. A done command's result is `{ changed, message, tip, stamp }`, plus `pools` for a removal.
 * Refusal reasons and their HTTP status: stale 409, locked 409, coordination 409, invalid 400, failed 500. A child that
 * throws, runs past two minutes or answers no JSON is `failed`. After a refusal the board refreshes, unless it is
 * `locked` or `invalid`.
 *
 * Exports:
 *   PLAN_ROUTES                    each route's path to its change kind.
 *   runWriter(root, request)       runs plan-write.mjs in root without the LANE variable; resolves its last stdout line as JSON.
 *   createPlanning({ root, coordinationTip, refreshNow, commands, onChange, log, run })
 *                                  gives change(path, body, meta) for the routes and state(), whose `busy` names the
 *                                  write in flight, or null.
 */
import { withoutFlowEnv } from '../scripts/lib/names.mjs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';

import { Refusal } from './edit.mjs';
import { gitEnv } from './git.mjs';
import { BOARD } from './places.mjs';
import { requestProblem } from './plan-write.mjs';

const WRITER = join(BOARD, 'plan-write.mjs');
const WRITE_TIMEOUT_MS = 2 * 60_000;
const STATUS_OF = { stale: 409, locked: 409, invalid: 400, coordination: 409, failed: 500 };
const OWN_STAMPS_KEPT = 200;
export const PLAN_ROUTES = {
  '/api/plan/move-ticket': 'move-ticket',
  '/api/plan/move-block': 'move-block',
  '/api/plan/add-block': 'add-block',
  '/api/plan/remove-block': 'remove-block',
};

export function runWriter(root, request) {
  return new Promise((done, failed) => {
    const env = withoutFlowEnv(gitEnv(root), 'LANE');
    const child = execFile(
      process.execPath,
      [WRITER],
      { cwd: root, env, timeout: WRITE_TIMEOUT_MS, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const line = String(stdout ?? '').trim().split('\n').pop();
        try {
          return done(JSON.parse(line));
        } catch {
          failed(new Error(String(stderr || error?.message || 'the plan writer gave no answer').trim().split('\n')[0]));
        }
      },
    );
    child.stdin.end(JSON.stringify(request));
  });
}

export function createPlanning({ root, coordinationTip, refreshNow, commands, onChange = () => {}, log = () => {}, run = runWriter }) {
  let busy = null;
  const own = new Map();

  const ownAfter = (stamp) => {
    const found = [];
    for (let at = own.get(stamp); at && !found.includes(at); at = own.get(at)) found.push(at);
    return found;
  };

  function wrote({ before, stamp }) {
    if (!before || !stamp || before === stamp) return;
    own.delete(before);
    own.set(before, stamp);
    for (const old of [...own.keys()].slice(0, Math.max(0, own.size - OWN_STAMPS_KEPT))) own.delete(old);
  }

  async function caughtUp(tip) {
    for (let attempt = 0; attempt < 3 && coordinationTip() !== tip; attempt++) await refreshNow();
  }

  async function write(request, ctx) {
    busy = request.kind === 'add-block' ? 'a new block' : request.kind === 'remove-block' ? `the removal of ${request.id}` : `the move of ${request.id}`;
    onChange();
    try {
      ctx.step('writing');
      let outcome;
      try {
        outcome = await run(root, { ...request, accept: ownAfter(request.stamp) });
      } catch (error) {
        await refreshNow();
        throw new Refusal(500, {
          error: `the plan writer failed (${error.message}) -- the board shows the plan as origin holds it now, which may hold the change.`,
          reason: 'failed',
        });
      }
      if (!outcome.ok) {
        if (outcome.reason !== 'locked' && outcome.reason !== 'invalid') await refreshNow();
        throw new Refusal(STATUS_OF[outcome.reason] ?? 500, { error: outcome.error, reason: outcome.reason ?? 'failed' });
      }
      wrote(outcome);
      if (outcome.changed) {
        log(outcome.message);
        ctx.step('reading');
        await caughtUp(outcome.tip);
      }
      return { exit: 0, result: { changed: outcome.changed, message: outcome.message, tip: outcome.tip, stamp: outcome.stamp, ...(outcome.pools ? { pools: outcome.pools } : {}) } };
    } finally {
      busy = null;
      onChange();
    }
  }

  function change(kind, body, meta) {
    const { accept: _accept, ...given } = body !== null && typeof body === 'object' ? body : {};
    const request = { ...given, kind };
    const problem = requestProblem(request);
    if (problem) throw new Refusal(400, { error: problem, reason: 'invalid' });
    const command = commands.give(
      {
        kind,
        key: 'plan',
        target: kind === 'add-block' ? { title: request.title } : { id: request.id },
        steps: ['writing', 'reading'],
        run: (_record, ctx) => write(request, ctx),
      },
      meta,
    );
    return { status: 202, body: { command } };
  }

  return {
    change: (path, body, meta) => change(PLAN_ROUTES[path], body, meta),
    state: () => ({ busy }),
  };
}
