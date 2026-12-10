// managed by the flow -- an update replaces this file
/**
 * What the lane's runner shares with the session it opens to land a filing nobody lands: the session's name and
 * prompt, its bounds, and the landed check. A library, with no command line.
 *
 * filingName(project, one)      "<project> filing: <tickets>".
 * filingPrompt({ lane, one, id, main })
 *                               The prompt: land the filing by its own pull request (landingStep of filings.mjs), then
 *                               end.mjs <id> --filing; with --note when it cannot land.
 * FILING_MAX_MS (4 h)           After it the runner closes the session.
 * FILING_CHECK_MS (2 min)       How often the runner looks whether the branch has landed or is gone.
 * REPORT_GRACE_MS (90 s)        How long it waits for the report after that.
 * endFilingTakes(worktree)      Ends the take processes in a worktree (SIGTERM, then SIGKILL after 10 s); returns how
 *                               many it found. end.mjs uses it for the worktrees of a hand-back.
 * filingStillOpen(main, one)    Whether the filing's branch is neither landed nor gone, after a fetch of the base;
 *                               true when git cannot tell.
 */
import { baseBranch } from '../lib/base-branch.mjs';
import { spawnSync } from 'node:child_process';

import { filingWords, judgeBranch, landingStep } from '../lib/filings.mjs';
import { flowCommand, flowFile } from '../lib/roots.mjs';
import { takePidsIn } from './session.mjs';

export const FILING_MAX_MS = 4 * 60 * 60e3;
export const FILING_CHECK_MS = 2 * 60e3;
export const REPORT_GRACE_MS = 90e3;

export function filingName(project, one) {
  return `${project} filing: ${one.tickets.join(', ')}`;
}

export function filingPrompt({ lane, one, id, main }) {
  return [
    `A filing of the lane \`${lane}\` is open and no session lands it: ${filingWords(one)}. A session of this lane filed those tickets and`,
    `ended before they landed. You are the session that lands them; your worktree is your working directory (${one.worktree}), the starting`,
    `checkout is ${main}. Your lane is \`${lane}\` (\`FLOW_LANE\` is set).`,
    '',
    `Land it as ${flowFile('.claude-flow/rules/flow/2-tickets/01-filing.md')} says, and do nothing else:`,
    `${landingStep(one)}.`,
    'Claim no ticket, write no ticket prose, change nothing but what a rebase onto the base branch needs.',
    '',
    `When it is on ${baseBranch(main)}, run \`${flowCommand('lanes/end.mjs')} ${id} --filing\` from the starting checkout. If it cannot`,
    'land (a conflict you cannot settle, a merge refused): leave the worktree as it is and run',
    `\`${flowCommand('lanes/end.mjs')} ${id} --filing --note '<why it cannot land, in one line>'\`; it leaves the filing open.`,
    'A domain or architecture question is never asked here. Never close the session yourself; your final message after the end command is',
    'the report -- in English.',
  ].join('\n');
}

const ENDED_WAIT_MS = 10e3;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function endFilingTakes(worktree) {
  const pids = takePidsIn(worktree);
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      continue;
    }
  }
  const until = Date.now() + ENDED_WAIT_MS;
  while (Date.now() < until && pids.some(alive)) pause(200);
  for (const pid of pids.filter(alive)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      continue;
    }
  }
  if (pids.some(alive)) pause(500);
  return pids.length;
}

export function filingStillOpen(main, one) {
  try {
    spawnSync('git', ['-C', main, 'fetch', '-q', 'origin', baseBranch(main)], { encoding: 'utf8', timeout: 60e3 });
    const judged = judgeBranch(main, one.branch);
    return judged !== 'landed' && judged !== 'gone';
  } catch {
    return true;
  }
}
