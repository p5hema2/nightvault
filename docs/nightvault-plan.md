# nightvault: Zusammenführung von photo-culler und rename-by-date

Stand: 2026-12-10. Das Repo `p5hema2/photo-culler` heißt jetzt `p5hema2/nightvault` (v1.8.2+4, Branch `main`).
rename-by-date liegt als Referenz in `legacy/rename-by-date/` (Kopie von der Lumix-Karte F:, ohne `._*`;
das gebündelte ExifTool `win/` und `mac/` ist per `.gitignore` ausgeschlossen).

## Entscheidungen (Martin, 2026-12-10)

- Repo umbenannt: photo-culler → **nightvault**.
- Event-Ordner hat **drei** Unterordner nach Typ: `Photo/`, `Video/`, `Audio/`, darunter **ein Ordner je Gerät**,
  benannt nach Modell und Seriennummer, z. B. `Video/DJI Osmo Pocket 3 <Seriennummer>` (Task-10, 2026-12-11; ersetzt
  das frühere `DCIM/` für Lumix-Fotos und -Videos). Ohne Seriennummer heißt der Ordner nur nach dem Gerät, ohne
  Gerät `Unbekannt`. Alte Event-Ordner mit `DCIM/` bleiben, wie sie sind.
- Begleitdateien der Videokameras werden **mitkopiert**: DJI `.LRF` und `.OSV`, GoPro `.LRV` und `.THM`. Die Vorschau-Proxys
  dienen dazu, in langen Videos schnell etwas zu finden.
- Originale auf der Karte werden **gelöscht, sobald sie gegen die Kopie geprüft sind**.
- **Zum Löschen markieren** (Task-16, 2026-12-12): eine ganze Session (Ziel *Löschen*) oder einzelne Dateien in ihrer
  Vorschau werden nie kopiert und mit *Originale löschen* von der Karte gelöscht, mit ihren Begleitdateien, obwohl es
  von ihnen keine Kopie gibt. Wächter ist dann allein Größe und Änderungszeit wie beim Einlesen.
- **Event-Ordner umbenennen** (Task-19, 2026-12-12): ein vorhandener Event-Ordner des Ziels wird in
  seiner Box umbenannt (✎), als Ganzes und an Ort und Stelle, nur auf einen gültigen `YYYY-MM-DD - Event`-Namen und nie
  auf einen Ordner, den es schon gibt, und nur auf Martins Druck hin.
- **Import direkt in den Share** (Task-23, 2026-12-30): neue Events werden ab jetzt direkt in den Share importiert, das
  Ziel ist `G:\Meine Ablage\Aufnahmen` (Google Drive for desktop), nicht mehr `D:\Aufnahmen\Zu Bearbeiten`. Die
  Share-Spalte des Imports (Task-17) entfällt damit; sie zeigte sonst das Ziel ein zweites Mal.
- Reihenfolge: **Import** (Lumix → X8 → DJI-Kameras), **danach** die Übersicht.
- **Der Import ist geräte-agnostisch.** Er weiß vorher nicht, welche Karte steckt, sondern sieht sich **jede Datei**
  an (Dateityp, `Make`/`Model`, `Encoder`, `Originator`, Seriennummer, Begleitdateien) und ordnet sie zu: Foto →
  `Photo/<Gerät>`, Video → `Video/<Gerät>`, Audio → `Audio/<Gerät>`. Eine Karte kann alles gemischt enthalten, auch weil
  Karten zwischen Geräten getauscht werden. Eine Erkennung „pro Karte“ gibt es nicht.
- Sessions mehrerer Geräte, die sich zeitlich überschneiden, gehören zum selben Event (z. B. Lumix + X8 am
  2026-11-14).
- ~~**Video der Fotokamera** (Task-2, 2026-12-10): ein Video geht nach `DCIM/`, wenn sein `Make`/`Model` dem eines Fotos auf
  **derselben Karte** gleicht, sonst nach `Video/`.~~ Ersetzt durch Task-10: jedes Video geht nach `Video/<Gerät>`.
