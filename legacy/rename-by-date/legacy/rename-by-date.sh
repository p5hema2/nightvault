#!/usr/bin/env bash
#
# rename-by-date.sh — rename images/videos to "YYYY-MM-DD hh-mm-ss-ms" of their taken time.
#
# Example result:  2023-07-15 14-09-33-123.jpg   (123 = milliseconds)
#
# Usage:
#   bash rename-by-date.sh [options] [FOLDER]
#
# Options:
#   -n, --dry-run    Show what WOULD happen without renaming anything.
#   -r, --recursive  Also process sub-folders.
#   -h, --help       Show this help.
#
# FOLDER defaults to the current directory.
#
# Cross-platform & portable: works on macOS and Windows (Git Bash). It looks for
# exiftool sitting NEXT TO this script first (so the whole thing runs from a USB
# stick / SD card), then falls back to a system install on the PATH.
#
# To make it portable, place the matching build beside this script. Keep each
# platform in its OWN subfolder — Git Bash (MSYS) conflates "exiftool" and
# "exiftool.exe" in one directory, so separate folders avoid that clash:
#   Windows : win/exiftool.exe        (+ win/exiftool_files folder)
#             -> from exiftool-<ver>_64.zip; rename exiftool(-k).exe to exiftool.exe
#   macOS   : mac/exiftool (Perl script) + mac/lib folder
#             -> from Image-ExifTool-<ver>.tar.gz (macOS already ships Perl)
# A single exiftool.exe / exiftool sitting directly beside the script also works.
#   Downloads: https://exiftool.org

set -euo pipefail

# --- locate exiftool -------------------------------------------------------
# Priority: a copy beside this script (portable), then the system PATH. No
# hard-coded install locations.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
EXIFTOOL=()     # invoked as an array so the macOS "perl <script>" form works

case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*|Windows_NT)                      # Windows (Git Bash)
        for c in "$SCRIPT_DIR/win/exiftool.exe" "$SCRIPT_DIR/exiftool.exe" \
                 "$SCRIPT_DIR/win/exiftool(-k).exe" "$SCRIPT_DIR/exiftool(-k).exe"; do
            [ -f "$c" ] && { EXIFTOOL=("$c"); break; }
        done
        ;;
    *)                                                    # macOS / Linux
        for c in "$SCRIPT_DIR/mac/exiftool" "$SCRIPT_DIR/exiftool"; do
            if [ -f "$c" ]; then
                # run via perl when the +x bit is missing (FAT/exFAT cards drop it)
                if [ -x "$c" ]; then EXIFTOOL=("$c"); else EXIFTOOL=(perl "$c"); fi
                break
            fi
        done
        ;;
esac

# fall back to a system-wide install on the PATH
if [ ${#EXIFTOOL[@]} -eq 0 ]; then
    if command -v exiftool >/dev/null 2>&1; then
        EXIFTOOL=(exiftool)
    else
        echo "Error: exiftool not found beside this script or on the PATH." >&2
        echo "Place the matching build next to this script, or install it:" >&2
        echo "  Windows: win/exiftool.exe (+ win/exiftool_files)  from exiftool-<ver>_64.zip" >&2
        echo "           (rename exiftool(-k).exe -> exiftool.exe)  or: winget install OliverBetz.ExifTool" >&2
        echo "  macOS:   mac/exiftool (+ mac/lib)  from Image-ExifTool-<ver>.tar.gz  or: brew install exiftool" >&2
        echo "  Downloads: https://exiftool.org" >&2
        exit 1
    fi
fi

# --- parse arguments -------------------------------------------------------
DRY_RUN=0
RECURSE=()          # array so an unset flag adds NO argument
FOLDER="."

while [ $# -gt 0 ]; do
    case "$1" in
        -n|--dry-run)   DRY_RUN=1 ;;
        -r|--recursive) RECURSE=(-r) ;;
        -h|--help)      sed -n '2,17p' "$0"; exit 0 ;;
        -*)             echo "Unknown option: $1" >&2; exit 1 ;;
        *)              FOLDER="$1" ;;
    esac
    shift
done

[ -d "$FOLDER" ] || { echo "Error: '$FOLDER' is not a directory." >&2; exit 1; }

# --- rename (write) vs preview (dry run) -----------------------------------
# -FileName renames for real; -TestName only previews (computes the exact
# result, including collision counters, without touching disk).
if [ "$DRY_RUN" -eq 1 ]; then
    NAME_TAG="TestName"
    echo ">>> DRY RUN — no files will be renamed."
else
    NAME_TAG="FileName"
fi

# --- the transform ---------------------------------------------------------
# Reformat "YYYY:MM:DD HH:MM:SS(.frac)(±tz)"  ->  "YYYY-MM-DD HH-MM-SS-fff".
# The fraction is right-padded to 3 digits (so "12" -> "120"), defaulting to
# "000" when a source tag carries no sub-seconds. Timezone suffixes are ignored.
# Colons become dashes because ":" is illegal in filenames on Windows/macOS.
EXPR='s{^(\d+):(\d+):(\d+)[ T](\d+):(\d+):(\d+)(?:\.(\d+))?.*$}{my $f=substr((defined $7?$7:q{})."000",0,3);qq{$1-$2-$3 $4-$5-$6-$f}}se'

# --- source-tag priority (LOW -> HIGH; the last VALID assignment wins) ------
# * DateTimeOriginal ranks above CreateDate/MediaCreateDate because the latter
#   are often stored in UTC for video — this keeps the correct wall-clock hour.
# * The SubSec* composite tags carry milliseconds and sit at the very top, so
#   stills gain real millisecond precision when the camera recorded it.
# * FileModifyDate is the last resort so files lacking all embedded metadata
#   still get renamed (from the filesystem timestamp) rather than skipped.
SRC_TAGS=(
    FileModifyDate
    SubSecMediaCreateDate
    MediaCreateDate
    SubSecCreateDate
    CreateDate
    DateTimeOriginal
    SubSecDateTimeOriginal
)

ARGS=()
for t in "${SRC_TAGS[@]}"; do
    #  ->  -FileName<${TagName;<perl>}%-c.%e
    #  %-c = collision counter ("", "-1", "-2", ...)   %e = original extension
    ARGS+=( "-${NAME_TAG}<\${${t};${EXPR}}%-c.%e" )
done

# Media types to process.
EXTS=(
    jpg jpeg png heic heif tif tiff dng cr2 cr3 nef arw raf orf rw2 gif webp
    mp4 mov m4v avi mkv mts m2ts 3gp
)
EXT_ARGS=()
for e in "${EXTS[@]}"; do EXT_ARGS+=(-ext "$e"); done

# --- run -------------------------------------------------------------------
# Keep stdout (the clean "src --> dst" list) and stderr SEPARATE. Merging them
# lets ExifTool's stderr carriage-returns clobber the rename lines. Instead we
# capture stderr, then replay only the non-benign lines (undefined higher-
# priority tags emit harmless "[minor] Tag ... not defined" warnings).
ERRLOG="$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/rbd_err.$$")"

set +e
"${EXIFTOOL[@]}" "${RECURSE[@]}" "${ARGS[@]}" "${EXT_ARGS[@]}" "$FOLDER" 2>"$ERRLOG"
rc=$?
set -e

grep -v -E "Warning: \[minor\] Tag '[^']*' not defined|Warning: No writable tags set" \
    "$ERRLOG" >&2 || true
rm -f "$ERRLOG"

echo "Done."
exit "$rc"
