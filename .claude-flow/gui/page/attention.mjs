// managed by the flow -- an update replaces this file
import { LOCK_MIN_SECONDS, sectionOfTicket } from './verbs.mjs';
import { workRows } from './work.mjs';
import { claimsReadWords } from './who.mjs';
import {
  folderPart,
  heldState,
  isOtherMachine,
  laneLabel,
  LIMITS_FILE_WORDS,
  limitsReason,
  listWords,
  loadMarkWords,
  loadWarningOf,
  overWords,
  partsText,
  plural,
  runsShort,
  sessionState,
  stampClock,
  withoutRuntime,
} from './words.mjs';

export const WARNING_TIERS = ['stop', 'repair', 'read'];
export const WEIGHTS = { ask: 1, base: 2, drift: 2.5, slot: 3, gone: 4, quiet: 5, resume: 7, limits: 8 };
export const PILLS = {
  ask: 'dialog open',
  slot: 'stuck in the merge slot',
  gone: 'session gone',
  quiet: 'session gone quiet',
  resume: 'did not get its resume',
};
export const LANE_SEGMENTS = {
  ask: ['dialog open', 'dialogs open'],
  slot: ['stuck in the merge slot', 'stuck in the merge slot'],
  gone: ['lost its session', 'lost their sessions'],
  quiet: ['session gone quiet', 'sessions gone quiet'],
  resume: ['did not get its resume', 'did not get their resume'],
  leftover: ['leftover', 'leftovers'],
};

const laneIdOf = (lane) => (typeof lane === 'string' ? lane.slice(lane.lastIndexOf('/') + 1) : null);
const lanesOf = (state) => (Array.isArray(state?.lanes) ? state.lanes : []);
const queueOf = (state) => (Array.isArray(state?.coordination?.queue) ? state.coordination.queue : []);
const baseWords = (state) => state?.base?.name ?? 'the base branch';
const own = (state, lane) => !isOtherMachine(state, lane);

const OPEN_SESSION = (ticket, primary = false) => ({ do: 'open', ticket, part: 'session', label: 'Open the session', icon: 'i-terminal', primary });
const OPEN_TICKET = (ticket) => ({ do: 'open', ticket, part: 'text', label: 'Open the ticket', icon: 'i-article' });
const TELL_SESSION = (ticket) => ({ do: 'tell', ticket, part: 'session', focus: 'tell', label: 'Tell the session', icon: 'i-send' });
const SHOW_ON_LIVE = (target) => ({ do: 'jump', tab: 'live', target, label: 'Show on Live', icon: 'i-arrow' });

export const placeWords = (state, ticket, place) => state?.lines?.[ticket]?.words ?? (place ? `number ${place} in the merge queue` : null);

export function queuePlace(state, ticket) {
  const index = queueOf(state).findIndex((line) => !line.ticketless && line.ticket === ticket);
  return index < 0 ? null : index + 1;
}

const landingLane = (lane) =>
  lane.landing ? { id: lane.id, landing: true, runs: lane.runs, kind: lane.kind, session: lane.landing, marks: { end: lane.landing.end ?? null } } : null;

export const sessionLanes = (state) => [...lanesOf(state), ...lanesOf(state).map(landingLane).filter(Boolean)].filter((lane) => lane.session);

function slotHolder(state, first) {
  if (!first || !own(state, first.lane)) return null;
  const id = laneIdOf(first.lane);
  return sessionLanes(state).find((lane) => lane.id === id && lane.session?.ticket === first.ticket) ?? null;
}

export function stuckSlot(state) {
  const first = queueOf(state)[0];
  if (!first) return null;
  const holder = slotHolder(state, first);
  const holderState = holder ? sessionState(holder) : null;
  if (!holderState?.quiet || !holderState.holdsSlot) return null;
  return { first, holder, ticket: first.ticket, behind: queueOf(state).length - 1 };
}

const behindWords = (n) => `${plural(n, 'line')} wait${n === 1 ? 's' : ''} behind it`;

