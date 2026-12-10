// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, join, posix, relative, resolve } from 'node:path';

import { FLOW_SESSION_HOOKS, sessionHookCommand, sessionHookRegistered } from '../gate/flow-hook.mjs';
import { HOOKS_FOLDER, PROJECT_CONFIG_FILE, RULES_FOLDER } from '../lib/flow-folder.mjs';
import { FLOW_GIT_HOOKS, coreHooksPath, displayed, hookFileChange, hookNamesOf, hooksDirPlace, hooksPathOfGit } from '../lib/flow-hooks.mjs';

export const SETTINGS_FILE = '.claude/settings.json';
const PROBE_HOOK = FLOW_GIT_HOOKS[0];

const run = (root, args) => {
  const done = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return { ok: !done.error && done.status === 0, stdout: (done.stdout ?? '').trim() };
};

export const ignored = (root, file) => run(root, ['check-ignore', '-q', '--', file]).ok;

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function relativeDir(root, dir) {
  const shown = displayed(root, dir);
  if (!shown.startsWith('..') && !isAbsolute(shown)) return shown;
  try {
    return relative(realpathSync(root), realpathSync(dir)).split('\\').join('/');
  } catch {
    return shown;
  }
}

/**
 * Where the init puts the git hook files: the folder `git_hooks_dir` of `config` names, else the one core.hooksPath names
 * (a hook manager's, husky's), else the flow's own `.claude-flow/hooks/`; its `place` (`tree`, `ignored`, `git`,
 * `outside`) and, for a folder git tracks, its path from the root (`rel`). The pull request carries the files of a `tree`
 * folder; no other place is written.
 */
export function hookTarget(root, config) {
  const named = config?.git_hooks_dir ?? null;
  const pointed = coreHooksPath(root) !== null;
  const dir = named ? resolve(root, named) : pointed ? hooksPathOfGit(root) : join(root, HOOKS_FOLDER);
  const names = config ? [...FLOW_GIT_HOOKS, ...Object.keys(config.gitHooks ?? {}).filter((name) => !FLOW_GIT_HOOKS.includes(name))] : hookNamesOf(root);
  const place = hooksDirPlace(root, dir);
  if (place !== 'tree') return { place, dir, names, named: Boolean(named) };
  const rel = relativeDir(root, dir);
  const at = (folder, file) => (folder && folder !== '.' ? `${folder}/${file}` : file);
  if (!ignored(root, at(rel, PROBE_HOOK))) return { place: 'tree', dir, rel, names, named: Boolean(named) };
  let parent = rel ? posix.dirname(rel) : '.';
  while (parent !== '.' && ignored(root, at(parent, PROBE_HOOK))) parent = posix.dirname(parent);
  return { place: 'ignored', dir, rel, names, named: Boolean(named), proposal: parent === '.' ? null : parent };
}

// The hook files of a target, each one the pull request carries: a file the init creates holds the shebang and the
// marked line, and no managed line, since the hooks folder is the project's and no update replaces it; a file that is
// right already is left alone.
export function hookParts(target, read) {
  const parts = [];
  let right = 0;
  for (const event of target.names) {
    const file = target.rel && target.rel !== '.' ? `${target.rel}/${event}` : event;
    const change = hookFileChange(file, event, read(file));
    if (change.how === 'right') {
      right += 1;
      continue;
    }
    parts.push({ kind: 'hooks', file, text: change.text, created: change.how === 'created', executable: true });
  }
  return { parts, right };
}

