// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';

import { loggedRunners, runFlowGate } from '../gate/flow-gate.mjs';
import { missingWords, offWords, sessionHookGaps, sessionHookRegistered } from '../gate/flow-hook.mjs';
import { TICKETS_PREFILL, ticketsConfigText, ticketsVocabularyOf } from '../lib/board-vocabulary.mjs';
import { BOARD_FOLDER, HOOKS_FOLDER, MANAGED_FILE, PROJECT_RULES_FOLDER, SCRIPTS_FOLDER, TICKETS_VOCABULARY_FILE } from '../lib/flow-folder.mjs';
import { HOOKS_PATH_COMMAND, copyProblem, displayed, hookProblems, hooksDirOutsideProblem, hooksPathWanted, setHooksPath } from '../lib/flow-hooks.mjs';
import { LOCAL_CONFIG_FILE, LOCAL_CONFIG_TEMPLATE, localConfigFileOf } from '../lib/local-config.mjs';
import { FLOW_ROOT, flowCommand, sameFolder } from '../lib/roots.mjs';
import { NEW_FILES, SEEN_REF } from '../lib/names.mjs';
import { REMOTE, baseSentence, isBranchName, resolveBase } from '../lib/base-branch.mjs';
import { platformRefusal } from '../lib/platform.mjs';
import { flowName as flowNameOf, flowVersion, flowVersionText } from '../lib/flow-version.mjs';
import { BOARD_PORT_KEY, noteBoard, proposeBoardPort } from '../lib/board-port.mjs';
import { FLOW_LINES_TEXT, editWords, ignorePlan, linesWords, reasonOf, showFile } from './init-ignore.mjs';
import { copyCounts, copyPlan, copySource, copyWords } from './init-copy.mjs';
import { RULE_PATHS, RULE_ROLES, inRulesFolder, skeletonParts } from './init-skeletons.mjs';
import { UpdateError, addMissingKeys, missingKeys } from './init-update.mjs';
import { CLAUDE_FILE, SETTINGS_FILE, checkoutConflict, claudeState, hookParts, hookTarget, ignored as gitIgnores, pluginKeyOf, settingsPart } from './init-parts.mjs';
import { commandExists as defaultCommandExists, missingPrerequisites } from './init-prereq.mjs';
import { AGENTS_FOLDER, COMMANDS, FLOW_ROLES_FOLDER, DEFAULT_BOARD_PORT, DEFAULT_PATHS, DEFAULT_SESSION, SESSION_KEYS, DOC_ROLES, FLOW_CONFIG_FILE, configFileOf, folderNameOf, hasFlowConfig, isSet, parseFlowConfig, readFlowAgents, readFlowConfig, shellArgv, templateText, yamlValue } from '../lib/flow-config.mjs';
import { readYaml } from '../lib/yaml.mjs';
import {
  COORDINATION_BRANCH,
  COORDINATION_REF,
  CoordinationGoneError,
  CoordinationRefusal,
  CoordinationStateError,
  QUEUE_FILE,
  formatQueue,
  readCoordination,
  writeCoordination,
} from '../lanes/coordination.mjs';
import { readLimits } from '../lanes/limits.mjs';

export const START_MESSAGE = "coordination: the flow's init starts the branch";

const git = (root, args, input) => {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', input });
  return { ok: !run.error && run.status === 0, status: run.status, stdout: (run.stdout ?? '').trim(), stderr: (run.stderr ?? '').trim() };
};
// Paths handed to git on its stdin, each taken as written, never as a pattern.
const listedPaths = (files) => `${files.join('\0')}\0`;
const PATHS_IN = ['--literal-pathspecs'];
const FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul'];

export const INIT_BRANCH = 'flow/init';
// the commit subjects name the project's config by its file's name; every other line names it by its path
const CONFIG_NAME = posix.basename(FLOW_CONFIG_FILE);
const INIT_COMMIT_MESSAGE = `chore(flow): take the flow into the project with ${CONFIG_NAME}`;
const IGNORE_COMMIT_MESSAGE = "chore(flow): keep the flow's folders out of the project's checks";
const COPY_COMMIT_MESSAGE = "chore(flow): take the flow's files into the project";
const copyUpdateMessage = (version) => `chore(flow): update the flow's files to ${version}`;
const IGNORE_FILES_STEP = 'ignore files';
const SETTINGS_STEP = 'settings';
const BOARD_STEP = 'board port';

const defaultGh = (args, { cwd }) => {
  const run = spawnSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: !run.error && run.status === 0, missing: run.error?.code === 'ENOENT', stdout: (run.stdout ?? '').trim(), stderr: run.error ? String(run.error.message) : (run.stderr ?? '').trim() };
};

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

function remoteHeadName(root) {
  const listed = git(root, ['ls-remote', '--symref', REMOTE, 'HEAD']);
  const named = listed.ok ? /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(listed.stdout)?.[1] : null;
  return isBranchName(named) ? named : null;
}

function configuredBase(root) {
  try {
    return resolveBase(root).source === FLOW_CONFIG_FILE;
  } catch {
    return false;
  }
}

function initBase(root, { check, say, step }) {
  if (!check && !configuredBase(root) && !git(root, ['remote', 'set-head', REMOTE, '--auto']).ok) {
    const named = remoteHeadName(root);
    if (named && git(root, ['fetch', '-q', REMOTE, named]).ok) git(root, ['remote', 'set-head', REMOTE, '--auto']);
  }
  let base = resolveBase(root);
  if (check && base.source !== FLOW_CONFIG_FILE) {
    const named = remoteHeadName(root);
    if (named && !(base.source === `${REMOTE}/HEAD` && base.name === named)) {
      step('base branch', `would run git remote set-head ${REMOTE} --auto (${REMOTE}'s HEAD is ${named})`, { todo: true });
      base = { ...base, name: named, ref: `${REMOTE}/${named}`, source: `${REMOTE}/HEAD` };
    }
  }
  say(`[init] base branch: ${baseSentence(base)}`);
  return base.name;
}

function checkCoordination(root, step) {
  const listed = git(root, ['ls-remote', 'origin', COORDINATION_REF]);
  if (!listed.ok) {
    return step('coordination', `origin cannot be reached (${listed.stderr.split('\n')[0]})`, { left: 'origin cannot be reached; run the init again once it answers' });
  }
  const tip = listed.stdout.split(/\s+/)[0];
  if (tip) return step('coordination', `the ${COORDINATION_BRANCH} branch is on origin at ${tip.slice(0, 8)}`);
  if (git(root, ['rev-parse', '--verify', '-q', SEEN_REF]).ok) {
    return step('coordination', `would refuse: the ${COORDINATION_BRANCH} branch is gone from origin and this repository has seen it; nothing would be created`, {
      left: `the branch is gone from origin; run the init without --check to read how to put it back`,
    });
  }
  return step('coordination', `would create the ${COORDINATION_BRANCH} branch on origin`, { todo: true });
}

function coordinationStep(root, check, step) {
  const origin = git(root, ['remote', 'get-url', 'origin']);
  if (!origin.ok) {
    return step('coordination', `the repository has no origin remote, and the branch lives there`, {
      left: `add the remote (git remote add origin <url>), then run this init again: it makes the ${COORDINATION_BRANCH} branch once origin exists`,
    });
  }
  if (check) return checkCoordination(root, step);
  try {
    // Only the tip counts here, and the init may run from a plugin's payload, whose ticket prefix is not the project's:
    // the files of the branch are not read for their ticket IDs.
    const state = readCoordination(root, { strict: false });
    if (state.tip) return step('coordination', `the ${COORDINATION_BRANCH} branch is on origin at ${state.tip.slice(0, 8)}`);
    const written = writeCoordination(root, () => ({ files: { [QUEUE_FILE]: formatQueue([]) }, message: START_MESSAGE }), {
      strict: false,
    });
    return step('coordination', `created the ${COORDINATION_BRANCH} branch on origin at ${String(written.tip).slice(0, 8)}`);
  } catch (error) {
    if (!(error instanceof CoordinationRefusal)) {
      return step('coordination', `cannot be made: ${String(error.message ?? error).split('\n')[0]}`, { left: 'fix what the line says, then run this init again' });
    }
    if (!(error instanceof CoordinationStateError)) {
      const unreachable = /^origin cannot be reached/.test(error.message);
      return step('coordination', `refused:\n${error.message}`, {
        left: unreachable ? 'origin cannot be reached; run the init again once it answers' : 'the line above names the cause; fix it, then run this init again',
      });
    }
    const gone = error instanceof CoordinationGoneError;
    return step('coordination', `refused${gone ? ' (the branch is gone and this repository has seen it; nothing is created)' : ''}:\n${error.message}`, {
      left: 'the lines above say how to put the branch back',
    });
  }
}