- **Namen der X8-Takes** (Task-5, 2026-12-10, Option A): die Dateien eines Takes tragen den Zeitstempel seines
  **Beginns** (`TimeReference`) als gemeinsamen Namen, die Spur als Zusatz: `2026-11-14 20-45-02-952 MIX.wav`,
  `2026-11-14 20-45-02-952 3-4.wav`, `2026-11-14 20-45-02-952.bin`. Die Take-Nummer des X8 entfällt.
- Arbeit nach Flow: **vertikaler Schnitt**, bis zu **3 Lanes** parallel, Abnahme **gegen Mock-Karten**, die aus der
  aufgezeichneten Struktur der echten Karten gebaut werden (`fixtures/cards/`).

## 1. Ausgangslage

| | rename-by-date | photo-culler |
|---|---|---|
| Technik | Perl 5 + gebündeltes ExifTool 13.59, GUI im Browser über einen lokalen Server | Electron 41, React 19, TypeScript, Turborepo/pnpm, Vitest, CI auf macOS + Windows |
| Läuft von | der SD-Karte, ohne Installation (mac/win) | Installer bzw. portable Zip (Windows) und dmg/zip (Mac) |
| Kann | Karte einlesen → Name nach Aufnahmezeit → Sessions (90-min-Lücke) → Event-Ordner `YYYY-MM-DD - Event[/DCIM]` → **kopieren mit vollem MD5-Abgleich** → Originale löschen | Ordner ansehen, 0–5 Sterne bewerten (XMP/EXIF im Bild), Qualitäts-Score, **an Ort und Stelle umbenennen** nach Aufnahmezeit, Löschen nach Sternen |
| Tests | Plattform-Selftest, `--compare` gegen das alte Skript (1479/1479) | Vitest, Golden-Test der Benennung (937 Antworten der Perl-Engine) |

**Die wichtigste Erkenntnis:** Die Benennung ist schon verheiratet. `packages/image-utils/src/naming.ts`
und `rename.ts` sind ausdrücklich eine Portierung der Perl-Engine: dieselbe Tag-Leiter, dasselbe Format
`YYYY-MM-DD HH-MM-SS-fff`, derselbe `~hash`-Suffix, DCIM-Konsolidierung und Begleitdateien (RAW/XMP).
Ein Golden-Test hält das Ergebnis deckungsgleich mit der Perl-Engine.

**Was photo-culler fehlt**, also den eigentlichen Import:
1. **Kopieren über Laufwerke hinweg.** Der Executor nutzt `fs.rename`, das geht von der Karte nach D: nicht. Außerdem fehlt die MD5-Prüfung.
2. **Sessions und Event-Ordner.** `groupByTimestamp` gruppiert nur für die Anzeige (5 s) und teilt nicht in Sessions mit 90-min-Lücke.
3. **Originale nach dem Abgleich löschen**, Laufwerke erkennen, Vorabprüfung (Platz, Schreibprobe, Ziel in der Quelle).
4. **Audio.** WAV ist in `media.ts` gar nicht vorgesehen.
5. **Gesamtüberblick.** Die App kennt immer nur *einen* offenen Ordner und hat keinen Blick auf die Bibliothek (D: gegen G:).

## 2. Empfehlung: photo-culler wird nightvault, die Perl-Engine wird Referenz

- **Basis ist photo-culler.** Es hat CI, Tests, Installer und eine portable Version, und die Hälfte der Import-Logik steckt schon drin.
- **rename-by-date wird nicht weitergebaut.** Es kommt ins Repo unter `legacy/rename-by-date/` (ohne die 56 MB ExifTool-Binaries) und
  dient weiter als **Orakel** für den Golden-Test der Benennung. Etwa 75 % des Perl-Codes sind Notlösungen für Plattformen
  (HTTP-Server, JSON-Encoder, Ordner-Dialoge über PowerShell, Grenzen von Strawberry Perl), die mit Electron wegfallen.
  Der Kern, den wir übernehmen, umfasst rund 550 Zeilen Perl, das sind etwa 400–600 Zeilen TypeScript.
- **Die Regeln aus `WINDOWS-SELFTEST.md` gelten weiter**, auch nach dem Umzug in die neue Codebasis: kein `-m` bei ExifTool,
  keine `%-c`-Zähler, jede Datei mit `O_EXCL` (`wx`) anlegen, voller MD5-Abgleich mit Hash der Quelle beim Lesen, `utime` danach,
  Laufwerke über `(dev,ino)` statt über den Pfad erkennen, Argfiles nach `%TEMP%`, nichts auf die Karte schreiben.
