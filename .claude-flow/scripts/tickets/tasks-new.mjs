#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Files one new ticket: reserves the next number on origin's coordination branch, then writes
 * .claude-flow/tickets/<ID>/<ID>.md in the fixed form at status todo, its prose sections left to fill.
 *
 *   tasks-new.mjs '<title>' --scope <scope>[,<scope>...] --estimate <W|9.8M> [options]
 *
 * '<title>'              The one positional argument, quoted as a whole.
 * --scope <a,b>          Required. Scope names, lower-case words joined by "-", each once; one outside the
 *                        suggested scopes is accepted with a note.
 * --estimate <W|9.8M>    Required. Weighted tokens, a positive whole number or millions with M. The effort
 *                        written is the estimate's band.
 * --type feature|bug     feature when left out.
 * --prio <prio>          A priority of the vocabulary; — when left out.
 * --depends <ID,ID>      Ticket IDs.
 * --touches <a,b>        Bare paths from the repository root.
 * --target-version <V>   One line of text; without it target_version is filed empty, as milestone and
 *                        released_in always are.
 * --covers <R-1,R-2>     The requirement IDs the ticket serves.
 * --block <name>         A block of PLAN.json, by its name or the unique start of it: the commit that reserves
 *                        the number also appends the ticket at the end of that block.
 * --mode <level|default>, --ultracode, --no-ultracode
 *                        Only on the operator's word. A value equal to session of config.project.yaml, or
 *                        --mode default, is not written.
 * --root <dir>           The project root; the checkout that holds this script when left out.
 * A value follows its option as the next argument, never after "=". --effort is refused: the effort is the
 * estimate's band.
 *
 * Refused before a number is reserved: under FLOW_LANE in the main checkout (it names the lane's open
 * filing, else the filing-open.mjs call), and on the base branch or a detached HEAD (it names the
 * filing-open.mjs call). Filing has one route, a filing worktree that filing-open.mjs opens; no refusal
 * names another. Any other branch files: a filing branch, or the branch of the work the ticket belongs to.
 * Under FLOW_LANE in a worktree on docs/tasks-*, it writes or extends flow-filing.json
 * { lane, session, tickets, at } in the worktree's git dir: the session owns the filing.
 *
 * Exit 0  filed.
 * Exit 1  refused by its place, or the reservation refused (origin unreadable, the lane unreadable, the push
 *         lost too often); nothing is created.
 * Exit 2  usage or a field refused, or a plan refused (a block it does not hold or names ambiguously, a PLAN.json
 *         that cannot be read or used); no number is spent.
 * A run that fails after its reservation is pushed leaves the number spent; the next run reserves the one after it.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  ID_PATTERN,
  TASK_PREFIX,
  TYPE_VALUES,
  highestTicketNumber,
  isTicketPath,
  TICKETS_PATH,
  ticketFolderPathOf,
  ticketPathOf,
  ticketNumber,
  PRIO_VALUES,
  ticketTemplateBody,
  ROOT,
} from '../lib/read-tickets.mjs';
import { FLOW_CONFIG_FILE, readFlowSession } from '../lib/flow-config.mjs';
import {
  DEFAULTS,
  MODES,
  SCOPES,
  SCOPE_PATTERN,
  bandOf,
  modeOf,
  parseEstimate,
} from '../lib/board-vocabulary.mjs';
import { baseBranch, baseRef } from '../lib/base-branch.mjs';
import { PlanFileError, reserveAndPlace } from '../lib/plan.mjs';
import { nowStamp } from '../lib/ticket-time.mjs';
import { coversLine, coversProblems, milestoneLine, releasedInLine, splitList, targetVersionLine, targetVersionProblem } from '../lib/ticket-fields.mjs';
import {
  CoordinationRefusal,
  fetchBranch,
  reserveId,
  runGit,
} from '../lanes/coordination.mjs';
import { laneState, RefusalError } from '../lanes/ticket-start.mjs';
import { envOf } from '../lib/names.mjs';
import { isFilingWorktree, openFilings, stampFiling } from '../lib/filings.mjs';
import { sessionIdOf } from '../lib/lane-store.mjs';
import { canonical, mainCheckoutRoot, worktreeName } from '../lib/slots.mjs';
import { flowCommand } from '../lib/roots.mjs';