// The settings object .claude/settings.json holds on `ref`, or null where it holds none, or none git can read as JSON.
function settingsAt(root, ref) {
  try {
    const text = git(root, ['rev-parse', '--verify', '-q', ref]).ok ? showFile(root, ref, SETTINGS_FILE) : null;
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

// Whether the git pull on `ref` brings `file` into the checkout: it differs there from the checkout's commit, and nothing of
// the checkout's own in it meets the pull.
function pullBrings(root, ref, file) {
  const blob = (at) => {
    const found = git(root, ['rev-parse', '--verify', '-q', `${at}:${file}`]);
    return found.ok ? found.stdout : null;
  };
  return git(root, ['rev-parse', '--verify', '-q', ref]).ok && blob(ref) !== blob('HEAD') && !checkoutConflict(root, ref, file);
}

// The session hooks in the checkout: registered; or each missing one registered by what comes to the checkout — the pull
// request from flow/init this run opens (`carried`, the scripts it registers; `would` in --check), the one that waits for
// the merge (`waitingRef`), or origin's base where the git pull brings its file —; else a left line. A left line where the
// registration is on its way would have the person write the file the git pull then meets.
function sessionStep(root, step, { home, base, carried = [], waitingRef = null, check = false }) {
  const { off, missing } = sessionHookGaps(root, { home });
  if (!off.length && !missing.length) return step('session hooks', 'registered');
  const baseRef = `refs/remotes/${REMOTE}/${base}`;
  const sources = [
    { holds: (hook) => carried.includes(hook.script), words: (them) => `the pull request from ${INIT_BRANCH} ${check ? 'would register' : 'registers'} ${them} in ${SETTINGS_FILE}` },
    { settings: waitingRef ? settingsAt(root, waitingRef) : null, words: (them) => `the pull request from ${INIT_BRANCH}, which waits for the merge, registers ${them} in ${SETTINGS_FILE}` },
    { settings: pullBrings(root, baseRef, SETTINGS_FILE) ? settingsAt(root, baseRef) : null, words: (them) => `origin's ${base} registers ${them}, which git pull on ${base} brings` },
  ];
  const from = (hook) => sources.find((source) => (source.holds ? source.holds(hook) : Boolean(source.settings) && sessionHookRegistered(source.settings, hook)));
  if (!off.length && missing.every(from)) {
    const groups = sources.map((source) => missing.filter((hook) => from(hook) === source)).map((hooks, at) => ({ hooks, source: sources[at] })).filter(({ hooks }) => hooks.length);
    const them = (hooks) => (groups.length === 1 ? (hooks.length === 1 ? 'it' : 'them') : hooks.map((hook) => hook.script).join(', '));
    const said = groups.map(({ hooks, source }) => source.words(them(hooks))).join('; ');
    return step('session hooks', `${plural(missing.length, 'hook')} not registered in the checkout yet (${missing.map((hook) => hook.script).join(', ')}): ${said}`);
  }
  return step('session hooks', [...off.map(offWords), ...missing.map(missingWords)].join('; '), { left: `register the hooks under "hooks" in ${SETTINGS_FILE}` });
}

const pendingText = (root, port = DEFAULT_BOARD_PORT) => {
  const settings = { name: folderNameOf(root), session: { ...DEFAULT_SESSION }, [BOARD_PORT_KEY]: port, docs: { ...RULE_PATHS } };
  return { text: templateText({ settings }), what: `with every command at \`exit 0\` and docs naming the project's rules in ${PROJECT_RULES_FOLDER}/`, port, settings };
};

const firstLine = (text) => String(text ?? '').split('\n')[0];
// A message of several lines, a schema's refusal with its problems, on one line.
const oneLine = (text) => String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
const SETUP_TIMEOUT_MS = 20 * 60 * 1000;
export const lastLines = (run, count = 4) => {
  const lines = `${run?.stdout ?? ''}\n${run?.stderr ?? ''}`.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(-count).join(' · ') || `exit ${run?.status ?? 'signal'}`;
};
const setUp = (worktree, command, prelude) => {
  const [program, ...args] = shellArgv(command, 'commands.setup', prelude);
  const run = spawnSync(program, args, { cwd: worktree, encoding: 'utf8', timeout: SETUP_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: !run.error && run.status === 0, status: run.error ? run.error.code : run.status, stdout: (run.stdout ?? '').trim(), stderr: (run.stderr ?? '').trim() };
};

function gateLogOf(root) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const file = join(common.ok && common.stdout ? common.stdout : join(root, '.git'), NEW_FILES.initGateLog);
  writeFileSync(file, `the flow's gate on ${INIT_BRANCH}, run by the init at ${new Date().toISOString()}\n`);
  return file;
}

function pullRequestUrl(root, gh) {
  const view = gh(['pr', 'view', INIT_BRANCH, '--json', 'url'], { cwd: root });
  if (!view.ok) return null;
  try {
    return JSON.parse(view.stdout).url ?? null;
  } catch {
    return null;
  }
}

function worktreeOfBranch(root, branch) {
  const listed = git(root, ['worktree', 'list', '--porcelain']);
  if (!listed.ok) return null;
  const blocks = listed.stdout.split('\n\n');
  const pathOf = (block) => block.split('\n').find((line) => line.startsWith('worktree '))?.slice('worktree '.length) ?? null;
  const found = blocks.find((block) => block.split('\n').includes(`branch refs/heads/${branch}`));
  return found ? { path: pathOf(found), main: found === blocks[0] } : null;
}

const HOOKS_COMMIT_MESSAGE = "chore(flow): put the flow's hook line into the project's git hooks";
const SETTINGS_COMMIT_MESSAGE = `chore(flow): register the flow's session hooks in ${SETTINGS_FILE}`;
const SKELETONS_COMMIT_MESSAGE = `docs(flow): lay the skeletons of the project's rules in ${PROJECT_RULES_FOLDER}`;
const SKELETONS_STEP = 'skeletons';
const TICKETS_NAME = posix.basename(TICKETS_VOCABULARY_FILE);
const TICKETS_COMMIT_MESSAGE = `chore(flow): take the ticket words into the project with ${TICKETS_NAME}`;
const updateMessage = (files) => `chore(flow): add the keys a newer template has to ${listed(files.map((file) => posix.basename(file)))}`;
const CLAUDE_COMMIT_MESSAGE = "chore(flow): name the flow in the project's CLAUDE.md";
const CLAUDE_STEP = CLAUDE_FILE;
const COMMIT_MESSAGES = Object.freeze({ flow: COPY_COMMIT_MESSAGE, config: INIT_COMMIT_MESSAGE, tickets: TICKETS_COMMIT_MESSAGE, ignore: IGNORE_COMMIT_MESSAGE, hooks: HOOKS_COMMIT_MESSAGE, settings: SETTINGS_COMMIT_MESSAGE, skeleton: SKELETONS_COMMIT_MESSAGE, claude: CLAUDE_COMMIT_MESSAGE });

const SUBJECT_WORDS = Object.freeze({ flow: "the flow's files", config: CONFIG_NAME, tickets: TICKETS_NAME, update: 'new config keys', ignore: 'ignore lines', hooks: 'the hook line', settings: 'the session hooks', skeleton: "the project's rules", claude: 'the CLAUDE.md section' });
const SUBJECT_MAX = 100;

function listed(words) {
  return words.length < 2 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

// The commit's subject: the one kind's own, else the kinds it carries; `copy` the copy of the flow's files, whose update
// names the version it brings; an update of the config files names the files it adds keys to.
export const commitMessageOf = (parts, { copy = null } = {}) => {
  const kinds = Object.keys(SUBJECT_WORDS).filter((kind) => parts.some((part) => part.kind === kind));
  if (kinds.length === 1 && kinds[0] === 'flow' && copy?.update) return copyUpdateMessage(copy.to);
  if (kinds.length === 1 && kinds[0] === 'update') return updateMessage(parts.filter((part) => part.kind === 'update').map((part) => part.file));
  if (kinds.length < 2) return COMMIT_MESSAGES[kinds[0]] ?? INIT_COMMIT_MESSAGE;
  const words = kinds.map((kind) => SUBJECT_WORDS[kind]);
  const head = 'chore(flow): add ';
  let shown = words;
  let subject = `${head}${listed(shown)}`;
  while (subject.length > SUBJECT_MAX && shown.length > 1) {
    shown = shown.slice(0, -1);
    subject = `${head}${shown.join(', ')} and more`;
  }
  return subject;
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const skippedList = (skeletons) => skeletons.skipped.map(({ file, why }) => `${file} (${why})`).join(', ');
const blockedNote = (skeletons) => (skeletons.skipped.length ? `; not laid: ${skippedList(skeletons)}` : '');
const skeletonFiles = (skeletons) => skeletons.parts.map((part) => part.file).join(', ');
const skeletonWords = (skeletons) => `${plural(skeletons.parts.length, 'skeleton')} of the project's rules (${skeletonFiles(skeletons)}) as plain Markdown`;
export const RULES_LAID_LINE = `in ${PROJECT_RULES_FOLDER} the rules were laid; check them and adapt them to your project's rules.`;

const TICKETS_WORDS = `${TICKETS_VOCABULARY_FILE} with the prefix ${TICKETS_PREFILL.prefix} and the flow's ${TICKETS_PREFILL.scopes.length} suggested scopes`;
const settingsWhat = ({ hooks, off }) => [hooks.length ? `the flow's ${plural(hooks.length, 'session hook')} registered` : null, off ? `${off} set false` : null].filter(Boolean).join(' and ');

const CLAUDE_WORDS = Object.freeze({ created: `${CLAUDE_FILE} with the flow's section`, appended: `the flow's section at the end of ${CLAUDE_FILE}`, replaced: `the flow's current section in ${CLAUDE_FILE}` });

function claudeBody(claude) {
  const { how } = claude;
  const where = { created: `${CLAUDE_FILE} holds the flow's section alone`, appended: `${CLAUDE_FILE} gets the flow's section at its end`, replaced: `${CLAUDE_FILE} gets the flow's current section in place of its older one, between the same markers` }[how];
  const rest = how === 'created' ? 'the section carries nothing of the project and no copy of the rules' : 'every line outside the markers stays as it is';
  return `${where}, between the marker lines \`<!-- flow:start … -->\` and \`<!-- flow:end -->\`: a session reads ${CLAUDE_FILE} first, so it learns there the flow's principles, that the project works with the flow and where the flow's rules and the project's own rules stand; ${rest}.`;
}

function partWords({ copy, pending, tickets, updates, edits, hooks, settings, hooksRel, skeletons, claude }) {
  const words = [];
  if (copy?.parts.length) words.push(copyWords(copy));
  if (pending) words.push(`${FLOW_CONFIG_FILE} ${pending.what}`);
  if (tickets) words.push(TICKETS_WORDS);
  for (const update of updates) words.push(`${update.file} with ${addedWords(update)}`);
  const ignores = editWords(edits);
  if (ignores) words.push(ignores);
  if (hooks.length) words.push(`the flow-hook line in ${plural(hooks.length, 'hook file')} in ${hooksRel}`);
  if (settings) words.push(`${SETTINGS_FILE} with ${settingsWhat(settings)}`);
  if (skeletons?.parts.length) words.push(skeletonWords(skeletons));
  if (claude) words.push(CLAUDE_WORDS[claude.how]);
  return words;
}

const subjectOf = (words) => (words.length <= 2 ? words.join(', and ') : `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}`);

function copyBody(copy, base) {
  const { added, replaced, removed } = copyCounts(copy.parts);
  const kept = copy.kept.length ? ` The base's list names ${plural(copy.kept.length, 'path')} the project owns (${copy.kept.join(', ')}), which no update removes.` : '';
  const what = copy.update
    ? `An update of the flow from ${copy.from} to ${copy.to}: ${added + replaced} of the files ${MANAGED_FILE} lists replace or join the ones origin's ${base} holds (${added} new, ${replaced} changed), and ${removed} the base's list holds and the new one lacks go with git rm.`
    : `The flow's files of ${copy.to}: every file ${MANAGED_FILE} lists, at its path and with its mode, and the record itself (${plural(added + replaced, 'file')}).`;
  const alike = copy.same ? ` The ${plural(copy.same, 'file')} origin's ${base} holds with the same bytes and mode stay as they are.` : '';
  return `${what}${alike} The copy writes and removes no file the project owns: ${PROJECT_FILES_WORDS}.${kept} Each of the flow's files whose kind takes a comment carries the managed line, which says an update replaces it.`;
}

const PROJECT_FILES_WORDS = `${FLOW_CONFIG_FILE}, ${posix.dirname(FLOW_CONFIG_FILE)}/config.tickets.yaml, the project's rules in ${posix.dirname(FLOW_CONFIG_FILE)}/rules/project/, the tickets, the hook files in ${HOOKS_FOLDER}/ and the project's own agents and commands`;

// What follows the merge of the pull request, said alike in its body and in the init's left lines: git pull brings the
// files, the init run again sets core.hooksPath where a session start would, and --check then names what is left.
export const afterMerge = (base) => `run git pull on ${base} in the checkout, run the init again, then run it with --check`;

function pullRequestBody({ copy, pending, tickets, updates, edits, hooks, settings, hooksRel, hooksNamed, skeletons, claude }, base) {
  const parts = [];
  if (copy?.parts.length) parts.push(copyBody(copy, base));
  if (pending) parts.push(`${FLOW_CONFIG_FILE} ${pending.what}: the project's commands and git hooks, one comment per key saying when it runs; the project owns it, and no update of the flow overwrites it.`);
  if (tickets) parts.push(`${TICKETS_WORDS}, the project's ticket words, which it may change; the project owns it, and no update of the flow overwrites it.`);
  for (const update of updates) parts.push(updateBody(update));
  for (const edit of edits) parts.push(`${edit.file} gets ${linesWords(edit.lines)}${edit.flat ? ', in a config object holding only ignores' : ', one line each'}: ${reasonOf(edit)}.`);
  if (hooks.length) {
    const flowFolder = hooksRel === HOOKS_FOLDER && !hooksNamed ? ` A clone runs them once core.hooksPath names ${HOOKS_FOLDER}, which a session start sets where it is unset (${HOOKS_PATH_COMMAND}).` : '';
    parts.push(`${hooks.map((part) => part.file).join(', ')} get the flow-hook line first: the hook files in ${hooksRel} are tracked, so the line that runs the flow's part of each git hook comes in with this pull request and the init writes nothing into the checkout.${flowFolder}`);
  }
  if (settings) parts.push(settingsBody(settings));
  if (skeletons?.parts.length) {
    parts.push(`${skeletonFiles(skeletons)}: a skeleton of each of the project's rules that ${FLOW_CONFIG_FILE} \`docs\` names in ${PROJECT_RULES_FOLDER}/ and origin's ${base} lacks, as plain Markdown: its headings, each with a line on what the project writes there. Check them and adapt them to the project's rules; the init never overwrites one and writes nothing into the checkout.`);
  }
  if (claude) parts.push(claudeBody(claude));
  return `${parts.join('\n\n')}\n\nMerge this pull request, ${afterMerge(base)}.`;
}

function pullRequestOpen(root, gh) {
  const view = gh(['pr', 'view', INIT_BRANCH, '--json', 'state'], { cwd: root });
  if (!view.ok) return false;
  try {
    return JSON.parse(view.stdout).state === 'OPEN';
  } catch {
    return false;
  }
}

function initBranchMerged(root, base) {
  const ref = `refs/remotes/origin/${INIT_BRANCH}`;
  if (!git(root, ['fetch', '-q', 'origin', `+refs/heads/${INIT_BRANCH}:${ref}`]).ok) return false;
  const mergeBase = git(root, ['merge-base', `refs/remotes/origin/${base}`, ref]);
  if (!mergeBase.ok || !mergeBase.stdout) return false;
  const changed = git(root, ['diff', '--no-renames', '--name-only', mergeBase.stdout, ref]);
  if (!changed.ok) return false;
  const blob = (tree, file) => {
    const found = git(root, ['rev-parse', '--verify', '-q', `${tree}:${file}`]);
    return found.ok ? found.stdout : null;
  };
  const baseRef = `refs/remotes/origin/${base}`;
  const reached = (file) => {
    const held = blob(ref, file);
    if (held === blob(baseRef, file)) return true;
    if (!held) return false;
    const found = git(root, ['log', '-1', '--format=%H', '--no-renames', `--find-object=${held}`, baseRef, '--', file]);
    return found.ok && Boolean(found.stdout);
  };
  return changed.stdout.split('\n').filter(Boolean).every(reached);
}

// The first part of `file` (from the worktree's root) that stands there as a symbolic link: a folder of its path, and
// with `leaf` the file itself; null where none does.
function linkOnPath(worktree, file, { leaf = false } = {}) {
  const parts = file.split('/');
  for (let at = 1; at <= parts.length - (leaf ? 0 : 1); at += 1) {
    const rel = parts.slice(0, at).join('/');
    try {
      if (lstatSync(join(worktree, rel)).isSymbolicLink()) return rel;
    } catch {
      return null;
    }
  }
  return null;
}

// The files of `files` git ignores in `dir`, by any ignore line: the project's .gitignore files, .git/info/exclude or the
// person's core.excludesFile.
const ignoredOf = (dir, files) => (files.length ? git(dir, ['check-ignore', '--no-index', '-z', '--stdin'], listedPaths(files)).stdout.split('\0').filter(Boolean) : []);
const ignoredWords = (files) =>
  `git ignores ${plural(files.length, 'file')} of the flow's copy here (${files.slice(0, 2).join(', ')}${files.length > 2 ? ', …' : ''}), so the pull request cannot carry ${files.length === 1 ? 'it' : 'them'}: an ignore line of the project's (a .gitignore, .git/info/exclude or core.excludesFile) covers ${files.length === 1 ? 'its' : 'their'} folder or name, such as an older flow's /${posix.dirname(FLOW_CONFIG_FILE)}/ or a whole .claude/, which the flow's own ${posix.dirname(FLOW_CONFIG_FILE)}/.gitignore cannot let back in`;
const ignoredLeft = (files) => `take that line out, or narrow it to the project's own paths (git check-ignore -v ${files[0]} names it), then run this init again`;

function initPullRequest(root, pending, plan, step, { gh, say, state, base, env }) {
  let name = pending || state.update ? FLOW_CONFIG_FILE : plan.edits.length ? IGNORE_FILES_STEP : INIT_BRANCH;
  const origin = git(root, ['remote', 'get-url', 'origin']);
  if (!origin.ok) {
    return step(name, 'not written: the repository has no origin remote, and the flow reaches the project by a pull request on origin', {
      left: `add the remote (git remote add origin <url>), then run this init again`,
    });
  }
  const listed = git(root, ['ls-remote', 'origin', `refs/heads/${INIT_BRANCH}`]);
  if (!listed.ok) {
    return step(name, `not written: origin cannot be reached (${firstLine(listed.stderr)})`, { left: 'origin cannot be reached; run the init again once it answers' });
  }
  const fetched = git(root, ['fetch', '-q', 'origin', base]);
  const baseRef = `refs/remotes/origin/${base}`;
  const hasBase = fetched.ok && git(root, ['rev-parse', '--verify', '-q', baseRef]).ok;
  const read = (file) => showFile(root, baseRef, file);
  // a flow/init on origin that is not merged yet waits for the operator's merge, whether or not this run has anything to
  // carry: what it registers and the config it carries count for the session hooks' line and the project lines
  const landed = Boolean(listed.stdout) && hasBase && initBranchMerged(root, base);
  if (listed.stdout && !landed && git(root, ['fetch', '-q', 'origin', `+refs/heads/${INIT_BRANCH}:refs/remotes/origin/${INIT_BRANCH}`]).ok) {
    state.waitingRef = `refs/remotes/origin/${INIT_BRANCH}`;
  }
  // A base that holds the project's config while the checkout lacks it: the checkout is behind, and the config is the
  // base's, never written; the hook files follow it.
  if (hasBase && pending) {
    const held = read(FLOW_CONFIG_FILE);
    if (held !== null) {
      state.origin = { base, text: held };
      pending = null;
      name = INIT_BRANCH;
      if (state.hooks) state.hooks.target = hookTarget(root, parseFlowConfig(held));
    }
  }
  if (hasBase) state.plan = ignorePlan(root, { baseRef });
  const edits = (state.plan ?? plan).edits;
  let copy = null;
  if (hasBase && state.copy?.files) {
    copy = copyPlan(root, baseRef, state.copy, read);
    if (copy.problem) return step(INIT_BRANCH, `not written: ${copy.problem}`, { left: 'fix what the line says, then run this init again' });
    state.copyPlan = copy;
  }
  let hooks = [];
  if (hasBase && state.hooks?.target?.place === 'tree') {
    const made = hookParts(state.hooks.target, read);
    hooks = made.parts;
    state.hooks.parts = hooks;
  }
  const where = `origin's ${base}`;
  const project = hasBase ? projectFiles(root, read, { pending, state, where, step, env, ref: baseRef }) : { updates: [], tickets: null, settings: null, skeletons: null };
  const { updates, tickets, settings, skeletons } = project;
  const parts = [];
  if (copy) parts.push(...copy.parts);
  if (pending) parts.push({ kind: 'config', file: FLOW_CONFIG_FILE, text: pending.text });
  if (tickets) parts.push(tickets);
  for (const update of updates) parts.push({ kind: 'update', file: update.file, text: update.text });
  for (const edit of edits) parts.push({ kind: 'ignore', file: edit.file, text: edit.text });
  parts.push(...hooks);
  if (settings) parts.push(settings.part);
  if (skeletons) {
    parts.push(...skeletons.parts);
    state.skeletonResult = skeletons;
  }
  if (hasBase) state.claude = claudeState(root, baseRef, where);
  const claude = state.claude?.part ?? null;
  if (claude) parts.push(claude);
  if (hasBase && !parts.length) return false;
  if (hasBase) name = stepNameOf(parts, { pending, updates });
  let removed = '';
  if (landed && !pullRequestOpen(root, gh)) {
    const deleted = git(root, ['push', '-q', 'origin', '--delete', INIT_BRANCH]);
    if (!deleted.ok) {
      return step(name, `not written: ${INIT_BRANCH} on origin is merged already, and removing it failed (${firstLine(deleted.stderr)})`, {
        left: `delete the merged branch (git push origin --delete ${INIT_BRANCH}), then run this init again`,
      });
    }
    removed = `removed the merged branch ${INIT_BRANCH} from origin; `;
  } else if (listed.stdout) {
    const url = pullRequestUrl(root, gh);
    return step(name, `not written: ${INIT_BRANCH} is on origin already${url ? `; its pull request is ${url}` : ''}; the pull request from ${INIT_BRANCH} to ${base} waits for your merge`, {
      left: `merge the pull request from ${INIT_BRANCH}${url ? ` (${url}; or gh pr merge ${/\/pull\/(\d+)/.exec(url)?.[1] ?? '<number>'} --squash --delete-branch)` : ' (gh pr merge <number> --squash --delete-branch)'}, ${afterMerge(base)}`,
    });
  }
  if (git(root, ['rev-parse', '--verify', '-q', `refs/heads/${INIT_BRANCH}`]).ok) {
    const holder = worktreeOfBranch(root, INIT_BRANCH);
    const remove = !holder ? '' : holder.main ? `switch the checkout in ${holder.path} to another branch (git switch ${base}), then ` : `git worktree remove ${holder.path}, then `;
    return step(name, `not written: a local branch ${INIT_BRANCH} exists${holder ? ` (checked out in ${holder.path})` : ''} and origin has none; it is left as it is`, {
      left: `look at the local branch ${INIT_BRANCH} (push it, or ${remove}delete it with git branch -D ${INIT_BRANCH} once you know it holds nothing), then run this init again`,
    });
  }
  if (!hasBase) {
    return step(name, `not written: origin has no branch ${base} to start ${INIT_BRANCH} from${fetched.ok ? '' : ` (${firstLine(fetched.stderr)})`}`, {
      left: `push ${base} to origin first (git push -u origin ${base}), then run this init again`,
    });
  }
  const worktree = mkdtempSync(join(tmpdir(), 'flow-init-'));
  const added = git(root, ['worktree', 'add', '-q', '--no-track', '-b', INIT_BRANCH, worktree, `origin/${base}`]);
  if (!added.ok) {
    git(root, ['worktree', 'prune']);
    git(root, ['branch', '-q', '-D', INIT_BRANCH]);
    rmSync(worktree, { recursive: true, force: true });
    return step(name, `not written: a worktree for ${INIT_BRANCH} cannot be made (${firstLine(added.stderr)})`, { left: 'fix what the line says, then run this init again' });
  }
  const cleanup = () => {
    const stayed = [];
    if (!git(root, ['worktree', 'remove', '--force', worktree]).ok) stayed.push(`the worktree ${worktree} (git worktree remove --force ${worktree})`);
    if (!git(root, ['branch', '-q', '-D', INIT_BRANCH]).ok) stayed.push(`the local branch ${INIT_BRANCH} (git branch -D ${INIT_BRANCH})`);
    rmSync(worktree, { recursive: true, force: true });
    return stayed;
  };
  const tidy = `then remove the worktree and the local branch (git worktree remove ${worktree}, git branch -D ${INIT_BRANCH}) once the pull request is open`;
  const kept = (why, fix) => step(name, `${why}; the work is in ${worktree} on the branch ${INIT_BRANCH}, which is kept`, { left: `${fix}, ${tidy}` });
  let committed = false;
  let pushedUp = false;
  let cleaned = false;
  try {
    // No part is written through a symbolic link: a link in the way of a part's folder would take the write out of the
    // worktree (into the project's checkout or anywhere else), so the pull request is not made.
    const linked = parts.map((part) => linkOnPath(worktree, part.file, { leaf: part.kind !== 'flow' })).find(Boolean);
    if (linked) {
      const stayed = cleanup();
      return step(name, `not written: origin's ${base} holds ${linked} as a symbolic link, and the init writes no file through one; the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, {
        left: `make ${linked} a folder or file of its own on ${base}, then run this init again`,
      });
    }
    // The files the base's list holds and the new one lacks go first, so a path that turns from a file into a folder (or
    // back) is free when the copy writes it.
    const removals = parts.filter((part) => part.remove).map((part) => part.file);
    const dropped = removals.length ? git(worktree, [...PATHS_IN, 'rm', '-q', ...FROM_STDIN], listedPaths(removals)) : { ok: true };
    if (!dropped.ok) throw new Error(`git rm of the files the newer list lacks failed (${firstLine(dropped.stderr)})`);
    const files = [];
    for (const part of parts) {
      if (part.remove) continue;
      const target = join(worktree, part.file);
      mkdirSync(dirname(target), { recursive: true });
      // a copied file takes the place of what stands there, a link among it
      if (part.kind === 'flow') rmSync(target, { force: true });
      // a file the project owns that origin's base lacks is created, never written over
      writeFileSync(target, part.data ?? part.text, NEW_KINDS.includes(part.kind) ? { flag: 'wx' } : undefined);
      if (part.executable || part.mode === '100755') chmodSync(target, 0o755);
      else if (part.kind === 'flow') chmodSync(target, 0o644);
      files.push(part.file);
    }
    const ignoredFiles = ignoredOf(worktree, parts.filter((part) => part.kind === 'flow' && !part.remove).map((part) => part.file));
    if (ignoredFiles.length) {
      const stayed = cleanup();
      return step(name, `not written: ${ignoredWords(ignoredFiles)}; the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, { left: ignoredLeft(ignoredFiles) });
    }
    const message = commitMessageOf(parts, { copy });
    const config = parseFlowConfig(pending?.text ?? readOr(join(worktree, FLOW_CONFIG_FILE)));
    const setupCommand = config.commands.setup;
    if (isSet(setupCommand) && Object.values(config.gitHooks).some(isSet) && hookProblems(worktree).length === 0) {
      const ready = setUp(worktree, setupCommand, config.shell_prelude);
      if (!ready.ok) {
        const stayed = cleanup();
        return step(name, `not written: the project's setup (\`${setupCommand}\`) failed in the temporary worktree, before the commit its git hooks run (${lastLines(ready)}); the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, {
          left: `${stayed.length ? `remove what stayed (${stayed.join(' and ')}), ` : ''}fix the setup command of ${FLOW_CONFIG_FILE} or what it says, then run this init again`,
        });
      }
    }
    let staged = files.length ? git(worktree, [...PATHS_IN, 'add', ...FROM_STDIN], listedPaths(files)) : { ok: true };
    const executables = parts.filter((part) => !part.remove && (part.executable || part.mode === '100755')).map((part) => part.file);
    const plain = parts.filter((part) => part.kind === 'flow' && !part.remove && part.mode === '100644').map((part) => part.file);
    if (staged.ok && executables.length) staged = git(worktree, ['update-index', '--chmod=+x', '--', ...executables]);
    if (staged.ok && plain.length) staged = git(worktree, ['update-index', '--chmod=-x', '--', ...plain]);
    // Nothing staged: the base holds what the parts write, once git's filters (git-lfs, a clean filter) have read them.
    if (staged.ok && git(worktree, ['diff', '--cached', '--quiet']).ok) {
      state.nothingToCarry = true;
      const stayed = cleanup();
      return step(name, `nothing to carry: origin's ${base} holds what the pull request would write, as git stores it; the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, stayed.length ? { left: `remove what stayed (${stayed.join(' and ')})` } : {});
    }
    const made = staged.ok ? git(worktree, ['commit', '-q', '-m', message]) : staged;
    if (!made.ok) {
      const stayed = cleanup();
      return step(name, `not written: the commit failed (${lastLines(made)}); the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, {
        left: stayed.length ? `remove what stayed (${stayed.join(' and ')}), fix what the commit said, then run this init again` : 'fix what the commit said, then run this init again',
      });
    }
    committed = true;
    state.committed = true;
    if (hookProblems(worktree).length === 0) {
      const log = gateLogOf(root);
      say(`[init] ${name}: the flow's gate runs on the commit in ${worktree}; its output goes to ${log}`);
      // the gate of the copy the commit holds: its scripts and FLOW_ROOT are the worktree's, not those the init runs from
      const status = runFlowGate({ cwd: worktree, root: worktree, flowRoot: worktree, say, ...loggedRunners(log, { scripts: join(worktree, SCRIPTS_FOLDER) }) });
      if (status !== 0) {
        const prepared = isSet(config.gitHooks['pre-push']) ? `; the worktree ran the project's setup${isSet(setupCommand) ? ` (\`${setupCommand}\`)` : ' (none is set)'} and nothing else: a gate that needs more (an instance, a build) runs once that worktree has it` : '';
        return kept(`the flow's gate is red on the commit (exit ${status}; its output is in ${log}), so ${INIT_BRANCH} is not pushed${prepared}`, `fix what the gate says in ${worktree}, run the flow's gate there (${flowCommand('lanes/hook.mjs')} gate), then push ${INIT_BRANCH} and open the pull request to ${base}`);
      }
    }
    const pushed = git(worktree, ['push', '-q', '-u', 'origin', INIT_BRANCH]);
    if (!pushed.ok) {
      return kept(`the push of ${INIT_BRANCH} failed (${firstLine(pushed.stderr)})`, `push ${INIT_BRANCH} from ${worktree}, then open the pull request to ${base}`);
    }
    state.pushed = true;
    pushedUp = true;
    state.carried = { hooks: hooks.length, settings: settings?.hooks ?? [] };
    const stayed = cleanup();
    cleaned = true;
    const left = stayed.length ? `; what stayed here: ${stayed.join(' and ')}` : '';
    const described = { copy, pending, tickets, updates, edits, hooks, settings, hooksRel: state.hooks?.target?.rel, hooksNamed: Boolean(state.hooks?.target?.named), skeletons, claude };
    const body = pullRequestBody(described, base);
    const subject = subjectOf(partWords(described));
    const created = gh(['pr', 'create', '--base', base, '--head', INIT_BRANCH, '--title', message, '--body', body], { cwd: root });
    if (!created.ok) {
      return step(name, `${removed}pushed ${INIT_BRANCH} to origin with ${subject}; no pull request was opened (${firstLine(created.stderr) || 'gh failed'})${left}`, {
        left: `open the pull request from ${INIT_BRANCH} to ${base} on origin's page and merge it, ${afterMerge(base)}${left}`,
      });
    }
    const url = ((created.stdout ?? '').split('\n').find((line) => /^https?:\/\//.test(line.trim())) ?? '').trim();
    const number = /\/pull\/(\d+)/.exec(url)?.[1];
    return step(name, `${removed}wrote ${subject} on the branch ${INIT_BRANCH}, committed and pushed it, and opened a pull request to ${base}${url ? `: ${url}` : ''}${left}`, {
      left: `merge the pull request (gh pr merge ${number ?? '<number>'} --squash --delete-branch, or on origin's page), ${afterMerge(base)}${left}`,
    });
  } catch (error) {
    if (pushedUp) {
      const where = cleaned ? 'the temporary worktree is removed' : `the temporary worktree ${worktree} may remain (git worktree remove --force ${worktree}, then git branch -D ${INIT_BRANCH})`;
      return step(name, `pushed ${INIT_BRANCH} to origin, then failed (${oneLine(error.message ?? error)}); ${where}`, {
        left: `check on origin's page whether the pull request from ${INIT_BRANCH} to ${base} is open and open it if not, merge it, ${afterMerge(base)}${cleaned ? '' : `; ${where}`}`,
      });
    }
    if (committed) {
      return kept(`failed after the commit (${oneLine(error.message ?? error)})`, `look at ${worktree}, push ${INIT_BRANCH} from there and open the pull request to ${base}`);
    }
    const stayed = cleanup();
    return step(name, `not written: failed before the commit (${oneLine(error.message ?? error)}); the temporary worktree and the branch are removed${stayed.length ? `, except ${stayed.join(' and ')}` : ''}`, {
      left: `fix what the line says, then run this init again${stayed.length ? `; remove what stayed (${stayed.join(' and ')})` : ''}`,
    });
  }
}

// The skeletons of the project's rules the pull request lays: one for each rule role `docs` names in the project's rules
// folder whose file `read` lacks; a path that names a folder, or a file the checkout holds alone, is named and not laid.
function skeletonsOf(docs, read, root) {
  const here = (file) => existsSync(join(root, file));
  const skipped = [];
  for (const file of new Set(RULE_ROLES.map((role) => docs?.[role]).filter(inRulesFolder))) {
    if (file.endsWith('/')) skipped.push({ file, why: 'a folder' });
    else if (read(file) === null && here(file)) skipped.push({ file, why: statSync(join(root, file)).isDirectory() ? 'a folder in the checkout only' : 'in the checkout only' });
  }
  return { parts: skeletonParts({ docs, read: (file) => read(file) ?? (here(file) ? '' : null) }), skipped };
}

const NEW_KINDS = Object.freeze(['config', 'tickets', 'skeleton']);

const ticketsCheck = (text) => ticketsVocabularyOf(text);

/**
 * The project's own files the pull request carries, each read by `read` — origin's base, or the checkout in a --check
 * that has no ref of it —: config.tickets.yaml from the prefill where the base lacks it; with --update-config the keys
 * of its template each config file the base holds lacks; the flow's session hooks and the plugin's key in
 * .claude/settings.json; and a skeleton of each rule the config.project.yaml the pull request leaves names in the
 * project's rules folder. `ref`, origin's base, is where a file of the checkout's own is compared, so no part meets it in
 * the git pull after the merge; null in a --check without it.
 */
function projectFiles(root, read, { pending, state, where, step, env, ref }) {
  const updates = [];
  // a file the update rewrites is carried only when the git pull after the merge meets nothing of the checkout's own in it
  const meets = (file) => {
    const conflict = ref ? checkoutConflict(root, ref, file) : null;
    if (conflict) step(file, `not updated: the checkout ${conflict.what}, which the git pull after the merge would meet`, { left: `${conflict.left}, then run the init with --update-config again` });
    return Boolean(conflict);
  };
  let configText = pending?.text ?? read(FLOW_CONFIG_FILE);
  if (state.update && pending) step(FLOW_CONFIG_FILE, `--update-config adds keys to an existing ${FLOW_CONFIG_FILE} only, and ${ref ? where : 'the checkout'} holds none: the pull request brings the whole file`);
  if (state.update && !pending) {
    if (configText === null) {
      step(FLOW_CONFIG_FILE, `not updated: ${where} holds no ${FLOW_CONFIG_FILE}`, { left: `get ${FLOW_CONFIG_FILE} onto the base branch on origin, then run the init with --update-config again` });
    } else if (!meets(FLOW_CONFIG_FILE)) {
      const template = pendingText(root, proposeBoardPort(root, { env }));
      const readable = (text) => parseFlowConfig(text);
      const update = updateOf(FLOW_CONFIG_FILE, configText, template.text, where, step, { before: readable, after: readable });
      if (update) {
        updates.push(update);
        configText = update.text;
        state.updatedConfig = update.text;
        if (update.added.includes(BOARD_PORT_KEY)) state.updatePort = template.port;
      }
    }
  }
  let tickets = null;
  const ticketsText = read(TICKETS_VOCABULARY_FILE);
  if (ticketsText === null) {
    const conflict = ref ? checkoutConflict(root, ref, TICKETS_VOCABULARY_FILE) : null;
    if (conflict) step(TICKETS_VOCABULARY_FILE, `not carried: the checkout ${conflict.what}, which the git pull after the merge would meet`, { left: `${conflict.left}, then run this init again` });
    else tickets = { kind: 'tickets', file: TICKETS_VOCABULARY_FILE, text: ticketsConfigText() };
  } else if (state.update && !meets(TICKETS_VOCABULARY_FILE)) {
    const update = updateOf(TICKETS_VOCABULARY_FILE, ticketsText, ticketsConfigText(), where, step, { before: (text) => readYaml(text, TICKETS_VOCABULARY_FILE), after: ticketsCheck });
    if (update) updates.push(update);
  }
  let settings = null;
  if (state.settings && !state.settings.ignored) {
    const made = settingsPart(read(SETTINGS_FILE), { pluginKey: state.settings.pluginKey });
    const conflict = made && !made.problem && ref ? checkoutConflict(root, ref, SETTINGS_FILE) : null;
    if (made?.problem) step(SETTINGS_STEP, `not carried: ${made.problem}`, { left: `fix ${SETTINGS_FILE} on the base branch on origin, then run this init again` });
    else if (conflict) step(SETTINGS_STEP, `not carried: the checkout ${conflict.what}, which the git pull after the merge would meet`, { left: `${conflict.left}, then run this init again` });
    else settings = made;
  }
  let config = null;
  try {
    config = configText === null ? null : parseFlowConfig(configText);
  } catch {
    config = null;
  }
  const skeletons = skeletonsOf(config?.docs ?? {}, read, root);
  return { updates, tickets, settings, skeletons };
}

// The step a pull request's line stands under: flow/init where it brings the flow's files; config.project.yaml where it
// writes or updates that file; the ignore files where they are all it carries.
function stepNameOf(parts, { pending, updates }) {
  if (parts.some((part) => part.kind === 'flow')) return INIT_BRANCH;
  if (pending || updates.some((update) => update.file === FLOW_CONFIG_FILE)) return FLOW_CONFIG_FILE;
  return parts.every((part) => part.kind === 'ignore') ? IGNORE_FILES_STEP : INIT_BRANCH;
}

const readOr = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

const OUTSIDE_LEFT = 'the file lies outside the project, so the init never writes it: add the lines yourself';

function reportIgnore(plan, step, { base, covered }) {
  for (const entry of plan.named) {
    step(IGNORE_FILES_STEP, `${entry.file} lacks ${FLOW_LINES_TEXT}; ${entry.why}`, { left: OUTSIDE_LEFT });
  }
  for (const note of plan.notes) step(IGNORE_FILES_STEP, note.text, { left: note.left });
  for (const entry of plan.behind) {
    step(IGNORE_FILES_STEP, `the checkout's ${entry.file} lacks lines of the flow's folders (${FLOW_LINES_TEXT}), origin's ${base} has them`, { left: `run git pull on ${base} here` });
  }
  for (const entry of plan.ahead) {
    step(IGNORE_FILES_STEP, `${entry.file} holds the lines of the flow's folders here but not on origin's ${base}`, { left: `get ${entry.file} onto ${base} (commit it, or merge the pull request that carries it)` });
  }
  if (covered) return;
  const todo = covered === null;
  for (const edit of plan.edits) {
    step(IGNORE_FILES_STEP, `${edit.file} lacks ${linesWords(edit.lines)} (${edit.why})${todo ? `; would add ${edit.lines.length === 1 ? 'it' : 'them'} to ${edit.file} in the pull request from ${INIT_BRANCH}` : ''}`, { todo });
  }
}

const COPY_STEP = 'flow files';
const OWN_COPY_WORDS = `the init runs from the project's own copy of the flow, so it brings no file of the flow's: an update runs a newer plugin's init by its path from the project's root (node <plugin>/payload/${SCRIPTS_FOLDER}/plugin/init.mjs)`;

/** The --check line of the copy: what the pull request from flow/init would carry of the flow's files. */
function checkCopy(root, base, state, step) {
  if (state.copy?.own) return step(COPY_STEP, OWN_COPY_WORDS);
  if (!state.copy?.files) return;
  const ref = `refs/remotes/${REMOTE}/${base}`;
  if (!git(root, ['rev-parse', '--verify', '-q', ref]).ok) {
    return step(COPY_STEP, `would carry the flow's files (${plural(state.copy.files.length + 1, 'file')}) in the pull request from ${INIT_BRANCH} once origin has ${base}`, { todo: true });
  }
  const plan = copyPlan(root, ref, state.copy, (file) => showFile(root, ref, file));
  if (plan.problem) return step(COPY_STEP, `would carry nothing: ${plan.problem}`, { left: 'fix what the line says, then run this init again' });
  if (!plan.parts.length) return step(COPY_STEP, `origin's ${base} holds the flow's files of ${plan.to} already`);
  // read by the checkout's ignore files, where the run reads origin's base with the copy's own .gitignore, which lets
  // the folders of the flow's own files back in: so the files in those folders are left to the run
  const folder = `${posix.dirname(FLOW_CONFIG_FILE)}/`;
  const probed = plan.parts.filter((part) => !part.remove && (!part.file.startsWith(folder) || !part.file.slice(folder.length).includes('/')));
  const ignored = ignoredOf(root, probed.map((part) => part.file));
  if (ignored.length) return step(COPY_STEP, `would carry nothing: ${ignoredWords(ignored)}`, { left: ignoredLeft(ignored) });
  return step(COPY_STEP, `would carry ${copyWords(plan)} in the pull request from ${INIT_BRANCH}`, { todo: true });
}

/** The line of the copy after a run: in place already, or carried only in a pull request this run did not make. */
function reportCopy(state, step, { base }) {
  if (state.copy?.own) return step(COPY_STEP, OWN_COPY_WORDS);
  const plan = state.copyPlan;
  if (!plan) return;
  if (!plan.parts.length) return step(COPY_STEP, `origin's ${base} holds the flow's files of ${plan.to} already`);
  if (state.pushed || state.nothingToCarry) return;
  if (state.committed) return step(COPY_STEP, `${copyWords(plan)} on the branch ${INIT_BRANCH}, which is not pushed`);
  return step(COPY_STEP, `${copyWords(plan)} only in the pull request from ${INIT_BRANCH}, which this run did not make`);
}

const CLAUDE_TODO = Object.freeze({
  created: `would add ${CLAUDE_FILE} with the flow's section alone`,
  appended: `${CLAUDE_FILE} lacks the flow's section: would append it at the file's end`,
  replaced: `${CLAUDE_FILE} holds an older text of the flow's section: would replace it between its markers (nothing outside them)`,
});

/** The CLAUDE.md line: done, the part it would carry (`check`), or what became of the part in this run. */
function reportClaude(found, step, { check = false, committed = false, pushed = false } = {}) {
  if (!found) return;
  if (found.ignored) return step(CLAUDE_STEP, `git ignores ${CLAUDE_FILE} here, so the init carries no section of the flow into it`);
  if (found.problem) return step(CLAUDE_STEP, `not carried: ${found.problem}`, { left: found.left });
  if (found.right) return step(CLAUDE_STEP, `holds the flow's section`);
  if (check) return step(CLAUDE_STEP, `${CLAUDE_TODO[found.part.how]} in the pull request from ${INIT_BRANCH}`, { todo: true });
  if (pushed) return true;
  if (committed) return step(CLAUDE_STEP, `${CLAUDE_WORDS[found.part.how]} on the branch ${INIT_BRANCH}, which is not pushed`);
  return step(CLAUDE_STEP, `${CLAUDE_TODO[found.part.how].replace(/would (\w+)/, 'the init would $1')} only in the pull request from ${INIT_BRANCH}, which this run did not make`);
}

const diskReader = (root) => (file) => {
  const path = join(root, file);
  if (!existsSync(path)) return null;
  return statSync(path).isDirectory() ? '' : readFileSync(path, 'utf8');
};

function checkParts(root, base, state, step, { env }) {
  const ref = `refs/remotes/${REMOTE}/${base}`;
  const have = git(root, ['rev-parse', '--verify', '-q', ref]).ok;
  const read = have ? (file) => showFile(root, ref, file) : diskReader(root);
  if (state.hooks?.target?.place === 'tree') state.hooks.parts = hookParts(state.hooks.target, read).parts;
  const where = have ? `origin's ${base}` : "the checkout's";
  const pending = state.pendingText === undefined ? null : { text: state.pendingText };
  const { updates, tickets, settings, skeletons } = projectFiles(root, read, { pending, state, where, step, env, ref: have ? ref : null });
  const would = `in the pull request from ${INIT_BRANCH}`;
  if (tickets) step(TICKETS_VOCABULARY_FILE, `would add ${TICKETS_WORDS} ${would}`, { todo: true });
  for (const update of updates) step(update.file, `would add ${addedWords(update)} ${would}`, { todo: true });
  if (settings) {
    state.settings.would = settings;
    step(SETTINGS_STEP, `would carry ${SETTINGS_FILE} with ${settingsWhat(settings)} ${would}`, { todo: true });
  }
  if (skeletons.parts.length) step(SKELETONS_STEP, `would lay ${skeletonWords(skeletons)} ${would}${blockedNote(skeletons)}`, { todo: true });
  else if (skeletons.skipped.length) step(SKELETONS_STEP, `not laid: ${skippedList(skeletons)}`);
  reportClaude(claudeState(root, have ? ref : null, have ? `origin's ${base}` : "the checkout's"), step, { check: true });
}

// a line names the first keys and counts the rest; the pull request's body names every key
const KEYS_SHOWN = 6;
const keyList = (keys) => `${keys.slice(0, KEYS_SHOWN).map((key) => `\`${key}\``).join(', ')}${keys.length > KEYS_SHOWN ? ` and ${keys.length - KEYS_SHOWN} more` : ''}`;
const addedWords = (update) => `${plural(update.added.length, 'key')} of its template it lacked (${keyList(update.added)})`;

function settingsBody({ hooks, off }) {
  const words = [];
  if (hooks.length) words.push(`registers the flow's session hooks it lacks under \`hooks\` (${hooks.join(', ')}), each as \`node "$CLAUDE_PROJECT_DIR"/<script>\` in an entry of its event and matcher after the project's own entries, which stay as they are`);
  if (off) words.push(`sets \`${off}\` false under \`enabledPlugins\`, so a session there loads the flow's commands from the project's copy alone and none a second time from an installed plugin`);
  return `${SETTINGS_FILE} ${words.join(', and ')}; the init writes nothing into the checkout's file.`;
}

function updateBody(update) {
  return `${update.file} gets the ${plural(update.added.length, 'key')} its template has and it lacks, each with the template's comment and value; every other line stays as written:\n\n${update.added.map((key) => `- \`${key}\``).join('\n')}`;
}

/**
 * The keys of its template a config file of `where` lacks, added (`addMissingKeys`), or null with its line said: nothing
 * to add, or a file that cannot be read (`before`) or rewritten so that every key reads as before (`after`).
 */
function updateOf(file, text, template, where, step, { before, after }) {
  let update;
  try {
    before(text);
  } catch (error) {
    step(file, `not updated: ${where} ${file} cannot be read (${oneLine(error.message)})`, { left: `fix ${file} on the base branch, then run the init with --update-config again` });
    return null;
  }
  try {
    update = addMissingKeys(text, template, { check: after });
  } catch (error) {
    if (!(error instanceof UpdateError)) throw error;
    step(file, `not updated: the init cannot add the keys ${where} ${file} lacks so that every key it holds reads as before (${error.message}); ${file} is not written`, { left: `add the keys by hand, each as its template writes it` });
    return null;
  }
  if (update.added.length) return { file, ...update };
  step(file, `${where} ${file} holds every key of its template; --update-config has nothing to add`);
  return null;
}

/** The keys of its template the checkout's `file` lacks, named with the option that adds them; '' when it lacks none or cannot be read. */
function updateHint(root, file, template) {
  let missing = null;
  try {
    missing = missingKeys(readFileSync(join(root, file), 'utf8'), template);
  } catch {
    return '';
  }
  if (!missing?.length) return '';
  return `; it lacks ${plural(missing.length, 'key')} of its template (${keyList(missing)}): init.mjs --update-config adds ${missing.length === 1 ? 'it' : 'them'}, in a pull request from ${INIT_BRANCH}`;
}

function configStep(root, { check, updateConfig }, step, seams) {
  const { base } = seams;
  let pending = null;
  if (hasFlowConfig(root)) {
    step(FLOW_CONFIG_FILE, `present; never overwritten${updateConfig ? `: --update-config adds the keys of its template it lacks by a pull request from ${INIT_BRANCH}` : updateHint(root, FLOW_CONFIG_FILE, pendingText(root).text)}`);
  } else {
    pending = pendingText(root, proposeBoardPort(root, { env: seams.env }));
  }
  seams.state.update = Boolean(updateConfig);
  // where origin's base, as the last fetch has it, holds the config the checkout lacks (the checkout is behind), --check
  // takes the base's file as the run does: the pull request writes no new one, and the parts follow the base's
  if (check && pending) {
    const ref = `refs/remotes/${REMOTE}/${base}`;
    const held = git(root, ['rev-parse', '--verify', '-q', ref]).ok ? showFile(root, ref, FLOW_CONFIG_FILE) : null;
    if (held !== null) {
      seams.state.origin = { base, text: held };
      pending = null;
      step(FLOW_CONFIG_FILE, `origin's ${base} holds ${FLOW_CONFIG_FILE}, which the checkout lacks: the pull request writes no new one, and git pull on ${base} brings it`);
    }
  }
  if (existsSync(join(root, TICKETS_VOCABULARY_FILE))) {
    step(TICKETS_VOCABULARY_FILE, `present; never overwritten${updateConfig ? `: --update-config adds the keys of its template it lacks by a pull request from ${INIT_BRANCH}` : updateHint(root, TICKETS_VOCABULARY_FILE, ticketsConfigText())}`);
  }
  const config = pending ? parseFlowConfig(pending.text) : hasFlowConfig(root) ? readFlowConfig(root) : seams.state.origin ? parseFlowConfig(seams.state.origin.text) : null;
  let target = hookTarget(root, config);
  if (target.place === 'ignored' && target.proposal && !target.named && pending) {
    pending = { ...pending, text: templateText({ settings: { ...pending.settings, git_hooks_dir: target.proposal } }), what: `${pending.what} and git_hooks_dir ${target.proposal}` };
    target = hookTarget(root, parseFlowConfig(pending.text));
  }
  if (pending) seams.state.pendingText = pending.text;
  const finalConfig = pending ? parseFlowConfig(pending.text) : config;
  seams.state.hooks = { target };
  const flowName = flowNameOf(FLOW_ROOT);
  const ignoresSettings = gitIgnores(root, SETTINGS_FILE);
  seams.state.settings = { pluginKey: flowName ? pluginKeyOf(flowName) : null, ignored: ignoresSettings };
  if (ignoresSettings) step(SETTINGS_STEP, `git ignores ${SETTINGS_FILE} here, so the init registers no session hook in it`);
  // what the checkout lacks of the project's own files, which the pull request would bring: the run asks origin's base
  const disk = diskReader(root);
  const wantsSettings = !ignoresSettings && settingsPart(disk(SETTINGS_FILE), { pluginKey: seams.state.settings.pluginKey }) !== null;
  const wantsRules = skeletonParts({ docs: finalConfig?.docs ?? {}, read: disk }).length > 0;
  const wants = Boolean(seams.state.copy?.files) || target.place === 'tree' || wantsSettings || wantsRules || !existsSync(join(root, TICKETS_VOCABULARY_FILE)) || seams.state.update;
  if (check) {
    checkCopy(root, base, seams.state, step);
    const plan = ignorePlan(root);
    if (pending) {
      const ignores = editWords(plan.edits);
      step(FLOW_CONFIG_FILE, `would write ${FLOW_CONFIG_FILE} ${pending.what}${ignores ? `, and ${ignores}` : ''} on a branch ${INIT_BRANCH} from origin/${base}, commit and push it, and open a pull request to ${base}`, { todo: true });
    }
    reportIgnore(plan, step, { base, covered: pending ? true : null });
    checkParts(root, base, seams.state, step, { env: seams.env });
    return true;
  }
  const baseRef = `refs/remotes/origin/${base}`;
  const fetched = git(root, ['fetch', '-q', 'origin', base]).ok && git(root, ['rev-parse', '--verify', '-q', baseRef]).ok;
  const plan = ignorePlan(root, { baseRef: fetched ? baseRef : null });
  seams.state.plan = fetched ? plan : undefined;
  seams.state.claude = claudeState(root, fetched ? baseRef : null, fetched ? `origin's ${base}` : "the checkout's");
  if (pending || plan.edits.length || wants || seams.state.claude.part) initPullRequest(root, pending, plan, step, seams);
  reportCopy(seams.state, step, { base });
  reportClaude(seams.state.claude, step, { committed: Boolean(seams.state.committed), pushed: Boolean(seams.state.pushed) });
  if (seams.state.committed) {
    const port = pending && !seams.state.origin ? pending.port : seams.state.updatePort;
    try {
      if (port) noteBoard(root, port, seams.env);
    } catch (error) {
      step(BOARD_STEP, `the port ${port} is not noted in the machine's list of boards: ${firstLine(error.message)}`);
    }
  }
  const laid = seams.state.skeletonResult;
  if (laid?.parts.length && seams.state.committed) {
    const where = seams.state.pushed ? `in the pull request from ${INIT_BRANCH}` : `on the branch ${INIT_BRANCH}, which is not pushed`;
    step(SKELETONS_STEP, `laid ${skeletonWords(laid)} ${where}${blockedNote(laid)}`);
    seams.state.rulesLaid = true;
  } else if (laid?.skipped.length) {
    step(SKELETONS_STEP, `not laid: ${skippedList(laid)}`);
  }
  const final = seams.state.plan ?? plan;
  reportIgnore(final, step, { base, covered: Boolean(seams.state.committed) });
  return true;
}

