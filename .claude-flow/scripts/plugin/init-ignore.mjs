// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix } from 'node:path';

import { FLOW_COMMANDS_FOLDER, FLOW_ROLES_FOLDER } from '../lib/flow-config.mjs';
import { BOARD_FOLDER, FLOW_FOLDER, LOCAL_CONFIG_FILE, RULES_FOLDER, RUNTIME_FOLDER, SCRIPTS_FOLDER, TICKETS_PATH } from '../lib/flow-folder.mjs';
import { FLOW_FOLDER_LINES } from '../lib/flow-owned.mjs';

// The lines a formatter's or linter's own ignore file gets, one per folder of the flow: `.claude-flow/` (its scripts,
// board, rules and vocabulary, its runtime, its local config, and the project's tickets and rules), and its commands and
// agents. The init writes no line for git, neither into .gitignore nor into .git/info/exclude.
export const FLOW_LINES = FLOW_FOLDER_LINES;
export const FLOW_LINES_TEXT = `${FLOW_LINES.slice(0, -1).join(', ')} and ${FLOW_LINES.at(-1)}`;
// What an ignore text keeps out when it covers a folder of the flow: for `.claude-flow/` files of several names and kinds
// across the runtime, one in a folder of it among them, the local config, a ticket and the flow's own files, so a negation
// that lets some back in, or a line that covers part of the folder, does not count.
const RUNTIME_PROBES = ['probe', 'model-catalog.json', 'a.md', 'tmp/x.mjs', 'x.yaml'].map((name) => `${RUNTIME_FOLDER}/${name}`);
const FLOW_PROBES = Object.freeze({
  [FLOW_LINES[0]]: [...RUNTIME_PROBES, LOCAL_CONFIG_FILE, `${TICKETS_PATH}/Task-0/Task-0.md`, `${SCRIPTS_FOLDER}/lib/x.mjs`, `${RULES_FOLDER}/A.md`, `${BOARD_FOLDER}/a.css`],
  [FLOW_LINES[1]]: [`${FLOW_COMMANDS_FOLDER}/init.md`, `${FLOW_COMMANDS_FOLDER}/sub/x.md`],
  [FLOW_LINES[2]]: [`${FLOW_ROLES_FOLDER}/reviewer.md`, `${FLOW_ROLES_FOLDER}/sub/x.md`],
});

const FOLDER_WORDS = `the flow keeps its scripts, board, rules, runtime and local config in ${FLOW_FOLDER}/ and its commands and agents in ${FLOW_COMMANDS_FOLDER}/ and ${FLOW_ROLES_FOLDER}/`;
const TICKETS_WHY = "prettier rewrites Markdown and would pad the Agent Breakdown the flow's commit hook writes into each ticket";

