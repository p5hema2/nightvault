// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FLOW_CONFIG_FILE, commandEnv, hasFlowConfig, isSet, readFlowConfig, shellArgv } from './flow-config.mjs';

// The recommended length of a commit subject's first line: ticket-set.mjs words its own subjects by it. No check
// holds a message to it; a length the project enforces is its git_hooks.commit-msg's.
export const SUBJECT_LIMIT = 100;
const HOOK_TIMEOUT_MS = 60 * 1000;
const NOT_RUN_STATUS = 126;

const clean = (text) => String(text ?? '').trim();

export function commitMessageHook(root) {
  try {
    if (!hasFlowConfig(root)) return null;
    const command = readFlowConfig(root).gitHooks['commit-msg'];
    return isSet(command) ? command : null;
  } catch {
    return null;
  }
}

export function checkCommitMessage(root, message, { spawn = spawnSync, timeout = HOOK_TIMEOUT_MS, env = process.env } = {}) {
  const command = commitMessageHook(root);
  if (command === null) return { checked: 'none', ok: true, output: '' };
  const folder = mkdtempSync(join(tmpdir(), 'flow-commit-msg-'));
  try {
    const file = join(folder, 'COMMIT_EDITMSG');
    writeFileSync(file, `${String(message).replace(/\n+$/, '')}\n`);
    const [program, ...rest] = [...shellArgv(command, 'git_hooks.commit-msg', readFlowConfig(root).shell_prelude), file];
    const run = spawn(program, rest, {
      cwd: root,
      env: { ...commandEnv(env, root), FLOW_GIT_HOOK: 'commit-msg' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
    const output = clean(`${run.stdout ?? ''}\n${run.stderr ?? ''}`);
    const why = run.error?.message ?? (run.signal ? `ended by ${run.signal}` : run.status >= NOT_RUN_STATUS ? `exit ${run.status}${output ? `: ${output.split('\n').pop()}` : ''}` : null);
    if (why !== null) return { checked: 'hook', ok: false, failed: true, output: `the commit-msg command of ${FLOW_CONFIG_FILE} could not run to its end (${why})` };
    return { checked: 'hook', ok: run.status === 0, output };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function hookProblems(output) {
  const marked = String(output)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('✖') && !/found \d+ problems/.test(line))
    .map((line) => line.replace(/^✖\s*/, ''));
  if (marked.length) return marked;
  const tail = String(output).split('\n').filter((line) => line.trim() !== '').slice(-8);
  return tail.length ? tail : ['the hook printed nothing'];
}
