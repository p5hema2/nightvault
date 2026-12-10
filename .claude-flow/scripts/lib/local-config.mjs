// managed by the flow -- an update replaces this file
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { LOCAL_CONFIG_FILE } from './flow-folder.mjs';
import { TargetError } from './slots.mjs';
import { TypedError, typedText } from './typed.mjs';
import { YamlError } from './yaml.mjs';

export { LOCAL_CONFIG_FILE };

export const localConfigFileOf = (root) => join(root, LOCAL_CONFIG_FILE);

// The first lines of a local config the flow writes: an IDE with YAML support checks it against its schema.
export const LOCAL_CONFIG_HEAD = `# yaml-language-server: $schema=schemas/config.local.schema.json
# ${LOCAL_CONFIG_FILE}: this machine's settings for this project; never committed.`;

// What the init writes where a checkout has no local config: the shipped `agy` as an external reviewer, commented out.
export const LOCAL_CONFIG_TEMPLATE = `${LOCAL_CONFIG_HEAD}

# external_reviewers: your second opinion at every review round (5-worker/11-review.md, "External reviewers").
# To ask agy (/flow:agy), remove the leading "# " of the next three lines and take the model \`agy models\` lists.
# external_reviewers:
#   - name: agy
#     command: node .claude-flow/scripts/lanes/agy.mjs --model gemini-4-neon-xhigh
`;

/** The local config's text, read through its schema (.claude-flow/schemas/config.local.schema.json): its keys as typed. */
export function parseLocalConfig(text, path = LOCAL_CONFIG_FILE) {
  let parsed;
  try {
    parsed = typedText(text, 'config.local', path);
  } catch (error) {
    if (error instanceof YamlError || error instanceof TypedError) throw new TargetError(error.message);
    throw error;
  }
  const names = (parsed.external_reviewers ?? []).map((entry) => entry.name.trim());
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) throw new TargetError(`${path}: \`external_reviewers\` names \`${twice}\` twice.`);
  return {
    path,
    ...(parsed.external_reviewers === undefined ? {} : { externalReviewers: parsed.external_reviewers.map(({ name, command }) => ({ name: name.trim(), command: command.trim() })) }),
    ...(parsed.limits === undefined ? {} : { limits: parsed.limits }),
  };
}

function readFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
  return parseLocalConfig(text, path);
}

// The external reviewers of the project's local config in `root`; no other file is read.
export function externalReviewers({ root } = {}) {
  const local = localConfigFileOf(root);
  const config = readFile(local);
  if (config?.externalReviewers) return { reviewers: config.externalReviewers, source: local, looked: local };
  return { reviewers: [], source: null, looked: local };
}