function slotItem(state, stuck) {
  const { first, holder, ticket } = stuck;
  const reason = ['its session wrote nothing for ', { span: holder.session.lastWrite ?? holder.session.started }];
  const tail = stuck.behind > 0 ? `; ${behindWords(stuck.behind)}.` : '.';
  return {
    key: `ticket:${ticket}`,
    object: 'ticket',
    kind: 'slot',
    ticket,
    lane: laneIdOf(first.lane),
    head: `${ticket} is stuck in the merge slot`,
    say: ['It has held the slot for ', { span: first.since }, ': ', ...reason, tail],
    facts: [laneLabel(state, first.lane), ['held the slot for ', { span: first.since }], PILLS.quiet, stuck.behind > 0 ? behindWords(stuck.behind) : null].filter(Boolean),
    covers: ['quiet'],
    box: ['it has held the slot for ', { span: first.since }, ' and ', ...reason, tail],
    boxFacts: ['session gone quiet: it wrote nothing for a long while'],
    next: [OPEN_TICKET(ticket)],
    act: OPEN_TICKET(ticket),
    clears: null,
    jump: 'q:1',
  };
}

function rawItems(state, now) {
  const raw = [];
  for (const lane of sessionLanes(state)) {
    const read = sessionState(lane);
    const id = lane.session.ticket;
    if (!read || !id) continue;
    if (read.ask) {
      const place = queuePlace(state, id);
      raw.push({
        key: `ticket:${id}`,
        object: 'ticket',
        kind: 'ask',
        ticket: id,
        lane: lane.id,
        head: `${id} has a dialog open`,
        say: [`A dialog is open in its session on ${lane.id}; the lane goes on once someone answers it there.`],
        facts: [lane.id, lane.session.lastWrite ? ['last activity ', { ago: lane.session.lastWrite }] : null, placeWords(state, id, place)].filter(Boolean),
        next: [OPEN_SESSION(id, true)],
        act: OPEN_SESSION(id, true),
        jump: `t:${id}`,
      });
    } else if (read.gone) {
      raw.push({
        key: `ticket:${id}`,
        object: 'ticket',
        kind: 'gone',
        ticket: id,
        lane: lane.id,
        head: `${id} lost its session`,
        say: [`Its terminal on ${lane.id} closed, so nothing reaches the session any more.`],
        facts: [lane.id, 'nothing reaches its session any more'],
        next: [OPEN_SESSION(id)],
        act: OPEN_SESSION(id),
        jump: `t:${id}`,
      });
    } else if (read.quiet) {
      const since = lane.session.lastWrite ?? lane.session.started;
      raw.push({
        key: `ticket:${id}`,
        object: 'ticket',
        kind: 'quiet',
        ticket: id,
        lane: lane.id,
        head: `${id}’s session has gone quiet`,
        say: [`Its session on ${lane.id} wrote nothing for `, { span: since }, '.'],
        facts: [lane.id, ['wrote nothing for ', { span: since }]],
        next: [OPEN_SESSION(id)],
        act: OPEN_SESSION(id),
        jump: `t:${id}`,
      });
    }
  }
  const co = state?.coordination ?? {};
  if (co.baseRed) {
    raw.push({
      key: 'base',
      object: 'base',
      kind: 'base',
      head: 'The base branch is red',
      say: [`The full run of ${stampClock(co.baseRed.at)} failed; until a newer full run is green, only a landing that fixes ${baseWords(state)} may take the merge slot.`],
      facts: [],
      next: [],
      act: SHOW_ON_LIVE('now:base'),
      clears: `Clears when a newer full run on ${baseWords(state)} is green.`,
      jump: 'w:base',
    });
  }
  if (state?.base?.drift) {
    raw.push({
      key: 'base-drift',
      object: 'base',
      kind: 'drift',
      head: 'The base branch changed while tickets are in work',
      say: [`${state.base.drift}`],
      facts: [],
      next: [],
      act: SHOW_ON_LIVE('now:drift'),
      clears: 'Clears when base_branch is set back to the branch they started from; change it once they have landed.',
      jump: 'now:drift',
    });
  }
  const stuck = stuckSlot(state, now);
  if (stuck) raw.push(slotItem(state, stuck));
  for (const lane of lanesOf(state)) {
    const resume = lane.resumePending;
    if (resume?.ticket) {
      raw.push({
        key: `ticket:${resume.ticket}`,
        object: 'ticket',
        kind: 'resume',
        ticket: resume.ticket,
        lane: lane.id,
        head: `${resume.ticket} did not get its resume`,
        say: [`The resume did not reach its session on ${lane.id}; tell the session to go on.`],
        facts: [lane.id, 'the resume did not reach its session'],
        next: [TELL_SESSION(resume.ticket)],
        act: TELL_SESSION(resume.ticket),
        jump: `t:${resume.ticket}`,
      });
    }
  }
  const problem = state?.limits?.problem;
  if (problem) {
    raw.push({
      key: 'limits',
      object: 'limits',
      kind: 'limits',
      head: 'No lane can start: the lane limits are refused',
      say: [`${LIMITS_FILE_WORDS} is refused: ${limitsReason(problem)}; Start all starts nothing until it is fixed.`],
      facts: [],
      next: [{ do: 'jump', tab: null, target: 'limits', label: 'Show the lane limits', icon: 'i-arrow' }],
      act: { do: 'jump', tab: null, target: 'limits', label: 'Show the lane limits', icon: 'i-arrow' },
      jump: 'limits',
    });
  }
  return raw.map((item) => ({ tier: 'now', weight: WEIGHTS[item.kind], covers: [], clears: null, ...item }));
}