function styleOf(text) {
  if (text === null) return { indent: 2, newline: true, eol: '\n' };
  const lead = /^([ \t]+)\S/m.exec(text)?.[1];
  const indent = lead ? (lead.startsWith('\t') ? '\t' : lead.length) : 2;
  return { indent, newline: text === '' ? true : text.endsWith('\n'), eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

/** The key under enabledPlugins that names the flow's plugin, `<name>@<name>-local`: the build's marketplace is `<name>-local`. */
export const pluginKeyOf = (name) => `${name}@${name}-local`;

/**
 * What `.claude/settings.json`, origin's text `held` (null when it has none), needs of the flow: the session hooks no
 * entry registers, each as `node "$CLAUDE_PROJECT_DIR"/<script>` in an entry of its own event and matcher, after the
 * project's entries, and `pluginKey` set to false under enabledPlugins, so a session there loads the copy's commands
 * alone. `{ part, hooks, off }` to carry, null when it holds both, or `{ problem }` for a file that is no such JSON.
 */
export function settingsPart(held, { pluginKey = null } = {}) {
  const where = `origin's ${SETTINGS_FILE}`;
  let object = {};
  if (held !== null) {
    try {
      object = JSON.parse(held);
    } catch {
      return { problem: `${where} is no JSON` };
    }
    if (!isObject(object)) return { problem: `${where} is no JSON object` };
  }
  const enabled = object.enabledPlugins ?? {};
  if (!isObject(enabled)) return { problem: `${where} holds an enabledPlugins that is no object` };
  const hooks = object.hooks ?? {};
  if (!isObject(hooks)) return { problem: `${where} holds a hooks that is no object` };
  const events = [...new Set(FLOW_SESSION_HOOKS.map((hook) => hook.event))];
  const odd = events.find((event) => hooks[event] !== undefined && !Array.isArray(hooks[event]));
  if (odd) return { problem: `${where} holds a hooks.${odd} that is no list` };
  const missing = FLOW_SESSION_HOOKS.filter((hook) => !sessionHookRegistered(object, hook));
  const off = pluginKey !== null && enabled[pluginKey] !== false;
  if (!missing.length && !off) return null;
  const carried = { ...object };
  if (off) carried.enabledPlugins = { ...enabled, [pluginKey]: false };
  if (missing.length) {
    const added = { ...hooks };
    for (const event of events) {
      const groups = [];
      for (const hook of missing.filter((one) => one.event === event)) {
        let group = groups.find((one) => one.matcher === hook.matcher);
        if (!group) {
          group = hook.matcher === undefined ? { hooks: [] } : { matcher: hook.matcher, hooks: [] };
          groups.push(group);
        }
        group.hooks.push({ type: 'command', command: sessionHookCommand(hook) });
      }
      if (groups.length) added[event] = [...(hooks[event] ?? []), ...groups];
    }
    carried.hooks = added;
  }
  const { indent, newline, eol } = styleOf(held);
  const text = `${JSON.stringify(carried, null, indent)}${newline ? '\n' : ''}`.replace(/\n/g, eol);
  return { part: { kind: 'settings', file: SETTINGS_FILE, text }, hooks: missing.map((hook) => hook.script), off: off ? pluginKey : null };
}

export const CLAUDE_FILE = 'CLAUDE.md';
const SECTION_START = /^<!-- flow:start\b.*-->[ \t]*$/;
const SECTION_END = /^<!-- flow:end\b.*-->[ \t]*$/;

/** The flow's section of a project's CLAUDE.md, markers included: the one text the part writes and the check compares against. */
export const FLOW_SECTION = [
  "<!-- flow:start -- written by the flow's init; the project's own text stands outside these two markers -->",
  '',
  '## The flow',
  '',
  'These ground rules come first, in every rule, ticket, review and line of code:',
  '',
  '- **KISS:** the simplest thing that works.',
  '- **YAGNI:** build only what is asked; no rule, check, option or code for a case nobody has.',
  '- **DRY:** say and build each thing once; link to it.',
  '- **SOLID:** one job per module, script and page; extend without rewriting.',
  '- **Autonomous:** the flow works as far as it can without the operator; a step the rules reserve to the operator stays theirs.',
  '- **Nothing invented:** no feature, rule or check in a project that nobody asked for.',
  '- **Only a tool:** the flow builds the project as far as it can on its own; it is no part of the project, invents no feature for it and overrides none of its rules.',
  '',
  'Claude knows good engineering: the rules say only what Claude cannot guess and what the operator decided. A review finding Claude handles by common sense is answered "not needed", never with a new rule.',
  '',
  `This project works with the flow. The flow's rules are in \`${RULES_FOLDER}/\`, listed in its \`INDEX.md\`; the project's own documents are named under \`docs\` in \`${PROJECT_CONFIG_FILE}\`.`,
  '',
  '<!-- flow:end -->',
].join('\n');

/** Where CLAUDE.md's text puts the flow's section: `right`, or the text the pull request carries and how (`created`, `appended`, `replaced`), or a problem. */
export function flowSectionOf(held) {
  if (held === null) return { how: 'created', text: `${FLOW_SECTION}\n` };
  const eol = held.includes('\r\n') ? '\r\n' : '\n';
  const section = FLOW_SECTION.replace(/\n/g, eol);
  const lines = [];
  for (let at = 0; at < held.length; ) {
    const next = held.indexOf('\n', at);
    const stop = next === -1 ? held.length : next;
    lines.push({ from: at, to: stop > at && held[stop - 1] === '\r' ? stop - 1 : stop });
    at = stop + 1;
  }
  const lineOf = ({ from, to }) => held.slice(from, to);
  const starts = lines.filter((line) => SECTION_START.test(lineOf(line)));
  const ends = lines.filter((line) => SECTION_END.test(lineOf(line)));
  if (!starts.length && !ends.length) {
    const gap = held === '' ? '' : held.endsWith('\n') ? eol : `${eol}${eol}`;
    return { how: 'appended', text: `${held}${gap}${section}${eol}` };
  }
  if (starts.length !== 1 || ends.length !== 1 || ends[0].from < starts[0].from) {
    return { problem: `holds the markers of the flow's section out of order (${plural(starts.length, 'start marker')} and ${plural(ends.length, 'end marker')}${starts.length === 1 && ends.length === 1 ? ', the end first' : ''})` };
  }
  const [start] = starts;
  const [end] = ends;
  if (held.slice(start.from, end.to).replace(/\r\n/g, '\n') === FLOW_SECTION) return { how: 'right' };
  return { how: 'replaced', text: `${held.slice(0, start.from)}${section}${held.slice(end.to)}` };
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function claudeHeld(root, ref) {
  if (ref) {
    const listed = run(root, ['ls-tree', ref, '--', CLAUDE_FILE]);
    if (!listed.ok) throw new Error(`git cannot read ${ref}`);
    const mode = listed.stdout.split(/\s+/)[0];
    if (!mode) return { text: null };
    if (mode === '120000') return { link: run(root, ['cat-file', 'blob', `${ref}:${CLAUDE_FILE}`]).stdout };
    if (mode !== '100644' && mode !== '100755') return { other: true };
    const shown = spawnSync('git', ['cat-file', 'blob', `${ref}:${CLAUDE_FILE}`], { cwd: root, encoding: 'utf8' });
    if (shown.error || shown.status !== 0) throw new Error(`git cannot read ${CLAUDE_FILE} on ${ref}`);
    return { text: shown.stdout };
  }
  const path = join(root, CLAUDE_FILE);
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return { text: null };
  }
  if (stat.isSymbolicLink()) return { link: readlinkSync(path) };
  if (!stat.isFile()) return { other: true };
  return { text: readFileSync(path, 'utf8') };
}

/** What of the checkout's `file` the `git pull` after the merge would meet, read by git itself (so a line-end conversion is no change), or null. */
export function checkoutConflict(root, ref, file) {
  let onDisk = true;
  try {
    lstatSync(join(root, file));
  } catch {
    onDisk = false;
  }
  const tracked = run(root, ['ls-files', '--error-unmatch', '--', file]).ok;
  if (onDisk && !tracked) return { what: `holds a ${file} git does not track`, left: `commit it onto the base branch on origin, or move it away` };
  if (tracked && !run(root, ['diff', '--quiet', 'HEAD', '--', file]).ok) return { what: `has a change of ${file} not committed`, left: `commit it onto the base branch on origin, or set it aside (git stash)` };
  const blob = (at) => {
    const found = run(root, ['rev-parse', '--verify', '-q', `${at}:${file}`]);
    return found.ok ? found.stdout : null;
  };
  if (blob('HEAD') === blob(ref)) return null;
  const ahead = run(root, ['log', '-1', '--format=%H', `${ref}..HEAD`, '--', file]);
  if (ahead.ok && !ahead.stdout) return null;
  return { what: `has a commit of ${file} that ${ref.replace(/^refs\/remotes\/([^/]+)\//, "$1's ")} lacks`, left: `push it onto the base branch on origin (or merge the pull request that carries it)` };
}

/**
 * What CLAUDE.md, read on `ref` (the checkout when null, `where` naming it), needs of the flow's section:
 * `{ part }` to carry, `{ right }`, `{ ignored }` when git ignores the file, or `{ problem, left }`.
 * A part read on a ref is carried only when the `git pull` after the merge meets nothing of the checkout's own in CLAUDE.md
 * (a checkout behind the ref is fine).
 */
export function claudeState(root, ref, where) {
  if (ignored(root, CLAUDE_FILE)) return { ignored: true };
  const held = claudeHeld(root, ref);
  if (held.link !== undefined) {
    return {
      problem: `${where} ${CLAUDE_FILE} is a symbolic link (to ${held.link}), and the init writes no file through a link`,
      left: `make ${CLAUDE_FILE} a file of its own that imports the other with the line @${held.link}, then run this init again: it appends the flow's section there`,
    };
  }
  if (held.other) return { problem: `${where} ${CLAUDE_FILE} is no file`, left: `make ${CLAUDE_FILE} a file, then run this init again` };
  const found = flowSectionOf(held.text);
  if (found.problem) {
    return { problem: `${where} ${CLAUDE_FILE} ${found.problem}`, left: `leave one line starting with <!-- flow:start and one <!-- flow:end below it in ${CLAUDE_FILE}, or neither, then run this init again` };
  }
  if (found.how === 'right') return { right: true };
  const conflict = ref ? checkoutConflict(root, ref, CLAUDE_FILE) : null;
  if (conflict) return { problem: `the checkout ${conflict.what}, which the git pull after the merge would meet`, left: `${conflict.left}, then run this init again` };
  return { part: { kind: 'claude', file: CLAUDE_FILE, text: found.text, how: found.how } };
}
