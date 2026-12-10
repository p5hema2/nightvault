#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * plan-edit.mjs -- reads and changes the plan (PLAN.json on origin's coordination branch): its blocks, their order
 * and the tickets in each.
 *
 * Every verb first fetches the base branch. A verb that changes the plan writes it in one
 * coordination commit on origin's coordination branch (`landed`: one per ID) and prints the commit's subject, or
 * `nothing to change`. A block is named by one quoted argument: its name, its label '<Name>: <about>' or a unique
 * prefix of its name, in any case.
 *
 *   show
 *     The blocks in order, each ticket with its status on the base branch.
 *   where <ID>
 *     The ticket's block and position, marked pending when it is not on the base branch; else the backlog.
 *   move <ID> --block <name>
 *     The ticket to the end of that block.
 *   backlog <ID>
 *     The ticket out of its block. move and backlog refuse an ID that is not on the base branch, not reserved and
 *     not in the plan.
 *   block-add '<name>' ['<about>']
 *     A new empty block, at the end. A single argument may be the heading '<Name>: <about>'.
 *   block-about '<name>' '<about>'
 *     The block's about text.
 *   block-rename '<old>' '<new>'
 *     The plan, then the block's entries in every pool (a coordination commit of their own). No ticket file
 *     changes.
 *   milestone --file <path.md>
 *     The plan's milestone text, from that Markdown file.
 *   pending [--drop]
 *     The plan's entries whose ticket is not on the base branch, the reserved ones marked. --drop fetches the base
 *     branch again and drops every such entry that holds no RESERVED.json entry, whichever checkout placed it.
 *   sort <name>|--all [--dry-run]
 *     Finished tickets first, by when they were finished; open ones after, in their order. Prints how many
 *     positions change in each block. --dry-run prints each changing block's new order with each ticket's status
 *     and finish time, and writes nothing.
 *   landed <ID>...
 *     Each finished ticket behind its block's finished tickets.
 *
 * Exit codes: 0 written or nothing to change; 1 refused (by the plan or the coordination branch, or an ID that
 * where, move or backlog does not know); 2 usage error.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { baseBranch } from '../lib/base-branch.mjs';
import { CoordinationRefusal, isDropMark, parseReserved, readCoordination, RESERVED_FILE } from '../lanes/coordination.mjs';
import { carryBlockInPools } from '../lanes/pools.mjs';
import { finishedTimes } from '../lib/finished-at.mjs';
import {
  PlanFileError,
  addBlock,
  blockFromHeading,
  blockLabel,
  describeBlock,
  dropPending,
  moveTicket,
  parsePlanFile,
  PLAN_FILE,
  pendingOf,
  placeLanded,
  positionOf,
  readPlan,
  renameBlock,
  setMilestone,
  sortBlocks,
  ticketsOnBase,
  writePlan,
} from '../lib/plan.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { mainCheckoutRoot } from '../lib/slots.mjs';

const USAGE = `usage: plan-edit.mjs <verb> ...
  show                            the blocks in order, each ticket with its status on the base branch
  where <ID>                      the block and position, or backlog/pending
  move <ID> --block <name>        a ticket to the end of a block
  backlog <ID>                    a ticket out of its block
  block-add '<name>' ['<about>']
  block-rename '<old>' '<new>'    the plan and the pools
  block-about '<name>' '<about>'
  milestone --file <path.md>
  pending [--drop]                the entries whose ticket is not on the base branch
  sort <name>|--all [--dry-run]   finished tickets first, by when they were finished; open ones after
  landed <ID>...                  each finished ticket behind its block's finished tickets`;

class UsageError extends Error {}

const out = (text) => process.stdout.write(`${text}\n`);

const git = (root, args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });

function flags(args, { values = [], switches = [] }) {
  const rest = [...args];
  const found = {};
  for (const name of values) {
    const at = rest.indexOf(`--${name}`);
    if (at === -1) continue;
    if (rest[at + 1] === undefined) throw new UsageError(`--${name} needs a value`);
    found[name] = rest[at + 1];
    rest.splice(at, 2);
  }
  for (const name of switches) {
    const at = rest.indexOf(`--${name}`);
    if (at === -1) continue;
    found[name] = true;
    rest.splice(at, 1);
  }
  const stray = rest.find((one) => one.startsWith('--'));
  if (stray) throw new UsageError(`${stray} is no option of this verb`);
  return { found, rest };
}

