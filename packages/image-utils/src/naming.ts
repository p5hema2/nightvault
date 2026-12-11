/**
 * Capture-time filenames, ported from legacy/rename-by-date (lib/rename-by-date.pl).
 *
 * That tool is the authority for the FORMAT — it has renamed the user's archive
 * for years and its `--compare` mode is verified against 1479 real files — so
 * every rule here mirrors a rule there, and the reasons are copied across with
 * it rather than re-derived. Where this module deliberately differs it says so.
 *
 * Pure and DOM-free: no fs, no exiftool, no Buffer work beyond what the caller
 * hands in. The impure halves — reading tags and hashing bytes — are injected,
 * which is what lets the whole allocator be tested without touching a disk.
 */

/**
 * The tag ladder, HIGHEST priority first.
 *
 * Each SubSec rung sits DIRECTLY above its plain sibling. The original shell
 * script had those two swapped, so `CreateDate` outranked `SubSecCreateDate`
 * and milliseconds were silently discarded whenever the top two rungs were
 * absent — the bug the Perl rewrite exists to fix. Do not reorder.
 *
 * `FileModifyDate` is last and is a real rung, not a fallback of last resort
 * for display: a file with no capture time at all still gets a plausible name
 * from it, and the caller can see which rung was used.
 */
export const TIMESTAMP_TAGS = [
  'SubSecDateTimeOriginal',
  'DateTimeOriginal',
  'SubSecCreateDate',
  'CreateDate',
  'SubSecMediaCreateDate',
  'MediaCreateDate',
  'FileModifyDate',
] as const;

export type TimestampTag = (typeof TIMESTAMP_TAGS)[number];

/** Raw tag values as exiftool prints them, keyed by tag name. */
export type TimestampTags = Partial<Record<TimestampTag, string | undefined>>;

export interface ParsedStamp {
  /** The filename stem: `YYYY-MM-DD HH-MM-SS-fff`. */
  name: string;
  /**
   * Wall-clock seconds on a proleptic Gregorian calendar.
   *
   * Deliberately NOT a Unix timestamp and deliberately not `Date.parse`: these
   * stamps are wall-clock readings, and a DST jump would make two frames shot
   * a minute apart sort an hour apart. Only differences matter.
   */
  epoch: number;
  /** Milliseconds, 0-999, as a number. */
  ms: number;
}

/** Days before the 1st of each month in a non-leap year. */
const CUMULATIVE_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Monotone wall-clock seconds. See ParsedStamp.epoch for why this is hand-rolled
 * rather than `Date.UTC` — the answer is only that it must not consult a
 * timezone database, and `Date.UTC` would not, so this is really about matching
 * the Perl bit for bit so the two tools agree on session boundaries.
 */
export function stampEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number {
  const leaps =
    Math.floor((year - 1) / 4) - Math.floor((year - 1) / 100) + Math.floor((year - 1) / 400);
  let days = (year - 1) * 365 + leaps + CUMULATIVE_DAYS[month - 1]! + (day - 1);
  if (month > 2 && isLeapYear(year)) days++;
  return ((days * 24 + hour) * 60 + minute) * 60 + second;
}

const STAMP_RE = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/;

/**
 * `YYYY:MM:DD HH:MM:SS(.frac)(+TZ)` -> `{ name: "YYYY-MM-DD HH-MM-SS-fff" }`.
 *
 * Two rules worth stating out loud:
 *
 * - **The timezone is discarded on purpose.** These names are wall-clock time,
 *   which is what the photographer remembers and what keeps a shoot that
 *   crossed a DST boundary reading in order.
 * - **Fractional seconds are padded on the RIGHT.** `.5` is 500 ms, not 5 ms.
 *   Padding left would put every sub-second burst in the wrong order.
 *
 * Returns null for anything implausible rather than inventing a name: exiftool
 * prints `0000:00:00 00:00:00` for an empty tag, and a camera whose clock was
 * reset reports 1970 or 2000. A file with no plausible stamp keeps its name.
 */