export function docsLine(root, docs) {
  const roles = Object.keys(DOC_ROLES);
  const named = roles.filter((role) => docs[role]);
  const missing = named.filter((role) => !existsSync(resolve(root, docs[role])));
  const unnamed = roles.filter((role) => !docs[role]);
  const parts = [`${FLOW_CONFIG_FILE} docs names ${named.length ? named.join(', ') : 'no document'}`];
  if (missing.length) parts.push(`missing on disk: ${missing.map((role) => `${role} (${docs[role]})`).join(', ')}`);
  if (unnamed.length) parts.push(`unnamed: ${unnamed.join(', ')} (the flow's rules then name a document the project lacks)`);
  const outside = missing.filter((role) => !RULE_ROLES.includes(role) || !inRulesFolder(docs[role]));
  if (outside.length) parts.push(`the init lays a skeleton only for a rule role in ${PROJECT_RULES_FOLDER}/ (${RULE_ROLES.join(', ')}), so the project writes ${outside.length === 1 ? 'that one' : 'those'} itself`);
  return parts.join('; ');
}

export function boardLine(root, config, subject = `${FLOW_CONFIG_FILE} sets`, { env = process.env, propose = proposeBoardPort } = {}) {
  if (config.board_port) return `${subject} ${BOARD_PORT_KEY} ${config.board_port}: the board listens there`;
  const proposal = propose(root, { env });
  return `${FLOW_CONFIG_FILE} sets no ${BOARD_PORT_KEY}, so the board takes ${DEFAULT_BOARD_PORT}, which another project's board on this machine may hold -- add \`${BOARD_PORT_KEY}: ${proposal}\` (free on this machine and held by no other project's board it knows)`;
}

