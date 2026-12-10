# Windows-Übergabe — rename-by-date

**Status: blind für Windows entwickelt.** Der Code läuft nachweislich auf macOS
(1479 echte Dateien, Abnahme-Test bestanden). Jede Stelle, die auf Windows
*angenommen* statt geprüft ist, steht unten in §4 und ist im Quelltext mit
`# WIN-UNVERIFIED:` markiert — jeweils mit Fallback.

**Was du auf Windows tun sollst:** §2 abarbeiten, §3 beantworten, Ergebnisse
zurückmelden. Wenn etwas rot ist, steht der Fallback in §4 — du (oder eine
Claude-Session im Ordner) kannst direkt weiterarbeiten, ohne auf mich zu warten.

```
grep -rn "WIN-UNVERIFIED" *.pl        # alle blinden Stellen im Code
```

---

## 0. Was gebaut wird

Foto-Import für Panasonic-Lumix-Karten, ohne Installation auf **macOS und Windows**.

* **Perl ist die Engine, der Browser das Fenster.** Auf keiner der beiden
  Plattformen existiert ein Perl-GUI-Toolkit (`Tk`, `Tkx`, `Wx`, `Win32::GUI`,
  `Prima` — alle geprüft, alle nicht vorhanden). Perl startet daher einen lokalen
  Server auf `127.0.0.1` und öffnet den Standardbrowser.
* **Zero-Install auf Windows:** `win\exiftool_files\perl.exe` ist ein komplettes
  Strawberry Perl 5.32, das ohnehin auf der Karte liegt. Kein Git Bash, kein Python.
* **Nur Module, die in BEIDEN Perls vorhanden sind.** Verboten, weil im
  Windows-Bundle fehlend: `JSON::PP`, `Getopt::Long`, `HTTP::Tiny`, `Term::*`,
  `Unicode::Normalize`, `Win32::OLE`, `Win32::API::Callback`. Ebenfalls verboten:
  `fork` (auf Win32 Thread-Emulation).

**Funktionen:** Umbenennen nach Aufnahmezeit (`YYYY-MM-DD HH-MM-SS-fff.EXT`),
Sessions per Lückenerkennung (90 min) statt Kalendertag — damit eine Clubnacht
über Mitternacht **eine** Session bleibt —, mehrere Sessions in **einen**
Event-Ordner (`2026-07-30 - Let it Roll`, optional mit `DCIM`-Unterordner), dann
Kopieren → Zielordner im Explorer öffnen → verifizieren → Originale löschen.

### Nicht mehr verhandelbare Regeln (jede aus einem gemessenen Fehlschlag)

