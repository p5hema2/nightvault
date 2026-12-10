// managed by the flow -- an update replaces this file
/**
 * The board's verb runs. A verb of `VERBS` (page/verbs.mjs) becomes a command in the board's registry
 * (commands.mjs), runs as a detached child, and leaves its output, its exit and the answers it offers.
 *
 * createActions({ root, runtime, state, commands, refreshNow, scanNow, readWork, output })
 *   `root` is the main checkout. `state` returns the board's state, which `availability` judges. `commands` is the
 *   board's registry; without it, actions makes its own. Each run keeps `<id>.out`, `<id>.err` and, from run-wrapper,
 *   `<id>.exit.json` (`{code, signal}`, schema board-action-exit) beside the registry's `<id>.json` in `<runtime>/board-actions`; the registry
 *   removes them with the record. `readWork` reads the worktrees and Docker again; `refreshNow` and `scanNow` read
 *   the board again after a run, and `readWork` too after a work verb. `output` gets each new piece of a stream as
 *   `{id, stream, from, text}`. Other options are test seams.
 *
 * start(body, meta)   POST /api/action {verb, section | ticket | lane | worktree | folder | project, yes, listed}
 *   `targetOf` (page/verbs.mjs) says which fields a verb takes. `meta` holds the
 *   `board-command` and `board-page` ids.
 *   400 `invalid`: a verb outside `VERBS`, one only the page runs, or arguments that do not fit the verb.
 *   409 `unavailable`: `availability` refuses the verb while nothing is open or settling on its key (nor on Start
 *       all or Resume all, for a start or resume of a lane or block). Work verbs and walks are judged at their turn
 *       only.
 *   409 `offer-lapsed`: an offered verb the board did not offer exactly so, or whose offer was used or lapsed.
 *   202 `{command, run}`: the command is handed to the registry, or was already, for a known `board-command` id.
 *       The answer does not wait for the run's turn.
 *
 * read(query)         GET /api/action?id=<id>
 *   200 `{run, stdout, stderr, sizes}`: the run as `runOf` builds it, its offers once it ended, the last 256 KiB of
 *   each stream, and each stream's full size. 400 without a run id, 404 for a run the registry no longer keeps.
 *
 * state()             `{running, recent}`: the runs whose phase is `running`, and the ended runs, newest first.
 *
 * At its turn:
 * - Every run counts against the registry's cap of 4. A start or resume of a lane or block waits behind Start all
 *   or Resume all; an abort passes a pause on its key. The registry cancels any run while it waits.
 * - Work verbs run the step `checking`, and may be cancelled there until they launch: they read the worktrees and
 *   Docker again, then ask `availability`. A failed check refuses (`unavailable`).
 * - The other verbs ask `availability` again; a walk (`WALKS`) then `walkRefusal`: `walk-open` when its window is
 *   open or opened in the last 15 s, `walk-rival` when the same walk of its block, or of a ticket of its block, is,
 *   `walk-leftover` when its worktree folder is still there, or `unavailable` when `tmux list-windows` fails.
 * - `repair-lock` and `repair-pids` run in the board itself and leave no exit file. Every other verb is a `spawn` of
 *   `node run-wrapper.mjs <id>.exit.json <command> <argv…>` in `root`: no shell, stdin ignored, a process group of its
 *   own. The command is `node <script>`, `git`, or `tmux` for a window (walk), which gets the board's `PATH`
 *   and `CLAUDE_CONFIG_DIR` by `-e`, since a window takes its environment from the tmux server; the command line
 *   shown leaves them out. The child runs without `FLOW_LANE`,
 *   `CLAUDE_CODE_SESSION_ID` and `GIT_OPTIONAL_LOCKS`, with git's and gh's prompts off.
 * - A run is ended 30 min after its start (`RUN_TIMEOUT_MS`): `SIGTERM` to its group, `SIGKILL` 10 s later;
 *   run-wrapper ignores the `SIGTERM` to keep the exit. After a restart, a launched run is followed while its process
 *   line names its exit file. It fails when it left no exit code, or when its process line cannot be read. A run
 *   that had not launched runs its checks again.
 * - A walk whose window opened (exit 0) leaves the cap and steps `worktree` until the walk's marker names its
 *   session, `sandbox` until the session's transcript exists, and `session` until the transcript names the Remote
 *   Control link; it fails when its window closes first, or after 10 min (`WALK_CONNECT_MS`).
 *
 * Exit codes that offer an answer (`offersOf`, read only from the lines the script prints for the choice):
 *   3  with one `  listed as <key>` line: a block's or ticket's abort offers `-abort-yes`, then its resume when the
 *      session is paused, or its finish, stop and pause, or nothing more while its start runs or ended; a lane's
 *      removal offers `lane-remove-resume` and `lane-remove-abort-yes`.
 *   5  (`START_ASKS_EXIT`) with an `asks: limit` line: a ticket's resume offers `ticket-resume-anyway`.
 *   0  with `ticket-takeover`'s `adopt:` line: `ticket-takeover-adopt` and `ticket-takeover-discard`.
 * An offer runs once, exactly as offered, within 15 min (`OFFER_MS`), and lasts through a restart. A run's end
 * drops the offers on its key, unless it is an offered answer that failed without offering anew.
 *
 * Also exported: `offersOf`; `inspectRun` and `alive`, which tell whether a pid still runs a given exit file;
 * `UNREADABLE_NOTE`; and `MAX_RUNNING`, which no module reads.
 */
