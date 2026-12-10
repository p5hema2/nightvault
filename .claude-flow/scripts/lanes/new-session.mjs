#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Moves a topic of the running conversation into a Claude session of its own, started from the handover `<name>.md`
 * in the handovers folder, `.claude-flow/runtime/handovers/` of the main checkout. The source session is the one
 * CLAUDE_CODE_SESSION_ID names, else the newest transcript of the working directory.
 *
 * node .claude-flow/scripts/lanes/new-session.mjs source
 *   Prints the source session's id, its transcript and the handovers folder.
 *
 * node .claude-flow/scripts/lanes/new-session.mjs moved
 *   Prints one line `<name>: window …, session …, since …` per topic moved out of the source session, read from the
 *   records `<name>.json`, or that none was moved.
 *
 * node .claude-flow/scripts/lanes/new-session.mjs start <name> [<name>…]
 *   Per name, opens the tmux window `<project>-<name>` in the main checkout without switching to it, and runs there,
 *   with FLOW_LANE unset, `claude --dangerously-skip-permissions --remote-control <name> --name <name>
 *   --session-id <uuid>`. Its first prompt, written to `<name>.prompt`, has it read the handover and report. A claude
 *   that exits with an error leaves its window open with the exit code until Enter. Prints
 *   `<name>: window …, session …, handover …` and writes the record `<name>.json`: name, window, window id, session,
 *   handover, transcript, source session and start time, through its schema handover (lib/typed.mjs); `moved` says a
 *   record that does not match on stderr and leaves it out.
 *   A name is refused, with its reason on stderr, while the others still start: when it is not kebab-case; when it is
 *   shaped like a flow window (`lane-<n>`, `board`, `watcher`, `walk-…`) or a ticket folder's name in lower case; when
 *   its handover is missing; when its window is open or a process runs under Remote Control with that name; when the
 *   handover holds a credential; or when tmux cannot open the window. Outside tmux nothing starts: it writes the
 *   prompt file and prints the command to run by hand, counted as a refusal.
 *   A credential is a PEM private key, or a value of 8 characters or more in a `.env` file of the main checkout, up to
 *   two folders deep outside dot-folders and node_modules, that the `.env.example` beside it does not hold. The key of
 *   that value holds PASSWORD, PASSWD, SECRET, TOKEN, PRIVATE, SALT, JWT or CREDENTIAL, or has PASS, KEY, APIKEY or
 *   API_KEY as an underscore-separated part, in any case.
 *
 * Exit 1 when a name is refused or the run fails (no main checkout, no transcript, tmux or ps failing); 2 on an
 * unknown verb, `start` without a name, or a name given twice.
 */
import { unsetFlowEnvArgv } from '../lib/names.mjs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectSlug, transcriptsDir } from '../lib/agent-transcripts.mjs';
import { TICKETS_PATH } from '../lib/flow-folder.mjs';
import { flowCommand } from '../lib/roots.mjs';
import { sessionIdOf } from '../lib/lane-store.mjs';
import { runtimeOf } from '../lib/runtime.mjs';
import { TargetError, mainCheckoutRoot, worktreeName } from '../lib/slots.mjs';
import { readTypedOr, writeTyped } from '../lib/typed.mjs';
import { remoteNamed } from './session.mjs';
import { findTranscript } from './usage.mjs';

const TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HANDOVER_SCHEMA = 'handover';
const FLOW_WINDOW = /^(?:lane-\d+|board|watcher|walk-.*)$/;
const SECRET_KEY = /PASSWORD|PASSWD|SECRET|TOKEN|PRIVATE|SALT|JWT|CREDENTIAL|(?:^|_)PASS(?:$|_)|(?:^|_)(?:API_?)?KEY(?:$|_)/i;
const SECRET_MIN = 8;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const USAGE = [
  `usage: ${flowCommand('lanes/new-session.mjs')} source`,
  `       ${flowCommand('lanes/new-session.mjs')} moved`,
  `       ${flowCommand('lanes/new-session.mjs')} start <name> [<name>...]`,
].join('\n');

const say = (line) => process.stdout.write(`${line}\n`);
const quote = (value) => (/^[\w@%+=:,./-]+$/.test(value) ? value : `'${String(value).replace(/'/g, "'\\''")}'`);

export const handoversOf = (mainRoot) => join(runtimeOf(mainRoot), 'handovers');
export const handoverPath = (mainRoot, name) => join(handoversOf(mainRoot), `${name}.md`);
export const windowOf = (mainRoot, name) => worktreeName(mainRoot, name);

