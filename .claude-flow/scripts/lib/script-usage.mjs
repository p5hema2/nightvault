// managed by the flow -- an update replaces this file
/**
 * The usage a flow script prints: the text of its JSDoc header, the `/** … *\/` block it opens with (after a `#!`
 * line and `//` lines, such as the managed line the plugin's build adds), so that how a script is called is written
 * once, on top of it. A library with no command line of its own.
 *
 * Exports:
 * - headerText(source): the JSDoc block a script's source opens with, without its comment marks and the empty lines
 *   around it; '' when the source opens with anything else, so a later function's JSDoc is never taken for it.
 * - headerUsage(url): headerText of the file at the `file:` URL `url`, a script's own `import.meta.url`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HEADER = /^(?:#![^\n]*\n)?(?:[ \t]*(?:\/\/[^\n]*)?\n)*[ \t]*\/\*\*([\s\S]*?)\*\//;

export function headerText(source) {
  const block = HEADER.exec(String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'));
  if (!block) return '';
  const lines = block[1].split('\n').map((line, i) => (i === 0 ? line.trim() : line.replace(/^\s*\* ?/, '').trimEnd()));
  while (lines.length && lines[0] === '') lines.shift();
  while (lines.length && lines.at(-1) === '') lines.pop();
  return lines.join('\n');
}

export const headerUsage = (url) => headerText(readFileSync(fileURLToPath(url), 'utf8'));
