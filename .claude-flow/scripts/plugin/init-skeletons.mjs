// managed by the flow -- an update replaces this file
import { posix } from 'node:path';

import { DOC_ROLES } from '../lib/flow-config.mjs';
import { PROJECT_RULES_FOLDER, RULES_FOLDER } from '../lib/flow-folder.mjs';

// The project's rules: the five document roles the init lays a skeleton for, each at its file in the project's rules
// folder. The template of config.project.yaml names them there; architecture, designs and requirements it leaves
// unnamed, and the init lays nothing for them.
export const RULE_PATHS = Object.freeze({
  coding_standards: `${PROJECT_RULES_FOLDER}/CODING-STANDARDS.md`,
  architecture_goal: `${PROJECT_RULES_FOLDER}/ARCHITECTURE-GOAL.md`,
  testing: `${PROJECT_RULES_FOLDER}/TESTING.md`,
  deploy: `${PROJECT_RULES_FOLDER}/DEPLOY.md`,
  planning: `${PROJECT_RULES_FOLDER}/PLANNING.md`,
});
export const RULE_ROLES = Object.freeze(Object.keys(RULE_PATHS));

// Where the flow's own rules stand seen from a skeleton in the project's rules folder.
const FLOW_RULES = posix.relative(PROJECT_RULES_FOLDER, RULES_FOLDER);

// Each skeleton holds only what the project fills: a title, a line on what the document holds and its headings, each
// with a line on what goes under it. What holds for every project stands in the flow's rules.
const SKELETONS = Object.freeze({
  coding_standards: {
    body: [
      '# Coding standards',
      '',
      "How code is written in this project. The flow's skills and agents read it before they build anything.",
      '',
      '## Who builds which part',
      '',
      'The parts of the code are the areas of `paths.areas` in `.claude-flow/config.project.yaml`, each named by the agent',
      'that builds it. For each area: what it holds, and the steps a slice adds to it — a design before a visible change, a',
      'check in the browser after it.',
      '',
      '## Everywhere',
      '',
      'The rules every language and folder follows: names, formatting, the linter, what one commit holds.',
      '',
      '## The design source',
      '',
      'Where the draft of a visible change comes from, and what an implementation is measured against.',
    ],
  },
  architecture_goal: {
    body: [
      '# Architecture goal',
      '',
      "A ticket's session asks the operator only the questions this document calls architecture, and decides every other",
      'one by it.',
      '',
      '## What is an architecture decision',
      '',
      `The questions this project adds to the flow's list of architecture decisions, or takes out of it`,
      `([who decides what](${FLOW_RULES}/5-worker/07-analyse.md#who-decides-what)).`,
      '',
      '## How the rest is decided',
      '',
      'The principles, the weightiest first, that settle every other technical question.',
      '',
      '## Where a decision is recorded',
      '',
      'Where an architecture decision is written down once it is made.',
    ],
  },
  testing: {
    body: [
      '# Testing',
      '',
      'Which command runs what. A session runs tests and builds only through the commands named here.',
      '',
      '## The commands',
      '',
      '| Command | Runs |',
      '| --- | --- |',
      '| | |',
      '',
      '## The gate',
      '',
      'What the gate, `git_hooks.pre-push` of `.claude-flow/config.project.yaml`, runs on the full path, and what it checks',
      `on the docs path ([Rebase and gate in the slot](${FLOW_RULES}/5-worker/16-slot-and-gate.md#the-gate)).`,
      '',
      '## The hook steps',
      '',
      'What `pre-commit` and `commit-msg` of `git_hooks` run, and how long they take.',
      '',
      '## The local instance',
      '',
      "How a worktree's instance starts, what it serves and how it is reset: `instance_up`, `instance_down` and",
      '`instance_reset` of `config.project.yaml`.',
      '',
      '## Screenshots',
      '',
      'Which changes need a screenshot in the ticket (`paths.ui` of `config.project.yaml`), and at which widths.',
    ],
  },
  deploy: {
    body: [
      '# Deploy',
      '',
      '## The environments',
      '',
      '| Environment | Address | Deployed by |',
      '| --- | --- | --- |',
      '| | | |',
      '',
      '## What the code owes an older version',
      '',
      'What a change keeps working for a version that still runs while the new one rolls out: stored data, an older',
      'client, a link already shared.',
    ],
  },
  planning: {
    body: [
      '# Planning',
      '',
      "How this project plans its work. The flow's skills read it as prose before they cut tickets or fill pools, and ask",
      'the operator only for what it does not say.',
      '',
      '## How the work is cut',
      '',
      'Vertical (a feature end to end), horizontal (a layer or a part at a time) or mixed, and why.',
      '',
      '## The pools',
      '',
      'How the pools are laid out — per block, per stream of blocks, per person, or both — and the people who take them.',
      '',
      '## Designs and versions',
      '',
      'When the designs come against the versions: ahead of the version that builds them, with it, or after its function.',
      '',
      '## Accepting a version',
      '',
      'Who accepts a version, against what, and what happens to the tickets it did not finish.',
    ],
  },
});

for (const role of RULE_ROLES) {
  if (!Object.hasOwn(DOC_ROLES, role)) throw new Error(`init-skeletons: ${role} is no document role`);
  if (!SKELETONS[role]) throw new Error(`init-skeletons: the rule role ${role} has no skeleton`);
}

/** Whether `file`, a path from the project's root, lies in the project's rules folder, where the init lays skeletons. */
export const inRulesFolder = (file) => typeof file === 'string' && posix.normalize(file).startsWith(`${PROJECT_RULES_FOLDER}/`);

/** The skeleton of a rule role: plain Markdown, its title and headings, each with a line on what the project writes there. */
export function skeletonText(role) {
  const skeleton = SKELETONS[role];
  if (!skeleton) throw new Error(`init-skeletons: no skeleton for the role ${role}`);
  return `${skeleton.body.join('\n')}\n`;
}

/**
 * A part for each rule role `docs` names in the project's rules folder whose file `read` lacks (null); a path that names
 * a folder gets none, and two roles that name one path get one.
 */
export function skeletonParts({ docs, read }) {
  const parts = [];
  const laid = new Set();
  for (const role of RULE_ROLES) {
    const file = docs?.[role];
    if (!inRulesFolder(file) || file.endsWith('/')) continue;
    const path = posix.normalize(file);
    if (laid.has(path) || read(file) !== null) continue;
    laid.add(path);
    parts.push({ kind: 'skeleton', role, file, text: skeletonText(role) });
  }
  return parts;
}
