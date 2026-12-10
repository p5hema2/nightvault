// managed by the flow -- an update replaces this file
/**
 * Reads ticket IDs out of a branch name and out of a commit subject. A library with no command line: it has no
 * verbs, flags or exit codes, and each function returns `[]` when it finds no ID.
 *
 * ticketIdsFromBranch(branch) -> string[]
 *   Every `<prefix>-<n>` of the branch that stands at its start or right after a `/`. The prefix (`TASK_PREFIX`)
 *   matches in any case; `<n>` has no leading zero. Each ID is returned once, in the prefix's own spelling, in the
 *   branch's order. Read by the commit hook (prepare-commit-msg, through `tickets/ticket-from-branch.mjs`), the
 *   squash-subject check of `rebase.mjs`, the screenshot check of the `uat` flip (`ticket-files.mjs`) and the
 *   record of agent runs (`record-agent-tokens.mjs`).
 *
 * ticketIdsOfSubject(subject) -> string[]
 *   The IDs in the parentheses that end the trimmed subject, `(<ID>)` or `(<ID>, <ID>…)`, each in the exact form
 *   of `ID_FRAGMENT`. Read by `rebase.mjs`, `ticket-files.mjs` and `lanes/ticket-start.mjs`.
 */
import { ID_FRAGMENT, TASK_NUMBER, TASK_PREFIX } from './read-tickets.mjs';

const NUMBER = new RegExp(`^${TASK_NUMBER}$`);

export function ticketIdsFromBranch(branch) {
  const text = String(branch ?? '');
  const ids = [];
  for (const m of text.matchAll(/([A-Za-z]+)-([0-9]+)(?![0-9])/g)) {
    if (m[1].toLowerCase() !== TASK_PREFIX.toLowerCase() || !NUMBER.test(m[2])) continue;
    if (m.index !== 0 && text[m.index - 1] !== '/') continue;
    const id = `${TASK_PREFIX}-${m[2]}`;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

const SUBJECT_TICKETS = new RegExp(`\\((${ID_FRAGMENT}(?:, ${ID_FRAGMENT})*)\\)$`);

export function ticketIdsOfSubject(subject) {
  return SUBJECT_TICKETS.exec(String(subject ?? '').trim())?.[1]?.split(', ') ?? [];
}