function needs(rest, count, what) {
  if (rest.length !== count) throw new UsageError(`expected ${what}`);
  return rest;
}

function fetchBase(root) {
  const name = baseBranch(root);
  git(root, ['fetch', '--quiet', '--prune', 'origin', `+refs/heads/${name}:refs/remotes/origin/${name}`]);
}

const NO_BLOCK =
  "no block yet: plan-edit.mjs block-add '<name>' '<about>' opens the first, /flow:requirements-to-tickets cuts a project's requirements into blocks and tickets";

const statusOn = (tickets, id) => tickets.get(id)?.status ?? 'pending';

function show(root, args) {
  needs(flags(args, {}).rest, 0, 'no argument');
  const { plan, tip } = readPlan(root);
  const tickets = ticketsOnBase(root);
  out(`origin of coordination at ${tip ? tip.slice(0, 8) : 'nothing'}`);
  if (!plan.blocks.length) out(NO_BLOCK);
  for (const block of plan.blocks) {
    out('');
    out(blockLabel(block));
    block.tickets.forEach((id, at) => out(`  ${at + 1}. ${id}  ${statusOn(tickets, id)}`));
  }
  return 0;
}

function where(root, [id, ...more]) {
  needs([id, ...more].filter((one) => one !== undefined), 1, '<ID>');
  const { plan } = readPlan(root);
  const tickets = ticketsOnBase(root);
  const own = positionOf(plan, id);
  if (own) {
    out(`${id}: ${blockLabel(own.block)}, position ${own.index + 1} of ${own.block.tickets.length}${tickets.has(id) ? '' : ' (pending: not on the base branch)'}`);
    return 0;
  }
  const ticket = tickets.get(id);
  if (!ticket) {
    out(`${id}: no such ticket on the base branch and in no block`);
    return 1;
  }
  out(`${id}: backlog (${ticket.status}, in no block)`);
  return 0;
}

function sayWritten(result) {
  out(result.changed ? result.message : 'nothing to change');
  return 0;
}

function knownTicket(root, id) {
  if (ticketsOnBase(root).has(id)) return true;
  const { files } = readCoordination(root, { strict: [RESERVED_FILE] });
  if (positionOf(parsePlanFile(files[PLAN_FILE]), id) || parseReserved(files[RESERVED_FILE]).some((entry) => entry.id === id && !isDropMark(entry))) return true;
  out(`${id}: neither on the base branch, nor reserved, nor in the plan`);
  return false;
}

function move(root, args) {
  const { found, rest } = flags(args, { values: ['block'] });
  const [id] = needs(rest, 1, '<ID>');
  const { block } = found;
  if (!block) throw new UsageError('move needs --block <name>; use backlog <ID> to take a ticket out');
  if (!knownTicket(root, id)) return 1;
  return sayWritten(writePlan(root, (plan) => moveTicket(plan, id, { block })));
}

function backlog(root, args) {
  const [id] = needs(flags(args, {}).rest, 1, '<ID>');
  if (!knownTicket(root, id)) return 1;
  return sayWritten(writePlan(root, (plan) => moveTicket(plan, id, { block: null })));
}

function blockAdd(root, args) {
  const { rest } = flags(args, {});
  if (rest.length < 1 || rest.length > 2) throw new UsageError("expected '<name>' ['<about>']");
  const named = rest.length === 1 ? blockFromHeading(rest[0]) : { name: rest[0], about: rest[1] };
  return sayWritten(writePlan(root, (plan) => addBlock(plan, named.name, { about: named.about })));
}

function blockAbout(root, args) {
  const [name, about] = needs(flags(args, {}).rest, 2, "'<name>' '<about>'");
  return sayWritten(writePlan(root, (plan) => describeBlock(plan, name, about)));
}

const mainRuntime = (root) => runtimeOf(mainCheckoutRoot(root));

function blockRename(root, args) {
  const [from, to] = needs(flags(args, {}).rest, 2, "'<old>' '<new>'");
  let renamed = null;
  const result = writePlan(root, (plan) => {
    const outcome = renameBlock(plan, from, to);
    renamed = { from: outcome.from, to: outcome.to };
    return outcome;
  });
  sayWritten(result);
  const { from: oldName, to: newName } = renamed;
  if (oldName === newName) return 0;
  const rewritten = carryBlockInPools(mainRuntime(root), oldName, newName);
  out(rewritten.length ? `pools rewritten: ${rewritten.join(', ')}` : 'no pool names the old block');
  return 0;
}

