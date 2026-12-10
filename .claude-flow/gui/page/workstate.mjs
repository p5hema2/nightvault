// managed by the flow -- an update replaces this file
import { laneHeading } from './pools.mjs';
import { landingPausedNow, liveLanding, liveSession, pausedNow, ticketLane } from './verbs.mjs';

export const WORK_STATES = ['running', 'paused', 'stopping', 'finishes after its ticket', 'stopped', 'not running', "another machine's"];
export const NOT_IN_WORK = 'not in work';

const hostOf = (lane) => (typeof lane === 'string' && lane.includes('/') ? lane.slice(0, lane.lastIndexOf('/')) : null);
const laneIdOf = (lane) => (typeof lane === 'string' ? lane.slice(lane.lastIndexOf('/') + 1) : null);

const inTickets = (lane, id) => (lane.tickets ?? []).some((one) => one?.id === id);
const inParked = (lane, id) => (lane.parked ?? []).some((one) => (one?.ticket ?? one?.id) === id);
const liveHold = (lane, id) => (liveSession(lane)?.ticket === id) || (liveLanding(lane)?.ticket === id);

function laneOf(lanes, claim, id) {
  if (claim) {
    return (
      lanes.find((one) => one.id === laneIdOf(claim.lane)) ??
      lanes.find((one) => inTickets(one, id) || inParked(one, id) || liveHold(one, id)) ??
      lanes.find((one) => one.id === ticketLane(id)) ??
      null
    );
  }
  return lanes.find((one) => inTickets(one, id) || liveHold(one, id)) ?? lanes.find((one) => one.id === ticketLane(id) && one.runs) ?? null;
}

function pausedFor(lane, id) {
  if (liveSession(lane)?.ticket === id) return pausedNow(lane);
  if (liveLanding(lane)?.ticket === id) return landingPausedNow(lane);
  return pausedNow(lane) || landingPausedNow(lane);
}

function stateOf(lane, id) {
  if (!lane) return 'not running';
  if (pausedFor(lane, id)) return 'paused';
  if (lane.runs || liveSession(lane) || liveLanding(lane)) {
    if (lane.marks?.stop) return 'stopping';
    if (lane.marks?.finish) return 'finishes after its ticket';
    return 'running';
  }
  const marks = lane.marks ?? {};
  return marks.reopen || (marks.ended?.reason === 'stop' && (lane.parked ?? []).length) ? 'stopped' : 'not running';
}

export function workOf(state, ticketId) {
  const claims = (state?.coordination?.claims ?? []).filter((one) => one.id === ticketId && !one.gone);
  const claim = claims.find((one) => hostOf(one.lane) === state?.machine) ?? claims[0] ?? null;
  if (claim && hostOf(claim.lane) !== state?.machine) {
    const machine = hostOf(claim.lane) ?? '';
    return { state: "another machine's", machine, label: `${laneIdOf(claim.lane) ?? 'a lane'} of another machine`, lane: null };
  }
  const lane = laneOf(Array.isArray(state?.lanes) ? state.lanes : [], claim, ticketId);
  if (!claim && !lane) return null;
  const id = lane?.id ?? laneIdOf(claim.lane);
  return { state: stateOf(lane, ticketId), machine: state?.machine ?? '', label: laneHeading(id, lane?.displayName ?? null), lane };
}
