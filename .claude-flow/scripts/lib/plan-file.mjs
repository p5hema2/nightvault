// managed by the flow -- an update replaces this file
import { CLOSED_STATUSES, OPEN_STATUSES, RECORD_STATUSES } from './board-vocabulary.mjs';
import { ID_FRAGMENT, TASK_PREFIX } from './read-tickets.mjs';
import { TypedError, schemaRefOf, typedJson, typedText } from './typed.mjs';

export const PLAN_FILE = 'PLAN.json';
export const EMPTY_PLAN = Object.freeze({ milestone: '', blocks: Object.freeze([]) });
export { CLOSED_STATUSES, OPEN_STATUSES };
export const FINISHED_STATUSES = RECORD_STATUSES;
export const PLAN_ID_PATTERN = new RegExp(`^${ID_FRAGMENT}$`);
export const ARCHIVE_BLOCK = 'Archive';
const CONTROL_CHARACTER = /\p{Cc}/u;
const PLAN_KEYS = ['milestone', 'blocks'];
const BLOCK_KEYS = ['name', 'about', 'tickets'];

export class PlanFileError extends Error {}

export const holdsControlCharacter = (text) => CONTROL_CHARACTER.test(String(text));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const folded = (text) => String(text ?? '').trim().toLowerCase();

export const sameName = (a, b) => folded(a) === folded(b);

export const blockLabel = (block) => (block.about ? `${block.name}: ${block.about}` : block.name);

export const isArchive = (block) => sameName(block?.name, ARCHIVE_BLOCK);

export function blockNameProblems(name) {
  if (typeof name !== 'string' || name.trim() === '') return ['a block name is empty'];
  if (holdsControlCharacter(name)) return [`the block name ${JSON.stringify(name)} holds a control character -- it stands on one line of the terminal and the coordination commits, so it holds none`];
  return [];
}

function aboutProblems(about, label) {
  if (typeof about !== 'string') return [`${label} has no about text`];
  if (about !== about.trim()) return [`${label} has an about text that begins or ends with a space`];
  if (holdsControlCharacter(about)) {
    return [
      `${label} has an about text with a control character, a tab or another -- it stands on one line of the terminal and the coordination commits, so it holds none`,
    ];
  }
  return [];
}

export function blockFromHeading(heading) {
  const text = String(heading ?? '').trim();
  const at = text.indexOf(': ');
  if (at === -1) return { name: text.replace(/:$/, '').trim(), about: '' };
  return { name: text.slice(0, at).trim(), about: text.slice(at + 2).trim() };
}

export function blockNamed(blocks, name) {
  const text = String(name ?? '').trim();
  if (text === '') return null;
  return blocks.find((block) => block.name === text) ?? blocks.find((block) => sameName(block.name, text)) ?? null;
}

export function matchBlock(blocks, wanted) {
  const text = String(wanted ?? '').trim();
  if (text === '') return { none: true };
  const named = blockNamed(blocks, text);
  if (named) return { name: named.name };
  const labelled = blocks.find((block) => sameName(blockLabel(block), text));
  if (labelled) return { name: labelled.name };
  const prefixed = blocks.filter((block) => folded(block.name).startsWith(folded(text)));
  if (prefixed.length === 1) return { name: prefixed[0].name };
  return prefixed.length > 1 ? { ambiguous: prefixed.map((one) => one.name) } : { none: true };
}