function milestone(root, args) {
  const { found, rest } = flags(args, { values: ['file'] });
  needs(rest, 0, 'no argument besides --file');
  if (!found.file) throw new UsageError('milestone needs --file <path.md>');
  const text = readFileSync(found.file, 'utf-8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  return sayWritten(writePlan(root, (plan) => setMilestone(plan, text)));
}

function pending(root, args) {
  const { found, rest } = flags(args, { switches: ['drop'] });
  needs(rest, 0, 'no argument');
  if (found.drop) fetchBase(root);
  const { plan } = readPlan(root);
  const tickets = ticketsOnBase(root);
  const landed = new Set(tickets.keys());
  const entries = pendingOf(plan, landed);
  const reserved = new Set(parseReserved(readCoordination(root, { strict: [RESERVED_FILE] }).files[RESERVED_FILE]).filter((entry) => !isDropMark(entry)).map((entry) => entry.id));
  if (!found.drop) {
    for (const { id, block } of entries) out(`${id}  ${blockLabel(block)}${reserved.has(id) ? '  reserved' : ''}`);
    if (!entries.length) out('no pending entry');
    return 0;
  }
  const drop = entries.filter(({ id }) => !reserved.has(id)).map(({ id }) => id);
  const kept = entries.length - drop.length;
  if (kept) out(`${kept} pending ${kept === 1 ? 'entry holds' : 'entries hold'} a reservation and stays`);
  return sayWritten(
    writePlan(root, (current) =>
      dropPending(
        current,
        pendingOf(current, landed)
          .map(({ id }) => id)
          .filter((id) => drop.includes(id)),
      ),
    ),
  );
}

const dateOf = (entry) => (entry?.at ? new Date(entry.at).toLocaleString('sv-SE').slice(0, 16) : '');

function sort(root, args) {
  const { found, rest } = flags(args, { switches: ['all', 'dry-run'] });
  if (found.all === Boolean(rest.length)) throw new UsageError('sort needs one <name> or --all');
  needs(rest, found.all ? 0 : 1, '<name>');
  const { plan } = readPlan(root);
  const names = found.all ? undefined : rest;
  const tickets = ticketsOnBase(root);
  const finished = finishedTimes(root, { tickets });
  const told = (changes) => {
    for (const { block, tickets: order, changed } of changes) {
      out(`${blockLabel(block)}: ${changed ? `${changed} position${changed === 1 ? '' : 's'} change` : 'in order'}`);
      if (found['dry-run'] && changed) {
        order.forEach((id, at) => out(`  ${at + 1}. ${id}  ${statusOn(tickets, id)}  ${dateOf(finished.get(id))}`.trimEnd()));
      }
    }
  };
  if (found['dry-run']) {
    told(sortBlocks(plan, finished, names).changes);
    return 0;
  }
  let changes = [];
  const result = writePlan(root, (current) => {
    const sorted = sortBlocks(current, finished, names);
    changes = sorted.changes;
    return sorted;
  });
  told(changes);
  return sayWritten(result);
}

function landed(root, args) {
  const ids = flags(args, {}).rest;
  if (!ids.length) throw new UsageError('landed needs <ID>...');
  for (const result of placeLanded(root, ids)) sayWritten(result);
  return 0;
}

const VERBS = {
  show,
  where,
  move,
  backlog,
  'block-add': blockAdd,
  'block-rename': blockRename,
  'block-about': blockAbout,
  milestone,
  pending,
  sort,
  landed,
};

export function main(argv, cwd = process.cwd()) {
  const [verb, ...args] = argv;
  if (!Object.hasOwn(VERBS, verb ?? '')) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
    fetchBase(root);
    return VERBS[verb](root, args);
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`plan-edit: ${err.message}\n${USAGE}\n`);
      return 2;
    }
    if (err instanceof PlanFileError || err instanceof CoordinationRefusal) {
      process.stderr.write(`plan-edit: ${err.message}\n`);
      return 1;
    }
    throw err;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