export function parseStamp(value: string | null | undefined): ParsedStamp | null {
  if (!value) return null;
  const m = STAMP_RE.exec(value);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);

  if (year < 1990 || year > 2100) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const msText = ((m[7] ?? '') + '000').slice(0, 3);
  const p2 = (n: number): string => String(n).padStart(2, '0');

  return {
    name: `${m[1]}-${p2(month)}-${p2(day)} ${p2(hour)}-${p2(minute)}-${p2(second)}-${msText}`,
    epoch: stampEpoch(year, month, day, hour, minute, second),
    ms: Number(msText),
  };
}

/* ---------------------------------------------------------------- BWF audio -- */

/**
 * The rung a BWF WAV is named by: its `bext` chunk's `TimeReference`, the take's START in samples.
 *
 * Not part of `TIMESTAMP_TAGS`, and that is the point: the ladder is a contract with
 * legacy/rename-by-date and its golden test, and this rung is new, for audio only. It sits ABOVE
 * the ladder because a BWF recorder's `DateTimeOriginal` (the `bext` origination date and time) is
 * the END of the take — the TASCAM Portacapture X8 writes it when it closes the file, and its
 * mtime too (`fixtures/cards/README.md`). Named by the ladder, a one-hour take would carry the time
 * the next one began.
 */
export const BWF_START_TAG = 'TimeReference';

export type StampTag = TimestampTag | typeof BWF_START_TAG;

/** What a BWF start is computed from, as ExifTool prints the numbers with `#`. */
export type BwfTags = Partial<
  Record<'TimeReference' | 'SampleRate' | 'Duration' | 'DateTimeOriginal', string | undefined>
>;

const DAY_MS = 86_400_000;

/**
 * How far the start may lie from `DateTimeOriginal − Duration` and still be believed. The X8 is off
 * by under half a second (its end is whole seconds); a reference that is no time of day — 0 from a
 * DAW, a free-running timecode — is off by hours, and the ladder names that file instead.
 */
const BWF_TOLERANCE_MS = 60_000;

/** A tag's number, or NaN when it is absent or empty: `Number('')` would be 0. */
function tagNumber(value: string | undefined): number {
  return value === undefined || value.trim() === '' ? NaN : Number(value);
}

/**
 * The start of a BWF take, or null when the file carries no `bext` timing to compute it from —
 * the ladder then names it as any other file.
 *
 * - **The clock time** is `TimeReference ÷ SampleRate`, modulo 24 h, milliseconds kept (cut, as
 *   `parseStamp` cuts a longer fraction). The X8 counts it from midnight of the day the SET began
 *   and runs on past 24 h — take 0054 of a set begun on 2026-11-14 reads 24:45:02.568 — and past
 *   2^32 samples, which is why the reference is a number here and not a 32-bit field.
 * - **The date** is that of `DateTimeOriginal − Duration`: the end minus the length is the start
 *   to within a second (the end is whole seconds). Of the three days around that estimate, the
 *   one whose clock time lies nearest to it is taken, so a take begun a fraction of a second
 *   either side of midnight cannot slip a day. The file name's `YYMMDD` is the day the file was
 *   opened, not the day the set began, and is not read.
 * - **A reference that is no time of day** — further than a minute from that estimate, such as
 *   the 0 a DAW writes — gives null, and the ladder names the file.
 *
 * Wall-clock arithmetic in a UTC frame: `Date.UTC` consults no time zone, so no DST jump can move
 * a take, as no time zone moves a photo (see `parseStamp`).
 */
export function bwfStart(tags: BwfTags): ParsedStamp | null {
  const reference = tagNumber(tags.TimeReference);
  const rate = tagNumber(tags.SampleRate);
  const duration = tagNumber(tags.Duration);
  if (!(reference >= 0) || !(rate > 0) || !(duration >= 0)) return null;
  const end = parseStamp(tags.DateTimeOriginal);
  if (!end) return null;

  const [date, time] = end.name.split(' ') as [string, string];
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const [hour, minute, second] = time.split('-').map(Number) as [number, number, number];
  const estimate =
    Date.UTC(year, month - 1, day, hour, minute, second, end.ms) - Math.round(duration * 1000);

  const clock = Math.floor((reference * 1000) / rate) % DAY_MS;
  const midnight = Math.floor(estimate / DAY_MS) * DAY_MS;
  const start = [midnight - DAY_MS, midnight, midnight + DAY_MS]
    .map((d) => d + clock)
    .reduce((best, c) => (Math.abs(c - estimate) < Math.abs(best - estimate) ? c : best));
  if (Math.abs(start - estimate) > BWF_TOLERANCE_MS) return null;

  const t = new Date(start);
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return parseStamp(
    `${t.getUTCFullYear()}:${p2(t.getUTCMonth() + 1)}:${p2(t.getUTCDate())} ` +
      `${p2(t.getUTCHours())}:${p2(t.getUTCMinutes())}:${p2(t.getUTCSeconds())}.` +
      String(t.getUTCMilliseconds()).padStart(3, '0'),
  );
}

