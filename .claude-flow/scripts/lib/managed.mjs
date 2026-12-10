// managed by the flow -- an update replaces this file
// The flow's managed files: the files the flow lays into a project and an update replaces. Each carries one line that
// says so, as a comment of its kind, and `.claude-flow/managed.json` (MANAGED_FILE) lists them.
import { basename, extname } from 'node:path';

import { MANAGED_FILE } from './flow-folder.mjs';

export { MANAGED_FILE };

export const MANAGED_LINE = 'managed by the flow -- an update replaces this file';

// The comment of each kind of file the flow ships, by its extension. A JSON file has none, and an SVG image's XML
// comment may not hold the line's `--`: both take no line.
const COMMENTS = Object.freeze({
  '.mjs': ['// ', ''],
  '.cjs': ['// ', ''],
  '.js': ['// ', ''],
  '.yaml': ['# ', ''],
  '.yml': ['# ', ''],
  '.sh': ['# ', ''],
  '.css': ['/* ', ' */'],
  '.html': ['<!-- ', ' -->'],
  '.md': ['<!-- ', ' -->'],
});
const WITHOUT_COMMENT = new Set(['.json', '.svg']);
// The ignore and attribute files of git, ripgrep and fd, named by their whole name: each takes a `#` comment.
const COMMENTED_NAMES = new Set(['.gitignore', '.gitattributes', '.ignore']);

const BOM = '\uFEFF';
const SHEBANG = /^#!/;
// The first line that must stay first: a shebang, an HTML page's doctype.
const PREAMBLE = /^(?:#!|<!doctype\s)/i;

// The comment that holds the managed line in `file`: [open, close]; null for a kind that takes no line (JSON, SVG);
// undefined for a kind the flow knows no comment of. A file without an extension that starts with a shebang is a
// shell script (a git hook file).
export function managedCommentOf(file, text = '') {
  if (COMMENTED_NAMES.has(basename(file))) return ['# ', ''];
  const kind = extname(file).toLowerCase();
  if (WITHOUT_COMMENT.has(kind)) return null;
  if (COMMENTS[kind]) return COMMENTS[kind];
  if (kind === '' && SHEBANG.test(text)) return ['# ', ''];
  return undefined;
}

const lineEnd = (text) => (/^[^\n]*\r\n/.test(text) ? '\r\n' : '\n');

// Where the line goes: the index in `text` it is put at. After the shebang or doctype, after the frontmatter of a Markdown
// file, else at the top.
function placeOf(file, text) {
  const firstEnd = text.indexOf('\n');
  if (PREAMBLE.test(text)) return firstEnd === -1 ? text.length : firstEnd + 1;
  if (extname(file).toLowerCase() === '.md' && /^---\r?\n/.test(text)) {
    const close = /^---[ \t]*\r?$/m;
    const rest = text.slice(firstEnd + 1);
    const found = close.exec(rest);
    if (found) {
      const end = firstEnd + 1 + found.index + found[0].length;
      return text[end] === '\n' ? end + 1 : end;
    }
  }
  return 0;
}

// The text of `file` with the managed line put in: the same text for a kind that takes none, null for a kind the flow
// knows no comment of. Nothing else of the text changes.
export function withManagedLine(file, source) {
  // A byte order mark stays first, before whatever line comes first.
  const mark = source.startsWith(BOM) ? BOM : '';
  const text = source.slice(mark.length);
  const comment = managedCommentOf(file, text);
  if (comment === null) return source;
  if (comment === undefined) return null;
  const eol = lineEnd(text);
  const line = `${comment[0]}${MANAGED_LINE}${comment[1]}${eol}`;
  const at = placeOf(file, text);
  const before = text.slice(0, at);
  const joint = before !== '' && !before.endsWith('\n') ? eol : '';
  return `${mark}${before}${joint}${line}${text.slice(at)}`;
}