const argv = process.argv.slice(2);
const opt = { prio: DEFAULTS.prio, type: DEFAULTS.type, depends: [] };
let effortGiven = false;
let estimateText = null;
let modeText = null;
let ultracode = null;
let ultracodeTwice = false;
const positional = [];
let root = ROOT;
let block = null;
let touches = [];
let scopeText = null;
let targetVersion = null;
let coversText = null;
let unknown = null;
const isValue = (arg) => arg !== undefined && !arg.startsWith('--');
const listOf = (text) =>
  String(text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--prio') opt.prio = argv[++i];
  else if (argv[i] === '--effort') {
    effortGiven = true;
    if (isValue(argv[i + 1])) i++;
  } else if (argv[i] === '--estimate') estimateText = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i] === '--mode') modeText = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i] === '--ultracode' || argv[i] === '--no-ultracode') {
    const on = argv[i] === '--ultracode';
    ultracodeTwice ||= ultracode !== null && ultracode !== on;
    ultracode = on;
  }
  else if (argv[i] === '--type') opt.type = argv[++i];
  else if (argv[i] === '--root') root = resolve(argv[++i]);
  else if (argv[i] === '--scope') scopeText = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i] === '--block') block = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i] === '--touches') touches = isValue(argv[i + 1]) ? listOf(argv[++i]) : null;
  else if (argv[i] === '--depends') opt.depends = listOf(argv[++i]);
  else if (argv[i] === '--target-version') targetVersion = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i] === '--covers') coversText = isValue(argv[i + 1]) ? argv[++i] : '';
  else if (argv[i].startsWith('--')) unknown ??= argv[i];
  else positional.push(argv[i]);
}
const [title, extra] = positional;

function abort(reason) {
  console.error(reason);
  console.error(
    `\n  tasks-new.mjs '<title>' --scope <scope>[,<scope>...] [--type ${TYPE_VALUES.join('|')}] --estimate <W|9.8M> [--prio P1] [--depends <ID>,<ID>]\n` +
      "                [--target-version '<V>'] [--covers <ID>,<ID>] [--touches 'a,b'] [--block '<name>'] [--mode <level>]\n" +
      '                [--ultracode|--no-ultracode] [--root <dir>]\n' +
      `  --scope is one or more scopes of the work, e.g. security,docs; the suggested ones: ${SCOPES.join(' ')} (another one is accepted).\n` +
      `  The ticket is ${TASK_PREFIX}-<n>, numbered from 1 for the whole project.\n` +
      '  --estimate is the architect\'s estimate in weighted tokens, a whole number or with M (9.8M); the size (effort) is derived from it.\n' +
      `  --mode, --ultracode and --no-ultracode only on the operator's word; a value equal to session of ${FLOW_CONFIG_FILE} is not written.\n` +
      "  --target-version, any one line of text ('1.0.0'), fills the ticket's target_version; without it the field is filed empty,\n" +
      '  as milestone and released_in always are. --covers names the IDs of the requirements it serves.\n' +
      `  --type is bug when something that already landed works wrong, ${DEFAULTS.type} (the default) for everything new;\n` +
      '  --touches the paths from the repository root the ticket changes.\n' +
      "  --block (the name of a block, e.g. Settings, or the start of it) places the ticket at the end of that block in PLAN.json on origin's\n" +
      '  coordination branch, in the commit that reserves its number.\n',
  );
  process.exit(2);
}