- **Ohne Installation von der Karte:** Die portable Windows-Zip und die Mac-Zip von photo-culler können
  `rename-by-date/` auf der Karte ersetzen.

## 3. Ablauf in nightvault

```
Karte einstecken (F: Lumix · H: TASCAM · DJI · GoPro)
  → Import: Einlesen → Sessions → Event wählen/benennen → Prüfen → Kopieren (MD5) → Originale löschen
      Ziel: G:\Meine Ablage\Aufnahmen\YYYY-MM-DD - Event\Photo\<Gerät>\   (Fotos)
            G:\Meine Ablage\Aufnahmen\YYYY-MM-DD - Event\Video\<Gerät>\   (Videos, mit LRF/LRV/THM)
            G:\Meine Ablage\Aufnahmen\YYYY-MM-DD - Event\Audio\<Gerät>\   (WAV, mit .bin)
  → öffnet direkt im Culler (Thumbnails werden vorgewärmt) → bewerten → aussortieren
  → Übersicht: welches Event ist neu / in Arbeit (bewertet?) / fertig (siehe offene Fragen, Task-23)
```

## 4. Bauabschnitte

**P0: Repo-Grundlage** (klein)
- ✅ Repo umbenannt, `~/workspace/nightvault` ist der Repo-Wurzelordner, `rename-by-date` liegt in `legacy/` (Binaries ignoriert), Verweise `H:\rename-by-date` → `legacy/rename-by-date`.
- Noch **nicht** umbenennen: Die Dotfiles `.photo-culler-*` stecken in bestehenden Ordnern auf D: und G:. Ein Rebranding braucht später eine Lese-Migration, so wie es sie für die alte Ergebnisdatei schon gibt.

**P1: Import-Engine, rein** (`packages/image-utils/src/import.ts` + Tests)
- Karte durchlaufen (Regeln aus `enumerate`, aber `PRIVATE/AVCHD` nicht mehr ignorieren), `build_sessions` portieren (Lücke 90 min, Kennzeichnung klein/isoliert, nie stillschweigend weglassen), Plan pro Event-Ordner über das bestehende `planWith` mit vorbelegtem Namensraum.
- Begleitdateien pro Gerät: Lumix RW2, DJI `.LRF`/`.OSV`, GoPro `.THM`/`.LRV`, TASCAM `.bin`.
- ✅ (Task-2: b, Task-3: a) **Zwei Lücken der Perl-Engine beheben:** (a) Ein erneuter Import einer Datei, die beim letzten Mal einen `~hash`-Suffix bekommen hat, gilt als Fehler statt als „schon da“. (b) Wenn in einer Gruppe schon ein JPG im Ziel liegt, wird das RW2 dazu stillschweigend nicht kopiert. Für beide zuerst einen Test schreiben, der den Fehler zeigt.

**P2: Kopier-Executor** (`apps/desktop/src/main/import.ts`)
- ✅ (Task-3) Kopieren in 1-MiB-Blöcken, die Quelle dabei hashen, das Ziel mit `wx` anlegen, danach das Ziel zurücklesen und vergleichen, `utime` setzen.
- ✅ (Task-3, dazu: keine Zähler-Namen im Ziel, Quelle nicht im Ziel) Vorabprüfung: Platz, Schreibprobe, MAX_PATH, Ziel in der Quelle, Eventname für Windows gültig.
- ✅ (Task-4: zwei Klicks binnen 6 s, nur was der Lauf per MD5 geprüft kopiert hat, Größe vor jedem `unlink` erneut geprüft, `._`-Zwilling geht mit) Originale löschen ist ein **eigener** Schritt, nur bei verifizierten Dateien und mit Rückfrage.

