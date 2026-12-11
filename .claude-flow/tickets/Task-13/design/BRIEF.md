# Briefing: Nightvault-Import, Ansicht „Quellen · Sessions · Events"

Du gestaltest EINE Bildschirmansicht der Desktop-App **Nightvault**: Electron, Dark UI, Tailwind-Grautöne, Akzent Blau.
Martin Heß fotografiert und filmt Clubs, Events und Festivals.
Die Ansicht ist ein klickbarer Entwurf, kein Produktionscode.
Martin sieht sie sich unterwegs auf dem HANDY an, deshalb muss sie bei 390 px Breite genauso gut funktionieren wie bei 1440 px.

Der jetzige Entwurf ist `project/Main.dc.html` in diesem Ordner. Martin sagte: „so in der Art". Lies ihn ganz: Er zeigt das Dateiformat, das funktioniert.

## Martins Wünsche, in seinen Worten (zusammengefasst)

- Statt „Auswahl hierher": ganz einfache Zuordnung, indem er eine Session per **Drag & Drop** auf ein Event zieht.

**Links: Quellen**
- Meist angesteckte USB-Geräte: SD-Karten im Lesegerät, oder Kameras und Recorder direkt per USB.
- Ab und zu auch ein lokaler Ordner.
- Mehrere gleichzeitig, auszuwählen per Checkbox.

**Mitte: die analysierten Sessions der angekreuzten Quellen**, wie bisher.

**Rechts: das Ziel**
- Er kann einen **Zielpfad auswählen**; das jetzige „Ändern" deutet das nur an.
- Im Zielpfad liegen schon Events. Sie werden zur Auswahl **vorgeschlagen**.
- Er will eine **Übersicht, wie viel davon schon vorhanden ist** in diesen Ordnern.
- **Immer** die Möglichkeit, zu einem **neuen Event** hinzuzufügen.

## Fachliche Regeln (alles schon entschieden, bitte so abbilden)

**Erkennung der Dateien**
- Die App beurteilt jede DATEI einzeln, nie die Karte, denn Karten werden zwischen Geräten getauscht.
- Eine Karte kann Lumix-Fotos, DJI-Videos und X8-Audio gemischt enthalten.

**Sessions**
- Sessions entstehen über ALLE angekreuzten Quellen gemeinsam, nach Aufnahmezeit.
- Eine neue Session beginnt nach einer Lücke von mehr als 90 min. Die Lücke ist einstellbar (1–1440 min).
- Eine Nacht über Mitternacht ist EINE Session.
- Eine Session mit unter 10 Dateien ist „klein".
- „Isoliert" heißt: unter 5 Dateien und mehr als 6 h Abstand zu beiden Nachbarn.
- Dateien ohne Datum bilden einen eigenen Block „ohne Datum" und werden nie kopiert.
- Mehrere Events auf einer Karte (Backup vergessen) sind der Normalfall: Jede Session bekommt ihr eigenes Ziel, und alles wird in EINEM Lauf geprüft und kopiert. Die Karte wird dafür nicht neu eingelesen.
- Session-Splitting gibt es im Import nicht; das macht er später im Culler.

**Zielordner und Event-Namen**
- Ein Event-Ordner heißt `YYYY-MM-DD - Name` und liegt direkt im Zielpfad (Beispiel `D:\Aufnahmen`).
- Das Datum ist das der frühesten zugeordneten Session.
- Mehrere Sessions mit demselben Namen gehen in EINEN Ordner.
- Tippt er den Namen eines vorhandenen Events, das zeitlich passt, wird dieses Event verwendet (sein Datum, seine Schreibweise).
- `Überschall`, `Ueberschall` und `Uberschall` gelten als derselbe Name. Vorhandene Schreibweisen werden beim Tippen vorgeschlagen.
- Vorschlag: Ein vorhandenes Event, dessen Dateien zeitlich in die Lücke einer Session fallen (z. B. eine zweite Karte derselben Nacht), wird für diese Session vorgeschlagen.

**Neues Layout im Event-Ordner**
- `Photo/`, `Video/`, `Audio/`, darunter je ein Ordner pro Gerät `<Name> <Seriennummer>`.
- Gerätenamen: Lumix S5D, GoPro Hero 11, DJI Osmo Pocket 3, DJI Osmo 360, Portacapture X8, Zoom H6.
- X8 und H6 speichern keine Seriennummer und heißen nur „Portacapture X8" bzw. „Zoom H6".
- Zeige Seriennummern nur als erfundene Platzhalter (z. B. `‹SN›` oder `SN …4821`), NIE echte.
- Altes Layout (DCIM, SOUND, lose Dateien) kann in bestehenden Events noch liegen. Es wird hier NICHT umgebaut, das ist ein späteres Ticket.