const PROJECT_IGNORE_FILE = '.gitignore';
const FLAT_CONFIGS = Object.freeze(['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((ext) => `eslint.config.${ext}`));

// Why prettier on its defaults reads its own file for the flow's state, by the major the project runs (null: unknown).
const prettierWhy = (major, file) => {
  if (major === null) return `prettier reads ${file} for what it skips, and prettier 3 reads ${PROJECT_IGNORE_FILE} as well, which names no path of the flow`;
  if (major < 3) return `prettier ${major} reads only ${file} for what it skips`;
  return `prettier ${major} reads ${PROJECT_IGNORE_FILE}, which names no path of the flow, and ${file} for what it skips`;
};

// The note for a tool that reads no ignore file but .gitignore: the lines cannot go there, since git tracks the flow's files.
const gitOnlyNote = ({ tool, flags }) => ({
  text: `a ${tool} command reads only ${PROJECT_IGNORE_FILE} for what it skips, and ${PROJECT_IGNORE_FILE} names none of the flow's folders`,
  left: `give that command an ignore file of its own (${flags[0]} <file>) and run the init again; ${PROJECT_IGNORE_FILE} cannot take ${FLOW_LINES_TEXT}, since git tracks the flow's files and the tickets`,
});

const flatConfigNote = (config, lines) => ({
  text: `eslint's flat config (${config}) lists no ${lines.join(', ')} in its ignores, and the init finds no array or call it exports to put them in`,
  left: `add a config object holding only \`ignores: [${lines.map((line) => `'${line}'`).join(', ')}]\` to what ${config} exports (or globalIgnores of eslint/config) yourself`,
});

const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const scratchEnv = () => ({ ...gitEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

export function ignoredProbes(text, probes) {
  const dir = mkdtempSync(join(tmpdir(), 'flow-ignore-'));
  try {
    const run = (args, input) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: scratchEnv(), input });
    if (run(['init', '-q', '--template=']).status !== 0) throw new Error('git cannot make the scratch repository for the ignore check');
    writeFileSync(join(dir, '.gitignore'), String(text).replace(/^﻿/, ''));
    writeFileSync(join(dir, 'empty'), '');
    const listed = run(['-c', `core.excludesFile=${join(dir, 'empty')}`, 'check-ignore', '-z', '--stdin', '--no-index'], `${probes.join('\0')}\0`);
    return new Set(String(listed.stdout ?? '').split('\0').filter(Boolean));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ALL_PROBES = Object.values(FLOW_PROBES).flat();

/** The lines of FLOW_LINES whose folder an ignore text, read by gitignore's rules, does not keep out whole. */
export function missingLines(text) {
  const ignored = ignoredProbes(text, ALL_PROBES);
  return FLOW_LINES.filter((line) => !FLOW_PROBES[line].every((probe) => ignored.has(probe)));
}

function withLines(text, lines) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text && !text.endsWith('\n') ? eol : ''}${lines.map((line) => `${line}${eol}`).join('')}`;
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// A folder's entry in a flat config's ignores, in any form ESLint 8.57 and later read as that folder (a rooted '/x/' or a
// './x/' that ESLint 8.57 reads as no match does not count).
const flatEntry = (line) => new RegExp(`(['"\`])(?:\\*\\*/)?${escaped(line.replace(/\/$/, ''))}(?:/|/\\*\\*|/\\*\\*/\\*)?\\1`);

/** The lines of FLOW_LINES an ESLint flat config's text names in none of the forms ESLint reads as that folder. */
export const flatMissing = (text) => FLOW_LINES.filter((line) => !flatEntry(line).test(text));

// Where a flat config's text exports its configs: the array of `export default [`, of the first argument of a helper
// that takes configs alone (`defineConfig([` of eslint/config, `tseslint.config([` of typescript-eslint), or that call
// itself (`defineConfig(`), and the same for `module.exports =`. A call of any other function (a preset's factory,
// FlatCompat's `compat.config`, whose first argument is its options) is no place for a config object.
const CONFIG_CALL = String.raw`(?:defineConfig|tseslint\.config)\s*\(`;
const FLAT_ANCHORS = Object.freeze([
  new RegExp(String.raw`^export\s+default\s+(?:${CONFIG_CALL}\s*)?\[`, 'm'),
  new RegExp(String.raw`^export\s+default\s+${CONFIG_CALL}`, 'm'),
  new RegExp(String.raw`^module\.exports\s*=\s*(?:${CONFIG_CALL}\s*)?\[`, 'm'),
  new RegExp(String.raw`^module\.exports\s*=\s*${CONFIG_CALL}`, 'm'),
]);

/**
 * The text of an ESLint flat config with one config object holding only `ignores: [lines]` put first into what it
 * exports, ESLint's global ignores; null when the text exports its configs in a form the init does not know.
 */
export function withFlatIgnores(text, lines) {
  const found = FLAT_ANCHORS.map((anchor) => anchor.exec(text)).find(Boolean);
  if (!found) return null;
  const at = found.index + found[0].length;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /^[ \t]*\S/m.exec(text.slice(text.indexOf('\n', at) + 1))?.[0].match(/^[ \t]*/)[0] || '  ';
  const quote = (text.match(/"/g) ?? []).length > (text.match(/'/g) ?? []).length ? '"' : "'";
  const entries = lines.map((line) => `${quote}${line}${quote}`).join(', ');
  return `${text.slice(0, at)}${eol}${indent}{ ignores: [${entries}] },${text.slice(at)}`;
}

/** Why a tool's ignore file needs the line: the tools that read it for the flow's state, then the tickets' reason. */
export const reasonOf = ({ state, tickets }) => [...(state.length ? [`${FOLDER_WORDS}, and ${state.join('; ')}, so a check over the whole project would turn red from the flow's own files`] : []), ...(tickets ? [TICKETS_WHY] : [])].join('; ');
const whyOf = ({ state, tickets }) => [...state, ...(tickets ? [TICKETS_WHY] : [])].join('; ');

const readOr = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

const TOOLS = Object.freeze([
  { tool: 'prettier', packages: ['prettier'], bin: 'prettier', file: '.prettierignore', flags: ['--ignore-path'] },
  { tool: 'eslint', packages: ['eslint'], bin: 'eslint', file: '.eslintignore', flags: ['--ignore-path'] },
  { tool: 'stylelint', packages: ['stylelint'], bin: 'stylelint', file: '.stylelintignore', flags: ['--ignore-path', '-i'] },
  { tool: 'markdownlint', packages: ['markdownlint-cli'], bin: 'markdownlint', file: '.markdownlintignore', flags: ['--ignore-path', '-p'] },
]);

const OPERATORS = ['&&', '||', ';', '|', '&'];

export function commandsOf(script) {
  const commands = [[]];
  let word = null;
  let quote = null;
  const flush = () => {
    if (word !== null) commands.at(-1).push(word);
    word = null;
  };
  for (let i = 0; i < script.length; i += 1) {
    const char = script[i];
    if (quote) {
      if (char === quote) quote = null;
      else word += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
      continue;
    }
    const operator = OPERATORS.find((op) => script.startsWith(op, i));
    if (operator) {
      flush();
      commands.push([]);
      i += operator.length - 1;
      continue;
    }
    if (/\s/.test(char)) flush();
    else word = (word ?? '') + char;
  }
  flush();
  return commands.filter((tokens) => tokens.length);
}

const basename = (token) => token.replace(/^\(+/, '').split('/').at(-1);
const isToolCommand = (tokens, bin) => tokens.slice(0, 5).some((token) => basename(token) === bin);

function ignorePathsOf(tokens, flags) {
  const found = [];
  tokens.forEach((token, index) => {
    for (const flag of flags) {
      if (token === flag && tokens[index + 1] !== undefined) found.push(tokens[index + 1]);
      else if (flag.startsWith('--') && token.startsWith(`${flag}=`)) found.push(token.slice(flag.length + 1));
    }
  });
  return found;
}

const normalPath = (path) => posix.normalize(path.replace(/\\/g, '/')).replace(/^\.\//, '');
const outsideRoot = (path) => isAbsolute(path) || path === '..' || path.startsWith('../');

export function majorOf(root, range) {
  const installed = readJson(join(root, 'node_modules', 'prettier', 'package.json'))?.version;
  const exact = /^(\d+)\./.exec(String(installed ?? ''));
  if (exact) return Number(exact[1]);
  const single = /^[\^~=v]*\s*(\d+)(?:\.(?:\d+|x|X|\*)){0,2}(?:-[\w.-]+)?$/.exec(String(range ?? '').trim());
  return single ? Number(single[1]) : null;
}

/**
 * What a tool run on its defaults reads of its own: prettier its ignore file always, eslint its flat config (whose
 * `ignores` take the flow's folders: it reads no ignore file) or else .eslintignore, any other tool its ignore file where
 * that exists. Adds the file; false when it reads none.
 */
function readsOnDefaults(root, entry, { deps, add }) {
  if (entry.tool === 'prettier') {
    add(entry.file, entry.tool, { why: prettierWhy(majorOf(root, deps.prettier), entry.file) });
    return true;
  }
  const config = entry.tool === 'eslint' ? FLAT_CONFIGS.find((name) => existsSync(join(root, name))) : undefined;
  if (config) {
    add(config, entry.tool, { why: `eslint reads the ignores of its flat config (${config}) for what it skips, and no ignore file`, flat: true });
    return true;
  }
  if (!existsSync(join(root, entry.file))) return false;
  add(entry.file, entry.tool, { why: `${entry.tool} reads ${entry.file} for what it skips` });
  return true;
}

/**
 * The ignore files of the project's formatters and linters that need the flow's lines, each with the tools that read it
 * for the flow's files (`state`), whether prettier reads it for the tickets (`tickets`) and whether it is an ESLint flat
 * config (`flat`), and the notes (`text`, `left`) for a configuration the init does not edit. .gitignore is never a target,
 * since git tracks the flow's files and the tickets: a command's other ignore files get the lines, and a command that
 * reads no ignore file but .gitignore gets a note, once per tool.
 */
export function toolIgnoreFiles(root) {
  const pkg = readJson(join(root, 'package.json'));
  if (!pkg || typeof pkg !== 'object') return { files: [], notes: [] };
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = Object.values(pkg.scripts ?? {}).filter((script) => typeof script === 'string');
  const commands = scripts.flatMap(commandsOf);
  const found = new Map();
  const notes = [];
  const add = (file, tool, { why = null, tickets = false, flat = false } = {}) => {
    const held = found.get(file) ?? { file, tool, state: [], tickets: false, flat, outside: outsideRoot(file) };
    if (why && !held.state.includes(why)) held.state.push(why);
    held.tickets ||= tickets;
    found.set(file, held);
  };
  for (const entry of TOOLS) {
    const own = commands.filter((tokens) => isToolCommand(tokens, entry.bin));
    const used = entry.packages.some((name) => Object.hasOwn(deps, name)) || own.length > 0;
    if (!used) continue;
    const lists = own.map((tokens) => ignorePathsOf(tokens, entry.flags).map(normalPath));
    const defaults = own.length === 0 || lists.some((paths) => !paths.length);
    const named = lists.flat().filter((file) => file !== PROJECT_IGNORE_FILE);
    for (const file of named) add(file, entry.tool, { why: `${entry.tool} is called with ${entry.flags[0]} ${file}, so it reads that file for what it skips` });
    if (defaults) readsOnDefaults(root, entry, { deps, add });
    if (entry.tool === 'prettier' && (defaults || named.length)) add(defaults ? entry.file : named[0], entry.tool, { tickets: true });
    if (lists.some((paths) => paths.length && paths.every((file) => file === PROJECT_IGNORE_FILE))) notes.push(gitOnlyNote(entry));
  }
  return { files: [...found.values()].map((target) => ({ ...target, why: whyOf(target) })), notes };
}

export function showFile(root, ref, file) {
  const run = (args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', env: gitEnv() });
  const shown = run(['show', `${ref}:${file}`]);
  if (!shown.error && shown.status === 0) return shown.stdout;
  const known = run(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  if (known.error || known.status !== 0) throw new Error(`git cannot read ${ref} (${String(shown.stderr ?? shown.error ?? '').trim().split('\n')[0]})`);
  return null;
}

/**
 * What becomes of each tool's ignore file that lacks a line of the flow's, read in the checkout and, with `baseRef`, on
 * origin's base: an edit for the pull request with the lines it adds (`lines`), a file outside the project named, a
 * checkout behind or ahead of the base, or a note for a flat config the init cannot put them into.
 */
export function ignorePlan(root, { baseRef = null } = {}) {
  const tools = toolIgnoreFiles(root);
  const plan = { edits: [], named: [], behind: [], ahead: [], notes: [...tools.notes] };
  for (const target of tools.files) {
    if (target.outside) {
      plan.named.push(target);
      continue;
    }
    const lacking = target.flat ? flatMissing : missingLines;
    const work = readOr(join(root, target.file));
    const workLacks = lacking(work);
    const base = baseRef ? (showFile(root, baseRef, target.file) ?? '') : null;
    const baseLacks = base === null ? workLacks : lacking(base);
    if (workLacks.length && !baseLacks.length) plan.behind.push(target);
    if (baseLacks.length && !workLacks.length) plan.ahead.push(target);
    if (!workLacks.length || !baseLacks.length) continue;
    const from = base ?? work;
    const text = target.flat ? withFlatIgnores(from, baseLacks) : withLines(from, baseLacks);
    if (text === null) plan.notes.push(flatConfigNote(target.file, baseLacks));
    else plan.edits.push({ ...target, lines: baseLacks, text });
  }
  return plan;
}

export const linesWords = (lines) => (lines.length < 2 ? lines[0] : `${lines.slice(0, -1).join(', ')} and ${lines.at(-1)}`);
export const editWords = (edits) => edits.map((edit) => `${linesWords(edit.lines)} in ${edit.file}`).join(', and ');
