/**
 * The import contract: a card read file by file, and the plan for one event folder.
 *
 * Lives here for the same reason as the rename contract: image-utils, where the logic is,
 * depends on this package, so a type declared there could not appear in an IPC signature.
 */

/** The three subfolders of an event folder (`docs/nightvault-plan.md`, "Entscheidungen"). */
export type ImportDestination = 'DCIM' | 'Audio' | 'Video';

/**
 * A mounted drive the import can read from.
 *
 * The hints say what sits at its root and nothing more: a card is never identified by its label
 * or by these folders, because cards are swapped between devices and one card can hold anything.
 */
export interface ImportDrive {
  /** The drive's root: `F:\`, `/Volumes/LUMIX`. */
  path: string;
  /** Null when the file system would not say. */
  freeBytes: number | null;
  totalBytes: number | null;
  hasDcim: boolean;
  hasSound: boolean;
}

/** One media file of a card, classified on its own. */
export interface CardFile {
  path: string;
  folder: string;
  name: string;
  size: number;
  destination: ImportDestination;
  /** `Make Model`, or a recorder's BWF `Originator`; null when the file names none. */
  device: string | null;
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
   * start: those are sorted by their name alone, and a photo camera's clip lands in `Video`.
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
