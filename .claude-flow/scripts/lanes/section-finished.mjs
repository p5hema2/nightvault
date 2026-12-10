// managed by the flow -- an update replaces this file
import { FINISHED_STATUSES } from '../lib/plan-file.mjs';

export function sectionFinished(tickets, { statusOf, claimed = new Set() }) {
  const waits = [];
  for (const id of tickets) {
    const status = statusOf(id) ?? null;
    if (claimed.has(id)) waits.push({ id, status, claimed: true });
    else if (!FINISHED_STATUSES.includes(status)) waits.push({ id, status, claimed: false });
  }
  return { finished: tickets.length > 0 && waits.length === 0, waits };
}
