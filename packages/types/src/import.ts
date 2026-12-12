/**
 * The import contract: a card read file by file, and the plan for one event folder.
 *
 * Lives here for the same reason as the rename contract: image-utils, where the logic is,
 * depends on this package, so a type declared there could not appear in an IPC signature.
 */

/**
 * The three subfolders of an event folder, by file type alone (`docs/nightvault-plan.md`,
 * "Entscheidungen"); below each, one folder per recording device (`CardFile.device`).
 */
export type ImportDestination = 'Photo' | 'Video' | 'Audio';

/**
 * A removable drive plugged in, which the import offers as a source.
 *
 * Nothing here identifies a card: cards are swapped between devices and one card can hold
 * anything, so every file is judged by itself.
 */
export interface ImportDrive {
  /** The drive's root: `F:\`, `/Volumes/LUMIX`. */
  path: string;
  /** The volume's label, empty when it has none or the system would not say. */
  label: string;
  /** Mounted read-only or write-protected: its originals cannot be deleted. */
  readOnly: boolean;
  /**
   * Which medium sits there, asked anew at every listing: another card in the same slot, under the
   * same letter and label, has another one (Windows: the volume serial; macOS, Linux: the mount's
   * device). The view forgets a read whose drive's `id` changed. Two cloned cards share one.
   */
  id: string;
}

/** One media file of a card, classified on its own. */
export interface CardFile {
  path: string;
  folder: string;
  name: string;
  size: number;
  destination: ImportDestination;
  /**
   * The device folder below the destination: the device's readable name and its serial number
   * (`Lumix S5D <serial>`), the name alone where the file carries no serial, `Unbekannt` where it
   * names no device at all.
   */
  device: string;
  /** The capture-time ladder as read, `FileModifyDate` included. */
  tags: Record<string, string>;
  /** The capture-time name stem (`YYYY-MM-DD HH-MM-SS-fff`), or null when no rung gave one. */
  stamp: string | null;
  /** Which rung of the ladder gave it. */
  tag: string | null;
  /** Wall-clock seconds of the stamp (`stampEpoch`); null with `stamp`. */
  epoch: number | null;
  /** Milliseconds of the stamp, 0 without one. */
  ms: number;
}

/** A file of the card that is not imported, and why. Skipped folders give no entry at all. */
export interface CardSkip {
  path: string;
  reason: string;
}

export interface CardReadResult {
  root: string;
  files: CardFile[];
  skipped: CardSkip[];
  /** Set when the card could not be read; `files` is then empty. */
  error?: string;
  /**
   * Set when ExifTool gave nothing for some videos or audio files, usually because it could not
   * start: those are sorted by their name alone, into `Unbekannt`, and named by their mtime.
   */
  warning?: string;
}

/** How far a card read has got, pushed while it runs: exiftool takes ~28 ms per video. */
export interface CardReadProgress {
  /** The `readId` the renderer passed, so a report of an abandoned read can be dropped. */
  readId: number;
  phase: 'walking' | 'tags';
  /** Files found while walking; files read while reading tags. */
  done: number;
  /** Files to read; 0 while walking. */
  total: number;
}

/**
 * An event folder that already sits under the import root, `YYYY-MM-DD - Event`, read by `readdir`
 * alone. A second card of the same night is offered the folder the first one made.
 */
export interface ExistingEvent {
  /** The folder's full path. */
  path: string;
  /** Its name, `YYYY-MM-DD - Event`. */
  name: string;
  date: string;
  event: string;
  /**
   * Wall-clock seconds (`stampEpoch`) of the earliest and the latest capture-time name in its
   * `Photo/`, `Video/` and `Audio/` and their device folders; null when none of them holds one.
   */
  first: number | null;
  last: number | null;
}

/**
 * The share folder's events (Task-17): its `YYYY-MM-DD - Event` folders, by name alone. The share
 * is laid out by hand and often a streamed drive, so nothing below the folder is read here.
 */
export interface ShareListing {
  root: string;
  events: Pick<ExistingEvent, 'path' | 'name' | 'date' | 'event'>[];
  /** Why the folder could not be listed: missing, offline, refused. */
  error?: string;
}

/** The column whose root an event folder is renamed in (Task-19): main reads that root itself. */
export type EventColumn = 'target' | 'share';

/** `renameEventFolder`'s answer: the folder's new path, or why it was not renamed. */
export type EventRenameResult = { ok: true; path: string } | { ok: false; error: string };

export interface ImportPlanRequest {
  /** `<root>/YYYY-MM-DD - Event`, already validated. */
  eventFolder: string;
  files: CardFile[];
}

/** What the import would do with one file. */
export type ImportStatus =
  /** Its name is free in the target: it would be copied under it. */
  | 'new'
  /** A file with the same content already holds its name: nothing to copy. */
  | 'already-there'
  /** Its name is taken by a different file: it would be copied under a `~hash` suffix. */
  | 'hash-suffix'
  /** It cannot be named safely; the reason says why. */
  | 'blocked'
  /** No rung of the ladder gave a date. */
  | 'no-date';

