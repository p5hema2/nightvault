// managed by the flow -- an update replaces this file
export const MARKER_START = '<!-- docs-map:start -->';
export const MARKER_END = '<!-- docs-map:end -->';

export function readDocFrontmatter(content) {
  const lines = content.split('\n');
  if (lines[0] !== '---') return { fields: {}, present: false, body: lines };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { fields: {}, present: false, body: lines };

  const fields = {};
  let lastKey = null;
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    if (!line.trim()) continue;

    const blockItem = /^\s+-\s*(.*)$/.exec(line);
    if (blockItem && lastKey) {
      if (!Array.isArray(fields[lastKey])) fields[lastKey] = [];
      fields[lastKey].push(stripQuotes(blockItem[1].trim()));
      continue;
    }

    const m = /^([a-zA-Z][a-zA-Z0-9_-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rawValue] = m;
    const raw = rawValue.trim();
    lastKey = key;
    if (raw === '') {
      fields[key] = '';
    } else if (raw.startsWith('[')) {
      fields[key] = readInlineList(raw);
    } else {
      fields[key] = stripQuotes(raw);
    }
  }

  return { fields, present: true, body: lines.slice(end + 1) };
}

function stripQuotes(raw) {
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length > 1) return raw.slice(1, -1).replace(/''/g, "'");
  return raw;
}

function readInlineList(raw) {
  const inner = raw.replace(/^\[/, '').replace(/\]$/, '').trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((s) => stripQuotes(s.trim()))
    .filter(Boolean);
}

export function applyMarkerBlock(content, inner) {
  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { content, found: false };
  }
  const before = content.slice(0, startIdx);
  const after = content.slice(endIdx + MARKER_END.length);
  const block = `${MARKER_START}\n${inner}\n${MARKER_END}`;
  return { content: `${before}${block}${after}`, found: true };
}
