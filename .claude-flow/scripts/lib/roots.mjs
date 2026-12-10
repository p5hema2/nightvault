// managed by the flow -- an update replaces this file
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOW_FOLDER, SCRIPTS_FOLDER } from './flow-folder.mjs';
import { mainCheckoutRoot } from './slots.mjs';

export function sameFolder(a, b) {
  if (!a || !b) return false;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
}

export function makeRoots(flowRoot, { env = process.env } = {}) {
  const projectRoot = () => flowRoot;
  const mainRoot = () => mainCheckoutRoot(flowRoot, env);
  const startRoot = () => flowRoot;

  // A path in the flow's folder stands as given; any other is one inside the scripts' folder.
  const flowFile = (rel) => (rel.startsWith(`${FLOW_FOLDER}/`) ? rel : `${SCRIPTS_FOLDER}/${rel}`);
  const flowScript = (rel) => join(flowRoot, flowFile(rel));
  const flowCommand = (rel) => `node ${flowFile(rel)}`;
  const flowPath = (rel) => rel;
  const importProject = async (rel, fallback) => {
    const file = join(flowRoot, rel);
    return existsSync(file) ? import(pathToFileURL(file).href) : fallback;
  };

  return { flowRoot, projectRoot, mainRoot, startRoot, flowScript, flowFile, flowCommand, flowPath, importProject };
}

export const FLOW_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const roots = makeRoots(FLOW_ROOT);

export const { projectRoot, mainRoot, startRoot, flowScript, flowFile, flowCommand, flowPath, importProject } = roots;
