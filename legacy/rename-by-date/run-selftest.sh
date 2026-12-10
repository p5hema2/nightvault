#!/bin/sh
#
# Starter fuer macOS/Linux -> lib/rbd-selftest.pl
#
# Die .pl wird NIE ausgefuehrt - sie ist ein Argument fuer den Interpreter.
# Das Zielsystem braucht also keine .pl-Verknuepfung, keinen Shebang und kein
# Ausfuehrungs-Bit auf der .pl (exFAT kann das ohnehin nicht speichern).
#
# Diese Datei muss LF behalten: ein CR in der Shebang-Zeile ergibt
# "bad interpreter: /bin/sh^M".

# Eigenes Verzeichnis aus $0, NIE aus dem cwd. "--" schuetzt vor fuehrendem
# "-", "pwd -P" kanonisiert, alles gequotet fuer "/Volumes/LUMIX 1/...".
SELF_DIR=$(cd -- "$(dirname -- "$0")" && pwd -P) || exit 1

PL="$SELF_DIR/lib/rbd-selftest.pl"
if [ ! -f "$PL" ]; then
    echo "FEHLER: nicht gefunden: $PL" >&2
    echo "Den kompletten Ordner kopieren, nicht nur diese Datei." >&2
    exit 9
fi

# System-Perl zuerst (macOS liefert 5.34 mit), dann PATH.
if [ -x /usr/bin/perl ]; then
    PERL=/usr/bin/perl
elif PERL=$(command -v perl 2>/dev/null) && [ -n "$PERL" ]; then
    :
else
    echo "FEHLER: kein Perl gefunden. macOS liefert es normalerweise mit." >&2
    exit 9
fi

exec "$PERL" "$PL" --timing "$@"
