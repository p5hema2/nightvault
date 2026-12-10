#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Checks the flow's typed files against their schemas (.claude-flow/schemas/, lib/typed.mjs): the four configs, the
 * frontmatter of the tickets and of the flow's own documents, commands and agents, and the plugin's manifest.
 * check-tickets.mjs checks the board as a whole besides.
 *
 * node .claude-flow/scripts/gate/check-typed.mjs [--staged]
 *   Without --staged: every tracked file of these kinds, as the working tree holds it. --staged: the staged files of
 *   these kinds, as the index holds them; the pre-commit hook runs it so.
 *
 * Exit 0: all match. Exit 1: findings on stderr, each on a line indented by two spaces as `<file>: <field>: <what is
 * wrong>`.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { FLOW_COMMANDS_FOLDER, FLOW_ROLES_FOLDER } from '../lib/flow-config.mjs';
import { FLOW_VOCABULARY_FILE, LOCAL_CONFIG_FILE, PROJECT_CONFIG_FILE, RULES_FOLDER, SCRIPTS_FOLDER, TICKETS_VOCABULARY_FILE } from '../lib/flow-folder.mjs';
import { flowOwned } from '../lib/flow-owned.mjs';
import { isTicketPath } from '../lib/read-tickets.mjs';
import { TypedError, typedText } from '../lib/typed.mjs';

const FILES = Object.freeze({
  [FLOW_VOCABULARY_FILE]: 'config.flow',
  [PROJECT_CONFIG_FILE]: 'config.project',
  [TICKETS_VOCABULARY_FILE]: 'config.tickets',
  [LOCAL_CONFIG_FILE]: 'config.local',
  [`${SCRIPTS_FOLDER}/plugin/manifest.json`]: 'manifest',
});
const inFolder = (path, folder) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes('/');
// The ticket template stands among the rules but is a ticket's file, which no ticket check reads.
const EXAMPLE_TICKET = `${RULES_FOLDER}/2-tickets/example-ticket.md`;

/** The schema a file of the repository is checked against, or null for a file of no typed kind. */
export function schemaNameOf(path) {
  if (Object.hasOwn(FILES, path)) return FILES[path];
  if (!path.endsWith('.md')) return null;
  if (isTicketPath(path)) return 'ticket';
  if (inFolder(path, FLOW_COMMANDS_FOLDER)) return 'command';
  if (inFolder(path, FLOW_ROLES_FOLDER)) return 'agent';
  return flowOwned(path) && path !== EXAMPLE_TICKET ? 'document' : null;
}

function git(root, args) {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.error || run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(run.stderr || run.error?.message || '').trim()}`);
  return run.stdout;
}

/** The problems of the typed files: the staged ones as the index holds them, else every tracked one. */
export function typedProblems(root, { staged = false } = {}) {
  const listed = staged ? git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']) : git(root, ['ls-files', '-z']);
  const problems = [];
  for (const path of listed.split('\0').filter(Boolean)) {
    const name = schemaNameOf(path);
    if (!name) continue;
    const text = staged ? git(root, ['show', `:0:${path}`]) : readFileSync(`${root}/${path}`, 'utf8');
    try {
      typedText(text, name, path);
    } catch (error) {
      if (error instanceof TypedError) problems.push(...error.problems.map((problem) => `${path}: ${problem}`));
      else problems.push(`${path}: cannot be read -- ${error.message}`);
    }
  }
  return problems;
}

function runsAsMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runsAsMain()) {
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const problems = typedProblems(root, { staged: process.argv.includes('--staged') });
  if (problems.length) {
    console.error(`[check-typed] ${problems.length} problem(s): a file does not match its schema (.claude-flow/schemas/):`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exitCode = 1;
  } else console.log('[check-typed] every typed file matches its schema');
}
