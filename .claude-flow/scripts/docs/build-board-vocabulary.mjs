#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Writes the board vocabulary tables of .claude-flow/rules/flow/2-tickets/02-statuses.md, between its
 * `<!-- board-vocabulary:values:start -->` and `<!-- board-vocabulary:values:end -->` markers, from
 * config.flow.yaml as the scripts load it: statuses, priorities, efforts with their size bands, types and modes. It
 * also writes the lists the schemas take from it (schemaLists of lib/board-vocabulary.mjs) into their schemas.
 *
 *   node .claude-flow/scripts/docs/build-board-vocabulary.mjs
 *     Renders into the working tree's 02-statuses.md and schemas.
 *
 * Exit 0: written or unchanged. Exit 1: 02-statuses.md lacks a marker pair or holds one twice.
 * A vocabulary file in the working tree that breaks its schema stops it at import, as it stops every script that
 * imports the vocabulary.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VOCABULARY, applyVocabularyBlocks, schemaLists, vocabularyBlocks } from '../lib/board-vocabulary.mjs';
import { RULES_FOLDER } from '../lib/flow-folder.mjs';
import { schemaFileOf } from '../lib/typed.mjs';
import { ROOT } from '../lib/read-tickets.mjs';

const TARGET = `${RULES_FOLDER}/2-tickets/02-statuses.md`;

const fail = (message) => {
  console.error(`[build-board-vocabulary] ${message}`);
  process.exit(1);
};

function render(text, blocks) {
  const { content, missing } = applyVocabularyBlocks(text, blocks);
  if (missing.length > 0) {
    fail(
      `${TARGET} lacks the markers of: ${missing.join(', ')} -- each block stands between "<!-- board-vocabulary:<name>:start -->" and "<!-- board-vocabulary:<name>:end -->", once.`,
    );
  }
  return content;
}

const tableLines = (header, rows) => [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

// The Mode table follows the other tables; the mode itself is explained once, in 2-tickets/03-estimate.md.
function withModes(blocks, vocabulary) {
  if (!vocabulary.modes) return blocks;
  const { levels, default: base } = vocabulary.modes;
  const modes = tableLines(
    ['Mode', 'when'],
    levels.map((level) => [
      `\`${level}\``,
      level === base ? 'the default' : "on the operator's word",
    ]),
  );
  return { ...blocks, values: [blocks.values, '', ...modes].join('\n') };
}

const path = join(ROOT, TARGET);

const text = readFileSync(path, 'utf-8');
const content = render(text, withModes(vocabularyBlocks(), VOCABULARY));
if (content !== text) writeFileSync(path, content);
console.log(`[build-board-vocabulary] ${content === text ? 'unchanged' : 'wrote'} ${TARGET}`);

for (const name of new Set(schemaLists().map((list) => list.name))) {
  const file = schemaFileOf(name);
  const before = readFileSync(join(ROOT, file), 'utf-8');
  const schema = JSON.parse(before);
  for (const { at, values } of schemaLists().filter((list) => list.name === name)) at.slice(0, -1).reduce((node, key) => node[key], schema)[at.at(-1)] = values;
  const after = `${JSON.stringify(schema, null, 2)}\n`;
  if (after !== before) writeFileSync(join(ROOT, file), after);
  console.log(`[build-board-vocabulary] ${after === before ? 'unchanged' : 'wrote'} ${file}`);
}