const byWeight = (a, b) => a.weight - b.weight || String(a.ticket ?? '').localeCompare(String(b.ticket ?? ''), 'en', { numeric: true });

export function nowItems(state, now = Date.now()) {
  const groups = new Map();
  for (const item of rawItems(state, now)) {
    if (!groups.has(item.key)) groups.set(item.key, []);
    groups.get(item.key).push(item);
  }
  const merged = [];
  for (const list of groups.values()) {
    const [main, ...rest] = [...list].sort((a, b) => a.weight - b.weight);
    const kinds = rest.map((one) => one.kind);
    const facts = [...main.facts];
    for (const kind of kinds) {
      if (main.covers.includes(kind) || !PILLS[kind] || facts.includes(PILLS[kind])) continue;
      facts.push(PILLS[kind]);
    }
    merged.push({ ...main, facts, merged: kinds });
  }
  return merged.sort(byWeight);
}

export const nowCount = (state, now = Date.now()) => nowItems(state, now).length;

export function alarm(state, now = Date.now()) {
  const count = nowCount(state, now);
  if (!count) return null;
  const label = `${count} need${count === 1 ? 's' : ''} a person now`;
  return { count, label, aria: `Live: ${label}` };
}

export function verdict(state, now = Date.now()) {
  if (!Array.isArray(state?.lanes) || !Array.isArray(state?.coordination?.queue)) {
    return { tone: 'unknown', count: null, answer: 'The lanes and the merge queue are not read yet.' };
  }
  const count = nowCount(state, now);
  if (count) return { tone: 'bad', count, answer: `${count} ${count === 1 ? 'thing needs' : 'things need'} a person now` };
  const soon = soonCounts(state, now);
  return { tone: soon.repair + soon.read + soon.removable ? 'attn' : 'ok', count: 0, answer: 'Nothing needs a person now' };
}

const isLaneRow = (id) => /^lane-[1-9]\d*$/.test(String(id ?? ''));

export function laneItems(state, now = Date.now(), lane = null) {
  const items = nowItems(state, now).filter((item) => item.lane && isLaneRow(item.lane));
  return lane ? items.filter((item) => item.lane === laneIdOf(lane)) : items;
}

export function laneLeftovers(state) {
  const known = new Set(lanesOf(state).map((lane) => lane.id));
  const found = new Map();
  const take = (lane) => {
    if (!isLaneRow(lane)) return null;
    if (!found.has(lane)) found.set(lane, { lane, exists: known.has(lane), pid: null, session: null, claims: [] });
    return found.get(lane);
  };
  for (const entry of state?.leftovers?.pids ?? []) {
    const one = take(entry.lane);
    if (one) one.pid = entry;
  }
  for (const entry of state?.leftovers?.sessions ?? []) {
    if (known.has(entry.lane)) continue;
    const one = take(entry.lane);
    if (one) one.session = entry;
  }
  for (const claim of state?.coordination?.claims ?? []) {
    if (!own(state, claim.lane) || claim.gone) continue;
    const id = laneIdOf(claim.lane);
    if (known.has(id)) continue;
    const one = take(id);
    if (one) one.claims.push(claim.id);
  }
  return [...found.values()].sort((a, b) => a.lane.localeCompare(b.lane, 'en', { numeric: true }));
}

