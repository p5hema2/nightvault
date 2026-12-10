// managed by the flow -- an update replaces this file
/**
 * The line state of every ticket in the merge queue or parked. The server and the page both import it, so every area
 * reads the same words and tone.
 *
 * lineStates({ queue, lanes, host })
 *   Builds `state.lines`, keyed by ticket ID; the scan builds it once, after the coordination and the lanes, and hands
 *   it to the progress. One entry per ticket with a line in `queue` (the QUEUE lines; ticketless lines are skipped, a
 *   ticket's first line counts) or a parked record in `lanes` (the lane records; a ticket's first record counts).
 *   `host` is this machine's name. Each entry holds `ticket`, `lane`, `position` (the line's place from 1, or null),
 *   `parked` (a parked record and no landing session, or the lane's fix session), `refused` (the record's refused
 *   take, or null), `holds` (first, its take not refused), `other` (a line of another host's lane), `words` and `tone`.
 * lineWords({ position, parked, refused, why })  The words of a line state, joined by " · ".
 * lineTone(refused)  `bad` when the refusal needs a person, `attn` while it is fixing or fixed, else `ok`.
 * lineRead(state, ticket)  The ticket's entry in `state.lines`, or null.
 * slotMark(line)  The mark of a ticket row, `{ words, tone, title }` with the refusal's text as title; null unless the
 *   line is parked, refused or first.
 * parkedNote(line)  The note of a parked row.
 * placeRead(line, place)  The place of a queue row, `{ words, tone, title }`; without a line state, from `place`.
 */
const FIRST = 1;

const trimmed = (text) => String(text).replace(/[.\s]+$/, '');

export function lineWords({ position = null, parked = false, refused = null, why = null }) {
  const place = Number.isInteger(position) && position >= FIRST
    ? position === FIRST
      ? refused
        ? 'first in the queue'
        : 'holds the slot'
      : `number ${position} in the queue`
    : `not queued${!refused && why ? `: ${trimmed(why)}` : ''}`;
  return [parked ? 'parked' : null, place, refused ? `take refused: ${refused.line}` : null].filter(Boolean).join(' · ');
}

export const lineTone = (refused) => (['fixing', 'fixed', 'needs-input'].includes(refused?.state) ? 'attn' : 'ok');

function refusedOf(record) {
  const refused = record?.refused;
  if (!refused || typeof refused !== 'object') return null;
  return { ...refused, line: String(refused.line ?? '').trim() || 'no reason was recorded' };
}

export function lineStates({ queue = [], lanes = [], host = null }) {
  const records = new Map();
  for (const lane of lanes ?? []) {
    for (const parked of lane?.parked ?? []) if (parked?.ticket && !records.has(parked.ticket)) records.set(parked.ticket, { parked, lane });
  }
  const lines = new Map();
  (queue ?? []).forEach((line, index) => {
    if (line.ticketless || !line.ticket || lines.has(line.ticket)) return;
    lines.set(line.ticket, { line, position: index + 1 });
  });
  const states = {};
  for (const ticket of [...new Set([...records.keys(), ...lines.keys()])].sort()) {
    const { parked = null, lane = null } = records.get(ticket) ?? {};
    const { line = null, position = null } = lines.get(ticket) ?? {};
    const landing = parked?.landing === true || lane?.landing?.ticket === ticket;
    const fix = lane?.landing?.ticket === ticket && lane.landing.fix === true;
    const refused = refusedOf(parked);
    const isParked = Boolean(parked) && (!landing || fix);
    const state = {
      ticket,
      lane: line?.lane ?? (lane?.lane ?? null),
      position: line ? position : null,
      parked: isParked,
      refused,
      holds: position === FIRST && !refused,
      other: Boolean(line && host && !line.lane?.startsWith(`${host}/`)),
    };
    states[ticket] = {
      ...state,
      words: lineWords({ ...state, why: parked?.held ?? parked?.problem ?? null }),
      tone: lineTone(refused),
    };
  }
  return states;
}

export const lineRead = (state, ticket) => (ticket ? (state?.lines?.[ticket] ?? null) : null);

const REFUSAL_NOTES = {
  fixing: 'Its session was woken to fix its branch; the lane takes the slot again once it ends parked.',
  fixed: 'Its session fixed its branch and ended parked; the lane takes the slot again.',
  'needs-input': 'The take was refused again; the lane released its line and parks the ticket at needs-input, the refusal its question.',
};

export function slotMark(line) {
  if (!line || !(line.parked || line.refused || line.position === 1)) return null;
  return { words: line.words, tone: line.tone, title: line.refused ? line.refused.text : null };
}

export function parkedNote(line) {
  if (!line) return 'Finished; the board has not read its place in the merge queue.';
  if (line.refused) return `Finished; ${REFUSAL_NOTES[line.refused.state] ?? 'its take was refused.'}`;
  return `Finished; ${line.words.replace(/^parked · /, '')}.`;
}

export function placeRead(line, place) {
  if (!line) return { words: lineWords({ position: place }), tone: 'ok', title: null };
  return { words: line.words, tone: line.tone, title: line.refused ? line.refused.text : null };
}

