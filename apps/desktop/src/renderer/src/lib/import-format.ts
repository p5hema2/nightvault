import type { CardFile, ImportDestination, TypeTotal } from '@photo-culler/types';
import { deviceLabel } from '@photo-culler/image-utils/import';

/**
 * What the import view's boxes say, worded once: a source, a session and an event box all show
 * the same three rows (`docs/design/import/BRIEF-3.md`, rule 1), so they share these helpers.
 */

/** The rows of every box, in this order and always all three. */
export const KINDS: readonly { type: ImportDestination; one: string; many: string }[] = [
  { type: 'Video', one: 'Video', many: 'Videos' },
  { type: 'Photo', one: 'Foto', many: 'Fotos' },
  { type: 'Audio', one: 'Audio', many: 'Audio' },
];

/** Colours of the sources and, apart from them, of the events: two sets, never mixed. */
export const SOURCE_COLORS = ['#60a5fa', '#4ade80', '#fb923c', '#facc15', '#22d3ee'];
export const EVENT_COLORS = ['#c084fc', '#f472b6', '#f87171', '#2dd4bf', '#e879f9'];

export type Totals = Record<ImportDestination, TypeTotal>;

export const noTotals = (): Totals => ({
  Photo: { files: 0, bytes: 0 },
  Video: { files: 0, bytes: 0 },
  Audio: { files: 0, bytes: 0 },
});

/** Files counted and sized by type. */
export function totalsOf(files: Iterable<Pick<CardFile, 'destination' | 'size'>>): Totals {
  const totals = noTotals();
  for (const f of files) {
    totals[f.destination].files += 1;
    totals[f.destination].bytes += f.size;
  }
  return totals;
}

export function addTotals(a: Totals, b: Totals): Totals {
  const sum = noTotals();
  for (const { type } of KINDS) {
    sum[type] = { files: a[type].files + b[type].files, bytes: a[type].bytes + b[type].bytes };
  }
  return sum;
}

/** The type with the most files; photos where none has more. A lane leaves a box at its row. */
export function mainType(totals: Totals): ImportDestination {
  return KINDS.reduce<ImportDestination>(
    (best, { type }) => (totals[type].files > totals[best].files ? type : best),
    'Photo',
  );
}

/** `7.515`: a count as German figures group it. */
export const formatCount = (n: number): string => n.toLocaleString('de-DE');

const GB = 1024 ** 3;

/**
 * `61,2 GB`, `1,42 TB`: a size in GB with one decimal. Below a tenth of a GB it is `< 0,1 GB`, so
 * a box never claims 0,0 GB for files it holds.
 */
export function formatGb(bytes: number): string {
  const gb = bytes / GB;
  if (gb >= 1000) {
    return `${(gb / 1024).toLocaleString('de-DE', { maximumFractionDigits: 2 })}\u00a0TB`;
  }
  if (bytes > 0 && gb < 0.05) return '<\u00a00,1\u00a0GB';
  return `${gb.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00a0GB`;
}

/** The word of a row for a count: `1 Video`, `3 Videos`. */
export const kindWord = (kind: (typeof KINDS)[number], n: number): string =>
  n === 1 ? kind.one : kind.many;

/** The device line of a box: each device once, without its serial number, by name. */
export function deviceLine(devices: Iterable<string>): string {
  const labels = new Set<string>();
  for (const d of devices) labels.add(deviceLabel(d));
  return [...labels].sort((a, b) => a.localeCompare(b, 'de')).join(', ');
}

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** Days since 1970 of a `YYYY-MM-DD…` stamp, counted on the calendar alone, never in a zone. */
function dayNumber(stamp: string): number {
  return Date.UTC(+stamp.slice(0, 4), +stamp.slice(5, 7) - 1, +stamp.slice(8, 10)) / 86_400_000;
}

/** `Fr 05.12.` of a capture-time stem. */
function dayLabel(stamp: string): string {
  const weekday = WEEKDAYS[new Date(dayNumber(stamp) * 86_400_000).getUTCDay()]!;
  return `${weekday} ${stamp.slice(8, 10)}.${stamp.slice(5, 7)}.`;
}

/** `21:10` of a capture-time stem, `YYYY-MM-DD HH-MM-SS-fff`. */
const timeLabel = (stamp: string): string => `${stamp.slice(11, 13)}:${stamp.slice(14, 16)}`;

/**
 * A session's title, its span with the weekday: `Fr 05.12. 21:10 – 23:40`; across midnight with
 * the day, `Fr 05.12. 23:55 – Sa 03:20`; further with the date, `Fr 05.12. 23:55 – Mo 08.12. 03:20`.
 */
export function spanLabel(start: string, end: string): string {
  const days = dayNumber(end) - dayNumber(start);
  const endDay =
    days === 0 ? '' : days === 1 ? `${dayLabel(end).slice(0, 2)} ` : `${dayLabel(end)} `;
  return `${dayLabel(start)} ${timeLabel(start)} – ${endDay}${timeLabel(end)}`;
}

/** `/media/x/LUMIX` or `F:\` as the title of a drive's box: on Windows its letter and label. */
export function driveTitle(drivePath: string, label: string): string {
  if (/^[A-Za-z]:\\$/.test(drivePath)) {
    return `${drivePath.slice(0, 2)} ${label || 'Wechseldatenträger'}`;
  }
  return drivePath;
}

/** The base name of a path of either separator. */
export function baseName(p: string): string {
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
}

/** `90 min`, `6 h`: a gap as the sessions' band and slider say it. */
export function gapLabel(minutes: number, long = false): string {
  if (minutes < 120) return `${minutes}${long ? ' Minuten' : ' min'}`;
  return `${(minutes / 60).toLocaleString('de-DE')}${long ? ' Stunden' : ' h'}`;
}

/** `21:10:05` of a capture-time stem: the time a preview shows under a photo or beside a take. */
export const clockLabel = (stamp: string): string => stamp.slice(11, 19).replace(/-/g, ':');

/** A length in seconds as a player shows it: `0:42`, `59:59`, `1:00:00`. */
export function lengthLabel(seconds: number): string {
  const s = Math.floor(seconds);
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}
