// Reads releases.yml, the release GitHub Actions builds (CLAUDE.md, "Release process"). No dependency:
// the file holds two keys, and a strict line match is the whole reader.
//
//   node release-entry.mjs entry <file | ->       prints "<version> <commit>"; refuses any other shape
//   node release-entry.mjs newer <version> [v…]   exit 0 when <version> is greater than every other one
//                                                 (semver precedence; a value that is no version is skipped)

import { readFileSync } from 'node:fs';

const IDENT = '(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)';
const SEMVER = new RegExp(
  `^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${IDENT}(?:\\.${IDENT})*))?$`,
);
const COMMIT = /^[0-9a-f]{7,40}$/;

function refuse(message) {
  console.error(`release-entry: ${message}`);
  process.exit(2);
}

function entry(text) {
  const found = {};
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.replace(/\r$/, '').trimEnd();
    if (line === '' || line.startsWith('#')) continue;
    const m = /^(version|commit): (\S+)$/.exec(line);
    if (!m) refuse(`line ${i + 1} is neither "version: <semver>", "commit: <hex>" nor a comment`);
    if (m[1] in found) refuse(`"${m[1]}" is given twice`);
    found[m[1]] = m[2];
  }
  if (!found.version || !SEMVER.test(found.version)) {
    refuse(`version is no semver version (e.g. 1.9.0 or 1.9.0-rc.1): "${found.version ?? ''}"`);
  }
  if (!found.commit || !COMMIT.test(found.commit)) {
    refuse(`commit is not 7 to 40 lowercase hex digits: "${found.commit ?? ''}"`);
  }
  return `${found.version} ${found.commit}`;
}

// Semver 2.0.0 precedence: the core numerically, then a version without a prerelease above one with it,
// then the prerelease identifiers in turn (numeric below alphanumeric, numbers by value, the rest in ASCII).
function compare(a, b) {
  const [, ...pa] = SEMVER.exec(a);
  const [, ...pb] = SEMVER.exec(b);
  for (let i = 0; i < 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return Math.sign(d);
  }
  if (pa[3] === undefined || pb[3] === undefined) {
    return (pa[3] === undefined) - (pb[3] === undefined);
  }
  const xa = pa[3].split('.');
  const xb = pb[3].split('.');
  for (let i = 0; i < Math.min(xa.length, xb.length); i++) {
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    if (na && nb) {
      const d = Number(xa[i]) - Number(xb[i]);
      if (d !== 0) return Math.sign(d);
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (xa[i] !== xb[i]) {
      return xa[i] < xb[i] ? -1 : 1;
    }
  }
  return Math.sign(xa.length - xb.length);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'entry' && args.length === 1) {
  console.log(entry(readFileSync(args[0] === '-' ? 0 : args[0], 'utf8')));
} else if (cmd === 'newer' && args.length >= 1) {
  const [version, ...others] = args;
  if (!SEMVER.test(version)) refuse(`no semver version: "${version}"`);
  for (const other of others) {
    if (!SEMVER.test(other)) {
      console.error(`release-entry: skipped "${other}", no semver version`);
    } else if (compare(version, other) <= 0) {
      console.error(`release-entry: ${version} is not greater than ${other}`);
      process.exit(1);
    }
  }
} else {
  refuse('usage: entry <file | -> | newer <version> [other versions…]');
}
