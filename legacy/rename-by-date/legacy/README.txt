Archiv: das originale Bash-Skript (156 Zeilen), das die neue Engine ersetzt.

Aufbewahrt als Referenz. Der Abnahme-Test lib/rename-by-date.pl --compare
reproduziert sein Verhalten auf 1479 echten Dateien exakt (1479/1479 identisch).

Zum Ausfuehren muss es NEBEN mac/ und win/ liegen, weil es ExifTool relativ zu
sich selbst sucht. Also eine Ebene hoeher kopieren, nicht von hier starten.

Zwei bekannte Fehler, die in der neuen Engine behoben sind:
  1. CreateDate lag ueber SubSecCreateDate -> Millisekunden wurden verworfen,
     sobald die beiden obersten Rungs fehlten.
  2. Leeres Array unter set -u: bricht mit stock bash 3.2 (jedem Mac ohne
     Homebrew-bash) im Standardfall ohne -r ab.