export function sourceSession(dir, env = process.env) {
  const session = sessionIdOf(env);
  if (session) return { session, transcript: findTranscript(dir, session, env) };
  const folder = transcriptsDir(dir, env);
  const newest = existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => ({ name, at: statSync(join(folder, name)).mtimeMs }))
        .sort((a, b) => b.at - a.at)[0]
    : null;
  if (!newest) throw new TargetError(`no transcript in ${folder}: the source session cannot be told`);
  return { session: newest.name.slice(0, -'.jsonl'.length), transcript: join(folder, newest.name) };
}

export function envValues(text) {
  const values = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const raw = match[2].trim();
    const quoted = /^(['"`])(.*?)\1\s*(?:#.*)?$/.exec(raw);
    const value = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '');
    if (value.length >= SECRET_MIN) values.push({ key: match[1], value });
  }
  return values;
}

const readValues = (file) => (existsSync(file) ? envValues(readFileSync(file, 'utf8')) : []);

export function secretValues(values, examples) {
  const published = new Set(examples.map((pair) => pair.value));
  return values.filter((pair) => SECRET_KEY.test(pair.key) && !published.has(pair.value));
}

const ENV_DEPTH = 2;

const isFileAt = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export function envFiles(root, depth = ENV_DEPTH) {
  const files = [];
  const visit = (dir, left) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.env' && (entry.isFile() || (entry.isSymbolicLink() && isFileAt(join(dir, entry.name))))) files.push(join(dir, entry.name));
      else if (entry.isDirectory() && left > 0 && !entry.name.startsWith('.') && entry.name !== 'node_modules') visit(join(dir, entry.name), left - 1);
    }
  };
  visit(root, depth);
  return files.sort();
}

function credentialValues(mainRoot) {
  const found = [];
  for (const file of envFiles(mainRoot)) {
    for (const pair of secretValues(readValues(file), readValues(`${file}.example`))) found.push({ ...pair, file: relative(mainRoot, file) });
  }
  return found;
}

export function credentialIn(text, values) {
  const hit = values.find((pair) => text.includes(pair.value));
  if (hit) return `the value of ${hit.key} from ${hit.file}`;
  return PRIVATE_KEY.test(text) ? 'a private key' : null;
}

function windowNames() {
  const listed = spawnSync('tmux', ['list-windows', '-a', '-F', '#{window_name}'], { encoding: 'utf8' });
  if (listed.status !== 0) throw new TargetError(`tmux list-windows failed: ${(listed.stderr || listed.error?.message || '').trim()}`);
  return listed.stdout.split('\n').filter(Boolean);
}

const valueIs = (argv, flag, name) => {
  const at = argv.indexOf(flag);
  const next = argv[at + 2];
  return at !== -1 && argv[at + 1] === name && (next === undefined || next.startsWith('-'));
};

export const namedIn = (argv, name) => argv.includes('--remote-control') && (valueIs(argv, '--name', name) || valueIs(argv, '--remote-control', name));

function runningSession(name) {
  const listed = spawnSync('ps', ['-axww', '-o', 'pid=,args='], { encoding: 'utf8' });
  if (listed.status !== 0) throw new TargetError(`ps failed: ${(listed.stderr || listed.error?.message || '').trim()}`);
  for (const line of listed.stdout.split('\n')) {
    const [pid, ...argv] = line.trim().split(/\s+/);
    if (namedIn(argv, name)) return Number(pid);
  }
  return null;
}

export function firstPrompt({ name, handover, source }) {
  return [
    `You continue the topic "${name}", moved here from the session ${source.session} by /flow:new-session.`,
    `Read the handover ${handover} first, whole; it names the goal, the state, the decisions, the open points, the links and paths, and the rules that bind this topic.`,
    `The source session's transcript is ${source.transcript} -- read in it only for a detail the handover lacks.`,
    'This session is no lane: it claims no ticket and holds no merge slot; when the topic becomes a ticket, start that by the usual flow.',
    'Then report to the operator in two or three lines what you took over and what you do next, and carry on with it; what waits for the operator\'s word waits.',
  ].join('\n');
}

const CLAUDE_HELD =
  'claude "$@" "$(cat "$0")" || { status=$?; printf "\\nclaude exited with %s -- press Enter to close this window.\\n" "$status"; read _; }';

export function movedFrom(mainRoot, session) {
  const folder = handoversOf(mainRoot);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readTypedOr(join(folder, name), HANDOVER_SCHEMA))
    .filter((record) => record?.source === session);
}

export const writeHandoverRecord = (mainRoot, record) => writeTyped(join(handoversOf(mainRoot), `${record.name}.json`), HANDOVER_SCHEMA, record);

export const claudeArgv = ({ name, session, promptFile }) => [
  'env',
  ...unsetFlowEnvArgv('LANE'),
  'sh',
  '-c',
  CLAUDE_HELD,
  promptFile,
  '--dangerously-skip-permissions',
  ...remoteNamed(name),
  '--session-id',
  session,
];

