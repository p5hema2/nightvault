// managed by the flow -- an update replaces this file
import { execFile } from 'node:child_process';
import { join } from 'node:path';

import { withoutFlowEnv } from '../scripts/lib/names.mjs';
import { scrubPaths } from './commands.mjs';
import { gitEnv } from './git.mjs';
import { BOARD } from './places.mjs';

export const QUIET_MS = 3000;
const WRITER = join(BOARD, 'pool-write.mjs');
const WRITE_TIMEOUT_MS = 2 * 60_000;

const firstLine = (error) => scrubPaths(String(error?.message ?? error).split('\n')[0]);

export function runPoolWriter(root, request) {
  return new Promise((done, failed) => {
    const env = withoutFlowEnv(gitEnv(root), 'LANE');
    const options = { cwd: root, env, timeout: WRITE_TIMEOUT_MS, encoding: 'utf8', detached: true };
    const child = execFile(process.execPath, [WRITER], options, (error, stdout, stderr) => {
      const line = String(stdout ?? '').trim().split('\n').pop();
      try {
        return done(JSON.parse(line));
      } catch {
        failed(new Error(scrubPaths(String(stderr || error?.message || 'the pool writer gave no answer').trim().split('\n')[0])));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

const outcomeOf = (answer, at) =>
  answer?.ok
    ? { ok: true, result: answer.results?.[at] ?? { error: 'the pool writer gave no answer for this edit' }, notes: answer.notes ?? [], tip: answer.tip, text: answer.text }
    : { ok: false, error: answer?.error ?? 'not saved: the pool writer gave no answer' };

export function createPoolBatch({ write, quietMs = QUIET_MS, request = () => ({}), written = () => {}, log = () => {} }) {
  let open = [];
  let sending = [];
  let timer = null;
  let running = null;
  let due = false;
  let sendingFrom = null;

  function send() {
    const items = open;
    open = [];
    sending = items;
    const edits = items.map((item) => item.edit);
    let asked = null;
    let problem = null;
    try {
      asked = request([...new Set(edits.map((edit) => edit.pool))]);
      sendingFrom = asked?.seen ?? null;
    } catch (error) {
      problem = error;
    }
    running = Promise.resolve()
      .then(() => {
        if (problem) throw problem;
        return write({ ...asked, edits });
      })
      .catch((error) => ({ ok: false, error: `not saved: ${firstLine(error)}` }))
      .then((answer) => {
        try {
          if (answer?.ok) written(answer);
        } catch (error) {
          log(`pool batch: ${firstLine(error)}`);
        }
        items.forEach((item, at) => item.resolve(outcomeOf(answer, at)));
      })
      .finally(() => {
        running = null;
        sending = [];
        sendingFrom = null;
        if (due) {
          due = false;
          if (open.length) send();
        }
      });
    return running;
  }

  function fire() {
    timer = null;
    if (!open.length) return;
    if (running) due = true;
    else send();
  }

  return {
    add(edit) {
      return new Promise((resolve) => {
        open.push({ edit, resolve });
        due = false;
        clearTimeout(timer);
        timer = setTimeout(fire, quietMs);
      });
    },
    queued: ({ tip } = {}) => [...(tip === undefined || tip === sendingFrom ? sending : []), ...open].map((item) => item.edit),
    pending: () => sending.length + open.length,
    async flush() {
      clearTimeout(timer);
      timer = null;
      while (running || open.length) {
        if (!running) send();
        await running;
      }
    },
  };
}