export function laneSegments(state, now = Date.now()) {
  const counts = new Map();
  for (const item of laneItems(state, now)) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  const segments = ['ask', 'slot', 'gone', 'quiet', 'resume']
    .filter((kind) => counts.get(kind))
    .map((kind) => {
      const count = counts.get(kind);
      return { kind, count, tone: 'bad', words: LANE_SEGMENTS[kind][count === 1 ? 0 : 1] };
    });
  const leftovers = laneLeftovers(state).length;
  const soon = leftovers ? [{ kind: 'leftover', count: leftovers, tone: 'attn', words: LANE_SEGMENTS.leftover[leftovers === 1 ? 0 : 1] }] : [];
  return { now: segments, soon, total: segments.reduce((sum, one) => sum + one.count, 0) };
}

export function laneBox(item) {
  switch (item.kind) {
    case 'ask':
      return {
        lead: 'Dialog open:',
        say: ['a dialog is open in its session; the lane goes on once someone answers it there.'],
        facts: item.facts.filter((fact) => Array.isArray(fact) && fact[0] === 'last activity '),
      };
    case 'slot':
      return { lead: 'Stuck in the merge slot:', say: item.box, facts: item.boxFacts };
    case 'gone':
      return { lead: `${item.ticket} lost its session:`, say: ['its terminal closed, so nothing reaches the session any more.'] };
    case 'quiet':
      return { lead: `${item.ticket}’s session has gone quiet:`, say: ['it wrote nothing for ', item.facts[1]?.[1] ?? '', '.'] };
    case 'resume':
      return { lead: `${item.ticket} did not get its resume:`, say: ['the resume did not reach its session; tell the session to go on.'] };
    default:
      return { lead: item.head, say: item.say };
  }
}

const verbOf = (verb, target, label) => ({ verb, target, label });

function pidRepairs(state, lane) {
  const clear = verbOf('repair-pids', {}, 'Clear the record');
  if (isLaneRow(lane)) return [clear, verbOf('lane-start', { lane: `${state.machine}/${lane}` }, `Start ${lane} again`)];
  return [clear];
}

const READ_PARTS = { lanes: 'The lanes', coordination: 'The merge queue and the claims', worktrees: 'The worktrees', plan: 'The plan', tickets: 'The tickets' };
const UNREADABLE = { 'QUEUE.json': 'the merge queue', 'TICKET-CLAIMS.json': 'the claims', 'PLAN.json': 'the plan' };

