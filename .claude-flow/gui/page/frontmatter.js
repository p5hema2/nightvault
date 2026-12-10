// managed by the flow -- an update replaces this file

function readList(raw) {
  const inner = raw.replace(/^\[/, '').replace(/\]$/, '');
  const out = [];
  let buffer = '';
  let inQuote = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "'") {
      if (inQuote && inner[i + 1] === "'") {
        buffer += "'";
        i++;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (c === ',' && !inQuote) {
      out.push(buffer.trim());
      buffer = '';
      continue;
    }
    buffer += c;
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out.filter(Boolean);
}

export function splitTicket(text) {
  const source = String(text ?? '');
  const lines = source.split('\n');
  if (lines[0] !== '---') return { ok: false, fields: {}, body: source };
  let offset = lines[0].length + 1;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') {
      end = i;
      break;
    }
    offset += lines[i].length + 1;
  }
  if (end === -1) return { ok: false, fields: {}, body: source };
  const fields = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const match = /^([a-zA-Z][a-zA-Z0-9_]*):\s*(.*)$/.exec(line);
    if (!match) continue;
    const raw = match[2].trim();
    if (raw.startsWith('[')) fields[match[1]] = readList(raw);
    else if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) fields[match[1]] = raw.slice(1, -1).replace(/''/g, "'");
    else fields[match[1]] = raw;
  }
  return { ok: true, fields, body: source.slice(offset + '---\n'.length) };
}