export function nameLine(root, config, subject = `${FLOW_CONFIG_FILE} sets`) {
  if (config.name) return `${subject} name ${config.name}: the board names the project so, in its tab's title and its header`;
  const folder = folderNameOf(root);
  return `${FLOW_CONFIG_FILE} sets no name, so the board names the project ${folder}, the folder's name -- add \`name: ${yamlValue(folder)}\` to see it there, or another name`;
}

export function sessionLine(config, subject = `${FLOW_CONFIG_FILE} sets`) {
  const add = `\`session:\` with \`effort: ${DEFAULT_SESSION.effort}\` and \`ultracode: ${DEFAULT_SESSION.ultracode}\`, as the init writes it`;
  if (!config.session) return `${FLOW_CONFIG_FILE} sets no session, so a ticket that names no mode or ultracode runs at the executing person's own settings -- add ${add}`;
  const set = Object.keys(SESSION_KEYS).filter((key) => config.session[key] !== undefined);
  const unset = Object.keys(SESSION_KEYS).filter((key) => config.session[key] === undefined);
  const words = set.map((key) => `${key} ${config.session[key]}`).join(', ') || 'neither effort nor ultracode';
  const rest = unset.length ? `; session.${unset.join(' and session.')} unset, so a ticket that names none takes the executing person's own setting -- add ${unset.map((key) => `\`${key}: ${DEFAULT_SESSION[key]}\``).join(' and ')}` : '';
  return `${subject} session ${words}: a ticket's session runs there unless its frontmatter names another${rest}`;
}

