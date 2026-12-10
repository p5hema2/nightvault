// managed by the flow -- an update replaces this file
/* The first use of the flow's state on a machine, a checkout or a worktree: one idempotent, cheap step the entry scripts
   take before they read anything. It sets the merge driver of the generated files in the repository's local
   configuration, and gives a lane's files an older flow wrote without their extension their name of today
   (renameRuntimeFiles); a problem it logs in one line and skips. */
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { LANE_FILES } from './lane-files.mjs';
import { isLaneProcess, readLanePid } from './lane-pids.mjs';
import { MERGE_DRIVER, NEW_FILES, migrateDriverConfig } from './names.mjs';
import { runtimeOf } from './runtime.mjs';
import { gitPaths } from './slots.mjs';
import { writeTyped } from './typed.mjs';

const done = new Set();

const RETIRED_RENAME = Object.freeze(['flow-local-instances.json.retired', NEW_FILES.retiredInstances]);
// A lane's files named with a ticket ID or a key after the kind: `<lane>.handback-<ID>`, `<lane>.filing.<key>`.
const KEYED = /^[^.]+\.(?:handback-[A-Za-z]+-[1-9][0-9]*|filing\.[A-Za-z0-9-]+|filing-end\.[A-Za-z0-9-]+)$/;

// The rest mark was three lines: the time, the ticket, then the JSON of the rest, whose phase was waiting unless named.
function restOf(text) {
  const [at, ticket, json] = text.split('\n');
  let more = {};
  try {
    more = json ? JSON.parse(json) : {};
  } catch {}
  return { phase: 'waiting', ...more, at, ticket };
}

// The older file takes today's name; where both stand, the one written last stays. Each file on its own: one that
// cannot be renamed is said and left; one another process renamed first is no problem.
function renamed(from, to, write = () => renameSync(from, to)) {
  try {
    if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs) rmSync(from, { force: true });
    else write();
  } catch (error) {
    if (error.code !== 'ENOENT') process.stderr.write(`[flow] ${from} keeps its name (${error.message})\n`);
  }
}

// A lane whose runner lives in another process: an older flow runs it, and lib/lane-files.mjs keeps its older names.
const runByOther = (runtime, lane) => {
  const runner = readLanePid(lane, runtime);
  return Boolean(runner) && runner.pid !== process.pid && isLaneProcess(runner.pid, lane);
};

/**
 * Gives the files an older flow wrote as JSON without the extension their name of today: a lane's files in runtime
 * (the rest mark becomes one JSON object), but those of a lane another process runs (runByOther), and the slot
 * registry's retired file in the common git dir. A git dir's own files keep an older name, which their readers take
 * while it is the only one (stateFileIn of lib/names.mjs): a worktree an older flow made runs that flow's scripts.
 */
export function renameRuntimeFiles({ runtime, commonDir, liveElsewhere = (lane) => runByOther(runtime, lane) }) {
  const kinds = Object.keys(LANE_FILES).filter((kind) => kind !== 'rest');
  const older = (existsSync(runtime) ? readdirSync(runtime) : []).filter(
    (name) => KEYED.test(name) || name.endsWith('.rest') || kinds.some((kind) => name.endsWith(`.${kind}`) && name.length > kind.length + 1),
  );
  const live = new Map();
  for (const name of older) {
    const lane = name.slice(0, name.indexOf('.'));
    if (!live.has(lane)) live.set(lane, liveElsewhere(lane));
    if (live.get(lane)) continue;
    const from = join(runtime, name);
    if (!name.endsWith('.rest')) renamed(from, `${from}.json`);
    else {
      renamed(from, `${from}.json`, () => {
        writeTyped(`${from}.json`, 'lane-rest', restOf(readFileSync(from, 'utf8')));
        rmSync(from, { force: true });
      });
    }
  }
  renamed(join(commonDir, RETIRED_RENAME[0]), join(commonDir, RETIRED_RENAME[1]));
}

export function migrateFlowState(dir = process.cwd()) {
  try {
    const paths = gitPaths(dir);
    if (!paths) return false;
    const key = `${paths.commonDir}\n${paths.gitDir}`;
    if (done.has(key)) return false;
    done.add(key);
    migrateDriverConfig(paths.root, MERGE_DRIVER);
    renameRuntimeFiles({ runtime: runtimeOf(dirname(paths.commonDir)), commonDir: paths.commonDir });
    return true;
  } catch (error) {
    process.stderr.write(`[flow] state migration skipped (${error.message})\n`);
    return false;
  }
}
