// managed by the flow -- an update replaces this file
import { poolCell, poolsOfTicket } from './pools.mjs';
import { sectionOfTicket } from './verbs.mjs';
import { stampText } from './waiting-view.mjs';
import { workOf } from './workstate.mjs';

const NONE = { word: '', tip: '', warn: false, kind: 'none' };

const sinceWords = (since) => (since ? `, since ${stampText(since)}` : '');

export function nextWords(state, id) {
  const ticket = state?.tickets?.[id] ?? null;
  const section = sectionOfTicket(state, id);
  const status = section?.tickets?.find((row) => row.id === id)?.status ?? ticket?.status ?? null;
  const work = workOf(state, id);
  if (work?.state === "another machine's") {
    const claim = (state?.coordination?.claims ?? []).find((one) => one.id === id && !one.gone);
    const lane = String(claim?.lane ?? '');
    const laneId = lane.slice(lane.lastIndexOf('/') + 1) || 'a lane';
    const machine = work.machine ? `${work.machine} · ` : '';
    return { word: 'another machine', tip: `${machine}${laneId} builds it${sinceWords(claim?.since)}`, warn: false, kind: 'other' };
  }
  if (work?.lane?.id) {
    return { word: work.lane.id, tip: `${work.lane.id} builds it: steer it in the Lanes panel`, warn: false, kind: 'steer', lane: work.lane.id };
  }
  if (status === 'needs-input' && !ticket?.needsInput) return { word: 'no question', tip: 'no open question written', warn: false, kind: 'no-question' };
  if (['todo', 'reopened'].includes(status)) {
    const held = poolsOfTicket(state, id);
    if (!held) return { word: 'waiting', tip: 'waits for a lane', warn: false, kind: 'waiting' };
    if (!held.length) return { word: 'no lane', tip: 'no lane takes it: it stands in no pool', warn: true, kind: 'no-lane' };
    return { word: 'waiting', tip: `waits for a lane: it stands in ${poolCell(state, id).text}`, warn: false, kind: 'waiting' };
  }
  if (status === 'deferred') return { word: 'skipped', tip: 'lanes skip it', warn: false, kind: 'skipped' };
  if (status === 'pending') return { word: 'not landed', tip: 'not landed yet', warn: false, kind: 'pending' };
  return NONE;
}