export interface StampSource {
  stamp: ParsedStamp;
  /** Which rung produced it — surfaced so the plan can show it. */
  tag: StampTag;
}

/**
 * The BWF start where the file carries one, else the first rung of the ladder that yields a
 * plausible stamp. Only a BWF WAV carries `TimeReference`, so for every other file this is the
 * ladder alone, exactly as legacy/rename-by-date climbs it.
 */
export function nameFromTags(tags: TimestampTags & BwfTags): StampSource | null {
  const start = bwfStart(tags);
  if (start) return { stamp: start, tag: BWF_START_TAG };
  for (const tag of TIMESTAMP_TAGS) {
    const stamp = parseStamp(tags[tag]);
    if (stamp) return { stamp, tag };
  }
  return null;
}

/* ------------------------------------------------------ UTC video clocks -- */

/**
 * Whether a video's QuickTime dates (`CreateDate`, `MediaCreateDate`) are UTC — as the QuickTime
 * spec says and DJI and GoPro write them — rather than the local time most cameras write there.
 * Checked against the files (Task-10): a DJI Osmo 360 clip named `CAM_…200512…` by the camera
 * carries `CreateDate` 19:05:13 in November (UTC+1), a Pocket 3 clip's `CreateDate` plus its
 * duration lies an hour before its mtime (the clip's local end), and a HERO11 clip's `CreateDate` lies two hours before its own GoPro `CreationDate` and
 * `TimeZone +02:00` in August. DJI names itself in `Encoder` only (`DJI OsmoPocket3`, `Osmo 360`);
 * a GoPro clip carries `Model` (`HERO11 Black`, `HERO11 Black Mini`, whose clips show the same
 * hour against `CreationDate`) and no `Make`.
 */
export function videoClockIsUtc(tags: Readonly<Record<string, string | undefined>>): boolean {
  // Only the models checked against their files; any other clip's clock is taken as it stands, as
  // ExifTool's own default does, since cameras exist that write local time there.
  return (
    /^(DJI OsmoPocket3|Osmo 360)$/i.test(tags.Encoder?.trim() ?? '') ||
    /^HERO11 Black( Mini)?$/i.test(tags.Model?.trim() ?? '')
  );
}

/** The rungs a UTC video clock fills; the EXIF rungs above them are local wherever they exist. */
const QUICKTIME_RUNGS = [
  'SubSecCreateDate',
  'CreateDate',
  'SubSecMediaCreateDate',
  'MediaCreateDate',
] as const;

/** The local zone's offset from UTC at a UTC instant, in minutes east (DST included). */
const localOffsetMinutes = (utcMs: number): number => -new Date(utcMs).getTimezoneOffset();

/**
 * A video's tags with its QuickTime dates in local wall-clock time, where `videoClockIsUtc` says
 * they are UTC; other tags, and the tags of any other file, come back as they are. Local time is
 * what every other rung of the ladder gives and what the photographer remembers, so a DJI or GoPro
 * clip is named by it like a Lumix clip (whose EXIF rung is local). The offset is the zone's at
 * that instant (`offsetMinutes`, the machine's zone by default), so a clip of a summer night takes
 * summer time. A value that carries its own zone is left alone: it is no bare UTC reading.
 */
