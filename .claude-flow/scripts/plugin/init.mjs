#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Takes the flow into the project, or keeps it in place. Outside the pull request it sets origin/HEAD from origin
 * where config.project.yaml names no base_branch, creates the coordination branch on origin, sets core.hooksPath once
 * the checkout tracks the flow's hook folder, removes a merged flow/init from origin and notes a board port it proposes
 * in this machine's ~/.config/claude-flow/boards.json and writes .claude-flow/config.local.yaml, with the external
 * reviewer agy commented out, where the main checkout has none and git ignores it (once the flow's .gitignore is
 * merged); every tracked file it changes comes by a pull request from the branch flow/init to the base branch, which
 * the operator merges: the flow's files (when run from a built plugin's payload), the git hook files, the ignore lines,
 * the flow's section in CLAUDE.md, the session hooks in .claude/settings.json, and the project files origin's base
 * lacks (config.project.yaml, config.tickets.yaml, the rule skeletons as plain Markdown). It replaces no file of the
 * project's.
 *
 * Run it from the top of the project's git working tree, the main checkout or a worktree of it, by the path of the
 * flow to bring: a built plugin's payload/.claude-flow/scripts/plugin/init.mjs for a first init or an update, the
 * project's own copy to keep the flow in place (that run brings no file of the flow's).
 *
 *   node <flow>/.claude-flow/scripts/plugin/init.mjs [--check] [--update-config]
 *
 *   (none)           Runs every step and changes only what its [init] lines name.
 *   --check          Writes nothing, git refs included: reads origin by git ls-remote and origin's base as the last
 *                    fetch has it, and marks each step it would run "would …". A rewound or damaged coordination
 *                    branch shows only in a run without it.
 *   --update-config  The pull request also adds to config.project.yaml and config.tickets.yaml, as origin's base
 *                    holds them, every key their template has and they lack, each with its comment. Run only on the
 *                    operator's yes; without it, a file's "present; never overwritten" line names the keys it lacks.
 *
 * Output: one "[init] <step>: …" line per step; a step left to the operator adds "[init]   left: <fix>", and all fixes
 * are listed again at the end; with --check a last line counts the steps marked "would". When the pull request laid
 * rule skeletons, the very last line says to check and adapt them.
 *
 * Exit codes:
 *   0  the flow's part is in place: nothing is left and, with --check, nothing would run.
 *   1  a refusal, which writes nothing (a platform other than Linux, not the top of a working tree, a flow without its
 *      managed.json or one that lists a path the flow does not own, a run from the project's own copy whose main
 *      checkout lacks flow-hook.mjs, a missing prerequisite such as gh, origin or Node); something left, such as the
 *      pull request waiting for its merge, so the run that opens it exits 1 too; with --check, a step marked "would";
 *      or an unexpected error.
 *   2  a wrong call: an argument other than --check and --update-config (a bare -- is dropped).
 */
import { FLOW_FOLDER, PROJECT_CONFIG_FILE, PROJECT_RULES_FOLDER, TICKETS_VOCABULARY_FILE } from '../lib/flow-folder.mjs';
import { mainCheckoutRoot } from '../lib/slots.mjs';

// the project is the main checkout of the working directory; outside any checkout the init takes the working directory
// itself, and refuses it in its own words.
const projectOf = (cwd) => {
  try {
    return mainCheckoutRoot(cwd);
  } catch {
    return cwd;
  }
};

const USAGE = `usage: init.mjs [--check] [--update-config]  (run from the top of the project's git working tree, by the path of the flow to bring: a built plugin's payload/${FLOW_FOLDER}/scripts/plugin/init.mjs for a first init or an update, the project's own copy to keep the flow in place; every tracked file it changes comes by a pull request from flow/init, which the operator merges, while origin/HEAD, the coordination branch, core.hooksPath, a merged flow/init's removal, the machine's board list and a missing, ignored config.local.yaml are set at once; the pull request brings ${PROJECT_CONFIG_FILE}, ${TICKETS_VOCABULARY_FILE} and the rule skeletons in ${PROJECT_RULES_FOLDER}/ only where origin's base lacks them; --check writes nothing and marks each step it would run "would"; --update-config adds to ${PROJECT_CONFIG_FILE} and ${TICKETS_VOCABULARY_FILE} every key their template has and they lack, on the operator's yes)`;
const args = process.argv.slice(2).filter((arg) => arg !== '--');

if (args.some((arg) => arg !== '--check' && arg !== '--update-config')) {
  process.stderr.write(`${USAGE}\n`);
  process.exitCode = 2;
} else {
  try {
    const root = projectOf(process.cwd());
    const { runInit } = await import('./init-steps.mjs');
    process.exitCode = runInit(root, { check: args.includes('--check'), updateConfig: args.includes('--update-config') });
  } catch (error) {
    process.stderr.write(`[init] ${String(error.message ?? error)}\n`);
    process.exitCode = 1;
  }
}