export interface ImportPlanEntry {
  src: string;
  srcName: string;
  targetFolder: string;
  targetName: string;
  targetPath: string;
  status: ImportStatus;
  reason?: string;
  /** Set on a file carried along with a photo by stem (a RAW, an XMP): that photo's path. */
  companionOf?: string;
}

export interface ImportPlanResult {
  entries: ImportPlanEntry[] | null;
  error?: string;
}

/** One event folder of a run and its plan. */
export interface ImportRunEvent {
  /** `<root>/YYYY-MM-DD - Event`. Every entry's target lies in a device folder of a destination. */
  eventFolder: string;
  entries: ImportPlanEntry[];
}

/** What an existing event folder holds of one file type. */
export interface TypeTotal {
  files: number;
  bytes: number;
}

/** What an existing event folder holds, by file type, for its box in the import view. */
export interface EventTotals {
  /** The folder's full path, as `ExistingEvent.path`. */
  path: string;
  /** Media by type anywhere in the folder, by extension: an old layout (`DCIM/`, `SOUND/`) counts too. */
  totals: Record<ImportDestination, TypeTotal>;
  /** The device folders below its `Photo/`, `Video/` and `Audio/`, by name, each once. */
  devices: string[];
}

/** The plan the user saw, to check or to carry out unchanged: one run over every event folder. */
export interface ImportRunRequest {
  /**
   * The cards and folders that were read: every copied file lies in one of them, no target lies
   * inside any of them, and none of them inside a target.
   */
  sources: string[];
  events: ImportRunEvent[];
  /**
   * The media the user marked for deletion (Task-16): never planned, never copied, and removed from
   * the card by `deleteImported` with their companions — only those a read of one of `sources`
   * found, and only while they still have the size and mtime it found. None of them is an entry.
   */
  marked?: string[];
}

/** One precondition of a copy, as the check shows it. */
export interface ImportCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface ImportCheckResult {
  checks: ImportCheck[];
  /** Every check passed: the copy may start. */
  ok: boolean;
  /** What the copy would write: the entries that are `new` or `hash-suffix`. */
  copyFiles: number;
  copyBytes: number;
}

/** What the copy did with one entry. */
export type ImportCopyStatus =
  /** Written under its target name, read back, MD5 equal, mtime restored. */
  | 'copied'
  /** Its content already holds a name in the target: nothing written. */
  | 'already-there'
  /** Not copied, and nothing of it left in the target; the reason says why. */
  | 'failed'
  /** Blocked or undated in the plan: never attempted. */
  | 'not-copied'
  /** The run stopped before it got there. */
  | 'not-reached';

export interface ImportCopyResult {
  src: string;
  targetPath: string;
  /** The event folder of the run the entry belongs to, for the report per folder. */
  eventFolder: string;
  status: ImportCopyStatus;
  reason?: string;
}

export interface ImportRunResult {
  /** Empty when the run was refused before its first file; `error` then says why. */
  results: ImportCopyResult[];
  copied: number;
  alreadyThere: number;
  failed: number;
  /** Stopped after `failed` files failed in a row: a pulled card or a full disk. */
  stopped: boolean;
  /** Set when the run was refused; `checks` then holds the check that refused it. */
  error?: string;
  checks?: ImportCheck[];
  /**
   * Names this run's verified copies, which main keeps until the next run, for `deleteImported`.
   * Absent when the run was refused before its first file.
   */
  runId?: number;
  /**
   * The marked files `deleteImported` would remove besides the originals: the marked media the
   * read found and their companions. Absent when the run was refused.
   */
  marked?: number;
}

/** A verified copy's original, or a marked file, that was not deleted, and why. */
export interface ImportDeleteFailure {
  src: string;
  reason: string;
}

/** What deleting the originals of one run did. Every entry of the run is counted once. */
export interface ImportDeleteResult {
  /** Originals removed from the card, each with its AppleDouble `._` twin where it had one. */
  deleted: number;
  /** The run's entries that were not copied and verified in it: already there, failed, not copied. */
  kept: number;
  /** Marked files removed from the card, each with its `._` twin where it had one (Task-16). */
  marked: number;
  /**
   * Originals and marked files that stay: the copy gone or changed, the file changed since the
   * read, not found by it, or the unlink refused (a write-protected card).
   */
  failed: ImportDeleteFailure[];
  /** Set when nothing was deleted at all, and why. */
  error?: string;
}

/** How far a copy has got, pushed while it runs. */
export interface ImportProgress {
  doneFiles: number;
  totalFiles: number;
  doneBytes: number;
  totalBytes: number;
  /** The file being copied, by its source name; null between files and at the end. */
  current: string | null;
}
