#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Prints the tickets that the branch of this checkout names, as ` (<ID>, …)` with no newline, for the
 * prepare-commit-msg step of gate/flow-hook.mjs. A ticket counts where `<prefix>-<number>` opens the branch name or
 * follows a `/` (ticketIdsFromBranch of lib/branch-tickets.mjs). The prefix matches in any case and is printed as the
 * board writes it. Each ID is printed once, in branch order.
 *
 *   node .claude-flow/scripts/tickets/ticket-from-branch.mjs
 *
 * Takes no arguments. Prints nothing when the branch names no ticket or git fails.
 * Exit code: always 0.
 */
import { execFileSync } from 'node:child_process';

try {
  const { ticketIdsFromBranch } = await import('../lib/branch-tickets.mjs');
  const { projectRoot } = await import('../lib/roots.mjs');
  const root = projectRoot();
  const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

  const ids = ticketIdsFromBranch(branch);
  if (ids.length) process.stdout.write(` (${ids.join(', ')})`);
} catch {}
