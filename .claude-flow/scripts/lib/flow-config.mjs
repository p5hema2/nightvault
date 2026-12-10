// managed by the flow -- an update replaces this file
/**
 * Reads and checks the project's `.claude-flow/config.project.yaml` (`readFlowConfig`, cached by the file's mtime;
 * `parseFlowConfig` for a text) and derives from it what the flow runs and decides by: the commands and git hooks,
 * the settings, the paths, the documents, the agents and the template the init writes (the contract: the rules'
 * setup/05-config.md). A project's documents are its own: nothing here reads whether it runs the docs check
 * (build-docs-index.mjs), which holds for the flow's files only.
 *
 * COMMANDS names each key of `commands` with its hook or verb and the comment the init's template writes above it.
 *
 * shellArgv(command, name, prelude) — the argv that runs a command of `commands` or `git_hooks`:
 *   `sh -c '<prelude block><command> "$@"' <name>`; the caller appends the arguments, and `name`, the shell's `$0`,
 *   names the command in the failure line. A command not set, blank or `exit 0` gives `sh -c 'exit 0' <name>`: no
 *   prelude, and the arguments dropped, since `exit 0 <arg>` fails in bash. A set prelude runs first in the same
 *   shell (`preludeBlock`), its stdin `/dev/null`, its stdout dropped, its stderr shown.
 *   Exit: the command's own status, or 126 (`PRELUDE_FAILED_STATUS`) when the prelude fails, a syntax error of it
 *   too: the command does not run, and stderr says
 *   `.claude-flow/config.project.yaml: shell_prelude exited <status> -- <name> did not run`. An `exit` inside the
 *   prelude ends the shell with the prelude's own status.
 * commandEnv(env, cwd) — the environment of every command: `env` with FLOW_ROOT, and FLOW_TICKET from `env` or from the
 *   marker of the worktree `cwd` lies in.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, posix, resolve } from 'node:path';

import { isBranchName } from './base-name.mjs';
import { PROJECT_CONFIG_FILE, TICKETS_PATH } from './flow-folder.mjs';
import { FILES, stateFileIn } from './names.mjs';
import { FLOW_ROOT } from './roots.mjs';

import { TargetError } from './slots.mjs';
import { TypedError, readTypedOr, schemaOf, typedText } from './typed.mjs';
import { YamlError } from './yaml.mjs';

export const FLOW_CONFIG_FILE = PROJECT_CONFIG_FILE;
export const DEFAULT_COMMAND = 'exit 0';
export const DEFAULT_BOARD_PORT = 7300;

// The file's keys, their shapes and what each means stand in its schema (.claude-flow/schemas/config.project.schema.json).
const SCHEMA = schemaOf('config.project');
const KEYS = SCHEMA.properties;
const meanings = (properties) => Object.freeze(Object.fromEntries(Object.entries(properties).map(([key, entry]) => [key, entry.description])));

// Each command of `commands` with the hook or the verb that runs it.
const CALLS = Object.freeze({
  setup: { hook: 'setup' },
  instance_up: { hook: 'up' },
  instance_down: { hook: 'down' },
  instance_reset: { hook: 'reset' },
  instance_ports: { verb: 'ports' },
  instance_fresh: { hook: 'fresh' },
  instance_rebuild: { hook: 'rebuild' },
  generate: { hook: 'generate' },
  instance_renew: { hook: 'renew' },
  instance_check: { hook: 'alive' },
  instance_sweep: { hook: 'sweep' },
  sandbox_check: { verb: 'check' },
  sandbox_up: { verb: 'up' },
  sandbox_down: { verb: 'down' },
  sandbox_name: { verb: 'name' },
  sandbox_halt: { verb: 'halt' },
  sandbox_remove: { verb: 'remove' },
});
export const COMMANDS = Object.freeze(Object.entries(meanings(KEYS.commands.properties)).map(([key, when]) => Object.freeze({ key, ...CALLS[key], when })));

export const GIT_HOOK_NAMES = Object.freeze(Object.keys(KEYS.git_hooks.properties));

export const STDIN_GIT_HOOKS = Object.freeze(['pre-push', 'pre-receive', 'post-receive', 'proc-receive', 'post-rewrite', 'reference-transaction']);

const SETTINGS = meanings(Object.fromEntries(Object.entries(KEYS).filter(([key]) => key !== 'commands' && key !== 'git_hooks')));

export const SESSION_LEVELS = Object.freeze([...KEYS.session.properties.effort.enum]);
export const SESSION_KEYS = meanings(KEYS.session.properties);
export const DEFAULT_SESSION = Object.freeze({ effort: 'high', ultracode: false });

export const PATH_KEYS = meanings(KEYS.paths.properties);
export const DOC_ROLES = meanings(KEYS.docs.properties);
export const AREA_PHASES = Object.freeze([...KEYS.paths.properties.areas.additionalProperties.properties.phase.enum]);
export const DEFAULT_PATHS = Object.freeze({
  docsOnly: Object.freeze(['docs/**/*.md', `${TICKETS_PATH}/**`]),
  ui: Object.freeze([]),
  areas: Object.freeze({ code: Object.freeze({ globs: Object.freeze(['**']), phase: 'implement' }) }),
});