export function videoDatesToLocal<T extends Record<string, string>>(
  tags: T,
  offsetMinutes: (utcMs: number) => number = localOffsetMinutes,
): T {
  if (!videoClockIsUtc(tags)) return tags;
  const out: Record<string, string> = { ...tags };
  for (const rung of QUICKTIME_RUNGS) {
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)(\.\d+)?$/.exec(out[rung] ?? '');
    if (!m) continue;
    const utc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
    const t = new Date(utc + offsetMinutes(utc) * 60_000);
    const p2 = (n: number): string => String(n).padStart(2, '0');
    out[rung] =
      `${t.getUTCFullYear()}:${p2(t.getUTCMonth() + 1)}:${p2(t.getUTCDate())} ` +
      `${p2(t.getUTCHours())}:${p2(t.getUTCMinutes())}:${p2(t.getUTCSeconds())}${m[7] ?? ''}`;
  }
  return out as T;
}

/* -------------------------------------------------------------- name safety -- */

const WIN_RESERVED = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

/**
 * Why a single path component is not a legal filename, or null if it is.
 *
 * Generated names are safe by construction; this exists for the EXTENSION,
 * which is carried over from the source file verbatim and therefore is not.
 * macOS writes Windows-illegal names onto exFAT without complaint — `co:lon.jpg`
 * and `trail .jpg` were both created successfully in the Perl tool's research —
 * so a card formatted on a Mac can hand us a component NTFS will refuse.
 */
export function validateComponent(name: string): string | null {
  if (!name) return 'leer';
  if (/[/\\]/.test(name)) return 'enthält Schrägstrich';
  if (/[<>:"|?*]/.test(name)) return 'enthält < > : " | ? *';
  if (/[\x00-\x1f]/.test(name)) return 'enthält Steuerzeichen';
  if (/[ .]$/.test(name)) return 'endet auf Punkt oder Leerzeichen';
  const stem = /^([^.]*)/.exec(name)?.[1] ?? '';
  if (WIN_RESERVED.has(stem.toUpperCase())) return `reservierter Windows-Name (${stem})`;
  return null;
}

/**
 * Split a basename into stem and extension.
 *
 * A pure split: the extension comes back exactly as the file spells it, because
 * this also reads the SOURCE's own name. What a generated name does with it is
 * `targetExtension`'s decision, one layer up.
 */
export function splitBasename(basename: string): { stem: string; ext: string } {
  const m = /^(.*)\.([^.]+)$/.exec(basename);
  return m ? { stem: m[1]!, ext: m[2]! } : { stem: basename, ext: '' };
}

/**
 * The extension a GENERATED name carries: lower case.
 *
 * Accepts either form the planner holds — a bare extension (`JPG`) or a whole
 * dotted tail (`.ARW.xmp`, which is what a sidecar's name is made of after its
 * stem) — because both are nothing but extension, and a photo whose name is
 * lower case beside a sidecar that shouts is the inconsistency this exists to
 * prevent.
 *
 * **A deliberate divergence from legacy/rename-by-date**, which reattaches
 * `$m->{ext}` verbatim (`rename-by-date.pl:466`, with `lc` used only for the
 * case-insensitive `%taken` lookup on line 454) and therefore leaves a card
 * full of `.JPG` shouting. Requested, and it costs nothing the contract
 * covers: the differential in `naming.test.ts` pins the STEM — `parse_stamp`
 * and `stamp_epoch` — and never sees an extension.
 *
 * The old objection to doing this, which the comment above used to carry, was
 * that on a case-insensitive filesystem it is an invisible second rename that
 * only surfaces when the folder reaches a Mac. It is answered rather than
 * avoided, in two places that both had to be right:
 *
 * - `renameNoReplace` skips its `open(dest, 'wx')` reservation for a pure case
 *   change, because on NTFS the destination IS the source and the reservation
 *   would report EEXIST against the very file being renamed.
 * - `assertNoOverlap` compares paths case-insensitively and had to learn that a
 *   target claimed by a file's OWN source is not a cycle. Until it did, one
 *   already-correctly-named `.JPG` threw the whole folder's plan away.
 *
 * So `2025-08-24 14-30-12-000.JPG` -> `….jpg` is a real rename that really
 * happens, not an 'unchanged' and not a crash.
 */
export function targetExtension(ext: string): string {
  return ext.toLowerCase();
}
