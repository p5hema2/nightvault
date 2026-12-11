/**
 * `pnpm mock-card <card> <dir> [--sessions n,…] [--limit n] [--mixed] [--with card,…]`
 *
 * Run by Node itself (type stripping, Node >= 22.18), so it needs no build step: every relative
 * import here names its `.ts` file.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CARDS, type CardName } from './card.ts';
import { writeMockCard } from './write.ts';

const USAGE = `usage: pnpm mock-card <${CARDS.join('|')}> <dir> [--sessions n,…] [--limit n] [--mixed] [--with card,…]

Writes a mock of a recorded card (fixtures/cards/) into <dir>, which must be absent or empty.
  --sessions n,…  only these sessions (90-minute gap between captures, numbered from 1)
  --limit n       at most n files per session, in whole takes, the earliest first
  --mixed         the X8's SOUND/ and the Lumix's DCIM/ on one card, whichever card is named
  --with card,…   these cards' DCIM/ and SOUND/ on one card with the named card's`;

function fail(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

function positiveInt(value: string, what: string): number {
  if (!/^[1-9]\d*$/.test(value)) fail(`${what} must be a positive whole number, not '${value}'`);
  return Number(value);
}

const { values, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        sessions: { type: 'string' },
        limit: { type: 'string' },
        mixed: { type: 'boolean' },
        with: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    return fail((err as Error).message);
  }
})();

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const [card, dir] = positionals;
if (positionals.length !== 2 || !card || !dir) fail('a card and a folder are needed');
if (!(CARDS as readonly string[]).includes(card)) fail(`unknown card '${card}'`);
const others = values.with?.split(',').map((c) => c.trim());
for (const other of others ?? []) {
  if (!(CARDS as readonly string[]).includes(other)) fail(`unknown card '${other}'`);
}

// pnpm runs a root script in the repository root; a relative folder means where it was typed.
const target = resolve(process.env.INIT_CWD ?? process.cwd(), dir);
const result = await writeMockCard(card as CardName, target, {
  mixed: values.mixed,
  with: others as CardName[] | undefined,
  sessions: values.sessions?.split(',').map((s) => positiveInt(s.trim(), '--sessions')),
  limit: values.limit === undefined ? undefined : positiveInt(values.limit, '--limit'),
}).catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
console.log(`wrote ${result.files} files in ${result.dirs} folders into ${target}`);