export { isBranchName };

export const commandOfHook = (hook) => COMMANDS.find((entry) => entry.hook === hook) ?? null;
export const commandOfVerb = (verb) => COMMANDS.find((entry) => entry.verb === verb) ?? null;
export const commandOfKey = (key) => COMMANDS.find((entry) => entry.key === key) ?? null;

export const configFileOf = (root) => join(root, FLOW_CONFIG_FILE);
export const hasFlowConfig = (root) => existsSync(configFileOf(root));

export const isSet = (command) => typeof command === 'string' && command.trim() !== '' && command.trim() !== DEFAULT_COMMAND;

/** 126, the shell's own "found but not run": 1 and 3 are answers of a check or a rebuild, 2 a syntax error. */
export const PRELUDE_FAILED_STATUS = 126;

const singleQuoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/**
 * The prelude as one line of shell: an eval runs it in the same shell, so its exports stay, and keeps a syntax error
 * of it inside it, a failure of the line (a session's command would not parse otherwise); it reads nothing of the
 * command's stdin and writes nothing to its stdout; `onFail` follows when it fails. `sh` takes `command eval`, since
 * dash ends the shell on a syntax error of a plain eval; a session's bash or zsh takes `\builtin eval`, since zsh's
 * `command` runs no builtin.
 */
export const preludeBlock = (prelude, onFail, evaluate = 'command eval') => `{ ${evaluate} ${singleQuoted(prelude.trim())}; } </dev/null >/dev/null || ${onFail}\n`;

export function shellArgv(command, name, prelude = '') {
  if (!isSet(command)) return ['sh', '-c', DEFAULT_COMMAND, name];
  const lead = isText(prelude)
    ? preludeBlock(prelude, `{ status=$?; echo "${FLOW_CONFIG_FILE}: shell_prelude exited $status -- $0 did not run" >&2; exit ${PRELUDE_FAILED_STATUS}; }`)
    : '';
  return ['sh', '-c', `${lead}${command.trim()} "$@"`, name];
}

/** The file a lane session's CLAUDE_ENV_FILE names: Claude Code runs it after its shell snapshot, before every Bash command. */
export function sessionPreludeText(prelude, { before } = {}) {
  const lines = [`# the shell_prelude of ${FLOW_CONFIG_FILE}, run before every Bash command of this lane session (CLAUDE_ENV_FILE)`];
  if (isText(before)) lines.push(`[ -r ${quoted(before)} ] && . ${quoted(before)}`);
  lines.push(preludeBlock(prelude, `echo "${FLOW_CONFIG_FILE}: shell_prelude exited $? -- this command runs without it" >&2`, '\\builtin eval').trimEnd());
  return `${lines.join('\n')}\n`;
}

const quoted = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);

export const shellText = (command, args = []) => [isSet(command) ? command.trim() : DEFAULT_COMMAND, ...(isSet(command) ? args.map((arg) => quoted(String(arg))) : [])].join(' ');

export function commandEnv(env = process.env, cwd = process.cwd()) {
  const ticket = env.FLOW_TICKET || ticketOfFolder(cwd);
  return { ...env, FLOW_ROOT, ...(ticket ? { FLOW_TICKET: ticket } : {}) };
}

function ticketOfFolder(cwd) {
  const run = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (run.error || run.status !== 0) return '';
  return readTypedOr(stateFileIn(run.stdout.trim(), FILES.worktree), 'flow-worktree')?.ticket ?? '';
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

const needs = (path) =>
  `${path} holds \`commands\` (${COMMANDS.map((entry) => entry.key).join(', ')}), \`git_hooks\` (a git hook name to a shell command) and ${Object.keys(SETTINGS).map((key) => `\`${key}\``).join(', ')} -- each unset is \`${DEFAULT_COMMAND}\` or none (setup/05-config.md).`;

const trimmed = (map = {}) => Object.fromEntries(Object.entries(map).map(([key, value]) => [key, value.trim()]));

// What the schema cannot say: a docs path that leaves the project.
function docsOf(value, path) {
  for (const [role, file] of Object.entries(value)) {
    const norm = posix.normalize(file.trim());
    if (!norm.trim() || norm === '.' || norm === './' || posix.isAbsolute(norm) || /^[A-Za-z]:|\\/.test(norm) || norm === '..' || norm.startsWith('../')) throw new TargetError(`${path}: \`docs.${role}\` is one path relative to the project's root -- ${DOC_ROLES[role]}.`);
  }
  return trimmed(value);
}

