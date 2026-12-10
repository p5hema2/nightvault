// managed by the flow -- an update replaces this file
/**
 * What of a project the flow owns: the paths the init's copy may write and its update replaces or removes, the lines that
 * keep the flow's folders out of a formatter's or linter's checks, and the search and language ignores the build writes
 * into the payload. Constants and pure functions: no command line, no exit codes.
 *
 * FLOW_FOLDER_LINES — the flow's three folders, `.claude-flow/`, `.claude/commands/flow/` and `.claude/agents/flow/`,
 *   each as the one line an ignore file takes for it.
 * PROJECT_PATHS — the project's own paths in `.claude-flow/`: its two config files, the local config, `rules/project/`,
 *   `tickets/`, `runtime/` and `hooks/`. No copy of the flow writes or removes a path under one of them.
 * flowOwned(file) — true when `file`, a file's path from the project's root with `/` separators, lies in one of the
 *   flow's folders and under none of PROJECT_PATHS, which it compares ignoring case. False for anything else: no string,
 *   an empty or absolute path, a backslash, a NUL, or an empty, `.` or `..` segment.
 * FLOW_OWN_IN_FOLDER — the flow's own paths in `.claude-flow/`, relative to it: `scripts/`, `gui/`, `rules/flow/`, `schemas/`,
 *   `config.flow.yaml`, `managed.json` and `README.md`.
 * searchIgnoreFiles() — the six files `{ file, text }`, sorted by path and without the managed line (the build adds it):
 *   an `.ignore` (ripgrep, fd) and a `.gitattributes` (`linguist-vendored`) in each of the three folders. In
 *   `.claude-flow/` they name only FLOW_OWN_IN_FOLDER, anchored; the `.gitattributes` writes a folder `/scripts/**`, the
 *   form git applies in a nested attributes file. In `.claude/commands/flow/` and `.claude/agents/flow/` they name the
 *   whole folder, `*`. Claude Code loads the commands and agents there regardless, because it lists them with
 *   `--no-ignore`.
 */
import { FLOW_COMMANDS_FOLDER, FLOW_ROLES_FOLDER } from './flow-config.mjs';
import {
  FLOW_FOLDER,
  HOOKS_FOLDER,
  LOCAL_CONFIG_FILE,
  PROJECT_CONFIG_FILE,
  PROJECT_RULES_FOLDER,
  RUNTIME_FOLDER,
  TICKETS_PATH,
  TICKETS_VOCABULARY_FILE,
} from './flow-folder.mjs';

// The flow's three folders in a project, each written as the one line a formatter's or linter's ignore file takes for it.
export const FLOW_FOLDER_LINES = Object.freeze([`${FLOW_FOLDER}/`, `${FLOW_COMMANDS_FOLDER}/`, `${FLOW_ROLES_FOLDER}/`]);

// What of the flow's folder is the project's own: its config, its rules, its tickets, its git hook files and this
// machine's state. No copy of the flow writes or removes a path under one of them.
export const PROJECT_PATHS = Object.freeze([
  PROJECT_CONFIG_FILE,
  TICKETS_VOCABULARY_FILE,
  LOCAL_CONFIG_FILE,
  `${PROJECT_RULES_FOLDER}/`,
  `${TICKETS_PATH}/`,
  `${RUNTIME_FOLDER}/`,
  `${HOOKS_FOLDER}/`,
]);

// A project path holds `file`: the path itself (a folder's name among it) or anything below a folder. The test ignores
// case, so a filesystem that ignores it never lets a copy write a project file under another spelling.
const under = (file, path) => {
  const name = file.toLowerCase();
  const own = path.toLowerCase();
  return own.endsWith('/') ? name.startsWith(own) || name === own.slice(0, -1) : name === own;
};

/** Whether `file`, a path from the project's root, is one the flow owns: in one of its folders, and none of the project's paths. */
export function flowOwned(file) {
  if (typeof file !== 'string' || file === '' || file.startsWith('/') || file.includes('\\') || file.includes('\0')) return false;
  if (file.split('/').some((part) => part === '' || part === '.' || part === '..')) return false;
  if (!FLOW_FOLDER_LINES.some((folder) => file.startsWith(folder))) return false;
  return !PROJECT_PATHS.some((path) => under(file, path));
}

// The flow's own paths in its folder, relative to it: the ignore files of `.claude-flow/` name these and nothing of the
// project's (config.project.yaml, config.tickets.yaml, rules/project/, tickets/).
export const FLOW_OWN_IN_FOLDER = Object.freeze(['scripts/', 'gui/', 'rules/flow/', 'schemas/', 'config.flow.yaml', 'managed.json', 'README.md']);

const SEARCH_WHY = 'ripgrep and fd leave out';
const LANGUAGE_WHY = "GitHub's language count leaves out";

// A path of FLOW_OWN_IN_FOLDER anchored to the folder: a folder as such for search, every file below it for git's attributes.
const anchored = (path) => `/${path}`;
const allBelow = (path) => (path.endsWith('/') ? `/${path}**` : `/${path}`);

/**
 * The search and language ignores of the flow's folders, which the build writes into the payload alone, each without the
 * managed line (the build puts it in): `.ignore` (ripgrep, fd) and `.gitattributes` (`linguist-vendored`) in
 * `.claude-flow/`, naming only the flow's own paths, and in `.claude/commands/flow/` and `.claude/agents/flow/`, naming
 * the whole folder.
 */
export function searchIgnoreFiles() {
  const own = (why) => `# the flow's own files in this folder, which ${why}; the project's files here stay in`;
  const whole = (why) => `# every file in this folder is the flow's, which ${why}`;
  const files = [
    { file: `${FLOW_FOLDER}/.ignore`, lines: [own(SEARCH_WHY), ...FLOW_OWN_IN_FOLDER.map(anchored)] },
    { file: `${FLOW_FOLDER}/.gitattributes`, lines: [own(LANGUAGE_WHY), ...FLOW_OWN_IN_FOLDER.map((path) => `${allBelow(path)} linguist-vendored`)] },
  ];
  for (const folder of [FLOW_COMMANDS_FOLDER, FLOW_ROLES_FOLDER]) {
    files.push({ file: `${folder}/.ignore`, lines: [whole(SEARCH_WHY), '*'] }, { file: `${folder}/.gitattributes`, lines: [whole(LANGUAGE_WHY), '* linguist-vendored'] });
  }
  return files.map(({ file, lines }) => ({ file, text: `${lines.join('\n')}\n` })).sort((a, b) => (a.file < b.file ? -1 : 1));
}