export function agentsLine(root, config, options = {}) {
  const areas = config.paths?.areas ?? DEFAULT_PATHS.areas;
  const { areas: map } = readFlowAgents(root, { ...options, paths: { areas } });
  const named = map.filter((area) => area.agent).map((area) => `${area.name} (its own)`);
  const none = map
    .filter((area) => !area.agent)
    .map((area) => `${area.name} (${area.from === 'reserved' ? `the name of the flow's agent ${FLOW_ROLES_FOLDER}/${area.name}.md: the area and the project's agent take another` : `no ${AGENTS_FOLDER}/${area.name}.md`})`);
  const subject = config.paths?.areas ? `${FLOW_CONFIG_FILE} paths.areas names` : `${FLOW_CONFIG_FILE} sets no paths.areas, so the one area is code, the whole tree;`;
  const parts = [`${subject} the agents ${named.length ? named.join(', ') : 'of no area'}`];
  if (none.length) parts.push(`an area that matches no agent: ${none.join(', ')}; the session builds it itself`);
  return parts.join('; ');
}

export const preludeLine = (prelude) =>
  `shell_prelude \`${prelude}\` runs before every command of commands and git_hooks, and before every Bash command of a lane session`;

function configLines(root, config, subject, say, { env = process.env } = {}) {
  const set = COMMANDS.filter((entry) => isSet(config.commands[entry.key])).map((entry) => entry.key);
  const hooks = Object.keys(config.gitHooks).filter((name) => isSet(config.gitHooks[name]));
  say(`[init] project: ${subject} ${set.length ? set.join(', ') : 'no command'} (every other is \`exit 0\`); git hooks: ${hooks.length ? hooks.join(', ') : 'none of its own'}`);
  if (config.shell_prelude) say(`[init] project: ${preludeLine(config.shell_prelude)}`);
  say(`[init] project: ${docsLine(root, config.docs ?? {})}`);
  say(`[init] project: ${agentsLine(root, config)}`);
  say(`[init] project: ${boardLine(root, config, subject, { env })}`);
  say(`[init] project: ${nameLine(root, config, subject)}`);
  say(`[init] project: ${sessionLine(config, subject)}`);
}

