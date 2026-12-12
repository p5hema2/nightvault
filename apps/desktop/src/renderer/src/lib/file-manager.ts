/**
 * Which file manager the app runs beside, for the labels that name it: the culler's *Reveal in …*
 * and the import boxes' *Im … öffnen*.
 *
 * Taken from the user agent because that is the only platform answer the renderer already has:
 * the alternative is a round trip to main for a word. `null` is any other system, a Linux desktop
 * whose file manager has no one name.
 */
export function fileManagerOf(
  userAgent: string = navigator.userAgent,
): 'Finder' | 'Explorer' | null {
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'Finder';
  if (/Windows/.test(userAgent)) return 'Explorer';
  return null;
}

/** The import boxes' folder button: tooltip and accessible name (Task-18). */
export function openFolderLabel(userAgent?: string): string {
  const manager = fileManagerOf(userAgent);
  return manager ? `Im ${manager} öffnen` : 'Im Dateimanager öffnen';
}
