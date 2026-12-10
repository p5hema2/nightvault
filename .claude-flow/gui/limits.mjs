// managed by the flow -- an update replaces this file
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { RUNNING_LANES_FILE, parseRunning } from '../scripts/lanes/coordination.mjs';
import { accountType, activeTickets, limitsFor, otherMachines, readLimits } from '../scripts/lanes/limits.mjs';
import { liveLaneRunners } from '../scripts/lib/lane-pids.mjs';
import { LOCAL_CONFIG_FILE } from '../scripts/lib/local-config.mjs';
import { readAccount } from '../scripts/lanes/usage.mjs';

export { RUNNING_LANES_FILE, accountType, limitsFor };

export const MOST_LANES = 999;

const accountFile = () => join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');

let accountCache = null;

export function cachedAccount() {
  let mtime = null;
  try {
    mtime = statSync(accountFile()).mtimeMs;
  } catch {}
  if (!accountCache || accountCache.mtime !== mtime || accountCache.file !== accountFile()) {
    accountCache = { mtime, file: accountFile(), account: readAccount() };
  }
  return accountCache.account;
}

export function checkedLanes(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return { error: 'a whole number from 0 up' };
  const lanes = Number(text);
  if (lanes > MOST_LANES) return { error: `a whole number from 0 up, at most ${MOST_LANES}` };
  return { lanes };
}

export const MOST_WARNING = 9999;
export const WARNING_CELLS = Object.freeze({ memoryGb: 2, cpuPercent: 3 });

export function checkedWarning(value) {
  const text = String(value ?? '').trim();
  if (text === '') return { value: null };
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > MOST_WARNING) return { error: `a whole number from 1 to ${MOST_WARNING}, or nothing` };
  return { value: Number(text) };
}

export const lineName = (which, facts, host) => (which === 'account' ? facts.type : host);

// The view's `file`: the project's local config, the only file the limits are read from and a save writes, named once
// it holds limits.
const FILES = { local: LOCAL_CONFIG_FILE };

export function createLimitsReader({ root, runtime }) {
  return async function read({ host, runningText, now = Date.now() }) {
    const inForce = readLimits(root, { host });
    const account = cachedAccount();
    const others = otherMachines(parseRunning(runningText), { host, accountId: account?.id, now });
    const own = inForce && !inForce.problem ? limitsFor({ limits: inForce, account, host, others }) : null;
    const active = activeTickets({ runtime, runners: liveLaneRunners(runtime), now });
    const shownOthers = others.map((other) => ({
      host: other.host,
      lanes: other.lanes,
      ageMinutes: Math.max(0, Math.round(other.ageMs / 60e3)),
    }));
    const totalAccount = active.lanes + shownOthers.reduce((sum, other) => sum + other.lanes, 0);
    const warning = (field) => ({ value: own ? own.warning[field] : null, pending: false, inForce: own ? own.warning[field] : null });
    return {
      file: FILES[inForce.source] ?? null,
      source: inForce.source ?? null,
      problem: inForce.problem ?? null,
      account: {
        type: own?.type ?? accountType(account),
        why: own?.why ?? null,
        inForce: own ? own.account.lanes : null,
        from: own?.account.from ?? null,
        heldBy: own?.account.heldBy ?? null,
        value: own?.typeRead ? (own.account.own ?? own.account.lanes) : null,
        pending: false,
      },
      machine: {
        name: host,
        inForce: own ? own.machine.lanes : null,
        from: own?.machine.from ?? null,
        value: own ? own.machine.lanes : null,
        pending: false,
      },
      warning: {
        memoryGb: warning('memoryGb'),
        cpuPercent: warning('cpuPercent'),
        inForce: own ? own.warning : null,
        behind: false,
      },
      effective: own ? own.effective : null,
      running: { machine: active.machine, lanes: active.lanes, account: totalAccount, others: shownOthers },
      behind: false,
    };
  };
}
