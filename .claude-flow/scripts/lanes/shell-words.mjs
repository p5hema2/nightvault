// managed by the flow -- an update replaces this file
export class Unparsed extends Error {}

function closeParen(src, open) {
  let depth = 0;
  const heredocs = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (c === "'") {
      i = src.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (c === '"') {
      for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === '\\') i++;
    } else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const here = /^<<(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|([^\s;&|()<>]+))/.exec(src.slice(i));
      if (!here) continue;
      heredocs.push({ delimiter: here[2] ?? here[3] ?? here[4].replace(/\\/g, ''), dash: here[1] === '-' });
      i += here[0].length - 1;
    } else if (c === '\n') {
      for (const { delimiter, dash } of heredocs.splice(0)) {
        for (;;) {
          if (i + 1 >= src.length) throw new Unparsed();
          let end = src.indexOf('\n', i + 1);
          if (end < 0) end = src.length;
          const line = src.slice(i + 1, end);
          i = end;
          if ((dash ? line.replace(/^\t+/, '') : line) === delimiter) break;
        }
      }
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  throw new Unparsed();
}

export function split(src, out = []) {
  let cmd = [];
  let word = null;
  let redirect = null;
  const heredocs = [];
  const start = () => (word ??= { text: '', risky: false });
  const endWord = () => {
    if (!word) return;
    if (redirect === 'target') redirect = null;
    else if (redirect !== null) {
      heredocs.push({ delimiter: word.text, dash: redirect === 'dash' });
      redirect = null;
    } else cmd.push(word);
    word = null;
  };
  const endCmd = () => {
    endWord();
    if (cmd.length) out.push(cmd);
    cmd = [];
  };
  const dollar = (i) => {
    const next = src[i + 1];
    if (next === '(') {
      const end = closeParen(src, i + 1);
      if (src[i + 2] !== '(') split(src.slice(i + 2, end - 1), out);
      word.text += src.slice(i, end);
      word.risky = true;
      return end;
    }
    if (next === '{') {
      const end = src.indexOf('}', i);
      if (end < 0) throw new Unparsed();
      word.text += src.slice(i, end + 1);
      word.risky = true;
      return end + 1;
    }
    const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(src.slice(i + 1));
    if (!name) {
      word.text += '$';
      return i + 1;
    }
    word.text += '$' + name[0];
    word.risky = true;
    return i + 1 + name[0].length;
  };
  const backtick = (i) => {
    let j = i + 1;
    while (j < src.length && src[j] !== '`') j += src[j] === '\\' ? 2 : 1;
    if (j >= src.length) throw new Unparsed();
    split(src.slice(i + 1, j), out);
    word.text += src.slice(i, j + 1);
    word.risky = true;
    return j + 1;
  };
  const skipHeredocs = (i) => {
    for (const { delimiter, dash } of heredocs.splice(0)) {
      for (;;) {
        if (i >= src.length) return i;
        let end = src.indexOf('\n', i);
        if (end < 0) end = src.length;
        const line = src.slice(i, end);
        i = end + 1;
        if ((dash ? line.replace(/^\t+/, '') : line) === delimiter) break;
      }
    }
    return i;
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] !== '\n') start().text += src[i + 1] ?? '';
      i += 2;
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end < 0) throw new Unparsed();
      start().text += src.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      start();
      for (i++; src[i] !== '"'; ) {
        if (i >= src.length) throw new Unparsed();
        if (src[i] === '\\' && '$`"\\\n'.includes(src[i + 1])) {
          if (src[i + 1] !== '\n') word.text += src[i + 1];
          i += 2;
        } else if (src[i] === '$') i = dollar(i);
        else if (src[i] === '`') i = backtick(i);
        else word.text += src[i++];
      }
      i++;
    } else if (c === '$') {
      start();
      if (src[i + 1] === "'") {
        let j = i + 2;
        while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1;
        if (j >= src.length) throw new Unparsed();
        word.text += src.slice(i + 2, j);
        i = j + 1;
      } else i = dollar(i);
    } else if (c === '`') {
      start();
      i = backtick(i);
    } else if (c === '#' && !word) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '\n') {
      endCmd();
      i = skipHeredocs(i + 1);
    } else if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else if ((c === '<' || c === '>') && src[i + 1] === '(') {
      const end = closeParen(src, i + 1);
      split(src.slice(i + 2, end - 1), out);
      start().text += src.slice(i, end);
      word.risky = true;
      i = end;
    } else if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
      if (word && /^\d+$/.test(word.text)) word = null;
      endWord();
      const op = /^(?:<<<|<<-|<<|&>>|&>|>>|>&|<&|>\||<>|<|>)/.exec(src.slice(i))[0];
      redirect = op === '<<' ? 'plain' : op === '<<-' ? 'dash' : 'target';
      i += op.length;
    } else if (';&|()'.includes(c)) {
      endCmd();
      i++;
    } else {
      start();
      if ('*?['.includes(c) || (c === '~' && word.text === '')) word.risky = true;
      word.text += c;
      i++;
    }
  }
  endCmd();
  return out;
}