import { flowEnv, withoutFlowEnv } from '../scripts/lib/names.mjs';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { createCommands, isCommandId } from './commands.mjs';
import { Refusal } from './edit.mjs';
import { gitDirOf, gitProcessesIn } from './git.mjs';
import { START_ASKS_EXIT } from '../scripts/lanes/limits.mjs';
import { walkDirOf } from '../scripts/lanes/walk.mjs';
import { projectSlug } from '../scripts/lib/agent-transcripts.mjs';
import { readMarker } from '../scripts/lib/worktrees.mjs';
import { laneIdForSession } from '../scripts/lib/lane-store.mjs';
import { SCRIPTS_FOLDER, patternOf } from '../scripts/lib/flow-folder.mjs';
import { readTypedOr } from '../scripts/lib/typed.mjs';
import { flowCommand, flowPath } from '../scripts/lib/roots.mjs';
import { RUN_WRAPPER_SCRIPT, TICKET_START_SCRIPT, WORKER_SCRIPT, WORK_SCRIPT, actionsDirOf, dropDeadPidFiles } from './places.mjs';
import {
  LOCK_MIN_SECONDS,
  ANYWAY,
  VERBS,
  waitsOnAllVerb,
  WALKS,
  WORK_VERBS,
  availability,
  blockingRun,
  commandOf,
  rivalWalksOf,
  isVerb,
  baseOf,
  targetKey,
  targetOf,
  ticketFacts,
  walkWindowOf,
} from './page/verbs.mjs';
import { createRemoteReader } from './session.mjs';

export const RUN_TIMEOUT_MS = 30 * 60_000;
const KILL_GRACE_MS = 10_000;
const OFFER_MS = 15 * 60_000;
const OUTPUT_KEPT = 256 * 1024;
export const MAX_RUNNING = 4;
export const WALK_CONNECT_MS = 10 * 60_000;
const OUTPUT_CHUNK = 64 * 1024;
const SCRIPTS = { worker: WORKER_SCRIPT, tickets: TICKET_START_SCRIPT, work: WORK_SCRIPT };
const WORKER_COMMAND = patternOf(flowCommand(WORKER_SCRIPT));
const WINDOW_SCRIPTS = [`${SCRIPTS_FOLDER}/lanes/walk.mjs`];