export function planProblems(value) {
  if (!isObject(value)) return ['the plan is not an object'];
  const problems = [];
  const keys = Object.keys(value);
  if (keys.length !== PLAN_KEYS.length || !PLAN_KEYS.every((key) => keys.includes(key))) {
    problems.push(`the plan has the keys ${JSON.stringify(keys)}, exactly ${PLAN_KEYS.join(', ')} are expected`);
  }
  const { milestone, blocks } = value;
  if (typeof milestone !== 'string') problems.push('milestone is not a string');
  if (!Array.isArray(blocks)) {
    problems.push('blocks is not an array');
    return problems;
  }
  const names = new Set();
  const placed = new Set();
  blocks.forEach((block, at) => {
    if (!isObject(block)) {
      problems.push(`block ${at + 1} is not an object`);
      return;
    }
    const { name, about, tickets } = block;
    const label = `block ${at + 1}${typeof name === 'string' ? ` (${name})` : ''}`;
    const own = Object.keys(block);
    if (own.length !== BLOCK_KEYS.length || !BLOCK_KEYS.every((key) => own.includes(key))) {
      problems.push(`${label} has the keys ${JSON.stringify(own)}, exactly ${BLOCK_KEYS.join(', ')} are expected`);
    }
    const nameProblems = blockNameProblems(name);
    problems.push(...nameProblems.map((one) => `${label}: ${one}`));
    if (!nameProblems.length) {
      if (names.has(folded(name))) problems.push(`${label} repeats the name ${JSON.stringify(name)} -- a name names one block`);
      names.add(folded(name));
    }
    problems.push(...aboutProblems(about, label));
    if (!Array.isArray(tickets)) {
      problems.push(`${label} has no tickets array`);
      return;
    }
    for (const ticket of tickets) {
      if (typeof ticket !== 'string' || !PLAN_ID_PATTERN.test(ticket)) {
        problems.push(`${label} lists ${JSON.stringify(ticket)}, which is no ticket ID`);
      } else if (placed.has(ticket)) {
        problems.push(`${ticket} stands in the plan more than once`);
      } else placed.add(ticket);
    }
  });
  return problems;
}

function refuse(problems) {
  throw Object.assign(new PlanFileError(`PLAN.json cannot be used: ${problems.join('; ')}.`), { problems });
}

const copyOf = (plan) => ({
  milestone: plan.milestone,
  blocks: plan.blocks.map((block) => ({ name: block.name, about: block.about, tickets: [...block.tickets] })),
});

// The file's value, checked against its schema (schemas/plan.schema.json), without its $schema.
function planValue(text) {
  try {
    const { $schema: _, ...plan } = typedText(text, 'plan', PLAN_FILE);
    return plan;
  } catch (err) {
    if (err instanceof TypedError) throw Object.assign(new PlanFileError(err.message), { problems: err.problems });
    throw new PlanFileError(`PLAN.json is no JSON: ${err.message}`);
  }
}

export function parsePlanFile(text) {
  if (typeof text !== 'string' || text.trim() === '') return copyOf(EMPTY_PLAN);
  const value = planValue(text);
  const problems = planProblems(value);
  if (problems.length) refuse(problems);
  return copyOf(value);
}

export function formatPlanFile(plan) {
  const problems = planProblems(plan);
  if (problems.length) refuse(problems);
  return typedJson({ $schema: schemaRefOf('plan'), ...copyOf(plan) }, 'plan', PLAN_FILE);
}

export const blockOfTicket = (plan, id) => plan.blocks.find((block) => block.tickets.includes(id)) ?? null;

export function positionOf(plan, id) {
  for (const block of plan.blocks) {
    const index = block.tickets.indexOf(id);
    if (index !== -1) return { block, index };
  }
  return null;
}

const listing = (plan) => plan.blocks.map((block) => `  ${blockLabel(block)}`).join('\n');

export function findBlock(plan, wanted) {
  const text = String(wanted ?? '').trim();
  if (text === '') throw new PlanFileError(`the block is empty -- name one of the blocks:\n${listing(plan)}`);
  const match = matchBlock(plan.blocks, text);
  if (match.name !== undefined) return plan.blocks.find((block) => block.name === match.name);
  if (match.ambiguous) {
    throw new PlanFileError(
      [`"${wanted}" is ambiguous -- it starts more than one block's name:`, ...match.ambiguous.map((name) => `  ${name}`)].join('\n'),
    );
  }
  throw new PlanFileError(`no block of the plan is named or starts with "${wanted}". The blocks:\n${listing(plan)}`);
}

const NOTHING = { message: null };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const done = (before, plan, message) => (same(before, plan) ? { plan: before, ...NOTHING } : { plan, message });

function ticketId(id) {
  if (typeof id !== 'string' || !PLAN_ID_PATTERN.test(id)) {
    throw new PlanFileError(`${JSON.stringify(id ?? null)} is not a ticket ID (${TASK_PREFIX}-<n>).`);
  }
  return id;
}