| Regel | Grund |
|---|---|
| **Niemals `-m` an einen `-FileName<`-Aufruf** | `-m` macht aus „Tag not defined" einen ignorierbaren Fehler → ExifTool interpoliert **leer** → `P1044029.JPG` wird zu `.JPG`. Ohne `-m` wird die Zuweisung übersprungen (korrekt). Nachgewiesen in beide Richtungen. |
| **Kein `%-c`-Zähler** | Zähler werden in `readdir`-Reihenfolge verteilt (NTFS namenssortiert, APFS hash-sortiert → **plattformabhängige Namen**) und *rutschen nach*, wenn eine Datei gelöscht wird. Nachgewiesen: nach einem Cull-Durchgang erbt ein Foto das `"reject"`-Urteil **und das Thumbnail** eines anderen. Stattdessen Content-Hash: `… 21-15-18-925~a3f1.JPG`. |
| **Jedes Anlegen mit `O_EXCL`** | Zwei-Karten-Import in denselben Zielordner überschreibt sonst still. Nachgewiesen: 2 Dateien rein, 1 Datei drin, Exit 0, keine Warnung. |
| **SubSec-Rungs direkt über ihrem Geschwister** | Im alten Skript lag `CreateDate` **über** `SubSecCreateDate` → Millisekunden wurden verworfen, sobald die beiden oberen Rungs fehlten. |
| **Kein Auto-Skip kleiner Sessions** | Die Lückenerkennung *erzeugt* kleine Sessions aus einem echten Drehtag: Tag 2 des Festivals sind vier Sessions mit 9/1/9/5 Dateien. Jede Zahlenschwelle würde 24 echte Dateien inkl. Video stillschweigend verwerfen. Nur markieren (`KLEIN`/`ISOLIERT`), nie weglassen. |
| **Verifikation = volles MD5, Quelle beim Kopieren gehasht** | Gemessen: Karte liest 80–142 MiB/s, MD5 läuft 409 MiB/s → Hashen kostet 8 %. Voll-Verifikation +47 % statt +147 %. `Größe+mtime` ist **Theater**, weil wir die mtime per `utime` selbst wiederherstellen — sie passt immer. |
| **`copy` + `utime`** | `File::Copy` setzt die mtime auf „jetzt". `FileModifyDate` ist die letzte Rückfallebene der Namensfindung — eine Kopie ohne mtime-Fix verändert künftige Namen. Auf der Karte nachgewiesen. |
| **Pfade nur per UTF-8-Argfile an ExifTool** | `-charset filename=utf8 -@ argfile`, **in dieser Reihenfolge**. Einträge müssen **absolut** sein: ein relativer Pfad mit `-` am Anfang wird still als Option verschluckt, `-ver` würde *ausgeführt*. |
| **`ShellExecuteW` explizit ausschreiben** | `Win32::API` hängt anhand `IsUnicode()` automatisch `A` oder `W` an. Strawberry ist ein **Non-Unicode-Build** → nacktes `'ShellExecute'` bindet still **ShellExecuteA** und verstümmelt Namen außerhalb CP1252. Deine Umlaute würden funktionieren und den Bug verdecken. |
| **Nie den Exit-Code von `explorer.exe` prüfen** | Er ist auch bei Erfolg `1`. |
| **Karte nie über Mount-Pfad oder Volume-Name identifizieren** | Beide Karten heißen `LUMIX`. Die Mount-Punkte haben in einer Sitzung **dreimal** getauscht; ein Volume hat sich mitten in der Sitzung selbst umbenannt. Identifikation über `(dev, ino)` plus Größe/neuestes Aufnahmedatum in der GUI. |
| **Argfiles und Proben nach `%TEMP%`, nie auf die Karte** | Die Karte kann schreibgeschützt sein, und alles, was liegen bleibt, landet später im Foto-Archiv. |

---

## 1. Vorbereitung

Der komplette Ordner muss vorhanden sein, nicht nur einzelne Dateien:

```
rename-by-date\
    rename-by-date.bat      <- Einstiegspunkt (Windows)
    rename-by-date.sh       <-      "         (macOS)
    run-selftest.bat        <- Plattform-Selftest (Windows)
    run-selftest.sh         <-      "             (macOS)
    lib\
        rename-by-date.pl   <- die Engine
        rbd-selftest.pl     <- 31 Plattform-Pruefungen
    doc\
        WINDOWS-SELFTEST.md <- diese Datei
    legacy\
        rename-by-date.sh   <- das originale Bash-Skript, archiviert
        README.txt
    mac\exiftool + mac\lib
    win\exiftool.exe + win\exiftool_files\    <- enthaelt perl.exe
```

**Im Wurzelverzeichnis liegen nur Starter.** Die `.pl`-Dateien werden nie
ausgefuehrt, sondern als Argument an einen Interpreter uebergeben:

```
rename-by-date.bat  ->  win\exiftool_files\perl.exe  -I…\lib  lib\rename-by-date.pl %*
rename-by-date.sh   ->  /usr/bin/perl                        lib/rename-by-date.pl "$@"
```

Das Zielsystem braucht deshalb **kein installiertes Perl, keine `.pl`-Verknuepfung
und kein Ausfuehrungs-Bit auf der `.pl`** — exFAT koennte letzteres ohnehin nicht
speichern. Alle Argumente werden durchgereicht, `rename-by-date.bat --plan E:\DCIM`
funktioniert also genauso wie der direkte Aufruf.