if (unknown !== null) {
  abort(
    `unknown option "${unknown}" -- the options are --type, --scope, --prio, --estimate, --mode, --ultracode, --no-ultracode, --depends, --target-version, --covers, --touches, --block and --root, each followed by its value as the next argument, never after an "=".`,
  );
}
if (effortGiven) {
  abort('--effort is removed: the size (effort) of a ticket comes from its estimate -- pass --estimate <W|9.8M>, and the tool writes the size.');
}
if (!title || extra !== undefined) abort('The title is the one mandatory argument -- quote it as a whole.');
if (scopeText === null || scopeText === '' || listOf(scopeText).length === 0) {
  abort(`the ticket has no --scope: name one or more scopes of the work (--scope security,docs). The suggested scopes: ${SCOPES.join(', ')}. No ticket was created.`);
}
const scope = listOf(scopeText);
for (const value of scope) {
  if (!SCOPE_PATTERN.test(value))
    abort(`scope "${value}" is no scope name -- lower-case words joined by "-", e.g. ${SCOPES.slice(0, 3).join(', ')}.`);
}
const repeated = scope.find((value, i) => scope.indexOf(value) !== i);
if (repeated !== undefined) abort(`scope repeats "${repeated}" -- every scope once.`);
const unsuggested = scope.filter((value) => !SCOPES.includes(value));
if (unsuggested.length > 0) {
  console.log(`note: ${unsuggested.join(', ')} ${unsuggested.length > 1 ? 'are' : 'is'} not one of the suggested scopes (${SCOPES.join(', ')}); it is accepted as written.`);
}
if (!TYPE_VALUES.includes(opt.type)) abort(`type "${opt.type}" — allowed: ${TYPE_VALUES.join(' ')}`);
if (!PRIO_VALUES.includes(opt.prio)) abort(`prio "${opt.prio}" — allowed: ${PRIO_VALUES.join(' ')}`);
if (estimateText === null || estimateText === '') {
  abort(
    'the ticket has no --estimate: the architect must estimate the ticket (weighted tokens, a whole number or with M, e.g. --estimate 9.8M) before it is filed. No ticket was created.',
  );
}
const estimate = parseEstimate(estimateText);
if (estimate === null) {
  abort(`--estimate "${estimateText}" is no estimate -- a positive whole number of weighted tokens, or millions with an M (9.8M).`);
}
const effortVal = bandOf(estimate);
if (modeText !== null && (modeText === '' || modeOf(modeText) === null)) {
  abort(`--mode "${modeText}" is none of ${MODES.join(', ')} (or default, the project's level: session.effort of ${FLOW_CONFIG_FILE}).`);
}
if (ultracodeTwice) abort('--ultracode and --no-ultracode contradict each other -- name one.');
const projectSession = readFlowSession(root);
const sameAsProject = (field, value) => {
  if (projectSession?.[field] !== value) return false;
  console.log(`note: ${field === 'effort' ? `--mode ${value}` : value ? '--ultracode' : '--no-ultracode'} is the project's level (session.${field} of ${FLOW_CONFIG_FILE}), so the ticket names none.`);
  return true;
};
const mode = modeText === null || modeText === 'default' || sameAsProject('effort', modeText) ? null : modeText;
const ultracodeField = ultracode === null || sameAsProject('ultracode', ultracode) ? null : ultracode;
for (const d of opt.depends) if (!ID_PATTERN.test(d)) abort(`depends "${d}" is not an ID.`);
// target_version is free text, held to its shape only; without --target-version it is filed empty, as the bare key.
if (targetVersion === '') abort("--target-version '' is refused: it needs a value -- leave the option out to file the field empty.");
if (targetVersion !== null) {
  const message = targetVersionProblem(targetVersion);
  if (message) abort(`--target-version '${targetVersion}' is refused: ${message}.`);
}
const covers = coversText === null ? null : splitList(coversText);
if (covers !== null) {
  const [message] = coversProblems(covers);
  if (message) abort(`--covers '${coversText}' is refused: ${message} -- name the requirement IDs, comma-separated (--covers R-1,R-2).`);
}
if (touches === null) abort("--touches needs a comma-separated list of paths, like 'src,docs'.");
for (const path of touches) {
  if (path.startsWith('./') || path.endsWith('/') || /[\s,'"`()[\]|\\]|\p{Cc}/u.test(path)) {
    abort(`touches "${path}" is no bare path from the repository root (no "./" before it, no "/" after it, no link).`);
  }
}

if (block !== null) {
  if (block.trim() === '') abort('--block needs the name of a block.');
}

function refuseInMainCheckout() {
  const lane = envOf('LANE')?.trim();
  if (!lane) return;
  let main;
  try {
    main = mainCheckoutRoot(root);
  } catch {
    return;
  }
  if (canonical(root) !== main) return;
  const open = openFilings(root, { lane }).filings[0];
  const slug = slugOfTitle(title);
  console.error(`refused: ${root} is the main checkout, and a ticket session (FLOW_LANE=${lane}) files only in a filing worktree.`);
  console.error(
    open
      ? `Run it from your open filing: ${open.worktree} (branch ${open.branch}).`
      : `Open a filing worktree and run it from there: ${openFilingText(main, slug)}`,
  );
  console.error('No number was reserved and no ticket was created.');
  process.exit(1);
}

const openFilingText = (main, slug) =>
  `${flowCommand('tickets/filing-open.mjs')} ${slug} (it makes ../${worktreeName(main, `board-${slug}`)} on docs/tasks-${slug} from ${baseRef(root)} and runs the setup hook there)`;

const slugOfTitle = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 4)
    .join('-') || 'new-ticket';