const STATUS_TIMEOUT_MS = 2 * 60_000;
const OPENING_MS = 15_000;

function walkArgs([verb, ...rest]) {
  const env = ['PATH', 'CLAUDE_CONFIG_DIR'].filter((name) => process.env[name]).flatMap((name) => ['-e', `${name}=${process.env[name]}`]);
  return [verb, ...env, ...rest].map((arg) => (WINDOW_SCRIPTS.includes(arg) ? flowPath(arg) : arg));
}

function childEnv(lane) {
  const { GIT_OPTIONAL_LOCKS: _locks, CLAUDE_CODE_SESSION_ID: _session, ...rest } = withoutFlowEnv(process.env, 'LANE');
  return { ...rest, ...(lane ? flowEnv({ LANE: lane }) : {}), GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
}

function tailRead(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch {
    return { text: '', size: 0 };
  }
  try {
    const { size } = fstatSync(fd);
    const from = Math.max(0, size - OUTPUT_KEPT);
    const buffer = Buffer.alloc(size - from);
    let got = 0;
    while (got < buffer.length) {
      const read = readSync(fd, buffer, got, buffer.length - got, from + got);
      if (!read) break;
      got += read;
    }
    return { text: (from ? '[board] … the start is left out\n' : '') + buffer.subarray(0, got).toString('utf8'), size: from + got };
  } finally {
    closeSync(fd);
  }
}

const tailOf = (path) => tailRead(path).text;

const offerKey = (verb, target) => `${verb}|${targetKey(verb, target)}|${target.listed ?? ''}`;

export function offersOf(run, text) {
  const offers = [];
  const add = (verb, target, label = VERBS[verb].label) => offers.push({ verb, target, label, command: commandOf(verb, target) });
  const object = run.verb.split('-')[0];
  if (run.verb === 'lane-remove') {
    const keys = [...text.matchAll(/^ {2}listed as ([0-9a-f]{12}-[0-9a-f]{12})$/gm)].map((match) => match[1]);
    if (run.exit === 3 && keys.length === 1) {
      add('lane-remove-resume', run.target);
      add('lane-remove-abort-yes', { ...run.target, listed: keys[0] });
    }
  }
  if (/^(?:section|ticket)-abort(?:-yes)?$/.test(run.verb)) {
    const keys = [...text.matchAll(/^ {2}listed as ([0-9a-f]{12}-[0-9a-f]{12})$/gm)].map((match) => match[1]);
    if (run.exit === 3 && keys.length === 1) {
      const { listed: _listed, ...target } = run.target;
      add(`${object}-abort-yes`, { ...target, listed: keys[0] });
      const starting = /: its start (?:runs|ended) /.test(text);
      if (!starting && /: (?:runs|does not run)[^\n]*; its session is paused in /.test(text)) add(`${object}-resume`, target);
      else if (!starting) {
        add(`${object}-finish`, target);
        add(`${object}-stop`, target);
        add(`${object}-pause`, target);
      }
    }
  }
  if (run.exit === START_ASKS_EXIT && Object.hasOwn(ANYWAY, `${baseOf(run.verb)}-anyway`) && /^asks: limit -- /m.test(text)) {
    add(`${baseOf(run.verb)}-anyway`, run.target);
  }
  const adoptLine = new RegExp(`^adopt: {3}${WORKER_COMMAND} ticket-takeover ${run.target.ticket} --adopt$`, 'm');
  if (run.verb === 'ticket-takeover' && run.exit === 0 && adoptLine.test(text)) {
    add('ticket-takeover-adopt', run.target);
    add('ticket-takeover-discard', run.target);
  }
  return offers;
}

const sleep = (ms, signal) =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), done()), { once: true });
  });

export const inspectRun = (pid, exitFile) => {
  try {
    process.kill(pid, 0);
  } catch {
    return 'not';
  }
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes(exitFile) ? 'ours' : 'not';
  } catch {}
  try {
    const line = execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    return line.includes(exitFile) ? 'ours' : 'not';
  } catch (error) {
    return error?.status === 1 ? 'not' : 'unreadable';
  }
};

