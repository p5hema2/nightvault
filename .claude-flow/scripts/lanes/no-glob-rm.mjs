#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * PreToolUse hook on Bash. It refuses a command before Claude Code stops the session at a permission dialog that
 * only a person can answer, a dialog that shows even under bypass permissions.
 *
 * Run by Claude Code as `node .claude-flow/scripts/lanes/no-glob-rm.mjs`, with the hook's JSON on stdin. It reads
 * `tool_input.command`.
 *
 * It runs two checks, in this order:
 * - `$$` directly before `(`, `{` or `[`, anywhere in the raw text: in a here-document, a quoted string, a comment,
 *   or after a backslash. Claude Code's shell parser cannot read it.
 * - An `rm` or `rmdir` whose target holds an unquoted glob (`*`, `?`, `[`), an expansion (`$X`, `${X}`, `$1`,
 *   `$(…)`, `$((…))`, backticks, `<(…)`, also inside double quotes) or a leading `~`. Claude Code's removal guard
 *   cannot resolve such a target. The check finds the rm in a chain or a pipe, after variable assignments and shell
 *   keywords, called by a path, behind sudo, env, nice, timeout, command, builtin, exec or nohup, inside `$(…)`,
 *   backticks or `<(…)`, and up to five levels deep in eval and `bash|sh|zsh|dash|ksh -c`.
 *
 * It parses the command and never runs or rewrites it. It skips here-document bodies, single-quoted text, quoted
 * globs, options before `--` and redirection targets. It reads no environment, so it holds with or without
 * FLOW_LANE. no-glob-rm.test.mjs pins the forms measured on Claude Code, with their verdicts.
 *
 * Exit codes:
 *   0  let through: nothing found, input that is no JSON or holds no string command, or a command it cannot
 *      parse (Claude Code's guard then asks).
 *   2  refused. stderr names the form and the safe way: for `$$`, the Write tool and `node <file>`, or
 *      `git commit -F <file>`; for rm, literal paths or a Node `fs.rmSync` of the folder. It ends with the rule,
 *      `5-worker/06-session.md#never-waiting-for-a-person`.
 */
import { readFileSync } from 'node:fs';

import { split } from './shell-words.mjs';

const RULE = '.claude-flow/rules/flow/5-worker/06-session.md#never-waiting-for-a-person';
const REMOVERS = new Set(['rm', 'rmdir']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time']);
const WRAPPERS = new Map([
  ['sudo', new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-U'])],
  ['env', new Set(['-u', '-C', '-S', '--unset', '--chdir'])],
  ['nice', new Set(['-n'])],
  ['timeout', new Set(['-s', '-k', '--signal', '--kill-after'])],
  ['command', new Set()],
  ['builtin', new Set()],
  ['exec', new Set(['-a'])],
  ['nohup', new Set()],
]);

function unresolvedTarget(cmd, depth) {
  let k = 0;
  while (k < cmd.length) {
    const w = cmd[k].text;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || KEYWORDS.has(w)) {
      k++;
      continue;
    }
    const takesArg = WRAPPERS.get(w.split('/').pop());
    if (!takesArg || cmd[k].risky) break;
    const wrapper = w.split('/').pop();
    for (k++; k < cmd.length; k++) {
      const opt = cmd[k].text;
      if (wrapper === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(opt)) continue;
      if (!opt.startsWith('-') || opt === '-') break;
      if (opt === '--') {
        k++;
        break;
      }
      if (takesArg.has(opt)) k++;
    }
    if (wrapper === 'timeout') k++;
  }
  if (k >= cmd.length || cmd[k].risky) return null;
  const name = cmd[k].text.split('/').pop();
  const rest = cmd.slice(k + 1);
  if (REMOVERS.has(name)) {
    let options = true;
    for (const word of rest) {
      if (options && word.text === '--') options = false;
      else if (options && word.text.startsWith('-') && word.text.length > 1) continue;
      else if (word.risky) return word.text;
    }
    return null;
  }
  if (depth > 4) return null;
  if (name === 'eval') return check(rest.map((w) => w.text).join(' '), depth + 1);
  if (SHELLS.has(name)) {
    const flag = rest.findIndex((w) => /^-[A-Za-z]*c[A-Za-z]*$/.test(w.text));
    const script = flag < 0 ? undefined : rest.slice(flag + 1).find((w) => !w.text.startsWith('-'));
    if (script) return check(script.text, depth + 1);
  }
  return null;
}

function check(src, depth = 0) {
  for (const cmd of split(src)) {
    const target = unresolvedTarget(cmd, depth);
    if (target !== null) return target;
  }
  return null;
}

const UNREADABLE = /\$\$[({[]/;

function unreadable(command) {
  return UNREADABLE.exec(command)?.[0] ?? null;
}

function refuseUnreadable(form) {
  process.stderr.write(
    `Refused before the CLI asks: the command holds \`${form}\`, \`$$\` directly before \`(\`, \`{\` or \`[\` ` +
      "(Playwright's `page.$$(…)` is the usual one), which Claude Code's shell parser cannot read wherever it stands -- " +
      'in a quoted here-document, a quoted string or a comment too. Its removal check then stops this session at a ' +
      "dialog until a person answers it, bypass permissions or not, and the dialog alone notifies the operator's phone. " +
      'Write the script with the Write tool as a file and run it (`node <file>`); for a commit message, write it with ' +
      `the Write tool and commit with \`git commit -F <file>\`. (${RULE})\n`,
  );
  process.exit(2);
}

let target = null;
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const command = input?.tool_input?.command;
  if (typeof command === 'string') {
    const form = unreadable(command);
    if (form !== null) refuseUnreadable(form);
    target = check(command);
  }
} catch {
  process.exit(0);
}
if (target === null) process.exit(0);

const plain = /^((?:[\w.-]+\/)*[\w.-]+)\/\*$/.exec(target)?.[1];
const folder = plain && !plain.split('/').some((part) => part === '.' || part === '..') ? plain : '<folder>';
process.stderr.write(
  `Refused before the CLI asks: the removal target \`${target}\` is a glob, a variable, a command substitution or ` +
    "`~`, which Claude Code's removal guard cannot resolve, so it stops this session at a dialog until a person " +
    'answers it, bypass permissions or not. Remove literal paths instead (`rm -f shots/a.png shots/b.png`), or ' +
    'clear a folder with Node, which removes it whole, subfolders and dotfiles included, relative to the directory ' +
    `the command runs in: \`node -e "const fs=require('fs');fs.rmSync('${folder}',{recursive:true,force:true});` +
    `fs.mkdirSync('${folder}',{recursive:true})"\` -- for some of its files, filter \`fs.readdirSync('${folder}')\` ` +
    `and \`fs.rmSync\` each. (${RULE})\n`,
);
process.exit(2);