const areasOf = (areas) => Object.fromEntries(Object.entries(areas).map(([name, area]) => [name, { globs: [...area.globs], phase: area.phase ?? 'implement' }]));

export function parseFlowConfig(text, path = FLOW_CONFIG_FILE) {
  let parsed;
  try {
    parsed = typedText(text, 'config.project', path);
  } catch (error) {
    if (error instanceof YamlError) throw new TargetError(`${error.message}. ${needs(path)}`);
    if (error instanceof TypedError) throw new TargetError(error.message);
    throw error;
  }
  const config = { path, commands: trimmed(parsed.commands), gitHooks: trimmed(parsed.git_hooks) };
  if (parsed.base_branch !== undefined && parsed.base_branch !== '') {
    const name = parsed.base_branch.trim();
    if (!isBranchName(name)) throw new TargetError(`${path}: \`base_branch\` is one branch name, e.g. main, without the remote's name -- ${SETTINGS.base_branch}.`);
    config.base_branch = name;
  }
  if (parsed.board_port !== undefined) config.board_port = parsed.board_port;
  for (const key of ['name', 'git_hooks_dir', 'compose_dir', 'shell_prelude']) if (parsed[key] !== undefined) config[key] = parsed[key].trim();
  if (parsed.session !== undefined) config.session = { ...parsed.session };
  if (parsed.docs !== undefined) config.docs = docsOf(parsed.docs, path);
  if (parsed.paths !== undefined) {
    const { docs_only: docsOnly, ui, areas } = parsed.paths;
    config.paths = { ...(docsOnly && { docs_only: [...docsOnly] }), ...(ui && { ui: [...ui] }), ...(areas && { areas: areasOf(areas) }) };
  }
  if (parsed.uat !== undefined) config.uat = parsed.uat;
  return config;
}

const cache = new Map();

export function readFlowConfig(root) {
  const path = configFileOf(root);
  let stamp;
  try {
    stamp = statSync(path).mtimeMs;
  } catch {
    return null;
  }
  const cached = cache.get(path);
  if (cached?.stamp === stamp) {
    if (cached.error) throw cached.error;
    return cached.config;
  }
  let config = null;
  let error = null;
  try {
    config = parseFlowConfig(readFileSync(path, 'utf8'), path);
  } catch (caught) {
    if (!(caught instanceof TargetError)) throw caught;
    error = caught;
  }
  cache.set(path, { stamp, config, error });
  if (error) throw error;
  return config;
}

export const folderNameOf = (root) => basename(resolve(root));

/** The project's name as the board shows it: `name` of config.project.yaml, else the folder's name; an unreadable config.project.yaml names the folder too. */
export function projectNameOf(root) {
  let set = null;
  try {
    set = readFlowConfig(root)?.name ?? null;
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
  }
  return set ?? folderNameOf(root);
}

/** The project's session level, `session` of config.project.yaml: `{ effort, ultracode }` with each field it sets, or null without the section (or an unreadable config.project.yaml). */
export function readFlowSession(root) {
  try {
    return readFlowConfig(root)?.session ?? null;
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    return null;
  }
}

export function readFlowPaths(root) {
  const set = readFlowConfig(root)?.paths ?? {};
  return {
    docsOnly: set.docs_only ?? [...DEFAULT_PATHS.docsOnly],
    ui: set.ui ?? [...DEFAULT_PATHS.ui],
    areas: set.areas ?? Object.fromEntries(Object.entries(DEFAULT_PATHS.areas).map(([name, area]) => [name, { ...area, globs: [...area.globs] }])),
  };
}

export const AGENTS_FOLDER = '.claude/agents';
export const FLOW_ROLES_FOLDER = `${AGENTS_FOLDER}/flow`;
export const FLOW_COMMANDS_FOLDER = '.claude/commands/flow';
export const FLOW_ROLE_AGENTS = Object.freeze(['reviewer', 'integrator', 'process-optimizer', 'external-reviewer', 'security']);

const AGENT_NAME = /^[a-z0-9][a-z0-9-]*$/;
const agentAt = (root, folder, name, from) =>
  AGENT_NAME.test(name) && existsSync(join(root, folder, `${name}.md`)) ? { name, agent: name, from } : { name, agent: null, from: null };

/** An area: the project's own `.claude/agents/<name>.md`, else none; none too for a name the flow's agents hold (`reserved`), whose project agent would load under the flow's agent's name. */
export const resolveAgent = (name, { projectRoot, flowRoot = FLOW_ROOT }) =>
  agentAt(flowRoot, FLOW_ROLES_FOLDER, name, 'reserved').agent ? { name, agent: null, from: 'reserved' } : agentAt(projectRoot, AGENTS_FOLDER, name, 'project');