Die Engine sucht `mac\` bzw. `win\` nicht neben sich, sondern **aufwaerts** bis zu
drei Ebenen — die Struktur ist also nicht fest verdrahtet.
> **SmartScreen:** Von der Karte gibt es **keine** Warnung — exFAT kann keine
> NTFS-Alternate-Data-Streams speichern, trägt also kein Mark-of-the-Web. Nur wenn
> du ein ZIP heruntergeladen und auf **NTFS** entpackt hast, kann „Windows hat Ihren
> PC geschützt" erscheinen → Rechtsklick → Eigenschaften → *Zulassen*.

---

## 2. Durchführung

### 2a. Plattform-Selftest

`run-selftest.bat` doppelklicken (ein Verzeichnis kann per Drag-and-drop drauf
gezogen werden), oder:

```bat
cd /d E:\rename-by-date
run-selftest.bat
```

### 2b. Engine gegen das alte Skript prüfen (der wichtigere Test)

Das ist der Abnahme-Test: die Perl-Engine berechnet Namen selbst, der Referenzlauf
benutzt die Leiter des alten Shell-Skripts, und **jede** Abweichung muss in eine der
zwei erwarteten Klassen fallen. Auf macOS: **1479 von 1479 identisch.**

```bat
rename-by-date.bat --compare E:\DCIM --recursive > compare-win.txt 2>&1
type compare-win.txt
```

Erwartete Ausgabe am Ende:

```
Ergebnis
  identisch                                        1479
  UNERKLAERTE Abweichungen                            0
BESTANDEN
```

**Wenn hier „UNERKLAERTE Abweichungen" > 0 steht, ist das der wichtigste Befund
des ganzen Laufs** — bitte die aufgelisteten Beispiele mitschicken. Am
wahrscheinlichsten liegt es an `readdir`-Reihenfolge (NTFS sortiert nach Namen,
APFS nach Hash), was genau der Grund ist, warum wir `%-c` abgeschafft haben.

### 2c. Sessions und Plan (schreiben nichts)

```bat
rename-by-date.bat --sessions E:\DCIM --recursive
rename-by-date.bat --plan     E:\DCIM --recursive
```

`--sessions` muss auf deiner 512-GB-Karte **5 Sessions** finden, die größte mit
1405 Dateien von 21:05 bis 04:03 über Mitternacht. Wenn die Zahlen von macOS
abweichen, stimmt etwas mit dem Tag-Lesen nicht.

---


### 2d. Die GUI (der eigentliche Einstieg)

```bat
rename-by-date.bat
```

Ohne Argumente startet der lokale Server und oeffnet den Standardbrowser. Auf
macOS verifiziert: Laufwerksliste, Scan mit Live-Fortschritt, Sessions,
Ziel-Vorschau, Beenden. Zu pruefen sind die Windows-spezifischen Teile:

| Was | Erwartung | Wenn nicht |
|---|---|---|
| Browser oeffnet sich mit intakter URL | Adresszeile zeigt `?t=` vollstaendig | Risiko 7 in Abschnitt 4 |
| Firewall-Dialog | keiner | Risiko 11 |
| Laufwerksliste | zeigt die Kartenbuchstaben mit freiem Platz und `DCIM`-Kennzeichnung | Risiko 3 der Volume-Erkennung; Pfad ins Textfeld tippen |
| Fortschrittsbalken laeuft durch | zaehlt bis zur Dateizahl hoch, ohne einzufrieren | Risiko 1 (`open q{-\|}` in Listenform) |
| `Durchsuchen ...` | nativer Ordner-Dialog **vor** dem Browser | Beobachtung B1, Risiko 6 |
| Beenden | Seite zeigt 'beendet', Konsole schliesst | 'Strg-C' im Fenster |

Der Server bindet ausschliesslich `127.0.0.1` mit einem ephemeren Port und einem
Einmal-Token in der URL. Auf macOS gepruefte Ablehnungen: ohne Token 403,
falsches Token 403, fremder `Host` 403, `Sec-Fetch-Site: cross-site` bei
fetch 403, von der LAN-IP nicht erreichbar.

### 2e. Der Executor (kopieren, verifizieren, loeschen)

Ablauf in der GUI: **Pruefen** -> **Kopieren** -> **Zielordner oeffnen** ->
**Originale loeschen**. Jeder Schritt ist ein eigener Klick; nichts passiert
automatisch.

**Pruefen** rechnet den vollstaendigen Plan durch, ohne etwas zu schreiben, und
zeigt acht Vorbedingungen. Bei einem harten Blocker bleibt **Kopieren** gesperrt
und `/api/copy` verweigert mit Begruendung. Auf macOS verifizierte Blocker:

| Blocker | Warum hart |
|---|---|
| Zaehler-Namen (`-N`) liegen im Ziel | Die wurden nichtdeterministisch in readdir-Reihenfolge vergeben und koennen nachrutschen. Genau der Pfad, auf dem ein Foto das Cull-Urteil eines anderen erbt. |
| Ziel liegt in der Quelle (ueber `(dev,ino)`, nicht per String) | wuerde sich selbst einlesen |
| Quelle liegt im Ziel | Loeschen wuerde die Kopie treffen |
| Schreibprobe scheitert | read-only Mount, oder Defenders Controlled Folder Access |
| Eventname mit `< > : " \| ? *`, Punkt/Space am Ende, oder `CON`/`NUL`/`COM1`... | auf Windows nicht oeffnbar |
| `MAX_PATH`: `len(Ziel) + 33 > 259` | `perl.exe` ist nicht `longPathAware` |
| zu wenig freier Platz | inkl. 4 KB pro Datei fuer AppleDouble-Sidecars, wenn macOS auf exFAT schreibt |