**P3: Import-Oberfläche**
- ✅ (Task-6: dazu schlägt eine Session, die zeitlich in der Lücke eines bestehenden Event-Ordners liegt, diesen Ordner samt seinem Datum vor; die Namen passen ohne Rücksicht auf Groß-/Kleinschreibung, Akzente und ausgeschriebene Umlaute) Laufwerke anzeigen (Kartenerkennung), Sessions mit Häkchen, Event-Name mit Vorschlägen aus den vorhandenen Ordnern (damit „Überschall“ nicht wieder als „Ueberschall“ angelegt wird), Vorschau des Zielpfads.
- ✅ (Task-9) Mehrere Events auf einer Karte: jede Session bekommt ihren eigenen Eventnamen, gleiche Namen landen in einem Event-Ordner (datiert nach ihrer frühesten Session; liegt eine Session in der Lücke eines bestehenden Ordners ihres Namens, geht sie dorthin, so findet jede von zwei Überschall-Nächten ihren eigenen Ordner, und eine außerhalb aller teilt sich mit den übrigen ihres Namens einen Ordner, datiert nach der frühesten — neu, außer die Wurzel hat diesen Tag und Namen schon), und *Prüfen*, *Kopieren* und *Originale löschen* laufen einmal über alle Event-Ordner, ohne die Karte dazwischen neu einzulesen.
- ✅ (Task-3; seit Task-4 zeigt jeder Lauf erst seinen Bericht, denn dort wird gelöscht, und öffnet den Culler mit einem Klick) Nach dem Kopieren öffnet der Event-Ordner im Culler, die Thumbnails werden im Hintergrund erzeugt.
- Neue IPC-Kanäle: `PLAN_IMPORT`, `EXECUTE_IMPORT`, `DELETE_IMPORTED`, Fortschritt per Push.

**P4: Audio (TASCAM Portacapture X8)**, kommt direkt nach dem Lumix-Import
- `wav` in `media.ts` als eigene Klasse (`audio`) aufnehmen; der Culler zeigt Audio vorerst nur an, bewertet es aber nicht.
- **Startzeit:** Uhrzeit aus BWF `TimeReference` (Samples ÷ Samplerate, **modulo 24 h**, weil sie über einen Set
  hinweg über Mitternacht weiterzählt), Datum aus `DateTimeOriginal − Duration`. `DateTimeOriginal` selbst ist beim
  X8 der **Endzeitpunkt** (Details in `fixtures/cards/README.md`).
- Der Dateiname `261114_0050` ist Datum + Take-Nummer, **keine Uhrzeit**. `_MIX`, `_3-4` und `.bin` werden über das Präfix `JJMMTT_NNNN` gruppiert.
- Dateien werden auf je ~1 GB/1 h aufgeteilt, ein Set kann also aus mehreren Takes bestehen.

**P5: Übersicht** (Bibliothek)
- Wurzeln konfigurieren: `D:\Aufnahmen` (+ `Zu Bearbeiten`) und `G:\Meine Ablage\Aufnahmen`.
- Pro Event: Status *neu* (noch nicht bewertet) / *in Arbeit* (teilweise bewertet) / *fertig* (auf G:) / *nur G:*, dazu Anzahl Fotos, Videos und Audio. Event-Gleichheit über Datum + normalisierten Namen (Umlaute, Groß-/Kleinschreibung).
- **Nur lesen.** Auf G: (Google Drive) keine Thumbnails und keine Ergebnisdateien schreiben.
- Optional als CLI: `nightvault status`.

**P6: Altbestand aufräumen**
- Alte Ordner in `D:\Aufnahmen` von `YYYY-MM-DD Event` auf `YYYY-MM-DD - Event` umbenennen: erst eine Vorschau, dann auf Bestätigung.
- Schreibvarianten zusammenführen (Ueberschall/Uberschall/Überschall, Blacklist/BlackList).

## 5. Offene Fragen

- Dateinamen für Audio: Vorschlag Startzeit + Spur, z. B. `2026-11-14 20-45-02-952 MIX.wav`.
- Die DJI-Karte für die Mock-Struktur folgt.
- **P5 nach Task-23:** Neue Events liegen von Anfang an auf G:. Woran erkennt die Übersicht dann *fertig* (bisher: „auf
  G:“)? Und der Culler legt beim Öffnen eines importierten Events Thumbnails und Ergebnisdatei (`.photo-culler-*`) neben
  die Fotos, jetzt also in den Share, während P5 das für G: ausschließt.