function withoutTicket(plan, id) {
  return { ...plan, blocks: plan.blocks.map((b) => ({ ...b, tickets: b.tickets.filter((t) => t !== id) })) };
}

const withTickets = (plan, name, tickets) => ({
  ...plan,
  blocks: plan.blocks.map((b) => (b.name === name ? { ...b, tickets } : b)),
});

function insertAt(tickets, id, after) {
  if (after === undefined) return [...tickets, id];
  if (after === null) return [id, ...tickets];
  const at = tickets.indexOf(after);
  if (at === -1) throw new PlanFileError(`${after} is not in that block, so ${id} cannot go after it.`);
  return [...tickets.slice(0, at + 1), id, ...tickets.slice(at + 1)];
}

export function moveTicket(plan, id, { block, after } = {}) {
  ticketId(id);
  if (block === null || block === undefined) {
    if (block === undefined) throw new PlanFileError('a move names a block, or null for the backlog.');
    if (positionOf(plan, id) === null) return { plan, ...NOTHING };
    return { plan: withoutTicket(plan, id), message: `coordination: ${id} moves to the backlog` };
  }
  const target = findBlock(plan, block);
  if (after === id) throw new PlanFileError(`${id} cannot go after itself.`);
  const rest = withoutTicket(plan, id).blocks.find((b) => b.name === target.name).tickets;
  const tickets = insertAt(rest, id, after);
  const next = withTickets(withoutTicket(plan, id), target.name, tickets);
  const where =
    after === undefined
      ? `to the end of ${target.name}`
      : after === null
        ? `to the top of ${target.name}`
        : `to ${target.name} after ${after}`;
  return done(plan, next, `coordination: ${id} moves ${where}`);
}

export function appendTicket(plan, id, block) {
  ticketId(id);
  const own = positionOf(plan, id);
  if (own) throw new PlanFileError(`${id} is already in the plan, in ${own.block.name}.`);
  const target = findBlock(plan, block);
  return {
    plan: withTickets(plan, target.name, [...target.tickets, id]),
    message: `coordination: ${id} joins the end of ${target.name}`,
  };
}

