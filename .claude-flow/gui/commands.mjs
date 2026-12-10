// managed by the flow -- an update replaces this file
/**
 * The board's command queue. Each changing request becomes a record that waits its turn on its key, runs its spec and
 * ends `done`, `refused`, `failed` or `cancelled`. Each record is a file, so a restarted board takes it back.
 *
 * A record: `id`, `page`, `kind`, `target`, `key`, `phase` (`waits`, `running` or an ended one), `seq`, `place`,
 * `waitsFor`, `steps`, `step`, `given`, `started`, `ended`, `exit`, `signal`, `reason`, `error`, `params`, `result`,
 * `offers`, `walk`, and `cancelling` once a cancel waits on it. Its `private` part stays out of every summary.
 *
 * createCommands({ folder, emit, keep = 50, max = 4, afterEach, afterMs = AFTER_MS, hold = false, log })
 *   folder     holds each record as `<id>.json`, written through its schema board-command by draft and rename at
 *              each change.
 *   emit       gets a record's summary after each write.
 *   keep       how many ended commands stay, with their `.out`, `.err` and `.exit.json`. One whose offers still stand
 *              (`OFFER_KEEP_MS`, 15 min after it ended), whose `walk.dir` exists or whose after-work runs is never trimmed.
 *   max        how many `cap` specs run at once.
 *   afterEach  after-work for each command that ends `done` or `failed`.
 *   afterMs    how long the after-work of a `done` or `failed` command holds its key at most (30 s).
 *   hold       nothing starts until `load()`; commands given meanwhile are written and wait.
 *   log        gets the words of errors the queue swallows.
 *
 * A spec: `kind`, `key`, `target`, `steps` and `walk` go into the record. Commands of one key run one at a time in
 * `seq` order, a counter, so two given in one millisecond keep their order.
 *   passes(rec)    true lets it run beside that command ahead on its key.
 *   waitsOn        more keys whose commands ahead hold it too.
 *   cap            counts against `max` until its run calls `uncap()`.
 *   fits(rec)      judges it at its turn; a falsy answer lets it run.
 *   run(rec, ctx)  does the work. ctx: `signal` (aborted by a cancel), `step(name)`, `uncap()`, `update(patch)`.
 *                  It returns `{exit, signal, result, offers, error}`: exit 0 or none is `done`, any other `failed`
 *                  with `error` or words from the signal or the code.
 *   after(rec)     after-work for any ended command.
 *   cancel(rec)    true lets a cancel end it while it runs.
 * `fits` refuses by returning `{reason, error, ...params}`; `fits` or `run` refuses by throwing an error with an
 * integer `status` below 500 and a `body` of that shape. `reason` defaults to `unavailable` (`invalid` for a 400 from
 * `run`), the rest goes to `params`. Any other throw ends it `failed`, its first line with paths cut (`scrubPaths`).
 *
 * A waiting command has a `place`, 1 + the commands ahead on its keys (the cap queue counts from 1), and `waitsFor`:
 * `{reason, id, kind}` of the last one ahead, `reason` being `busy-plan` on key `plan`, `busy-tell` on `tell`,
 * `landing` on `board-branch` behind a `land`, else `busy-object`; or `{reason: 'busy-cap', max, running}`.
 *
 * It returns:
 *   give(spec, {id, page})  takes a command and returns its summary. A known `id` returns that record instead; an
 *                           `id` that is no command id gets a random UUID.
 *   get(id), record(id)     the summary, or the whole record; null when it is not kept.
 *   read(query)             GET /api/command?id=<id>: 200 {command}; 400 no or bad id; 404 not kept.
 *   cancel({id})            POST /api/command/cancel: a waiting command ends `cancelled`; one inside `fits` is marked
 *                           `cancelling` and ends `cancelled` when the check returns; a running one ends only where
 *                           `spec.cancel` allows. 200 {command}; 400 no or bad id; 404 not kept; 409 `stale` when it
 *                           ended; 409 `unavailable` when it may not end.
 *   state()                 `{open, recent}`, recent newest first.
 *   update(id, patch)       merges into a record; `private` merges into its private part.
 *   busy(keys)              whether a command on those keys is open or in its after-work.
 *   onResume(fn)            adds a resumer: fn(rec) returns the spec that takes a restored open command back, or null.
 *   restore()               reads the folder once; creation calls it.
 *   load()                  ends the hold and hands each restored open command, in `seq` order, to the resumers. One no
 *                           resumer takes ends `failed`, 'the board restarted before it ended'; a waiting one marked
 *                           `cancelling` ends `cancelled`; a running one gets its new spec's `run`; a waiting one waits
 *                           on. Then it removes drafts, and the `.out`, `.err` and `.exit.json` files no record names, once
 *                           they are older than a run may last (30 min 10 s).
 *
 * Also exported: `isEnded(rec)`, `isCommandId(id)` (8 to 64 letters, digits and dashes), `scrubPaths(text)`,
 * `OFFER_KEEP_MS`, `AFTER_MS`.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { TypedError, readTypedOr, writeTyped } from '../scripts/lib/typed.mjs';

const ENDED = new Set(['done', 'refused', 'failed', 'cancelled']);
const ID = /^[0-9a-zA-Z-]{8,64}$/;
const iso = () => new Date().toISOString();
const STRAY_MS = 30 * 60_000 + 10_000;
export const OFFER_KEEP_MS = 15 * 60_000;
export const AFTER_MS = 30_000;

export const isEnded = (record) => ENDED.has(record.phase);
export const isCommandId = (id) => typeof id === 'string' && ID.test(id);

const refusalOf = (status, body) => Object.assign(new Error(body.error ?? 'refused'), { status, body });
const firstLine = (error) => String(error?.message ?? error).split('\n')[0];
export const scrubPaths = (text) => String(text).replace(/(?<![\w.:/-])\/(?:[^\s/'"`,;:()]+\/)*([^\s/'"`,;:()]+)/g, '$1');
const failureOf = (error) => scrubPaths(firstLine(error));
const isRefusal = (error) => Number.isInteger(error?.status) && error.status < 500 && error.body && typeof error.body === 'object';

function reasonFor(blockers, entry) {
  if (entry.rec.key === 'plan') return 'busy-plan';
  if (entry.rec.key === 'tell') return 'busy-tell';
  if (entry.rec.key === 'board-branch' && blockers.some((one) => one.rec.kind === 'land')) return 'landing';
  return 'busy-object';
}

export function createCommands({ folder, emit = () => {}, keep = 50, max = 4, afterEach = null, afterMs = AFTER_MS, hold = false, log = () => {} }) {
  let holding = hold;
  const entries = new Map();
  const resumers = [];
  const dirty = new Set();
  let ready = false;
  let restored = false;
  let seq = 0;
  let names = [];

  const byOrder = (a, b) => (a.rec.seq ?? 0) - (b.rec.seq ?? 0) || String(a.rec.given).localeCompare(String(b.rec.given)) || String(a.rec.id).localeCompare(String(b.rec.id));
  const pathOf = (id, ext = 'json') => join(folder, `${id}.${ext}`);
  const summary = (rec) => {
    const { private: _private, ...rest } = rec;
    return rest;
  };

  function write(rec) {
    try {
      if (!ready) {
        mkdirSync(folder, { recursive: true });
        ready = true;
      }
      writeTyped(pathOf(rec.id), 'board-command', rec);
    } catch (error) {
      log(`command record ${rec.id}: ${error instanceof TypedError ? error.message : firstLine(error)}`);
    }
  }

  function flush() {
    for (const entry of [...dirty]) {
      dirty.delete(entry);
      write(entry.rec);
      try {
        emit(summary(entry.rec));
      } catch (error) {
        log(`command emit: ${firstLine(error)}`);
      }
    }
  }
  const touch = (entry) => dirty.add(entry);

  function trim() {
    const offered = (rec) => Array.isArray(rec.offers) && rec.offers.length > 0 && Date.parse(rec.ended) + OFFER_KEEP_MS > Date.now();
    const ended = [...entries.values()].filter(
      (entry) => isEnded(entry.rec) && !offered(entry.rec) && !entry.settling && !(entry.rec.walk?.dir && existsSync(entry.rec.walk.dir)),
    );
    ended.sort((a, b) => String(a.rec.ended ?? a.rec.given).localeCompare(String(b.rec.ended ?? b.rec.given)));
    for (const entry of ended.slice(0, Math.max(0, ended.length - keep))) {
      entries.delete(entry.rec.id);
      for (const ext of ['json', 'out', 'err', 'exit.json']) rmSync(pathOf(entry.rec.id, ext), { force: true });
    }
  }

  function end(entry, patch) {
    if (isEnded(entry.rec)) return;
    entry.live = false;
    Object.assign(entry.rec, { place: null, waitsFor: null, step: null, ended: iso(), ...patch });
    touch(entry);
    trim();
    flush();
    const { rec, spec } = entry;
    const works = [];
    if (spec.after) works.push(() => spec.after(rec));
    if (afterEach && (rec.phase === 'done' || rec.phase === 'failed')) works.push(() => afterEach(rec));
    if (!works.length) return schedule();
    const running = Promise.all(works.map((work) => Promise.resolve().then(work).catch((error) => log(`after ${rec.id}: ${firstLine(error)}`))));
    if (rec.phase === 'refused' || rec.phase === 'cancelled') return schedule();
    entry.settling = true;
    let timer;
    const limit = new Promise((done) => {
      timer = setTimeout(done, afterMs);
      timer.unref?.();
    });
    Promise.race([running, limit]).finally(() => {
      clearTimeout(timer);
      entry.settling = false;
      schedule();
    });
    schedule();
  }

  const refusedAs = (entry, found) => {
    const { reason, error, ...params } = found;
    end(entry, { phase: 'refused', reason: reason ?? 'unavailable', error: error ?? null, params: Object.keys(params).length ? params : null });
  };

  async function turn(entry) {
    const { rec, spec } = entry;
    try {
      const found = spec.fits ? await spec.fits(rec) : null;
      if (isEnded(rec)) return;
      if (entry.cancelRequested) return end(entry, { phase: 'cancelled' });
      if (found) return refusedAs(entry, found);
    } catch (error) {
      if (isRefusal(error)) return refusedAs(entry, { ...error.body, reason: error.body.reason ?? 'unavailable' });
      return end(entry, { phase: 'failed', reason: 'failed', error: failureOf(error) });
    }
    Object.assign(rec, { phase: 'running', started: iso(), place: null, waitsFor: null, step: spec.steps?.[0] ?? null });
    touch(entry);
    flush();
    await go(entry);
  }

  async function go(entry) {
    const { rec, spec } = entry;
    entry.controller = new AbortController();
    const ctx = {
      signal: entry.controller.signal,
      step(name) {
        if (isEnded(rec) || rec.step === name) return;
        rec.step = name;
        touch(entry);
        flush();
      },
      uncap() {
        if (entry.uncapped || isEnded(rec)) return;
        entry.uncapped = true;
        schedule();
      },
      update(patch) {
        if (isEnded(rec)) return;
        const { private: own, ...rest } = patch ?? {};
        Object.assign(rec, rest);
        if (own) rec.private = { ...(rec.private ?? {}), ...own };
        touch(entry);
        flush();
      },
    };
    try {
      const out = (await spec.run(rec, ctx)) ?? {};
      if (isEnded(rec)) return;
      const exit = out.exit === undefined ? 0 : out.exit;
      const patch = { exit, signal: out.signal ?? rec.signal ?? null, result: out.result ?? rec.result ?? null, offers: out.offers ?? rec.offers ?? [] };
      if (exit === 0) end(entry, { ...patch, phase: 'done' });
      else {
        const words = out.error ?? (out.signal ? `it was ended by ${out.signal}` : exit === null ? 'it ended without an exit code' : `it exited with code ${exit}`);
        end(entry, { ...patch, phase: 'failed', reason: 'failed', error: words });
      }
    } catch (error) {
      if (isEnded(rec)) return;
      if (isRefusal(error)) return refusedAs(entry, { ...error.body, reason: error.body.reason ?? (error.status === 400 ? 'invalid' : 'unavailable') });
      end(entry, { phase: 'failed', reason: 'failed', error: failureOf(error) });
    }
  }

  function schedule() {
    if (holding) return;
    const open = [...entries.values()].filter((entry) => !isEnded(entry.rec) || entry.settling).sort(byOrder);
    const position = new Map(open.map((entry, at) => [entry, at]));
    const onKey = new Map();
    for (const entry of open) onKey.set(entry.rec.key, [...(onKey.get(entry.rec.key) ?? []), entry]);
    let capRunning = open.filter((entry) => entry.live && !isEnded(entry.rec) && entry.spec.cap && !entry.uncapped).length;
    let capWaiting = 0;
    const starts = [];
    for (const entry of open) {
      if (isEnded(entry.rec) || entry.live || entry.held) continue;
      const mine = position.get(entry);
      const ahead = (other) => position.get(other) < mine || other.live || other.settling;
      const own = onKey.get(entry.rec.key).filter((other) => other !== entry && ahead(other) && !entry.spec.passes?.(other.rec));
      const blockers = [...own, ...(entry.spec.waitsOn ?? []).flatMap((key) => (onKey.get(key) ?? []).filter(ahead))];
      const capped = entry.spec.cap && capRunning >= max;
      let place;
      let waitsFor;
      if (!blockers.length && !capped) {
        entry.live = true;
        if (entry.spec.cap) capRunning += 1;
        starts.push(entry);
        place = 1;
        waitsFor = null;
      } else if (blockers.length) {
        const last = blockers.at(-1);
        place = 1 + blockers.length;
        waitsFor = { reason: reasonFor(blockers, entry), id: last.rec.id, kind: last.rec.kind };
      } else {
        capWaiting += 1;
        place = capWaiting;
        waitsFor = { reason: 'busy-cap', max, running: capRunning };
      }
      if (entry.rec.place !== place || JSON.stringify(entry.rec.waitsFor) !== JSON.stringify(waitsFor)) {
        Object.assign(entry.rec, { place, waitsFor });
        touch(entry);
      }
    }
    flush();
    for (const entry of starts) turn(entry).catch((error) => log(`turn ${entry.rec.id}: ${firstLine(error)}`));
  }

  function enter(rec, spec) {
    const entry = { rec, spec, live: false, controller: null, cancelRequested: false };
    entries.set(rec.id, entry);
    return entry;
  }

  function restore() {
    if (restored) return;
    restored = true;
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    const loaded = [];
    for (const name of names) {
      const found = /^([0-9a-zA-Z-]{8,64})\.json$/.exec(name);
      if (!found) continue;
      const rec = readTypedOr(join(folder, name), 'board-command');
      if (rec?.id === found[1]) loaded.push(rec);
    }
    const some = (rec) => Number.isFinite(rec.seq);
    loaded.sort((a, b) => (some(a) && some(b) ? a.seq - b.seq : 0) || String(a.given).localeCompare(String(b.given)) || a.id.localeCompare(b.id));
    for (const rec of loaded) {
      if (!some(rec)) rec.seq = seq + 1;
      seq = Math.max(seq, rec.seq);
    }
    for (const rec of loaded) {
      if (entries.has(rec.id)) continue;
      if (isEnded(rec)) {
        entries.set(rec.id, { spec: { kind: null, run: async () => ({}) }, rec, live: false, controller: null });
        continue;
      }
      const held = { kind: rec.kind, key: rec.key, run: async () => ({}) };
      entries.set(rec.id, { rec, spec: held, live: rec.phase === 'running', held: true, controller: null, cancelRequested: false });
    }
  }

  function resume() {
    restore();
    const known = new Set([...entries.keys()]);
    for (const entry of [...entries.values()].sort(byOrder)) {
      if (!entry.held) continue;
      const { rec } = entry;
      entry.held = false;
      if (isEnded(rec)) continue;
      let spec = null;
      for (const resumeOne of resumers) {
        try {
          spec = resumeOne(rec);
        } catch (error) {
          log(`resume ${rec.id}: ${firstLine(error)}`);
        }
        if (spec) break;
      }
      if (spec) entry.spec = spec;
      if (!spec) {
        entry.live = false;
        Object.assign(rec, { phase: 'failed', reason: 'failed', error: 'the board restarted before it ended', place: null, waitsFor: null, step: null, ended: iso() });
        touch(entry);
      } else if (rec.cancelling && rec.phase === 'waits') {
        entry.live = false;
        Object.assign(rec, { phase: 'cancelled', place: null, waitsFor: null, step: null, ended: iso() });
        touch(entry);
      } else if (rec.phase === 'running') {
        entry.live = true;
        touch(entry);
      } else {
        rec.place = null;
        rec.waitsFor = null;
      }
    }
    const running = [...entries.values()].filter((entry) => entry.live && !isEnded(entry.rec));
    for (const entry of running) go(entry).catch((error) => log(`resume ${entry.rec.id}: ${firstLine(error)}`));
    trim();
    for (const name of names) {
      const stray = /^([0-9a-zA-Z-]{8,64})\.(?:out|err|exit\.json|(?:exit\.)?json\.\d+\.tmp)$/.exec(name);
      if (!stray || (known.has(stray[1]) && !name.endsWith('.tmp'))) continue;
      try {
        if (Date.now() - statSync(join(folder, name)).mtimeMs > STRAY_MS) rmSync(join(folder, name), { force: true });
      } catch {}
    }
    schedule();
  }

  const fresh = (spec, id, page) => ({
    id,
    page: page ?? null,
    kind: spec.kind,
    target: spec.target ?? null,
    key: spec.key,
    phase: 'waits',
    seq: (seq += 1),
    place: null,
    waitsFor: null,
    steps: spec.steps ?? [],
    step: null,
    given: iso(),
    started: null,
    ended: null,
    exit: null,
    signal: null,
    reason: null,
    error: null,
    params: null,
    result: null,
    offers: [],
    walk: spec.walk ?? null,
  });

  restore();

  return {
    give(spec, { id = null, page = null } = {}) {
      const known = isCommandId(id) ? entries.get(id) : null;
      if (known) return summary(known.rec);
      const entry = enter(fresh(spec, isCommandId(id) ? id : randomUUID(), page), spec);
      touch(entry);
      if (holding) flush();
      schedule();
      return summary(entry.rec);
    },
    get(id) {
      const entry = entries.get(id);
      return entry ? summary(entry.rec) : null;
    },
    record(id) {
      return entries.get(id)?.rec ?? null;
    },
    read(query) {
      const id = query.get('id');
      if (!isCommandId(id)) throw refusalOf(400, { error: 'no command id', reason: 'invalid' });
      const entry = entries.get(id);
      if (!entry) throw refusalOf(404, { error: 'no such command: the board keeps the last ones only', reason: 'invalid' });
      return { status: 200, body: { command: summary(entry.rec) } };
    },
    cancel(body) {
      const id = body?.id;
      if (!isCommandId(id)) throw refusalOf(400, { error: 'no command id', reason: 'invalid' });
      const entry = entries.get(id);
      if (!entry) throw refusalOf(404, { error: 'no such command: the board keeps the last ones only', reason: 'invalid' });
      const { rec, spec } = entry;
      if (isEnded(rec)) throw refusalOf(409, { error: `it ended already (${rec.phase})`, reason: 'stale' });
      if (rec.phase === 'waits' && !entry.live) {
        end(entry, { phase: 'cancelled' });
      } else if (rec.phase === 'waits') {
        entry.cancelRequested = true;
        rec.cancelling = true;
        touch(entry);
        flush();
      } else {
        let allowed = false;
        try {
          allowed = Boolean(spec.cancel?.(rec));
        } catch {}
        if (!allowed) throw refusalOf(409, { error: 'it cannot be ended while it runs: its script does not allow that', reason: 'unavailable' });
        entry.controller?.abort();
        end(entry, { phase: 'cancelled' });
      }
      return { status: 200, body: { command: summary(rec) } };
    },
    state() {
      const all = [...entries.values()].map((entry) => entry.rec);
      return {
        open: all.filter((rec) => !isEnded(rec)).map(summary),
        recent: all
          .filter(isEnded)
          .sort((a, b) => String(b.ended ?? b.given).localeCompare(String(a.ended ?? a.given)))
          .map(summary),
      };
    },
    update(id, patch) {
      const entry = entries.get(id);
      if (!entry) return null;
      const { private: own, ...rest } = patch ?? {};
      Object.assign(entry.rec, rest);
      if (own) entry.rec.private = { ...(entry.rec.private ?? {}), ...own };
      touch(entry);
      flush();
      return summary(entry.rec);
    },
    onResume(fn) {
      resumers.push(fn);
    },
    busy(keys) {
      const wanted = new Set([keys].flat());
      return [...entries.values()].some((entry) => wanted.has(entry.rec.key) && (!isEnded(entry.rec) || entry.settling));
    },
    restore,
    load() {
      restore();
      holding = false;
      resume();
    },
  };
}
