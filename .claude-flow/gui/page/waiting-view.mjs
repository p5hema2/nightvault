// managed by the flow -- an update replaces this file
import { WALKS, sectionOfTicket } from './verbs.mjs';
import { listWords, plural, span, statusWord, walkWord } from './words.mjs';

export const NEEDS = 'needs-input';
export const UAT = 'uat';
export const NO_SECTION = 'none';
export const LOUD_DAYS = 7;
export const SHOWN_ROWS = 8;
export const STRIP_LINES = 5;
export const ORDERS = ['section', 'oldest', 'newest'];

const DAY_MS = 86_400_000;
const WALK_GAP_MS = 2 * 60_000;
const DEFAULT_OPEN = ['todo', 'reopened', 'wip', 'needs-input'];
const LISTED = new Set([NEEDS, UAT]);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const msOf = (iso) => Date.parse(iso ?? '');
export const dated = (ticket) => !Number.isNaN(msOf(ticket?.statusdate));

export function byWait(a, b) {
  const left = msOf(a.statusdate);
  const right = msOf(b.statusdate);
  if (Number.isNaN(left) && Number.isNaN(right)) return a.id.localeCompare(b.id);
  if (Number.isNaN(left)) return 1;
  if (Number.isNaN(right)) return -1;
  return left - right || a.id.localeCompare(b.id);
}

export function byNewest(a, b) {
  const left = msOf(a.statusdate);
  const right = msOf(b.statusdate);
  if (Number.isNaN(left) || Number.isNaN(right)) return byWait(a, b);
  return right - left || a.id.localeCompare(b.id);
}

export const readable = (state) => Boolean(state?.tickets) && typeof state.tickets === 'object';

const ticketsOf = (state) => Object.entries(state?.tickets ?? {}).map(([key, ticket]) => ({ ...ticket, id: ticket?.id ?? key }));

export function sectionMap(state) {
  const map = new Map();
  for (const section of state?.plan ?? []) for (const row of section.tickets ?? []) if (!map.has(row.id)) map.set(row.id, section);
  return map;
}

export function waitLists(state) {
  if (!readable(state)) return null;
  const all = ticketsOf(state);
  return {
    needs: all.filter((ticket) => ticket.status === NEEDS).sort(byWait),
    uat: all.filter((ticket) => ticket.status === UAT).sort(byWait),
  };
}

export const isLoud = (ticket, now = Date.now()) =>
  ticket?.status === NEEDS && dated(ticket) && now - msOf(ticket.statusdate) >= LOUD_DAYS * DAY_MS;

const PRIO_SHOWN = new Set(['P0', 'P1']);
export function marksOf(ticket) {
  const marks = [];
  if (PRIO_SHOWN.has(ticket?.prio)) marks.push({ kind: 'prio', text: ticket.prio, title: `priority ${ticket.prio}, the highest` });
  if (ticket?.type === 'bug') marks.push({ kind: 'bug', text: 'bug', title: null });
  return marks;
}

