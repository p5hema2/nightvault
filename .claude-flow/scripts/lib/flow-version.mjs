// managed by the flow -- an update replaces this file
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MANAGED_FILE, SCRIPTS_FOLDER } from './flow-folder.mjs';
import { readTyped } from './typed.mjs';

export const MANIFEST = join(SCRIPTS_FOLDER, 'plugin', 'manifest.json');

const orNull = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};

// The record that names the flow a tree runs: its `.claude-flow/managed.json` where it holds one (the plugin's payload,
// a project the flow was laid into), else the manifest of the flow's own repository. null when it cannot be read.
export function flowRecord(flowRoot) {
  const managed = join(flowRoot, MANAGED_FILE);
  if (existsSync(managed)) return orNull(() => JSON.parse(readFileSync(managed, 'utf8')));
  return orNull(() => readTyped(join(flowRoot, MANIFEST), 'manifest'));
}

const textOf = (value) => (typeof value === 'string' && value !== '' ? value : null);

export function flowVersion(flowRoot) {
  return { version: textOf(flowRecord(flowRoot)?.version) };
}

export const flowName = (flowRoot) => textOf(flowRecord(flowRoot)?.name);

export const flowVersionText = (flow) => flow?.version ?? 'version unknown';