function supplyLines(root, say, { check, state, env }) {
  // a config.project.yaml the pull request adds keys to: its lines read the rewrite, so none of them asks for a key it adds
  const updated = state.updatedConfig && (check || state.committed) ? state.updatedConfig : null;
  // ...and so do those of a pull request that waits for the merge, where its config.project.yaml differs from the checkout's
  let waiting = null;
  try {
    const text = !updated && state.waitingRef ? showFile(root, state.waitingRef, FLOW_CONFIG_FILE) : null;
    if (text !== null && !(hasFlowConfig(root) && readFileSync(configFileOf(root), 'utf8') === text)) waiting = parseFlowConfig(text);
  } catch {
    waiting = null;
  }
  if (updated) {
    const subject = check ? `${FLOW_CONFIG_FILE} with --update-config would set` : state.pushed ? `the ${FLOW_CONFIG_FILE} on ${INIT_BRANCH} sets` : `the ${FLOW_CONFIG_FILE} committed on ${INIT_BRANCH} sets`;
    configLines(root, parseFlowConfig(updated), subject, say, { env });
  } else if (waiting !== null) {
    configLines(root, waiting, `the ${FLOW_CONFIG_FILE} on ${INIT_BRANCH}, which waits for the merge, sets`, say, { env });
  } else if (hasFlowConfig(root)) {
    let config = null;
    try {
      config = readFlowConfig(root);
    } catch (error) {
      say(`[init] project: ${FLOW_CONFIG_FILE} cannot be read: ${oneLine(error.message)}`);
    }
    if (config) configLines(root, config, `${FLOW_CONFIG_FILE} sets`, say, { env });
  } else {
    let subject = `the ${FLOW_CONFIG_FILE} the init would write sets`;
    if (check) subject = `${FLOW_CONFIG_FILE} would set`;
    else if (state.pushed) subject = `the ${FLOW_CONFIG_FILE} on ${INIT_BRANCH} sets`;
    else if (state.committed) subject = `the ${FLOW_CONFIG_FILE} committed on ${INIT_BRANCH} sets`;
    try {
      const fromOrigin = state.origin;
      if (fromOrigin) subject = `origin's ${state.origin.base} ${FLOW_CONFIG_FILE} sets`;
      configLines(root, parseFlowConfig(fromOrigin ? state.origin.text : (state.pendingText ?? pendingText(root).text)), subject, say, { env });
    } catch (error) {
      say(`[init] project: the ${FLOW_CONFIG_FILE} to be written cannot be read: ${oneLine(error.message)}`);
    }
  }
  say(`[init] project: lane limits ${limitsWords(root)}`);
  say(`[init] next: the board: ${flowCommand(`${BOARD_FOLDER}/server.mjs`)} (or /flow:gui); a lane: ${flowCommand('lanes/worker.mjs')} start`);
}

