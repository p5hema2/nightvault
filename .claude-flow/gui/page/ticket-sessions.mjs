// managed by the flow -- an update replaces this file
const ROLES = [
  ['session', (lane) => lane?.session],
  ['landing', (lane) => lane?.landing],
];

/**
 * Finds the sessions of `lanes` that name ticket `id`: each lane's current `session` and its `landing` session.
 * The ticket overlay, Tell's others and Live's Sessions rows all use it, so a resumed session is found like a started one.
 *
 * @param {Array<object>} lanes  the board's lanes; each may hold a `session` and a `landing` record.
 * @param {string} id  the ticket ID a record's `ticket` must equal.
 * @param {{ alive?: boolean }} [options]  `alive` (default true) keeps only records whose `paneAlive` is true; false keeps every record.
 * @returns {Array<{ lane: object, laneId: string, role: 'session'|'landing', record: object }>} records with a live pane
 *   first, then the newest `started` first; empty when none matches.
 */
export function ticketSessions(lanes, id, { alive = true } = {}) {
  const found = [];
  for (const lane of lanes ?? []) {
    for (const [role, of] of ROLES) {
      const record = of(lane);
      if (record?.ticket !== id || (alive && record.paneAlive !== true)) continue;
      found.push({ lane, laneId: lane.id, role, record });
    }
  }
  const started = (one) => String(one.record.started ?? '');
  return found.sort((a, b) => Number(b.record.paneAlive === true) - Number(a.record.paneAlive === true) || started(b).localeCompare(started(a)));
}
