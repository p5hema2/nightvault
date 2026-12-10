// managed by the flow -- an update replaces this file
import { hasFlowConfig } from './flow-config.mjs';
import { hookCommands, runHook } from './sandbox.mjs';
import { worktreeList } from './worktrees.mjs';

export const SWEEP_HOOK = 'sweep';
export const SWEEP_TIMEOUT_MS = 180_000;

export function sweepInstances(root, { list = worktreeList, run = runHook, warn = (line) => process.stderr.write(`${line}\n`), env = process.env } = {}) {
  if (!hasFlowConfig(root)) return { status: 'skipped', code: 0 };
  try {
    hookCommands(SWEEP_HOOK, { root });
  } catch (error) {
    warn(`the sweep was not run: ${error?.message ?? error}`);
    return { status: 'refused', code: 1 };
  }
  const live = list(root);
  if (!live?.length) {
    warn(`the sweep was not run: git cannot list the worktrees of ${root}, so what they own cannot be told`);
    return { status: 'refused', code: 1 };
  }
  const paths = live.map((entry) => (typeof entry === 'string' ? entry : entry.path)).filter(Boolean);
  const result = run(SWEEP_HOOK, { root, cwd: root, env, input: `${paths.join('\n')}\n`, timeout: SWEEP_TIMEOUT_MS });
  if (result.ok) return { status: 'swept', code: 0 };
  warn(`the sweep (${result.command}) ${result.failure}${result.line ? `: ${result.line}` : ''}`);
  return { status: 'failed', code: result.status || 1 };
}
