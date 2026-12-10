// managed by the flow -- an update replaces this file
import { basename, dirname, join, resolve } from 'node:path';

import { RUNTIME_FOLDER } from './flow-folder.mjs';

export { RUNTIME_FOLDER };
const RUNTIME_PARTS = Object.freeze(RUNTIME_FOLDER.split('/'));

export function runtimeOf(root) {
  return join(root, RUNTIME_FOLDER);
}

// The checkout whose runtime folder `path` is, or null when `path` is no runtime folder.
export function rootOfRuntime(path) {
  let dir = resolve(String(path));
  for (const part of [...RUNTIME_PARTS].reverse()) {
    if (basename(dir) !== part) return null;
    dir = dirname(dir);
  }
  return dir;
}
