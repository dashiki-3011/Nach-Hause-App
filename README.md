# Nach Hause

PWA, die mit einem Tipp zurück zum Zielort führt: Richtungspfeil mit Entfernung, Pistenkarte von Val Thorens, Lifte als Ziele, deutsche Sprachansagen und Übergabe an Apple Karten. Stand: MVP des PRD (Schritte 1 bis 11), noch ohne Feldtest auf dem iPhone.

## Entwickeln

```bash
npm install
npm run dev      # lokal ansehen
npm test         # Peilung und Ansagelogik
npm run build    # fertige App im Ordner dist/
```

## Aufs iPhone bringen

Die App braucht eine HTTPS-Adresse, sonst liefert iOS weder Standort noch Kompass.

1. Hosten, eine der beiden Möglichkeiten:
   - **GitHub Pages:** Projekt in ein GitHub-Repository pushen (Branch `main`), dann unter Settings → Pages als Source "GitHub Actions" wählen. Der Workflow in `.github/workflows/deploy.yml` baut und veröffentlicht bei jedem Push.
   - **Ohne Git:** `npm run build` ausführen und den Ordner `dist/` bei Cloudflare Pages oder Netlify per Drag-and-drop hochladen.
2. Die Adresse auf dem iPhone in Safari öffnen, Teilen → "Zum Home-Bildschirm".
3. App vom Home-Bildschirm starten, Einstellungen öffnen, am Eingang der Unterkunft "Hier ist mein Zuhause" tippen und die Adresse für Apple Karten eintragen.
4. "Nach Hause" tippen und Standort sowie Kompass (Bewegung und Ausrichtung) erlauben.

Eine bebilderte Anleitung für Anwender liegt unter `public/anleitung/` und ist in der App über „Hilfe" auf der Startseite erreichbar.

## Anpassen

- **Startsound:** `public/sounds/start.wav` ist eine künstliche, kratzige Stimme, die „nach Hause" sagt, erzeugt auf dem Mac mit `npm run voice` (andere Systemstimme: `npm run voice -- Anna`). Für eine eigene Aufnahme die Datei unter demselben Namen ersetzen. Die erste Ansage folgt nach einer kurzen Pause.
- **Pisten und Lifte:** liegen in `src/data/valthorens.json` (Val Thorens samt Orelle und dem oberen Teil von Les Menuires, © OpenStreetMap-Mitwirkende, ODbL). Zum Aktualisieren die Abfrage aus `scripts/build-data.mjs` ausführen, als `data-raw/overpass.json` speichern, dann `npm run data`. Die Talstation jedes Lifts wird über die Höhe beider Enden bestimmt; vor Ort stichprobenartig mit dem Pistenplan vergleichen.
- **Icon:** `public/icon.svg` bearbeiten, dann `npm run assets`.

## Weg über Pisten und Lifte

Bei einem Lift als Ziel, und bei „Nach Hause" mit eingeschaltetem Schalter „Auf der Piste", schlägt die App vor, über welche Pisten und Lifte man dorthin kommt (`src/route.ts`). Pisten werden bergab befahren, Lifte von der Tal- zur Bergstation.

- **Kürzester Weg** ist die Vorgabe: nach Strecke, unabhängig von der Schwierigkeit, also auch über rote und schwarze Pisten. Über die Auswahl in der Weg-Liste lässt sich auf **Leichtester** umschalten; die App fragt dann, ob das künftig immer vorgewählt sein soll. Die aktive Wegart steht als farbiges Schild unter dem Zielnamen. In den Einstellungen löscht „Alles zurücksetzen" Zuhause, Adresse und alle Einstellungen.
- **„Auf der Piste"** belegt sich bei jedem Öffnen selbst vor: an, wenn Zuhause weiter als 500 m entfernt und über Pisten und Lifte erreichbar ist. Ein Tipp überstimmt das bis zum nächsten Öffnen.
- Der Vorschlag stammt aus OpenStreetMap-Daten und kennt keine Sperrungen.

Auf Android öffnet der Routen-Button Google Maps, sonst Apple Karten.

## Grenzen

Der Pfeil zeigt die Luftlinie, nicht den Weg. Standort gibt es auf iOS nur, solange die App im Vordergrund ist. Die App ersetzt weder Pistenregeln noch Notruf (112).
