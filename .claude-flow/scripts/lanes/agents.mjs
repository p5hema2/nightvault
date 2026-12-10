#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Prints the agent map of the checkout it runs in (its git top, else the current folder): the agent that builds each
 * area of `paths.areas` in `.claude-flow/config.project.yaml`, and the agent of each of the flow's roles.
 *
 *   node .claude-flow/scripts/lanes/agents.mjs [--json]
 *
 * - One line per area: its phase, its globs and its agent, the project's `.claude/agents/<name>.md`, or none with the
 *   reason (no such file, or the name is one of the flow's agents).
 * - One line per role of FLOW_ROLE_AGENTS (lib/flow-config.mjs): the flow's `.claude/agents/flow/<name>.md`.
 * - A last line names the areas without an agent: the session builds those itself.
 * - `--json` prints the same map, `{ areas, roles }`, as JSON.
 *
 * Exit 0 when the map is printed. Exit 1 when `.claude-flow/config.project.yaml` cannot be parsed or holds a wrong
 * setting; a missing file is no error, its default area `code` is shown. Exit 2, with the usage line on stderr, for any
 * argument other than `--json`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { agentWords, readFlowAgents } from '../lib/flow-config.mjs';
import { TargetError } from '../lib/slots.mjs';

export const USAGE = 'usage: agents.mjs [--json]';

function topOf(cwd) {
  const run = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return run.error || run.status !== 0 ? cwd : run.stdout.trim();
}

export function agentLines({ areas, roles }) {
  const lines = areas.map((area) => `area ${area.name} (${area.phase}; ${area.globs.join(', ')}): ${agentWords(area)}`);
  for (const role of roles) lines.push(`role ${role.name}: ${agentWords(role, 'role')}`);
  const none = areas.filter((area) => area.agent === null).map((area) => area.name);
  if (none.length) lines.push(`no agent for: ${none.join(', ')} -- the session builds that part itself and says so; it names no agent the list does not hold`);
  return lines;
}

export function main(argv, { cwd = process.cwd(), root, options = {}, out = process.stdout, err = process.stderr } = {}) {
  const json = argv.includes('--json');
  if (argv.some((arg) => arg !== '--json')) {
    err.write(`${USAGE}\n`);
    return 2;
  }
  let map;
  try {
    map = readFlowAgents(root ?? topOf(cwd), options);
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    err.write(`agents: ${error.message}\n`);
    return 1;
  }
  out.write(json ? `${JSON.stringify(map, null, 2)}\n` : `${agentLines(map).join('\n')}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