**Kopieren** streamt jede Datei in 1-MiB-Bloecken, hasht die Quelle **waehrend**
des Lesens mit und liest das Ziel danach einmal zum Vergleich. Volle
Byte-Verifikation zum Preis von +47 % statt +147 %. Zieldateien werden mit
`O_EXCL` angelegt: ein belegter Name scheitert laut statt still zu
ueberschreiben. Nach 5 Fehlern in Folge bricht der Lauf ab (eine abgezogene
Karte erzeugt sonst 1400 gleiche Meldungen). `mtime` wird per `utime`
wiederhergestellt.

**Originale loeschen** braucht zwei Klicks (der Knopf fragt zurueck und
entschaerft sich nach 6 Sekunden von selbst). Geloescht wird nur, was byteweise
verifiziert im Ziel liegt, und unmittelbar vor jedem `unlink` wird noch einmal
geprueft, dass die Kopie da ist und dieselbe Groesse hat.

**Auf Windows zu pruefen:**

| Was | Erwartung | Wenn nicht |
|---|---|---|
| Kopieren laeuft durch, Balken bewegt sich | `N kopiert und verifiziert, 0 Fehler` | Risiko 1 (`open q{-\|}`) bzw. Risiko 3 (`%TEMP%`) |
| Ziel unter `Bilder`/`Dokumente`/`Desktop` | Schreibprobe schlaegt an, bevor 1479 Dateien scheitern | Risiko 12 (Controlled Folder Access) |
| `Zielordner oeffnen` | Explorer-Fenster mit dem Zielordner | Risiko 6 (`ShellExecuteW`) |
| Eventname mit Umlaut | Ordner korrekt benannt, auch im Explorer | Risiko 6 - `ShellExecuteA` wuerde verstuemmeln |
| Zweiter Lauf in dasselbe Ziel | `0 kopiert, N uebersprungen` | Idempotenz kaputt - schwerster denkbarer Befund |

**Hinweis zu Photo Culler:** die App legt ihren Cache **innerhalb** des
Quellordners ab (`DCIM/<ordner>/.photo-culler-thumbs/`) plus
`.photo-culler-results.json`. Der Scan ignoriert beides. Wenn du spaeter die
Originale loeschst, bleiben Cache und Ergebnis-JSON als Waisen zurueck - die
darfst du von Hand mitloeschen.
## 3. Manuelle Beobachtungen

Diese vier kann kein Skript über sich selbst feststellen:

**B1 — Kam der Ordner-Dialog VOR den Browser?**
Der Dialog wird aus einem Hintergrundprozess geöffnet, während der Browser vorne
ist. Ein neuer Prozess darf sich den Fokus normalerweise nicht nehmen. Ich benutze
ein Dummy-Formular mit `TopMost = $true` als Besitzer — der übliche Fix, aber
unverifiziert.
→ **Vordergrund** / **hinter dem Browser (Taskleiste blinkt)** / **nicht erschienen**

**B2 — Hat der Browser die vollständige URL bekommen?**
`http://127.0.0.1:<port>/?t=deadbeef` — der `?t=`-Teil muss da sein.
→ **vollständig** / **abgeschnitten** / **falscher Browser** / **Konsolenfenster blitzte auf**

**B3 — Kam eine Firewall-Meldung?**
Erwartung: **nein**. Loopback wird von einem eingebauten WFP-Filter erlaubt, und der
Windows-Dialog ist eine *Block*-Meldung, keine *Bind*-Meldung. Drittanbieter-Firewalls
(ESET, Kaspersky, Comodo) fragen trotzdem manchmal.
→ **keine** / **Windows Defender Firewall** / **Drittanbieter: \_\_\_\_**

