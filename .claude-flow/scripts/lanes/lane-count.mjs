#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Prints the number of lanes running on this machine: the live lane runners (a `<id>.pid` file in the runtime folder
 * whose process is `lane.mjs --lane <id>`) and the lanes starting (a `<id>.starting.json` file younger than STARTING_MS,
 * five minutes, of a lane not yet live).
 *
 *   node lane-count.mjs [<runtime folder>]
 *
 * <runtime folder>  the folder to count in; when empty or missing, FLOW_STATE; else `.claude-flow/runtime` of the
 *                   checkout this script sits in.
 *
 * Prints 1 when the count is 0 or cannot be taken. Each `ps` of a lane runner stops after two seconds (PS_TIMEOUT_MS
 * of lib/lane-pids.mjs). Always exits 0.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { machineLaneCount } from '../lib/lane-pids.mjs';
import { RUNTIME_FOLDER } from '../lib/runtime.mjs';

let count = 1;
try {
  const runtime = process.argv[2] || process.env.FLOW_STATE || join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), RUNTIME_FOLDER);
  const found = machineLaneCount(runtime);
  if (Number.isInteger(found) && found >= 1) count = found;
} catch {}
process.stdout.write(`${count}\n`);