**„Schon vorhanden"**
- Eine Datei, die mit gleichem Inhalt schon im Ziel liegt, wird nicht noch einmal kopiert („schon da").
- Pro Session und pro Ziel-Event ist das zählbar: z. B. „612 Dateien, davon 340 schon da".
- Pro vorhandenem Event gibt es eine Übersicht dessen, was drin liegt: Dateien je Typ und Gerät und die Größe.

**Ablauf**
- *Prüfen* (Preflight) und *Kopieren* laufen über ALLE Zuordnungen auf einmal.
- Danach ein Bericht pro Event-Ordner.
- Nicht zugeordnete Sessions bleiben auf der Karte.
- *Originale löschen* kommt erst NACH dem Kopieren im Bericht. Die Lumix-Karte ist schreibgeschützt, dort geht Löschen nicht.
- Der Bericht muss nicht gestaltet werden, höchstens angedeutet.

**Seine Geräte, für realistische Beispieldaten**
- Lumix S5D (Fotos und Videos)
- TASCAM Portacapture X8 (WAV-Takes)
- Zoom H6
- DJI Osmo Pocket 3
- DJI Osmo 360
- GoPro Hero 11
- Erfinde plausible Daten: Clubnächte von 22 Uhr bis 5 Uhr, Hunderte Fotos, Dutzende Videos, ein Dutzend Audio-Takes, Größen in GB.
- Keine echten Seriennummern, keine erfundenen Fakten über die App.

## Drag & Drop: harte Anforderungen

- Eine Session (oder mehrere ausgewählte) wird auf ein Event oder auf „Neues Event" gezogen.
- Es muss mit MAUS und mit TOUCH funktionieren. HTML5-`draggable` funktioniert auf dem Handy nicht.
  - Baue das Ziehen mit Pointer Events (`onPointerDown`, `onPointerMove`, `onPointerUp`, `setPointerCapture`) und einem mitlaufenden Ghost.
  - Das Drop-Ziel wird per `document.elementFromPoint` und `data-*`-Attribut erkannt.
  - Drop-Ziele werden beim Ziehen hervorgehoben.
  - Auf Touch erst nach einem kurzen Long-Press oder über einen Ziehgriff, damit Scrollen weiter geht.
- Auf dem Handy liegen die Spalten untereinander, und Ziehen über eine lange Seite ist mühsam. Löse das gut, zum Beispiel:
  - eine kompakte, angeheftete Drop-Leiste mit den Events, die beim Ziehen erscheint, oder
  - Tabs, oder
  - ein Bottom-Sheet.
- Zusätzlich eine Alternative ohne Ziehen (Tippen → Ziel wählen), aus Gründen der Zugänglichkeit. Sie soll aber zweitrangig sein, Drag & Drop ist der Hauptweg.
- Eine Zuordnung muss lösbar sein und das Ziel sichtbar an der Session stehen.
- Ziehen auf „Neues Event" legt es an und fragt nach dem Namen (inline, kein Browser-Dialog; `alert`/`prompt` sind verboten). Das Datum kommt automatisch.

## Dateiformat (.dc.html, Design Component): Regeln, die STILL fehlschlagen, wenn verletzt

- Kopf exakt: `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>…</title><script src="./support.js"></script></head>`.
- Body: `<x-dc>` … `</x-dc>`, darin optional `<helmet><style>…</style></helmet>` (unter 25 Zeilen außer Fonts; nur Seitengrundlagen, a/a:hover, Pseudo-Klassen, Keyframes).
- Danach `<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1440,"height":900}}'>` mit `class Component extends DCLogic { … renderVals() { return {…} } }`.
- Klassisches JS, keine Imports, kein TypeScript. Konstanten auf oberster Ebene vor der Klasse gehen (wie im jetzigen Entwurf).
- `this.state` / `this.setState` / React-Lebenszyklus (`componentDidMount`, `componentWillUnmount`) sind verfügbar, `render()` nicht.
- ALLE Oberfläche steht als Markup in `<x-dc>`. Nichts per Skript bauen (`innerHTML`, `appendChild`, eigenes `window.X`).
- Refs: ein Callback `ref="{{ setRef }}"` ist erlaubt.
- Keine globalen keydown-Handler.
- `{{ pfad }}` ist NUR ein gepunkteter Lookup (`{{ s.name }}`, `{{ $index }}`, `{{ true }}`), NIE ein Ausdruck (`{{ !x }}`, `{{ a+b }}` scheitern still). Alles in `renderVals()` vorberechnen.
- Attribute: `x="{{ pfad }}"` übergibt den Rohwert (Funktion, Zahl, Bool); `x="a {{p}} b"` interpoliert einen String. Interpolierte `style`-Strings gehen (`style="background: {{ x.bg }}"`).
- Events in JSX-camelCase: `onClick="{{ fn }}"`, `onPointerDown="{{ item.down }}"`. Handler pro Element an jedes Listen-Element in `renderVals()` hängen.
- `<sc-for list="{{ items }}" as="item" hint-placeholder-count="3">`, `<sc-if value="{{ cond }}" hint-placeholder-val="{{ false }}">`. Die `hint-*`-Attribute immer setzen. Ein `else` gibt es nicht: Lege eine zweite `sc-if` mit dem vorberechneten Gegenwert an.
- Jedes Nicht-Void-Element schließen, jedes Attribut in Anführungszeichen. `class` geht, `for` geht.
- Statische Farben inline per `style="…"`. Grundlegendes in `<helmet><style>`.
- Icons als Inline-Stroke-SVG mit `aria-hidden="true"`, nie Emoji. Kein `<iframe>`.
- Netzwerk nur über den Google-Fonts-`css2`-Link im helmet.
- Barrierefrei: echte `<button>`, `<input>` + `<label>`, `aria-label` an Icon-Buttons, Kontrast mindestens 4.5:1 (auch graue 11–12-px-Labels; `#9ca3af` auf `#1f2937`/`#111827` geht), Touch-Ziele mindestens 44 px.
- Es ist eine PAGE: flüssiges Root ohne feste px-Breite, `max-width`-Container erlaubt. Bei Telefonbreite stapeln oder umschalten.
- `@media`-Queries im helmet sind erlaubt und für das Handy-Layout sinnvoll. Klassen dafür am Element mit `class="…"`.
- Kein Filler, kein Lorem ipsum, keine KI-Klischees (Verlaufsflächen, Karten mit linkem Farbrand, Emoji). Sprache der Oberfläche: Deutsch.
- Die Datei sollte eher kompakt bleiben (Richtwert 15–30 KB). Inhalt nie dafür streichen.