function ignoredHooksStep(target, step) {
  const where = target.rel || '.';
  if (target.rel === HOOKS_FOLDER && !target.named) {
    return step('git hooks', `nothing written in ${where}: git ignores that folder`, {
      left: `take the ignore line that covers ${HOOKS_FOLDER}/ out (git check-ignore -v ${HOOKS_FOLDER}/pre-commit names it), such as an older flow's /${posix.dirname(FLOW_CONFIG_FILE)}/ or a hooks/ line, then run the init again`,
    });
  }
  let left = `the hooks folder ${where} is ignored by git and no folder above it is tracked; set git_hooks_dir in ${FLOW_CONFIG_FILE} to a folder git tracks, then run the init again`;
  if (target.named) left = `the hooks folder ${where} is ignored by git; point git_hooks_dir in ${FLOW_CONFIG_FILE} at a folder git tracks, then run the init again`;
  else if (target.proposal) left = `the hooks folder ${where} is ignored by git (a hook manager's own copies); set git_hooks_dir: ${target.proposal} in ${FLOW_CONFIG_FILE}, then run the init again`;
  return step('git hooks', `nothing written in ${where}: git ignores that folder`, { left });
}

// core.hooksPath for the flow's own hooks folder once the checkout tracks it, as a session start sets it.
function hooksPathStep(root, check, step, target) {
  if (target.rel !== HOOKS_FOLDER || !hooksPathWanted(root)) return;
  if (check) return step('git hooks', `would set core.hooksPath to ${HOOKS_FOLDER} (${HOOKS_PATH_COMMAND}), as a session start does`, { todo: true });
  const line = setHooksPath(root);
  if (line) step('git hooks', line.replace(/^\[flow\] /, ''));
}

