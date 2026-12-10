// managed by the flow -- an update replaces this file
const SPECIAL = /[.+^$()|[\]\\]/;
const NAME_CHAR = '[^/\\n\\r\\u2028\\u2029]';

function alternatives(glob, from) {
  const parts = [''];
  let at = from;
  for (; at < glob.length; at++) {
    const c = glob[at];
    if (c === '}') return { parts, end: at };
    if (c === ',') parts.push('');
    else parts[parts.length - 1] += c;
  }
  return null;
}

function toSource(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const before = i === 0 || glob[i - 1] === '/';
      if (before && glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') out += `${NAME_CHAR}*`;
    else if (c === '?') out += NAME_CHAR;
    else if (c === '{') {
      const found = alternatives(glob, i + 1);
      if (found === null) out += '\\{';
      else {
        out += `(?:${found.parts.map(toSource).join('|')})`;
        i = found.end;
      }
    } else if (SPECIAL.test(c)) out += `\\${c}`;
    else out += c;
  }
  return out;
}

export function globRegExp(glob) {
  return new RegExp(`^${toSource(glob)}$`);
}

export function globRule(list) {
  const include = [];
  const exclude = [];
  for (const entry of list) {
    if (entry.startsWith('!')) exclude.push(globRegExp(entry.slice(1)));
    else include.push(globRegExp(entry));
  }
  return { include, exclude };
}

export function matchesRule(path, rule) {
  return rule.include.some((pattern) => pattern.test(path)) && !rule.exclude.some((pattern) => pattern.test(path));
}

export const leftOut = (path, rule) => rule.exclude.some((pattern) => pattern.test(path));