/** A role: the flow's `.claude/agents/flow/<name>.md`, never a project agent; none only in a broken copy of the flow. */
export const resolveRole = (name, { flowRoot = FLOW_ROOT } = {}) => agentAt(flowRoot, FLOW_ROLES_FOLDER, name, 'flow');

export function readFlowAgents(root, { flowRoot = FLOW_ROOT, paths = readFlowPaths(root) } = {}) {
  return {
    areas: Object.entries(paths.areas).map(([name, area]) => ({ ...resolveAgent(name, { projectRoot: root, flowRoot }), phase: area.phase, globs: [...area.globs] })),
    roles: FLOW_ROLE_AGENTS.map((name) => resolveRole(name, { flowRoot })),
  };
}

/** `kind` is `area` (the project's agent) or `role` (the flow's). */
export function agentWords({ name, agent, from }, kind = 'area') {
  if (kind === 'role') return agent ? `${agent}, the flow's agent (${FLOW_ROLES_FOLDER}/${name}.md)` : `none: the flow's ${FLOW_ROLES_FOLDER}/${name}.md is missing`;
  if (from === 'reserved') return `none: ${name} is the name of the flow's agent ${FLOW_ROLES_FOLDER}/${name}.md, so the area and the project's agent take another name`;
  return agent ? `${agent}, the project's own agent (${AGENTS_FOLDER}/${name}.md)` : `none: the project holds no ${AGENTS_FOLDER}/${name}.md`;
}

export function readFlowDocs(root) {
  const set = readFlowConfig(root)?.docs ?? {};
  return Object.fromEntries(Object.keys(DOC_ROLES).map((role) => [role, set[role] ?? null]));
}

const PLAIN = /^[A-Za-z0-9_@%+=:,./$"'()&|;<>~ -]*$/;

export function yamlValue(value) {
  if (Array.isArray(value)) return `[${value.map((item) => (/^[\w@%+=:./ -]+$/.test(item) && item === item.trim() ? item : `'${item.replace(/'/g, "''")}'`)).join(', ')}]`;
  const text = String(value);
  const plain = text !== '' && text === text.trim() && !/^['"[\]{}&*!|>#%@`-]/.test(text) && !/\s#/.test(text) && !/:\s/.test(text) && !/:$/.test(text) && PLAIN.test(text);
  return plain ? text : `'${text.replace(/'/g, "''")}'`;
}

const FIELD_COMMENTS = { session: SESSION_KEYS, docs: DOC_ROLES };

function mapLines(map, indent, comments = {}) {
  return Object.entries(map).flatMap(([key, value]) => [
    ...(typeof comments[key] === 'string' ? [`${' '.repeat(indent)}# ${comments[key]}.`] : []),
    ...(value && typeof value === 'object' && !Array.isArray(value)
      ? [`${' '.repeat(indent)}${key}:`, ...mapLines(value, indent + 2, FIELD_COMMENTS[key] ?? {})]
      : [`${' '.repeat(indent)}${key}: ${yamlValue(value)}`]),
  ]);
}

// The first line of the file: an IDE with YAML support checks it against its schema.
export const PROJECT_SCHEMA_LINE = '# yaml-language-server: $schema=schemas/config.project.schema.json';

export function templateText({ commands = {}, gitHooks = {}, settings = {} } = {}) {
  const hooks = { 'pre-push': DEFAULT_COMMAND, ...gitHooks };
  const lines = [
    PROJECT_SCHEMA_LINE,
    "# config.project.yaml: what the flow needs of this project; each command runs with sh -c, its arguments appended, FLOW_ROOT set, FLOW_LANE and FLOW_TICKET when known, and is `exit 0` until set (setup/05-config.md).",
    'commands:',
    ...COMMANDS.flatMap((entry) => [
      `  # ${entry.when}`,
      `  ${entry.key}: ${yamlValue(commands[entry.key] ?? DEFAULT_COMMAND)}`,
    ]),
    '',
    "# git_hooks: a git hook name to a command the flow runs after its own part of that hook, the hook's arguments appended; pre-push is the gate, whose proof the flow records.",
    'git_hooks:',
    ...Object.entries(hooks).map(([name, command]) => `  ${name}: ${yamlValue(command)}`),
    ...Object.entries(SETTINGS).flatMap(([key, why]) => ['', ...(settings[key] === undefined ? [`# ${key}: ${why}.`] : [`# ${why}.`, ...mapLines({ [key]: settings[key] }, 0)])]),
  ];
  return `${lines.join('\n')}\n`;
}