function treeHooksStep(root, check, step, { state, base }) {
  const where = state.hooks.target.rel || '.';
  const parts = state.hooks.parts;
  if (parts?.length && check) {
    return step('git hooks', `the hook files in ${where} are tracked: would carry the flow-hook line in the pull request from ${INIT_BRANCH} (${plural(parts.length, 'file')}); nothing is written into the checkout`, { todo: true });
  }
  if (state.carried?.hooks) {
    return step('git hooks', `the hook files in ${where} are tracked: the pull request from ${INIT_BRANCH} carries the flow-hook line (${plural(state.carried.hooks, 'file')})`);
  }
  if (parts?.length) {
    return step('git hooks', `the hook files in ${where} are tracked: the init writes them only in the pull request from ${INIT_BRANCH}, which this run did not make (${plural(parts.length, 'file')} lack the flow-hook line on origin's ${base})`);
  }
  if (!check && !parts) {
    return step('git hooks', `not written: the hook files in ${where} are tracked, which the init changes only in the pull request from ${INIT_BRANCH}`);
  }
  hooksPathStep(root, check, step, state.hooks.target);
  const rest = hookProblems(root);
  return step('git hooks', `the flow-hook line is first in the hook files in ${where}`, rest.length ? { left: rest.join('; ') } : {});
}

function hooksStep(root, check, step, seams) {
  const { state } = seams;
  const target = state.hooks?.target ?? hookTarget(root, hasFlowConfig(root) ? readFlowConfig(root) : null);
  if (target.place === 'ignored') return ignoredHooksStep(target, step);
  if (target.place === 'tree') return treeHooksStep(root, check, step, { state: { ...state, hooks: { ...state.hooks, target } }, base: seams.base });
  const dir = displayed(root, target.dir);
  if (target.place === 'git') {
    return step('git hooks', `nothing written in ${dir}: the hooks folder lies inside the git directory, which no pull request carries, and the init writes nothing there`, {
      left: `${target.named ? `point git_hooks_dir of ${FLOW_CONFIG_FILE} at a folder git tracks` : `unset core.hooksPath (git config --unset core.hooksPath), so the hook files go to ${HOOKS_FOLDER}/, or set git_hooks_dir in ${FLOW_CONFIG_FILE} to a folder git tracks`}, then run the init again`,
    });
  }
  return step('git hooks', `nothing written in ${dir}`, { left: hooksDirOutsideProblem(root) ?? `the hooks folder ${target.dir} lies outside this repository, so the init writes no hook file there: point it at a folder the project tracks, then run the init again` });
}

function packageManagerStep(root, step) {
  const path = join(root, 'package.json');
  if (!existsSync(path)) return;
  if (typeof readJson(path)?.packageManager === 'string') return;
  step('package manager', 'package.json names no packageManager: the first install takes whichever version this machine has, and a tool may pin another in a package of its own -- set it before the first install (corepack use <manager>@<version>)');
}

// The local config is this machine's and never committed: written outside the pull request, only where it is missing
// and git ignores it, so the checkout stays clean.
function localConfigStep(root, check, step) {
  const file = localConfigFileOf(root);
  if (existsSync(file)) return step(LOCAL_CONFIG_FILE, 'present; never overwritten');
  if (!gitIgnores(root, LOCAL_CONFIG_FILE)) return step(LOCAL_CONFIG_FILE, 'missing, and git does not ignore it here yet: a run once git ignores it writes it');
  if (check) return step(LOCAL_CONFIG_FILE, 'would write it, with the external reviewer agy commented out', { todo: true });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, LOCAL_CONFIG_TEMPLATE, { flag: 'wx' });
  return step(LOCAL_CONFIG_FILE, 'written, with the external reviewer agy commented out; it is never committed');
}

function limitsWords(root) {
  const read = readLimits(root);
  if (read.problem) return `unusable (${read.problem})`;
  if (read.source === 'local') return `from ${read.files[0] ?? LOCAL_CONFIG_FILE}`;
  return `the flow's defaults (set them in \`limits\` of ${LOCAL_CONFIG_FILE}, the rules' 4-lanes/03-limits.md)`;
}

export function runInit(root, { check = false, updateConfig = false, flowRoot = FLOW_ROOT, say = (line) => process.stdout.write(`${line}\n`), gh = defaultGh, home, env = process.env, cwd = process.cwd(), commandExists = defaultCommandExists, platform = process.platform, nodeVersion } = {}) {
  const left = [];
  let todo = 0;
  const step = (name, text, { left: fix, todo: pending } = {}) => {
    say(`[init] ${name}: ${text}${fix ? `\n[init]   left: ${fix}` : ''}`);
    if (fix) left.push(`${name}: ${fix}`);
    if (pending) todo += 1;
    return true;
  };
  const guarded = (name, run) => {
    try {
      run();
    } catch (error) {
      step(name, `failed: ${oneLine(error.message ?? error)}`, { left: 'fix what the line says, then run this init again' });
    }
  };

  const unsupported = platformRefusal(platform);
  if (unsupported) {
    say(`[init] refused: ${unsupported}`);
    return 1;
  }
  const origin = git(root, ['remote', 'get-url', 'origin']);
  say(`[init] repository: ${root} (origin ${origin.ok && origin.stdout ? origin.stdout : 'none'})`);
  say(`[init] flow: ${flowVersionText(flowVersion(flowRoot))}`);
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout || !sameFolder(top.stdout, cwd)) {
    say(`[init] refused: ${cwd} is not the top of a git working tree${top.ok && top.stdout ? ` (that is ${top.stdout})` : ''}; run this init from the project's root, so it never acts on another repository than the one meant. Nothing was written.`);
    return 1;
  }
  // The copy the pull request brings: the flow the init runs from, unless that is the project's own copy.
  const copy = copySource(root, flowRoot);
  if (copy.problem) {
    say(`[init] refused: ${copy.problem}. Nothing was written.`);
    return 1;
  }
  const uncopied = copy.own ? copyProblem(root) : null;
  if (uncopied) {
    say(`[init] refused: ${uncopied}. Nothing was written.`);
    return 1;
  }
  const missing = missingPrerequisites(root, { gh, ...(nodeVersion && { nodeVersion }) });
  if (missing.length) {
    say(`[init] refused: ${missing.join('; ')}. Nothing was written.`);
    return 1;
  }
  const state = { pushed: false, copy };
  const base = initBase(root, { check, say, step });
  guarded(FLOW_CONFIG_FILE, () => configStep(root, { check, updateConfig }, step, { gh, say, state, base, env }));
  guarded('git hooks', () => hooksStep(root, check, step, { state, base }));
  guarded('coordination', () => coordinationStep(root, check, step));
  if (!commandExists('tmux')) step('tmux', 'missing -- the workers run in tmux windows', { left: 'install tmux' });
  guarded('session hooks', () => sessionStep(root, step, { home, base, check, waitingRef: state.waitingRef, carried: check ? (state.settings?.would?.hooks ?? []) : (state.carried?.settings ?? []) }));
  guarded('package manager', () => packageManagerStep(root, step));
  guarded(LOCAL_CONFIG_FILE, () => localConfigStep(root, check, step));
  supplyLines(root, say, { check, state, env });
  if (left.length) {
    say(`[init] ${left.length} left for you:`);
    for (const line of left) say(`[init]   - ${line}`);
  }
  if (check && todo) {
    const rest = left.length ? `beside the ${left.length} left for you above` : 'and nothing is left for you';
    say(`[init] --check: nothing was written; ${plural(todo, 'step')} marked "would" would run without --check, ${rest}: run this init without --check to do ${todo === 1 ? 'it' : 'them'}.`);
  }
  // the last line, so it is the one the operator reads: the rules the pull request laid are theirs to adapt
  if (state.rulesLaid) say(`[init] ${RULES_LAID_LINE}`);
  return left.length || (check && todo) ? 1 : 0;
}