**B4 — Ist eine Seite aufgegangen?**
Ein Store-/UWP-Browser als Standard kann Loopback **nicht** erreichen und würde
hängen statt einen Fehler zu zeigen. Chrome, Edge (Chromium), Firefox sind
Desktop-Apps und nicht betroffen.
→ **Fehlerseite (gut)** / **hängt**

---

## 4. Blind entwickelt — die Annahmen und ihre Fallbacks

Nach Risiko sortiert. `grep -rn "WIN-UNVERIFIED" *.pl` findet die Stellen im Code.

| # | Annahme | Wenn falsch, dann… | Fallback |
|---|---|---|---|
| 1 | **`open '-\|', @liste` funktioniert auf Strawberry Perl.** Win32 hat keinen echten `fork`; die Listenform vermeidet die Shell, ist aber ein anderer Codepfad als auf Unix. Betrifft **jeden** ExifTool-Aufruf. | Kein Tag wird gelesen; `--compare` liefert 0 Referenznamen. | ExifTool mit `-w` in eine Datei schreiben lassen und die Datei lesen — gar keine Pipe. Ca. 15 Zeilen in `run_capture`. |
| 2 | **`@INC` des gebündelten `perl.exe` enthält `exiftool_files\lib`.** Strawberry hat den Interpreter in `perl532.dll` und leitet `@INC` aus deren Verzeichnis ab — belegt dadurch, dass `exiftool.pl` `use strict` *vor* seinem `@INC`-`BEGIN` ausführt. | `Can't locate strict.pm in @INC` beim Start. | `run-selftest.bat` setzt bereits `-I"…\exiftool_files\lib"`. Falls auch das versagt: `BEGIN { unshift @INC, … }` aus `$0` berechnet, vor dem ersten `use`. |
| 3 | **`%TEMP%` ist gesetzt und beschreibbar** (für Argfiles). | `die "Argfile …: Permission denied"`. | Kette `TEMP → TMP → C:\Windows\Temp` ist schon drin. Letzter Ausweg: Argfile neben das `.pl`, nie auf die Karte. |
| 4 | **`exiftool.exe -charset filename=utf8 -@ argfile` liest Umlaut-Pfade verlustfrei.** Steht so in der mitgelieferten `windows_exiftool.txt`. | Dateien mit Umlauten werden übersprungen oder falsch benannt. | Keiner. Die ANSI-Kommandozeile verliert alles außerhalb CP1252 — deshalb *ist* das Argfile der Fallback. Selftest-Prüfung 7 deckt es ab. |
| 5 | **`File::Spec->devnull` ist `nul` und beschreibbar** (stderr-Unterdrückung im Referenzlauf). | Warnungs-Rauschen in der Ausgabe, sonst harmlos. | `{quiet_err=>1}` weglassen. Rein kosmetisch. |
| 6 | **`Win32::API` lädt und `ShellExecuteW` funktioniert** mit der Prototyp-Form `'NPPPPI','N'` und `0` für die NULL-Parameter. Noch nicht implementiert, nur geplant. | Zielordner öffnet sich nach dem Kopieren nicht. | `explorer.exe "<pfad>"` — dann aber Pfade mit `,` oder `=` **zwingend** quoten (Explorer benutzt kein `CommandLineToArgvW`, Kommas sind Feldtrenner), Backslash am Ende strippen, Exit-Code ignorieren. |
| 7 | **`start "" "<url>"` öffnet den Standardbrowser mit intaktem Query-String.** `start` ist ein `cmd`-Builtin, der erste gequotete Parameter ist der Fenstertitel — daher das leere `""`. | Browser öffnet nicht oder ohne `?t=`. | `ShellExecuteW` mit der URL. URL bleibt bewusst auf `[A-Za-z0-9:/?=._-]` beschränkt: ein `%` würde Perl über `cmd` routen, das `%VAR%` expandiert. |
| 8 | **`dir /-c` Freiplatz-Parsing auf deutschem Windows.** Regel: letzte Zifferngruppe der letzten nicht-leeren Zeile — konstruktionsbedingt locale-unabhängig. | Platz-Check wird übersprungen. | `fsutil volume diskfree`, sonst auf `ENOSPC` pro Datei reagieren. |
| 9 | **`readdir`-Reihenfolge auf NTFS ist namenssortiert.** Nur noch relevant für den Referenzlauf in `--compare`, weil die Engine selbst keine Reihenfolge mehr benutzt. | `--compare` zeigt Suffix-Abweichungen. | Genau deshalb gibt es die Content-Hash-Benennung. Abweichungen hier sind ein *Beweis* für die Entscheidung, kein Bug. |
| 10 | **`MAX_PATH`**: `perl.exe` ist **nicht** `longPathAware` (`exiftool.exe` schon). Rechnung: `len(Zielordner) + 33 ≤ 259`. | Fehler bei tiefen Zielpfaden. | Flacheren Zielordner wählen; der Selftest rechnet das Budget aus. |
| 11 | **Kein Firewall-Dialog bei `127.0.0.1`-Listener.** Mechanismus belegt (WFP-Permit-Filter; der Dialog ist eine *Block*-Meldung), auf macOS durch Unerreichbarkeit von der LAN-IP bestätigt — aber nie ein unterdrückter Dialog beobachtet. | Einmal „Zulassen" klicken. | Keiner nötig. `0.0.0.0` würde den Dialog auslösen *und* das Tool ins LAN hängen — deshalb wird explizit auf Loopback gebunden. |
| 12 | **Controlled Folder Access** (Defenders Ransomware-Schutz) blockiert Schreibvorgänge nach `Bilder`/`Dokumente`/`Desktop` mit nichtssagender Fehlermeldung. Ungetestet. | Kopieren scheitert scheinbar grundlos. | Schreibprobe vorab (create-write-unlink) und konkreter Hinweistext statt `errno`. |