export const startCommand = ({ mainRoot, ...rest }) => `cd ${quote(mainRoot)} && ${claudeArgv(rest).map(quote).join(' ')}`;

function ticketIds(mainRoot) {
  const folder = join(mainRoot, TICKETS_PATH);
  return new Set(existsSync(folder) ? readdirSync(folder).map((id) => id.toLowerCase()) : []);
}

export function refusalOf({ name, mainRoot, windows, running }) {
  if (!TOPIC.test(name ?? '')) return `"${name}" is no kebab-case name: lower-case letters and digits, joined by single hyphens (release-notes)`;
  if (FLOW_WINDOW.test(name) || ticketIds(mainRoot).has(name)) return `"${name}" is shaped like a worker's, a ticket's, a walk's or the board's window: name the topic`;
  const handover = handoverPath(mainRoot, name);
  if (!existsSync(handover)) return `no handover ${handover}: write it first`;
  const window = windowOf(mainRoot, name);
  if (windows.includes(window)) return `the tmux window ${window} is open already: the topic runs there`;
  if (running) return `a Claude session named "${name}" runs already (process ${running})`;
  return null;
}

function start(mainRoot, name, source, values) {
  const handover = handoverPath(mainRoot, name);
  const credential = existsSync(handover) ? credentialIn(readFileSync(handover, 'utf8'), values) : null;
  if (credential) return { refusal: `the handover ${handover} holds ${credential}: name the key, never its value` };
  const session = randomUUID();
  const promptFile = join(handoversOf(mainRoot), `${name}.prompt`);
  const window = windowOf(mainRoot, name);
  writeFileSync(promptFile, `${firstPrompt({ name, handover, source })}\n`);
  if (!process.env.TMUX) {
    return { refusal: `outside tmux nothing starts; the prompt is in ${promptFile}. Run by hand:\n${startCommand({ mainRoot, name, session, promptFile })}` };
  }
  const opened = spawnSync(
    'tmux',
    [
      'new-window',
      '-d',
      '-P',
      '-F',
      '#{window_id}',
      '-n',
      window,
      '-c',
      mainRoot,
      '-e',
      `PATH=${process.env.PATH}`,
      ...(process.env.CLAUDE_CONFIG_DIR ? ['-e', `CLAUDE_CONFIG_DIR=${process.env.CLAUDE_CONFIG_DIR}`] : []),
      '--',
      ...claudeArgv({ name, session, promptFile }),
    ],
    { encoding: 'utf8' },
  );
  if (opened.status !== 0) return { refusal: `tmux new-window failed: ${(opened.stderr || opened.error?.message || '').trim()}` };
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
  const record = {
    name,
    window,
    windowId: opened.stdout.trim(),
    session,
    handover,
    transcript: join(projects, projectSlug(mainRoot), `${session}.jsonl`),
    source: source.session,
    started: new Date().toISOString(),
  };
  writeHandoverRecord(mainRoot, record);
  return { record };
}

function main([command, ...names]) {
  const fail = (message, code = 1) => {
    process.stderr.write(`[new-session] ${message}\n`);
    process.exit(code);
  };
  try {
    const mainRoot = mainCheckoutRoot(process.cwd());
    if (command === 'moved') {
      const { session } = sourceSession(process.cwd());
      const moved = movedFrom(mainRoot, session);
      if (!moved.length) say(`no topic was moved out of the session ${session}`);
      for (const record of moved) say(`${record.name}: window ${record.window}, session ${record.session}, since ${record.started}`);
      return;
    }
    if (command === 'source') {
      const source = sourceSession(process.cwd());
      say(`session: ${source.session}`);
      say(`transcript: ${source.transcript}`);
      say(`handovers: ${handoversOf(mainRoot)}`);
      return;
    }
    if (command !== 'start' || !names.length) fail(USAGE, 2);
    if (new Set(names).size !== names.length) fail('a name is given twice', 2);
    const source = sourceSession(process.cwd());
    const values = credentialValues(mainRoot);
    const windows = process.env.TMUX ? windowNames() : [];
    let refused = 0;
    for (const name of names) {
      const refusal = refusalOf({ name, mainRoot, windows, running: TOPIC.test(name) ? runningSession(name) : null });
      const result = refusal ? { refusal } : start(mainRoot, name, source, values);
      if (result.refusal) {
        refused += 1;
        process.stderr.write(`[new-session] ${name}: refused -- ${result.refusal}\n`);
        continue;
      }
      const { record } = result;
      say(`${name}: window ${record.window}, session ${record.session}, handover ${record.handover}`);
    }
    if (refused) process.exit(1);
  } catch (error) {
    if (error instanceof TargetError) fail(error.message);
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