export function stampText(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return String(iso ?? '–');
  const pad = (n) => String(n).padStart(2, '0');
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

export const ageTitle = (ticket) => `${ticket.status === NEEDS ? 'at needs input' : 'at UAT'} since ${stampText(ticket.statusdate)}`;

export function editWords(count) {
  return count === 1 ? '1 board edit of this ticket waits to land' : `${count} board edits of this ticket wait to land`;
}

const statusOf = (state, row) => state?.tickets?.[row.id]?.status ?? row.status;

export function uatGroups(state) {
  const lists = waitLists(state);
  if (!lists) return [];
  const open = new Set(state.statuses?.open ?? DEFAULT_OPEN);
  const sections = sectionMap(state);
  const place = new Map((state.plan ?? []).map((section, index) => [section.id, index]));
  const groups = new Map();
  for (const ticket of lists.uat) {
    const section = sections.get(ticket.id) ?? null;
    const id = section?.id ?? NO_SECTION;
    if (!groups.has(id)) groups.set(id, { id, section, title: section?.title ?? null, none: !section, tickets: [] });
    groups.get(id).tickets.push(ticket);
  }
  const list = [...groups.values()].map((group) => {
    const withDate = group.tickets.filter(dated);
    const rows = group.section?.tickets ?? [];
    const stillOpen = group.none ? 0 : rows.filter((row) => open.has(statusOf(state, row))).length;
    const atUat = rows.filter((row) => statusOf(state, row) === UAT).length;
    return {
      ...group,
      count: group.tickets.length,
      oldest: withDate[0]?.statusdate ?? null,
      newest: withDate.at(-1)?.statusdate ?? null,
      stillOpen,
      complete: !group.none && stillOpen === 0 && atUat <= group.tickets.length,
    };
  });
  return list.sort((a, b) => {
    if (a.none !== b.none) return a.none ? -1 : 1;
    const left = msOf(a.oldest);
    const right = msOf(b.oldest);
    if (Number.isNaN(left) !== Number.isNaN(right)) return Number.isNaN(left) ? 1 : -1;
    if (!Number.isNaN(left) && left !== right) return left - right;
    return (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity);
  });
}

export function readouts(state, now = Date.now()) {
  const lists = waitLists(state);
  if (!lists) return null;
  const needs = lists.needs.length;
  const oldest = lists.needs.find(dated) ?? null;
  const week = lists.needs.filter((ticket) => isLoud(ticket, now)).length;
  const needsKey = needs
    ? [oldest ? `oldest waits ${span(oldest.statusdate, now)}` : null, week ? `${week} ${week === 1 ? 'waits' : 'wait'} a week or more` : null]
        .filter(Boolean)
        .join(' · ')
    : '';
  const uat = lists.uat.length;
  const groups = uatGroups(state);
  const sections = groups.filter((group) => !group.none).length;
  const none = groups.find((group) => group.none)?.count ?? 0;
  const complete = groups.filter((group) => group.complete).length;
  const where = sections ? `in ${plural(sections, 'block')}${none ? `, ${none} in no block` : ''}` : none ? 'in no block' : null;
  const done = complete
    ? `${complete === 1 ? '1 block is' : `${complete} blocks are`} complete once ${uat === 1 ? 'it is' : 'these are'} signed off`
    : null;
  return {
    needs: {
      n: needs,
      main: needs === 1 ? 'ticket stopped on a question' : 'tickets stopped on a question',
      key: needsKey,
      week,
      oldest: oldest?.statusdate ?? null,
    },
    uat: {
      n: uat,
      main: uat === 1 ? 'landed ticket to sign off' : 'landed tickets to sign off',
      key: [where, done].filter(Boolean).join(' · '),
      sections,
      none,
      complete,
    },
  };
}

export const TAB_HEADS = {
  [NEEDS]: {
    question: 'Which questions stopped work?',
    explain: 'Answer a ticket’s open questions here; once they are answered, the ticket goes back to work.',
    none: 'No ticket waits for an answer.',
    walk: 'Answer',
    hint: ' opens a walk: a session of its own that takes you through the open questions one at a time.',
    steps: ['It takes you through each open question, one at a time.', 'Your answers land on the base branch, and the ticket goes back to work.'],
  },
  [UAT]: {
    question: 'What has landed and waits for its acceptance walk?',
    explain: 'Walk a landed ticket or a whole block through its UAT points, then sign it off, reopen it or file a follow-up.',
    none: 'Nothing waits for its acceptance walk.',
    walk: 'Walk UAT',
    hint: ' opens a walk: a session of its own that takes you through the UAT points one at a time.',
    steps: [
      'It takes you through each UAT point, one at a time.',
      'Your decision lands on the base branch: the ticket is signed off as done, done with a follow-up, or reopened.',
    ],
  },
};

export function offers(state) {
  const lists = waitLists(state);
  if (!lists) return [];
  const sections = sectionMap(state);
  const bySection = new Map();
  for (const ticket of lists.needs) {
    const section = sections.get(ticket.id);
    if (!ticket.needsInput || !section) continue;
    if (!bySection.has(section.id)) bySection.set(section.id, { section: section.id, title: section.title ?? null, tickets: [] });
    bySection.get(section.id).tickets.push(ticket.id);
  }
  return [...bySection.values()]
    .filter((offer) => offer.tickets.length >= 2)
    .map((offer) => {
      const count = offer.tickets.length;
      const all = count === 2 ? 'both' : `all ${count}`;
      return {
        ...offer,
        count,
        sentence: `holds ${count} of these (${offer.tickets.join(', ')}): one walk answers ${all}, one after the other.`,
        word: walkWord('section-needs-input', count),
      };
    });
}

export function departureWords(from, to) {
  if (from === NEEDS && to === 'todo') return 'answered · back at to do';
  if (from === NEEDS && to === 'reopened') return 'answered · back at reopened';
  if (from === UAT && to === 'done') return 'signed off · done';
  if (from === UAT && to === 'reopened') return 'reopened';
  return `now ${statusWord(to)}`;
}

export function departures(prev, next) {
  if (!readable(prev) || !readable(next)) return [];
  const lines = [];
  for (const ticket of ticketsOf(prev)) {
    if (!LISTED.has(ticket.status)) continue;
    const after = next.tickets[ticket.id];
    if (!after?.status || after.status === ticket.status) continue;
    lines.push({ id: ticket.id, from: ticket.status, to: after.status, words: departureWords(ticket.status, after.status), at: after.statusdate ?? null });
  }
  return lines.sort((a, b) => a.id.localeCompare(b.id));
}

export const listed = (state, id) => LISTED.has(state?.tickets?.[id]?.status);

const subjectOfRun = (run) => run?.target?.ticket ?? run?.target?.section ?? null;

export function walkHeld(state, walk, subject, now = Date.now()) {
  if (!walk || !subject) return false;
  if ((state?.worktrees ?? []).some((tree) => tree.marker?.walk === walk && tree.marker?.subject === subject)) return true;
  const runs = [...(state?.actions?.running ?? []), ...(state?.actions?.recent ?? [])].filter(
    (run) => WALKS[run.verb] === walk && subjectOfRun(run) === subject,
  );
  return runs.some((run) => !run.ended || (run.walk && run.exit === 0 && now - msOf(run.ended) < WALK_GAP_MS));
}

const kindWords = (walk) => (walk === UAT ? 'UAT' : 'needs-input');

export function rivalOff(state, verb, target = {}, now = Date.now()) {
  const walk = WALKS[verb];
  if (!walk) return null;
  const subject = target.ticket ?? target.section;
  if (walkHeld(state, walk, subject, now)) return null;
  if (String(verb).startsWith('ticket-')) {
    const section = sectionOfTicket(state, target.ticket);
    if (section && walkHeld(state, walk, section.id, now)) return `the ${kindWords(walk)} walk of ${section.id} is open and walks this ticket there`;
    return null;
  }
  const section = (state?.plan ?? []).find((one) => one.id === target.section);
  const held = (section?.tickets ?? []).find((row) => statusOf(state, row) === walk && walkHeld(state, walk, row.id, now));
  return held ? `the ${kindWords(walk)} walk of ${held.id} is open; a walk of the whole block waits until it ends` : null;
}

export function openWalks(state) {
  const seen = new Set();
  for (const tree of state?.worktrees ?? []) if (tree.marker?.walk && tree.marker?.subject) seen.add(`${tree.marker.walk} ${tree.marker.subject}`);
  return seen.size;
}

export const openWalksWords = (count) => (count === 1 ? '1 walk is open.' : `${count} walks are open.`);

export function markKey(state, now = Date.now()) {
  const lists = waitLists(state);
  if (!lists) return [];
  const entries = [];
  const loud = lists.needs.find((ticket) => isLoud(ticket, now));
  if (loud) entries.push({ mark: 'loud', text: span(loud.statusdate, now), meaning: 'waits a week or more' });
  const shown = new Set([...lists.needs, ...lists.uat].map((ticket) => ticket.prio));
  if (shown.has('P0')) entries.push({ mark: 'prio', text: 'P0', meaning: 'highest priority' });
  if (shown.has('P1')) entries.push({ mark: 'prio', text: 'P1', meaning: shown.has('P0') ? 'next to the highest priority' : 'highest priority' });
  return entries;
}

export function tabCounts(state) {
  const lists = waitLists(state);
  if (!lists) return { read: false, needs: null, uat: null, aria: 'Needs input: not read yet. UAT: not read yet.' };
  const needs = lists.needs.length;
  const uat = lists.uat.length;
  return { read: true, needs, uat, aria: `Needs input: ${plural(needs, 'ticket')}. UAT: ${plural(uat, 'ticket')}.` };
}

export function tabPart(state, which) {
  const counts = tabCounts(state);
  const name = which === UAT ? 'UAT' : 'Needs input';
  if (!counts.read) return { read: false, n: null, aria: `${name}: not read yet.` };
  const n = which === UAT ? counts.uat : counts.needs;
  return { read: true, n, aria: `${name}: ${plural(n, 'ticket')}.` };
}

export function sectionWords(section) {
  return section ? `${section.id} · ${section.title ?? ''}`.replace(/ · $/, '') : 'in no block';
}

export function walkNow(state, verb, target = {}) {
  if (!WALKS[verb]) return null;
  if (verb === 'ticket-needs-input') return state?.tickets?.[target.ticket]?.status === NEEDS ? `${target.ticket} is stopped on a question.` : null;
  if (verb === 'ticket-uat') return state?.tickets?.[target.ticket]?.status === UAT ? `${target.ticket} is at UAT.` : null;
  const section = (state?.plan ?? []).find((one) => one.id === target.section);
  if (!section) return null;
  const rows = section.tickets ?? [];
  if (verb === 'section-uat') {
    const count = rows.filter((row) => statusOf(state, row) === UAT).length;
    if (!count) return null;
    const open = new Set(state.statuses?.open ?? DEFAULT_OPEN);
    const still = rows.filter((row) => open.has(statusOf(state, row))).length;
    const head = count === 1 ? `1 ticket of ${section.id} is at UAT` : `${count} tickets of ${section.id} are at UAT`;
    const tail = still ? `${still} ${still === 1 ? 'is' : 'are'} still open in the block` : `signing ${count === 1 ? 'it' : 'them'} off completes the block`;
    return `${head}; ${tail}.`;
  }
  const asked = rows.filter((row) => statusOf(state, row) === NEEDS && state?.tickets?.[row.id]?.needsInput).map((row) => row.id);
  if (!asked.length) return null;
  return `${listWords(asked)} of ${section.id} ${asked.length === 1 ? 'is' : 'are'} stopped on a question.`;
}