---

## 5. Ergebnis-Vorlage

```
Windows-Version:        (z.B. 11 24H2)
Pfad:                   E:\rename-by-date
Antivirus:              (Defender / anderes)

selftest-win.txt:       ___ passed, ___ warnings, ___ FAILED   (Datei anhängen)
compare-win.txt:        identisch ____ / unerklaert ____       (Datei anhängen)
--sessions:             ___ Sessions, groesste ___ Dateien

B1 Ordner-Dialog:       Vordergrund / dahinter / nicht erschienen
B2 Browser-URL:         vollstaendig / abgeschnitten / falscher Browser
B3 Firewall:            keine / Defender / Drittanbieter: ______
B4 Seite geladen:       Fehlerseite / haengt

Sonstiges:
```

Alles zusammen in den Chat kopieren, oder Claude Code in `E:\rename-by-date`
starten und sagen: *„lies WINDOWS-SELFTEST.md, selftest-win.txt und compare-win.txt"*.

---

## 6. Stand

**Fertig und auf macOS verifiziert:**

* Namens-Engine - Abnahme-Test 1479/1479 identisch mit dem alten Skript
* Lueckenerkennung, Content-Hash-Kollisionen, Idempotenz-Erkennung
* HTTP-Server mit Sicherheitstor (6 Ablehnungen geprueft, von der LAN-IP nicht erreichbar)
* GUI mit Live-Fortschritt fuer Scan und Kopieren
* Executor: Preflight mit 8 Vorbedingungen, Kopieren mit vollem MD5, Reveal, verifiziertes Loeschen
* 31 Plattform-Pruefungen im Selftest

**Gemessene Executor-Tests (alle auf Kopien, nie auf den echten Karten):**

| Test | Ergebnis |
|---|---|
| 20 Dateien / 502 MB kopieren | 20/20 verifiziert, MD5-Mengen Quelle=Ziel identisch, mtime erhalten |
| zweiter Lauf, gleiches Ziel | 0 kopiert, 20 als inhaltsgleich uebersprungen, null Hash-Suffixe |
| Kollision mit fremder Datei gleichen Namens | fremde Datei unangetastet, neue als `...~9acf.JPG` |
| Originale loeschen | 14 geloescht, 0 behalten, 0 Fehler, Ziel unveraendert |
| Blocker: Zaehler-Namen im Ziel | blockiert, Kopieren verweigert mit Begruendung |
| Blocker: Ziel in der Quelle | blockiert |
| Blocker: Eventname mit `:` | abgelehnt |
| Blocker: keine Session gewaehlt | abgelehnt |

**Offen:** das Zusammenfuehren zweier Karten in denselben Event-Ordner in einem
Durchgang (heute: zweimal laufen lassen, was dank Content-Hash und `O_EXCL`
sicher ist, aber unbequem). Und alles aus Abschnitt 4 - die Windows-Seite ist
blind entwickelt.