export function warningItems(state, now = Date.now()) {
  const out = [];
  const co = state?.coordination ?? {};
  const rows = workRows(state, now) ?? [];

  if (co.baseRed) {
    const red = co.baseRed;
    const where = red.machine && state?.machine && red.machine !== state.machine ? 'on another machine' : 'on this machine';
    const tip = String(red.tip ?? '').slice(0, 8);
    out.push({
      key: 'base',
      tier: 'stop',
      weight: 0,
      badge: 'base red',
      say: [`The base branch ${baseWords(state)} is red since ${stampClock(red.at)}: the full run on `, { b: tip }, ` failed ${where}. Until a newer full run is green, only a landing that fixes ${baseWords(state)} may take the merge slot.`],
      details: `commits ${red.base && red.base !== '-' ? `${String(red.base).slice(0, 8)}..` : ''}${tip} · log ${withoutRuntime(red.log ?? '–')}`,
      clears: `Clears when a newer full run on ${baseWords(state)} is green.`,
      next: [],
    });
  }
  for (const stray of co.strays ?? []) {
    out.push({
      key: `reserved:${stray.id}`,
      tier: 'repair',
      weight: 15,
      badge: 'no ticket',
      say: [`reserved ${String(stray.at).slice(0, 10)}, no ticket: `, { ticket: stray.id }, '.'],
      details: 'The number was reserved and no ticket of it is on the base branch or on a branch. It stays spent; Drop frees the line.',
      next: [verbOf('reserved-drop', { ticket: stray.id }, 'Drop')],
    });
  }
  for (const claim of co.claims ?? []) {
    if (!String(claim.state ?? '').startsWith('stale')) continue;
    const gone = /branch is gone/.test(claim.state);
    out.push({
      key: `claim:${claim.id}`,
      tier: 'repair',
      weight: 10,
      badge: 'claim stale',
      ticket: claim.id,
      say: ['The claim on ', { ticket: claim.id }, ` by ${laneLabel(state, claim.lane)} is stale${gone ? ': its branch is gone' : ''}.`],
      next: gone ? [verbOf('repair-claims', {}, 'Bring the claims in line')] : [],
      clears: gone ? null : 'Clears when its lane works it again or hands it back.',
    });
  }
  for (const tree of state?.worktrees ?? []) {
    const age = tree.indexLock?.ageSeconds;
    if (!(age >= LOCK_MIN_SECONDS)) continue;
    const lock = tree.indexLock;
    const who = lock.git === true ? 'and a git process still works there' : lock.git === false ? 'and no git process runs there' : 'and its processes cannot be read';
    const row = rows.find((one) => one.tree?.path === tree.path);
    const minutes = Math.round(age / 60);
    out.push({
      key: `lock:${tree.path}`,
      tier: 'repair',
      weight: 20,
      badge: 'git lock',
      say: ['Git has been locked in ', folderPart(state, tree.path), ` for ${minutes} min, ${who}.`],
      details: `index.lock, ${minutes} min old${row?.orphan ? '; the worktree is a leftover, kept for its unsaved work' : ''}`,
      next: [verbOf('repair-lock', { worktree: tree.path }, 'Remove the git lock')],
    });
  }
  for (const entry of state?.leftovers?.pids ?? []) {
    out.push({
      key: `pid:${entry.lane}`,
      tier: 'repair',
      weight: 30,
      badge: 'lane record',
      say: [`${entry.lane}’s record names a process that has ended, so the board counts a lane that does not run.`],
      details: `The pid file of ${entry.lane} names process ${entry.pid ?? '–'}.`,
      next: pidRepairs(state, entry.lane),
    });
  }
  const reported = new Set();
  for (const lane of lanesOf(state)) {
    for (const [kind, held] of [
      ['session', lane.session],
      ['landing session', lane.landing],
    ]) {
      if (held?.paneAlive !== false) continue;
      const key = `${lane.id}|${held.pane}`;
      if (reported.has(key)) continue;
      reported.add(key);
      out.push({
        key: `pane:${lane.id}:${kind}`,
        tier: 'repair',
        weight: 40,
        badge: 'session record',
        ticket: held.ticket ?? null,
        say: [`${lane.id}’s ${kind} record for `, { ticket: held.ticket }, ' names a terminal that is gone.'],
        details: `tmux pane ${held.pane ?? '–'}`,
        clears: `Clears when ${lane.id} starts its next session.`,
        next: [],
      });
    }
  }
  const keptClaims = new Map(rows.filter((row) => row.keep && row.claim && !row.tree).map((row) => [row.claim.id, row]));
  for (const entry of state?.leftovers?.sessions ?? []) {
    if (reported.has(`${entry.lane}|${entry.pane}`)) continue;
    const kept = entry.ticket ? keptClaims.get(entry.ticket) : null;
    out.push({
      key: `session:${entry.lane}`,
      tier: 'repair',
      weight: 41,
      badge: 'session record',
      ticket: entry.ticket ?? null,
      say: entry.ticket
        ? [`${entry.lane}’s session record for `, { ticket: entry.ticket }, ` names a terminal that is gone${kept ? ', and the claim has no worktree' : ''}.`]
        : [`${entry.lane}’s session record names a terminal that is gone.`],
      details: `tmux pane ${entry.pane ?? '–'}`,
      clears: kept ? `Clears when ${entry.lane} hands the claim back or starts again.` : `Clears when ${entry.lane} starts again.`,
      next: [],
    });
  }
  for (const tree of state?.worktrees ?? []) {
    if (!tree.missing && !tree.prunable) continue;
    out.push({
      key: `prune:${tree.path}`,
      tier: 'repair',
      weight: 50,
      badge: 'worktree record',
      say: ['Git still lists the worktree ', folderPart(state, tree.path), ', but its folder is gone.'],
      details: 'The repair runs git worktree prune.',
      next: [verbOf('repair-prune', {}, 'Forget gone worktrees')],
    });
  }
  for (const line of co.unreadable ?? []) {
    out.push({
      key: `unreadable:${line.file}:${line.line}`,
      tier: 'read',
      weight: 60,
      badge: 'unreadable file',
      say: [`The file of ${UNREADABLE[line.file] ?? 'a shared record'} cannot be read: “${String(line.line ?? '').split('\n')[0]}”. The board skips it.`],
      clears: 'Clears when the file is fixed.',
      next: [],
    });
  }
  for (const [part, error] of Object.entries(state?.refreshed?.local?.errors ?? {})) {
    const named = READ_PARTS[part] ?? `The ${part}`;
    const lane = /open \S*?((?:lane|section)-\d+)\.session/.exec(String(error))?.[1];
    out.push({
      key: `read:${part}`,
      tier: 'read',
      weight: 70,
      badge: 'not read',
      say: [`${named} ${/s$/.test(named) ? 'were' : 'was'} not read in full${lane ? `: ${lane}’s session record could not be opened` : ''}.`],
      details: withoutRuntime(String(error).split('\n')[0]).replace(/(?:\/[^\s/:]+){2,}\//g, ''),
      clears: 'The board tries again at its next read.',
      next: [],
    });
  }
  const rank = { stop: 0, repair: 1, read: 2 };
  return out.sort((a, b) => rank[a.tier] - rank[b.tier] || a.weight - b.weight);
}

const leftoverRows = (state, now) => (workRows(state, now) ?? []).filter((row) => row.group === 'leftovers');

export function soonCounts(state, now = Date.now()) {
  const warnings = warningItems(state, now);
  return {
    repair: warnings.filter((one) => one.tier === 'repair').length,
    read: warnings.filter((one) => one.tier === 'read').length,
    removable: leftoverRows(state, now).filter((row) => row.actions.length).length,
  };
}

export function soonChips(state, now = Date.now()) {
  const counts = soonCounts(state, now);
  return [
    counts.repair ? { key: 'repair', count: counts.repair, words: `${plural(counts.repair, 'record')} ${counts.repair === 1 ? 'needs' : 'need'} a repair`, jump: 'tier:repair' } : null,
    counts.read ? { key: 'read', count: counts.read, words: `${plural(counts.read, 'record')} could not be read`, jump: 'tier:read' } : null,
    counts.removable ? { key: 'leftovers', count: counts.removable, words: `${plural(counts.removable, 'leftover')} can be removed`, jump: 'group:leftovers' } : null,
  ].filter(Boolean);
}

export function elsewhereCount(state) {
  return Object.values(state?.tickets ?? {}).filter((ticket) => ticket?.status === 'needs-input').length;
}

export function loadMarks(state) {
  if (!loadWarningOf(state)) return shortMarks(state);
  const marks = new Map();
  for (const [id, load] of Object.entries(state?.loads?.tickets ?? {})) {
    const words = overWords(load?.over);
    if (words) marks.set(id, { memory: Number.isFinite(load.over.memoryGb), cpu: Number.isFinite(load.over.cpuPercent), words });
  }
  return marks;
}

function shortMarks(state) {
  const short = runsShort(state?.resources);
  const marks = new Map();
  if (!short.short) return marks;
  const loads = Object.entries(state?.loads?.tickets ?? {}).filter(([, load]) => load && Number.isFinite(load.memory));
  const top = (key) => loads.reduce((best, entry) => (Number(entry[1][key]) > Number(best?.[1]?.[key] ?? -Infinity) ? entry : best), null)?.[0] ?? null;
  const memory = short.memory ? top('memory') : null;
  const cpu = short.cpu ? top('cpu') : null;
  for (const id of new Set([memory, cpu].filter(Boolean))) {
    const mark = { memory: id === memory, cpu: id === cpu };
    marks.set(id, { ...mark, words: loadMarkWords(mark) });
  }
  return marks;
}

function shortFact(state) {
  const short = runsShort(state?.resources);
  if (!short.short) return null;
  const marks = [...shortMarks(state)];
  const what = short.memory && short.cpu ? 'memory and CPU' : short.memory ? 'memory' : 'CPU';
  if (!marks.length) return [`this machine is short of ${what}`];
  if (marks.length === 1) return [`this machine is short of ${what}: `, { b: marks[0][0] }, ' uses the most'];
  const memory = marks.find(([, mark]) => mark.memory)[0];
  const cpu = marks.find(([, mark]) => mark.cpu)[0];
  return [`this machine is short of ${what}: `, { b: memory }, ' uses the most memory, ', { b: cpu }, ' the most CPU'];
}

function laneGroups(state) {
  return lanesOf(state).filter((lane) => lane.session || (lane.tickets ?? []).length || lane.runs || lane.waits || (lane.parked ?? []).length || lane.landing);
}

function laneTickets(state, lane) {
  const rows = [];
  const seen = new Set();
  const add = (id, word) => {
    if (!id || seen.has(`${id}|${word}`)) return;
    seen.add(`${id}|${word}`);
    rows.push({ id, word });
  };
  const read = sessionState(lane);
  for (const held of lane.tickets ?? []) add(held.id, held.id === lane.session?.ticket && read ? read.word : heldState(held).word);
  if (lane.landing) add(lane.landing.ticket, sessionState(landingLane(lane))?.word ?? 'landing');
  for (const parked of lane.parked ?? []) {
    if (parked.landing && lane.landing?.ticket === parked.ticket) continue;
    add(parked.ticket, 'parked');
  }
  return rows;
}

const RUN_WORDS = new Set(['working', 'in the gate', 'landing']);

function lanesAnswer(state, now) {
  if (!Array.isArray(state?.lanes)) {
    return { tone: 'unknown', answer: 'The lanes are not read yet.', facts: [['This area fills in at the next read that succeeds.']], count: null };
  }
  const groups = laneGroups(state);
  const tickets = groups.flatMap((lane) => laneTickets(state, lane));
  const need = new Set(nowItems(state, now).filter((item) => item.ticket && item.lane && own(state, `${state.machine}/${item.lane}`)).map((item) => item.ticket));
  const needing = tickets.filter((row) => need.has(row.id));
  const working = tickets.filter((row) => RUN_WORDS.has(row.word)).length;
  const running = state.limits?.running?.machine;
  const limit = state.limits?.effective;
  const sessionsWord = (n) => `${plural(n, 'session')} ${n === 1 ? 'is' : 'are'} working`;
  const answer = !groups.length
    ? 'No lane runs on this machine.'
    : needing.length
      ? `${new Set(needing.map((row) => row.id)).size} of ${plural(tickets.length, 'ticket')} need a person, and ${sessionsWord(working)}.`
      : working === groups.length
        ? `${sessionsWord(working)}, one on each lane.`
        : `${sessionsWord(working)} on ${plural(groups.length, 'lane')}.`;
  const room = Number.isFinite(running) && Number.isFinite(limit) ? limit - running : null;
  const facts = [
    [{ b: groups.length }, ` ${groups.length === 1 ? 'lane' : 'lanes'}`],
    room === null ? null : [{ b: `${running} of ${limit}` }, room > 0 ? ` active tickets · room for ${room} more under the lane limit` : ' active tickets: the lane limit is reached'],
    ...groups.filter((lane) => lane.waits?.room).map((lane) => [{ b: lane.id }, ' waits for room']),
    shortFact(state),
  ].filter(Boolean);
  const count = new Set(needing.map((row) => row.id)).size;
  return {
    tone: !groups.length ? 'idle' : count ? 'bad' : 'ok',
    answer,
    facts,
    count: groups.length,
    countWords: plural(groups.length, 'lane'),
  };
}

function queueAnswer(state, now) {
  const queue = state?.coordination?.queue;
  if (!Array.isArray(queue)) {
    return { tone: 'unknown', answer: 'The merge queue is not read yet.', facts: [['This area fills in at the next read that succeeds.']], count: null };
  }
  const stuck = stuckSlot(state, now);
  const [first, next] = queue;
  const holder = first ? (first.ticketless ? 'The board’s edits' : first.ticket) : null;
  const behind = queue.length - 1;
  const tail = behind > 0 ? `, and ${behindWords(behind)}` : ', and no line waits behind it';
  const others = queue.filter((line) => isOtherMachine(state, line.lane)).length;
  return {
    tone: stuck ? 'bad' : queue.length ? 'run' : 'ok',
    answer: !first ? 'No ticket waits to land, and the merge slot is free.' : `${holder} ${stuck ? 'is stuck in' : 'holds'} the merge slot${tail}.`,
    facts: [
      next ? ['next: ', { b: next.ticketless ? 'the board’s edits' : next.ticket }, ` on ${laneLabel(state, next.lane)}`] : null,
      others ? [{ b: others }, ` ${others === 1 ? 'line' : 'lines'} from another machine`] : null,
      state.coordination?.baseRed ? [{ b: `${baseWords(state)} is red` }, ': only a landing that fixes it may take the slot'] : null,
    ].filter(Boolean),
    count: queue.length,
    countWords: queue.length ? plural(queue.length, 'line') : null,
  };
}

function warningsAnswer(state, now) {
  const warnings = warningItems(state, now);
  const stop = warnings.filter((one) => one.tier === 'stop').length;
  const repair = warnings.filter((one) => one.tier === 'repair').length;
  const read = warnings.filter((one) => one.tier === 'read').length;
  const parts = [
    stop ? `${stop} stop${stop === 1 ? 's' : ''} landing` : null,
    repair ? `${repair} need${repair === 1 ? 's' : ''} a repair` : null,
    read ? `${read} could not be read` : null,
  ];
  return {
    tone: stop ? 'bad' : warnings.length ? 'attn' : 'ok',
    answer: warnings.length ? `${plural(warnings.length, 'warning')}: ${listWords(parts)}.` : 'Nothing is broken.',
    facts: [],
    count: warnings.length,
    countWords: warnings.length ? plural(warnings.length, 'warning') : null,
    stop,
    repair,
    read,
  };
}

function workAnswer(state, now) {
  const rows = workRows(state, now);
  if (!rows) {
    return { tone: 'unknown', answer: 'The worktrees are not read yet.', facts: [['This area fills in at the next read that succeeds.']], count: null };
  }
  const left = rows.filter((row) => row.group === 'leftovers');
  const removable = left.filter((row) => row.actions.length);
  const unsaved = left.filter((row) => !row.actions.length && row.unsaved);
  const viaWarnings = left.filter((row) => !row.actions.length && !row.unsaved && row.recordOnly);
  const fromLane = left.filter((row) => !row.actions.length && !row.unsaved && !row.recordOnly && row.keep);
  const broken = rows.filter((row) => row.group === 'work' && row.broken);
  const running = (state.resources?.instances?.list ?? []).filter((one) => one.running > 0).length;
  const parts = [
    removable.length ? `${removable.length} can be removed now` : null,
    unsaved.length ? `${unsaved.length} ${unsaved.length === 1 ? 'holds' : 'hold'} unsaved work` : null,
    viaWarnings.length ? `${viaWarnings.length} clear${viaWarnings.length === 1 ? 's' : ''} under Warnings` : null,
    fromLane.length ? `${fromLane.length} ${fromLane.length === 1 ? 'goes' : 'go'} back from its lane` : null,
  ].filter(Boolean);
  const [lead, ...rest] = parts;
  return {
    tone: removable.length || broken.length ? 'attn' : 'ok',
    answer: !left.length
      ? 'Nothing to clean up: each ticket in work has its claim, worktree and sandbox.'
      : `${plural(left.length, 'leftover')}${lead ? `: ${lead}${rest.length ? `; ${listWords(rest)}` : ''}` : ''}.`,
    facts: [
      [{ b: (state.worktrees ?? []).length }, ' worktrees'],
      [{ b: running }, ` ${running === 1 ? 'sandbox' : 'sandboxes'} running`],
      broken.length
        ? [{ b: broken.length }, ` ${broken.length === 1 ? 'ticket misses part of its chain' : 'tickets miss part of their chain'}`]
        : ['each ticket in work has its claim, worktree and sandbox'],
    ],
    count: left.length,
    countWords: left.length ? plural(left.length, 'leftover') : null,
    removable: removable.length,
  };
}

function othersAnswer(state) {
  const who = state?.coordination?.who;
  if (!who) {
    return { tone: 'unknown', answer: 'Who works on what is not read yet.', facts: [['This area fills in at the next read that succeeds.']], count: null };
  }
  const stale = who.rows.filter((row) => String(row.state ?? '').startsWith('stale'));
  const staleWords = stale.length
    ? `, and the claim on ${stale[0].id} is stale${/branch is gone/.test(stale[0].state) ? ': its branch is gone' : ''}${stale.length > 1 ? `, and ${stale.length - 1} more` : ''}`
    : '';
  const read = claimsReadWords(state);
  const line = who.counts.claims ? `${who.summary}${staleWords}` : 'No ticket is claimed';
  return {
    tone: stale.length ? 'attn' : 'ok',
    answer: read ? [`${line}.`, ...read] : `${line}.`,
    facts: [],
    details: null,
    count: who.counts.claims,
    countWords: who.counts.claims ? plural(who.counts.claims, 'claim') : null,
  };
}

export function answers(state, now = Date.now()) {
  return {
    live: verdict(state, now),
    lanes: lanesAnswer(state, now),
    queue: queueAnswer(state, now),
    warnings: warningsAnswer(state, now),
    work: workAnswer(state, now),
    others: othersAnswer(state, now),
  };
}

export { partsText, sectionOfTicket };
