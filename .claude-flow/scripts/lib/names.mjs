// managed by the flow -- an update replaces this file
/* The flow's own identifiers in one place: environment variables, refs, state files, the merge driver and the tmux tag.
   Every other module takes them from here. */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';


export const envName = (key) => `FLOW_${key}`;

export const envOf = (key, env = process.env) => env[envName(key)];

export const flowEnv = (vars) =>
  Object.fromEntries(
    Object.entries(vars)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [envName(key), String(value)]),
  );

export const flowEnvEntries = (vars) => Object.entries(flowEnv(vars));

export const flowAssignments = (vars) => `${flowEnvEntries(vars).map(([key, value]) => `${key}=${value}`).join(' ')} `;

export const flowTmuxEnv = (vars) => flowEnvEntries(vars).flatMap(([key, value]) => ['-e', `${key}=${value}`]);

const namesOf = (key) => [envName(key)];

export const unsetFlowEnvArgv = (...keys) => keys.flatMap((key) => namesOf(key).flatMap((name) => ['-u', name]));

export function withoutFlowEnv(env, ...keys) {
  const drop = new Set(keys.flatMap(namesOf));
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.has(name)));
}

export const SEEN_REF = 'refs/flow/coordination-seen';
export const SEEN_JSON_RETIRED_REF = 'refs/flow/coordination-seen-json-retired';


export const MERGE_DRIVER = 'flow-generated';
export const TMUX_TAG = '@flow-board';

export const driverConfigArgs = () => [
  '-c',
  `merge.${MERGE_DRIVER}.name=generated`,
  '-c',
  `merge.${MERGE_DRIVER}.driver=true`,
];

export const DRIVER_WORDS = `-c merge.${MERGE_DRIVER}.driver=true`;


export const FILES = {
  lanes: 'flow-lanes.json',
  registry: 'flow-local-instances.json',
  mergeSlotSeen: 'flow-merge-slot-seen.json',
  agentTokens: 'flow-agent-tokens.json',
  gateProof: 'flow-gate-proof.json',
  gateCount: 'flow-gate-count',
  gateRan: 'flow-gate-ran',
  masterRunState: 'flow-master-run.json',
  masterRunLock: 'flow-master-run.lock.json',
  masterRunDir: 'flow-master-run',
  rebaseBase: 'flow-rebase-base.json',
  worktree: 'flow-worktree.json',
  lane: 'flow-lane.json',
};

export const NEW_FILES = {
  filing: 'flow-filing.json',
  retiredInstances: 'flow-local-instances.retired.json',
  mainPull: 'flow-main-pull.json',
  queueOwners: 'flow-queue-owners.json',
  setupHead: 'flow-setup-head',
  initGateLog: 'flow-init-gate.log',
};

export const QUEUE_OWNERS_FILE = NEW_FILES.queueOwners;

// A git dir's files an older flow wrote without .json, by their name today.
const OLDER_NAMES = Object.freeze({ [FILES.worktree]: 'flow-worktree', [FILES.rebaseBase]: 'flow-rebase-base', [FILES.lane]: 'flow-lane' });

// The path of a git dir's file: its name today, or the older one while only that stands. A worktree an older flow made
// keeps the older name, which that flow's scripts in it read.
export function stateFileIn(dir, name) {
  const today = join(dir, name);
  const older = Object.hasOwn(OLDER_NAMES, name) ? join(dir, OLDER_NAMES[name]) : null;
  return older && !existsSync(today) && existsSync(older) ? older : today;
}

const lstatOf = (path) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

export const readStateFile = (file, encoding = 'utf8') => readFileSync(file, encoding);
export const stateFileExists = (file) => lstatOf(file) !== null;
export const writeStateFile = (file, data, { flag = 'w' } = {}) => writeFileSync(file, data, { flag });
export const ensureStateDir = (dir) => mkdirSync(dir, { recursive: true });
export const removeStateFile = (file) => rmSync(file, { force: true, recursive: true });


export function migrateDriverConfig(root, driver) {
  const git = (args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  try {
    const key = `merge.${driver}`;
    if (git(['config', '--local', '--get', `${key}.driver`]).status === 0) return;
    git(['config', '--local', `${key}.name`, 'generated']);
    git(['config', '--local', `${key}.driver`, 'true']);
  } catch (error) {
    process.stderr.write(`[flow] the merge driver was not configured (${error.message})\n`);
  }
}
