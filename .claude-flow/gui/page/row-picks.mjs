// managed by the flow -- an update replaces this file
import { NOT_IN_WORK } from './workstate.mjs';

// The releases of a row stand in its dataset joined by a line break, which no release name holds (one line of text).
export const RELEASE_SEPARATOR = '\n';

// The picks of the filter that narrow the ticket rows, each read from the row's dataset. A row is shown when every pick
// shows its value, so the picks narrow together: Version '1.0.0' with Milestone 'Design' shows the tickets of both.
export const ROW_PICKS = ['work', 'machine', 'type', 'scope', 'status', 'version', 'milestone', 'release'];
const ROW_DATA = { work: 'workState', machine: 'workMachine' };

/** Whether a ticket row with the dataset `data` passes the picks, `hidden` each pick's set of the values it hides. */
export const rowPasses = (data, hidden) =>
  ROW_PICKS.every((key) => {
    if (key === 'machine' && data.workState === NOT_IN_WORK) return true;
    if (key === 'scope') return String(data.scope ?? '').split(' ').some((name) => !hidden.scope?.has(name));
    if (key === 'release') return String(data.release ?? '').split(RELEASE_SEPARATOR).some((name) => !hidden.release?.has(name));
    return !hidden[key]?.has(data[ROW_DATA[key] ?? key]);
  });