export const alive = (pid, exitFile) => inspectRun(pid, exitFile) === 'ours';

export const UNREADABLE_NOTE = 'the board could not read the process line of this run (no /proc and no ps), so it was not followed after the restart, and no exit code was kept';

const walkNameParts = (name) => ({ subject: name.slice(0, name.lastIndexOf(' ')), walk: name.slice(name.lastIndexOf(' ') + 1) });

export function createActions({
  root,
  runtime,
  state,
  commands = null,
  refreshNow = () => {},
  scanNow = () => {},
  readWork = async () => {},
  output = () => {},
  processes = gitProcessesIn,
  dropPids = dropDeadPidFiles,
  windows = null,
  pollMs = 1000,
  outputMs = 250,
  walkConnectMs = WALK_CONNECT_MS,
}) {
  const folder = actionsDirOf(runtime);
  const registry = commands ?? createCommands({ folder });
  const tmuxWindows = () => (windows ? windows() : listWindows());
  const offers = new Map();
  const opening = new Map();
  const remoteOf = createRemoteReader();
  let hydrated = false;

  const outOf = (id) => join(folder, `${id}.out`);
  const errOf = (id) => join(folder, `${id}.err`);
  const exitOf = (id) => join(folder, `${id}.exit.json`);
  const transcriptOf = (walk) => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects', projectSlug(walk.dir), `${walk.session}.jsonl`);
  const isRun = (rec) => isVerb(rec.kind) && !VERBS[rec.kind].page;
  const refuse = (status, error, reason) => new Refusal(status, { error, reason });

  const links = new Map();

  function walkOf(walk, connecting) {
    let remote = walk.remote ?? links.get(walk.session) ?? null;
    if (!remote && connecting) {
      const path = transcriptOf(walk);
      remote = existsSync(path) ? remoteOf(path) : null;
      if (remote) links.set(walk.session, remote);
    }
    return { window: walk.window, session: walk.session, lane: laneIdForSession(walk.session), dir: walk.dir, remote };
  }

  function runOf(rec) {
    const refused = rec.phase === 'refused' || rec.phase === 'cancelled';
    return {
      id: rec.id,
      verb: rec.kind,
      target: rec.target,
      key: rec.key,
      command: rec.id,
      commandLine: commandOf(rec.kind, { ...rec.target, root, session: rec.walk?.session }),
      started: rec.started,
      ended: rec.ended,
      exit: rec.exit,
      signal: rec.signal,
      ...(rec.walk ? { walk: walkOf(rec.walk, !rec.ended) } : {}),
      ...(refused || rec.phase === 'failed' ? { phase: rec.phase, reason: rec.reason, error: rec.error } : {}),
    };
  }

  const judging = (rec) => {
    const now = state();
    return { ...now, actions: { ...now.actions, running: (now.actions?.running ?? []).filter((run) => run.id !== rec.id) } };
  };

  function trackOffers(rec, exit, found, at = Date.now()) {
    const refusedAnswer = VERBS[rec.kind].offered && exit !== 0 && !found.length;
    if (!refusedAnswer) for (const key of [...offers.keys()]) if (key.split('|')[1] === rec.key) offers.delete(key);
    for (const offer of found) if (VERBS[offer.verb]?.offered) offers.set(offerKey(offer.verb, offer.target), at + OFFER_MS);
  }

  function hydrate() {
    if (hydrated) return;
    hydrated = true;
    for (const one of registry.state().recent.reverse()) {
      const rec = registry.record(one.id);
      if (!rec || !isRun(rec) || !rec.started || !rec.ended || ['refused', 'cancelled'].includes(rec.phase)) continue;
      if (Date.parse(rec.ended) + OFFER_MS > Date.now()) trackOffers(rec, rec.exit, rec.offers ?? [], Date.parse(rec.ended));
    }
  }

  function takeOffer(verb, target) {
    hydrate();
    const key = offerKey(verb, target);
    const until = offers.get(key);
    if (!until || until < Date.now()) return false;
    offers.delete(key);
    return true;
  }

  function listWindows() {
    return new Promise((done) => {
      execFile('tmux', ['list-windows', '-a', '-F', '#{window_name}'], { timeout: STATUS_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout) =>
        done(error ? null : String(stdout).split('\n')),
      );
    });
  }

  async function walkRefusal(verb, target, now, walk) {
    const name = walkWindowOf(verb, target);
    if (!name) return null;
    const mine = walkNameParts(name);
    const open = { reason: 'walk-open', ...mine, error: `the window ${name} is open already: finish that walk, or close its window` };
    if ((opening.get(name) ?? 0) > Date.now()) return open;
    opening.set(name, Date.now() + OPENING_MS);
    const names = await tmuxWindows();
    if (!names) {
      opening.delete(name);
      return { reason: 'unavailable', error: 'tmux list-windows failed: the board cannot tell whether that walk runs already' };
    }
    if (names.includes(name)) return open;
    const rival = rivalWalksOf(now, verb, target).find((other) => names.includes(other) || (opening.get(other) ?? 0) > Date.now());
    if (rival) {
      opening.delete(name);
      return { reason: 'walk-rival', ...walkNameParts(rival), error: `the window ${rival} walks the same tickets: finish that walk first` };
    }
    if (walk && existsSync(walk.dir)) {
      opening.delete(name);
      const left = basename(walk.dir);
      return {
        reason: 'walk-leftover',
        folder: left,
        error: `the worktree folder ${left} of an earlier walk is still there: finish that walk, or end it with walk.mjs end in that folder`,
      };
    }
    return null;
  }

  function removeLock(worktree) {
    const out = [];
    const err = [];
    let exit = 1;
    try {
      const lock = join(gitDirOf(worktree), 'index.lock');
      const look = () => {
        try {
          const stat = statSync(lock);
          return { at: stat.mtimeMs, ino: stat.ino };
        } catch {
          return null;
        }
      };
      const before = look();
      const at = before?.at ?? null;
      const found = processes(worktree);
      const after = look();
      if (at === null) {
        out.push(`${lock} is gone already -- nothing removed.`);
        exit = 0;
      } else if ((Date.now() - at) / 1000 < LOCK_MIN_SECONDS) {
        err.push(`${lock} is ${Math.round((Date.now() - at) / 60_000)} min old -- a commit may still write it; nothing removed.`);
      } else if (found === null) {
        err.push(`the processes of this machine cannot be read, so nothing proves the lock dead -- nothing removed.`);
      } else if (!after || after.ino !== before.ino || after.at !== before.at) {
        err.push(`${lock} changed while the processes were read -- nothing removed; look again.`);
      } else if (found.length) {
        err.push(`a git process works in ${worktree} -- nothing removed:`);
        for (const one of found) err.push(`  pid ${one.pid}: ${one.args}`);
      } else {
        unlinkSync(lock);
        out.push(`removed ${lock}, ${Math.round((Date.now() - at) / 60_000)} min old; no git process works in ${worktree}.`);
        exit = 0;
      }
    } catch (error) {
      err.push(`[board] ${error.message}`);
    }
    return { exit, stdout: out.map((line) => `${line}\n`).join(''), stderr: err.map((line) => `${line}\n`).join('') };
  }

  function dropPidFiles() {
    try {
      const dropped = dropPids(runtime);
      const stdout = dropped.length
        ? dropped.map((entry) => `removed ${entry.id}.pid, which named process ${entry.pid}, no lane's\n`).join('')
        : 'no pid file names a process that is gone -- nothing removed.\n';
      return { exit: 0, stdout, stderr: '' };
    } catch (error) {
      return { exit: 1, stdout: '', stderr: `[board] ${error.message}\n` };
    }
  }

  function watchOutput(id, fromEnd) {
    const streams = ['out', 'err'].map((stream) => {
      const path = stream === 'out' ? outOf(id) : errOf(id);
      let offset = 0;
      if (fromEnd) {
        try {
          offset = statSync(path).size;
        } catch {}
      }
      return { stream, path, offset, decoder: new StringDecoder('utf8') };
    });
    const pump = () => {
      for (const one of streams) {
        let size;
        try {
          size = statSync(one.path).size;
        } catch {
          continue;
        }
        if (size <= one.offset) continue;
        let fd;
        try {
          fd = openSync(one.path, 'r');
          while (one.offset < size) {
            const buffer = Buffer.alloc(Math.min(OUTPUT_CHUNK, size - one.offset));
            const got = readSync(fd, buffer, 0, buffer.length, one.offset);
            if (!got) break;
            const from = one.offset;
            one.offset += got;
            const text = one.decoder.write(buffer.subarray(0, got));
            if (text) output({ id, stream: one.stream, from, text });
          }
        } catch {
        } finally {
          if (fd !== undefined) closeSync(fd);
        }
      }
    };
    const timer = setInterval(pump, outputMs);
    timer.unref();
    return {
      stop() {
        clearInterval(timer);
        pump();
      },
    };
  }

  const readExit = (id) => readTypedOr(exitOf(id), 'board-action-exit');

  function supervise(rec, { child, pid }) {
    return new Promise((resolve) => {
      const started = Date.parse(rec.started) || Date.now();
      const watcher = watchOutput(rec.id, !child);
      let note = null;
      let poller = null;
      let settled = false;
      const group = (signal) => {
        try {
          process.kill(-pid, signal);
        } catch {}
      };
      const timer = setTimeout(() => {
        note = `[board] ended after ${RUN_TIMEOUT_MS / 60_000} min`;
        group('SIGTERM');
        setTimeout(() => group('SIGKILL'), KILL_GRACE_MS).unref();
      }, Math.max(0, RUN_TIMEOUT_MS - (Date.now() - started)));
      timer.unref();
      const done = (fallback) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(poller);
        const found = readExit(rec.id) ?? fallback;
        watcher.stop();
        resolve({ exit: typeof found.code === 'number' ? found.code : null, signal: found.signal ?? null, note: note ?? found.error ?? null });
      };
      if (child) {
        child.on('error', (error) => done({ code: null, signal: null, error: error.message }));
        child.on('exit', (code, signal) => done({ code, signal }));
        return;
      }
      const look = () => {
        if (existsSync(exitOf(rec.id))) return done({});
        const seen = inspectRun(pid, exitOf(rec.id));
        if (seen === 'unreadable') done({ code: null, signal: null, error: UNREADABLE_NOTE });
        else if (seen === 'not') done({ code: null, signal: null, error: 'it ended while the board was down, and no exit code was kept' });
      };
      poller = setInterval(look, 500);
      poller.unref();
      look();
    });
  }

  function launch(rec, entry, target, ctx) {
    const command = ['git', 'tmux'].includes(entry.script) ? entry.script : process.execPath;
    const args =
      entry.script === 'git'
        ? entry.argv(target)
        : entry.script === 'tmux'
          ? walkArgs(entry.argv({ ...target, root }))
          : [resolve(root, SCRIPTS[entry.script]), ...entry.argv(target)];
    mkdirSync(folder, { recursive: true });
    rmSync(exitOf(rec.id), { force: true });
    const outFd = openSync(outOf(rec.id), 'w');
    const errFd = openSync(errOf(rec.id), 'w');
    let child;
    try {
      child = spawn(process.execPath, [resolve(root, RUN_WRAPPER_SCRIPT), exitOf(rec.id), command, ...args], {
        cwd: entry.cwd?.(target) ?? root,
        env: childEnv(entry.lane?.(target)),
        stdio: ['ignore', outFd, errFd],
        detached: true,
      });
    } catch (error) {
      return Promise.resolve({ exit: null, signal: null, note: error.message });
    } finally {
      closeSync(outFd);
      closeSync(errFd);
    }
    ctx.update({ private: { pid: child.pid, launched: new Date().toISOString() } });
    return supervise(rec, { child, pid: child.pid });
  }

  async function monitorWalk(rec, ctx) {
    const walk = rec.walk;
    const transcript = transcriptOf(walk);
    const launched = Date.parse(rec.private?.launched ?? rec.started) || Date.now();
    for (let tick = 0; ; tick += 1) {
      if (ctx.signal.aborted) return;
      const made = existsSync(walk.dir) && readMarker(walk.dir)?.session === walk.session;
      const started = existsSync(transcript);
      const link = started ? remoteOf(transcript) : null;
      if (link) {
        ctx.update({ walk: { ...rec.walk, remote: link } });
        return;
      }
      ctx.step(started ? 'session' : made ? 'sandbox' : 'worktree');
      if (Date.now() - launched > walkConnectMs) {
        throw new Error(`its session did not connect within ${Math.round(walkConnectMs / 60_000)} min; the window may still be open`);
      }
      if (tick % 5 === 4) {
        const names = await tmuxWindows();
        if (names && !names.includes(walk.window)) throw new Error('its window closed before its session connected');
      }
      await sleep(pollMs, ctx.signal);
    }
  }

  async function ended(rec, ctx, { exit, signal, note }) {
    if (note) appendFileSync(errOf(rec.id), `${note}\n`);
    const text = `${tailOf(outOf(rec.id))}${tailOf(errOf(rec.id))}`;
    const found = offersOf({ verb: rec.kind, target: rec.target, exit }, text);
    trackOffers(rec, exit, found);
    ctx.update({ exit, signal, offers: found });
    if (rec.walk && exit === 0) {
      ctx.uncap();
      await monitorWalk(rec, ctx);
    }
    return { exit, signal, offers: found, error: note && exit === null ? note.replace(/^\[board\] /, '') : undefined };
  }

  async function execute(rec, ctx) {
    const { kind: verb } = rec;
    let target = rec.target;
    const entry = VERBS[verb];
    if (WORK_VERBS.includes(verb)) {
      ctx.step('checking');
      await readWork();
      const can = availability(judging(rec), verb, target);
      if (!can.ok) throw refuse(409, can.why, 'unavailable');
    }
    if (ctx.signal.aborted) return {};
    if (rec.steps?.[0] === 'checking') ctx.step('running');
    if (verb === 'ticket-release') {
      target = { ...target, worktree: ticketFacts(judging(rec), target.ticket).worktree.path };
      ctx.update({ target });
    }
    if (verb === 'repair-lock' || verb === 'repair-pids') {
      const done = verb === 'repair-lock' ? removeLock(target.worktree) : dropPidFiles();
      mkdirSync(folder, { recursive: true });
      writeFileSync(outOf(rec.id), done.stdout);
      writeFileSync(errOf(rec.id), done.stderr);
      output({ id: rec.id, stream: 'out', from: 0, text: done.stdout });
      return ended(rec, ctx, { exit: done.exit, signal: null });
    }
    const walking = rec.walk ? { ...target, session: rec.walk.session } : target;
    return ended(rec, ctx, await launch(rec, entry, walking, ctx));
  }

  async function adopt(rec, ctx) {
    return ended(rec, ctx, await supervise(rec, { child: null, pid: rec.private.pid }));
  }

  function specOf(verb, target, walk = null) {
    const key = targetKey(verb, target);
    const checks = WORK_VERBS.includes(verb);
    return {
      kind: verb,
      target,
      key,
      cap: true,
      steps: walk ? ['worktree', 'sandbox', 'session'] : checks ? ['checking', 'running'] : ['running'],
      walk,
      waitsOn: waitsOnAllVerb(verb) ? ['flow:flow-start', 'flow:flow-resume'] : [],
      passes: (running) => !blockingRun([{ verb: running.kind, key: running.key }], verb, key),
      fits: async (rec) => {
        if (checks) return null;
        const now = judging(rec);
        const can = availability(now, verb, target);
        if (!can.ok) return { reason: 'unavailable', error: can.why };
        return walkRefusal(verb, target, now, walk);
      },
      run: execute,
      cancel: (rec) => rec.step === 'checking' && !rec.private?.pid,
      after: async (rec) => {
        if (rec.phase === 'cancelled' && walk) opening.delete(walk.window);
        if (['refused', 'cancelled'].includes(rec.phase)) return;
        const again = [Promise.resolve(scanNow()), Promise.resolve(refreshNow())];
        if (WORK_VERBS.includes(verb)) again.push(Promise.resolve(readWork()));
        await Promise.allSettled(again);
      },
    };
  }

  registry.onResume((rec) => {
    if (!isRun(rec)) return null;
    const spec = specOf(rec.kind, rec.target, rec.walk ?? null);
    if (rec.phase === 'running' && rec.private?.pid) return { ...spec, run: adopt };
    return spec;
  });

  function walkOfStart(verb, target) {
    const window = walkWindowOf(verb, target);
    if (!window) return null;
    const session = randomUUID();
    const dir = walkDirOf(root, WALKS[verb], target.ticket ?? target.section);
    return { window, session, lane: laneIdForSession(session), dir, remote: null };
  }

  return {
    async start(body, meta = {}) {
      const verb = body.verb;
      if (!isVerb(verb) || VERBS[verb].page) throw refuse(400, "a verb outside the board's list", 'invalid');
      const target = targetOf(verb, body);
      if (!target) throw refuse(400, `arguments that do not fit ${verb}`, 'invalid');
      const known = isCommandId(meta.id) ? registry.record(meta.id) : null;
      if (known) return { status: 202, body: { command: registry.get(known.id), run: runOf(known) } };
      const key = targetKey(verb, target);
      const entry = VERBS[verb];
      const untouched = !registry.busy([key, ...(waitsOnAllVerb(verb) ? ['flow:flow-start', 'flow:flow-resume'] : [])]);
      if (untouched && !WORK_VERBS.includes(verb) && !walkWindowOf(verb, target)) {
        const can = availability(state(), verb, target);
        if (!can.ok) throw refuse(409, can.why, 'unavailable');
      }
      if (entry.offered && !takeOffer(verb, target)) {
        throw refuse(409, `${verb} runs only as the answer the board offered after the run before it`, 'offer-lapsed');
      }
      const given = registry.give(specOf(verb, target, walkOfStart(verb, target)), meta);
      return { status: 202, body: { command: given, run: runOf(registry.record(given.id)) } };
    },
    read(query) {
      const id = query.get('id');
      if (!isCommandId(id)) throw refuse(400, 'no run id', 'invalid');
      const rec = registry.record(id);
      if (!rec || !isRun(rec)) throw refuse(404, 'no such run -- the board keeps the last ones only', 'invalid');
      const out = tailRead(outOf(id));
      const err = tailRead(errOf(id));
      return {
        status: 200,
        body: { run: { ...runOf(rec), offers: rec.ended ? rec.offers : [] }, stdout: out.text, stderr: err.text, sizes: { out: out.size, err: err.size } },
      };
    },
    state() {
      const all = registry.state();
      const runs = (list) => list.map((one) => registry.record(one.id)).filter((rec) => rec && isRun(rec));
      return {
        running: runs(all.open)
          .filter((rec) => rec.phase === 'running')
          .map(runOf),
        recent: runs(all.recent).map(runOf),
      };
    },
  };
}