function placedBlock(plan, moved, after) {
  const rest = plan.blocks.filter((b) => b.name !== moved.name);
  const target = after === undefined || after === null ? null : findBlock(plan, after);
  const at = after === null ? 0 : target ? rest.findIndex((b) => b.name === target.name) + 1 : rest.length;
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

export function moveBlock(plan, name, { after } = {}) {
  const moved = findBlock(plan, name);
  if (after !== null && after !== undefined && findBlock(plan, after).name === moved.name) {
    throw new PlanFileError(`${moved.name} cannot go after itself.`);
  }
  const next = { ...plan, blocks: placedBlock(plan, moved, after) };
  const target = after === undefined || after === null ? null : findBlock(plan, after);
  const place = after === null ? 'to the top' : !target ? 'to the end' : `after ${target.name}`;
  return done(plan, next, `coordination: ${moved.name} moves ${place}`);
}

function freeName(plan, name, except = null) {
  const text = String(name ?? '').trim();
  const problems = blockNameProblems(text);
  if (problems.length) throw new PlanFileError(problems.join('; '));
  const taken = plan.blocks.find((b) => b.name !== except && sameName(b.name, text));
  if (taken) throw new PlanFileError(`a block named ${JSON.stringify(taken.name)} exists -- a name names one block.`);
  return text;
}

function aboutText(about) {
  const text = String(about ?? '').trim();
  const problems = aboutProblems(text, 'the block');
  if (problems.length) throw new PlanFileError(problems.join('; '));
  return text;
}

export function addBlock(plan, name, { about = '' } = {}) {
  const added = { name: freeName(plan, name), about: aboutText(about), tickets: [] };
  return { plan: { ...plan, blocks: [...plan.blocks, added] }, message: `coordination: the block ${added.name} is added` };
}

export function renameBlock(plan, from, to) {
  const target = findBlock(plan, from);
  const name = freeName(plan, to, target.name);
  const blocks = plan.blocks.map((b) => (b.name === target.name ? { ...b, name } : b));
  return { ...done(plan, { ...plan, blocks }, `coordination: the block ${target.name} is renamed to ${name}`), from: target.name, to: name };
}

export function removeBlock(plan, name) {
  const target = findBlock(plan, name);
  if (target.tickets.length) {
    const count = target.tickets.length;
    throw new PlanFileError(
      `the block ${target.name} holds ${count} ${count === 1 ? 'ticket' : 'tickets'} (${target.tickets.join(', ')}) -- move ${count === 1 ? 'it' : 'them'} first; only an empty block is removed, and nothing was changed.`,
    );
  }
  const blocks = plan.blocks.filter((b) => b.name !== target.name);
  return { plan: { ...plan, blocks }, message: `coordination: the block ${target.name} is removed`, name: target.name };
}

export function describeBlock(plan, name, about) {
  const target = findBlock(plan, name);
  const text = aboutText(about);
  const blocks = plan.blocks.map((b) => (b.name === target.name ? { ...b, about: text } : b));
  return done(plan, { ...plan, blocks }, `coordination: the block ${target.name} is described anew`);
}

export function setMilestone(plan, markdown) {
  if (typeof markdown !== 'string') throw new PlanFileError('the milestone is a markdown text.');
  return done(plan, { ...plan, milestone: markdown }, 'coordination: the milestone text changes');
}

export function dropPending(plan, ids) {
  const dropped = [...new Set(ids)].filter((id) => positionOf(plan, id) !== null);
  if (!dropped.length) return { plan, ...NOTHING };
  const blocks = plan.blocks.map((b) => ({ ...b, tickets: b.tickets.filter((t) => !dropped.includes(t)) }));
  return {
    plan: { ...plan, blocks },
    message: `coordination: ${dropped.length} pending ${dropped.length === 1 ? 'entry leaves' : 'entries leave'} the plan (${dropped.join(', ')})`,
  };
}

export const pendingOf = (plan, landed) =>
  plan.blocks.flatMap((block) => block.tickets.filter((id) => !landed.has(id)).map((id) => ({ id, block })));

export function finishedOrder(tickets, finished) {
  const first = tickets
    .map((id, at) => ({ id, at, time: finished.get(id)?.at }))
    .filter((one) => one.time !== undefined)
    .sort((a, b) => a.time - b.time || a.at - b.at)
    .map((one) => one.id);
  const order = [...first, ...tickets.filter((id) => !finished.has(id))];
  const open = (list) => list.filter((id) => !finished.has(id)).join(' ');
  if (open(order) !== open(tickets)) throw new PlanFileError('the order of finishing changed the order of the open tickets.');
  return order;
}

const changedPositions = (before, after) => before.filter((id, at) => after[at] !== id).length;

export function sortBlocks(plan, finished, names = plan.blocks.map((b) => b.name)) {
  const wanted = new Set(names.map((one) => findBlock(plan, one).name));
  const changes = [];
  const blocks = plan.blocks.map((block) => {
    if (!wanted.has(block.name)) return block;
    const tickets = finishedOrder(block.tickets, finished);
    changes.push({ block, tickets, changed: changedPositions(block.tickets, tickets) });
    return { ...block, tickets };
  });
  const sorted = changes.filter((one) => one.changed);
  const message =
    sorted.length === 1
      ? `coordination: ${sorted[0].block.name} is sorted by when its tickets were finished`
      : `coordination: ${sorted.length} blocks are sorted by when their tickets were finished`;
  return { ...done(plan, { ...plan, blocks }, message), changes };
}

export function placeFinished(plan, id, finished) {
  ticketId(id);
  const own = positionOf(plan, id);
  const status = finished.get(id)?.status;
  if (!own || !status) return { plan, ...NOTHING };
  const tickets = finishedOrder(own.block.tickets, finished);
  const at = tickets.indexOf(id);
  if (own.index === at && own.block.tickets[at - 1] === tickets[at - 1]) {
    const sorted = sortBlocks(plan, finished, [own.block.name]);
    return { plan: sorted.plan, message: sorted.message };
  }
  const reached = status === 'dropped' ? 'was dropped' : 'reached uat';
  const where = at === 0 ? `to the top of ${own.block.name}` : `behind ${tickets[at - 1]}`;
  return done(plan, withTickets(plan, own.block.name, tickets), `coordination: ${id} ${reached} and moves ${where}`);
}