function refuseOnBaseBranch() {
  let base;
  try {
    base = baseBranch(root);
  } catch {
    return;
  }
  const gitOut = (args) => {
    const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return run.error || run.status !== 0 ? null : run.stdout.trim();
  };
  const branch = gitOut(['branch', '--show-current']);
  if (branch === null || (branch !== '' && branch !== base)) return;
  const slug = slugOfTitle(title);
  let main = root;
  try {
    main = mainCheckoutRoot(root);
  } catch {}
  console.error(
    branch === ''
      ? `refused: ${root} is on a detached HEAD, on no branch -- a ticket filed here could never be landed.`
      : `refused: ${root} is on ${base}, the base branch, which takes landings only -- a ticket filed here could never be pushed.`,
  );
  console.error(`File in a filing worktree and run it there: ${openFilingText(main, slug)}`);
  console.error('No number was reserved and no ticket was created.');
  process.exit(1);
}

refuseInMainCheckout();
refuseOnBaseBranch();

function reservedId() {
  let lane;
  try {
    lane = laneState(root).lane;
  } catch (err) {
    throw new RefusalError(`this lane cannot be read -- ${err.message}`);
  }
  const count = () => {
    const tip = fetchBranch(root, baseBranch(root));
    if (tip === null) throw new CoordinationRefusal(`origin has no ${baseBranch(root)} branch`);
    const onBase = runGit(root, ['ls-tree', '-r', '--name-only', tip, '--', TICKETS_PATH])
      .split('\n')
      .filter(isTicketPath)
      .map((path) => basename(path, '.md'));
    const baseHigh = Math.max(0, ...onBase.map((id) => ticketNumber(id)));
    return { floor: Math.max(highestTicketNumber(root), baseHigh), landed: new Set(onBase) };
  };
  if (block === null) return { id: reserveId(root, { count, lane }).id, placedIn: null };
  const placed = reserveAndPlace(root, { count, lane, block });
  return { id: placed.id, placedIn: placed.block };
}

let id;
let placedIn;
try {
  ({ id, placedIn } = reservedId());
} catch (err) {
  if (err instanceof PlanFileError) {
    console.error(`refused: ${err.message}`);
    console.error('No ticket was created and no number was spent: the plan on origin\'s coordination branch has no such place.');
    process.exit(2);
  }
  if (!(err instanceof CoordinationRefusal || err instanceof RefusalError)) throw err;
  console.error(`refused: ${err.message}`);
  console.error(
    "No ticket was created: tasks-new.mjs takes its number only from a reservation on origin's coordination branch, so that no other lane files the same ID. Run the same command again once the cause above is fixed; git ls-remote origin shows whether origin answers.",
  );
  process.exit(1);
}
console.log(`reserved: ${id} on origin's coordination branch`);
const ticketPath = join(root, ticketPathOf(id));

const now = nowStamp();
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const content = [
  '---',
  `id: ${id}`,
  `title: ${q(title)}`,
  `scope: [${scope.join(', ')}]`,
  `type: ${opt.type}`,
  'status: todo',
  `prio: ${opt.prio === '—' ? q('—') : opt.prio}`,
  targetVersionLine(targetVersion),
  milestoneLine(null),
  releasedInLine(null),
  `effort: ${effortVal}`,
  `estimate: ${estimate}`,
  ...(mode === null ? [] : [`mode: ${mode}`]),
  ...(ultracodeField === null ? [] : [`ultracode: ${ultracodeField}`]),
  ...(covers === null ? [] : [coversLine(covers)]),
  `depends: [${opt.depends.join(', ')}]`,
  `touches: [${touches.join(', ')}]`,
  `created: ${q(now)}`,
  `statusdate: ${q(now)}`,
  `touched: ${q(now)}`,
  '---',
  '',
  ...ticketTemplateBody(id, title),
].join('\n');

mkdirSync(join(root, ticketFolderPathOf(id)), { recursive: true });
writeFileSync(ticketPath, content);
console.log(`created: ${ticketPath.replace(`${root}/`, '')}`);
{
  const lane = envOf('LANE')?.trim();
  if (lane && isFilingWorktree(root)) stampFiling(root, { lane, session: sessionIdOf(), ticket: id });
}

if (placedIn !== null) {
  console.log(`placed at the end of block ${placedIn} on origin's coordination branch`);
}

console.log(`\nNow write the prose: ${ticketPath.replace(`${root}/`, '')}`);
