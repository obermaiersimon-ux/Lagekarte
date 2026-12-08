# Lagekarte

PWA fürs iPad zum Erstellen von Lagekarten im Einsatz.

- **Lagekarte:** Satellitenbild (Esri), OSM oder basemap.de, taktische Zeichen (angelehnt an DV 102), Pfeile, Linien, Absperrungen, Bereiche, Text, Einsatzverlauf, PNG-Export.
- **Kräfteübersicht:** Einheiten mit Stärke (F/UF/M/Σ), PA-Trägern, Status, Abschnitt, Auftrag; Übernahme der Fahrzeuge von der Lagekarte; CSV-Export (`js/kraefte.js`).
- **Funkskizze & Einsatzabschnitte:** Einsatzleitung, Abschnitte mit Leiter und Funkgruppe, zugeordnete Einheiten; Bereiche auf der Karte einem Abschnitt zuordnen; PNG-Export.
- **Wetter:** DWD-Daten über Bright Sky (Ersatz Open-Meteo): Wind, Böen, Temperatur, Feuchte, Vorhersage, DWD-Warnungen; Windpfeil auf der Karte; automatische Aktualisierung alle 15 min (`js/wetter.js`).
- **Feuerwehrpläne:** Objektbibliothek (PDF/Bilder, IndexedDB, offline), Betrachter mit Zoom, FwP-Zeichen auf der Karte, Hinweis bei Einsätzen in der Nähe, Übersichtsplan als Kartenbild, Weitergabe als `.lkplaene`-Datei (`js/plaene.js`, pdf.js in `vendor/pdfjs`, Apache-2.0).
- **Aufzeichnung:** Lagekarte und Grundriss werden automatisch alle 15 Minuten (einstellbar) auf dem Gerät gesichert (IndexedDB, `js/record.js`); frühere Stände lassen sich in der Präsentation ansehen und als Bild exportieren.
- **Grundriss:** Skizze → gerade Wände, Türen, Fenster, Treppen, Zeichen; Gebäudeumriss per Lasso aus dem Luftbild; mehrere Geschosse.
- **Offline:** App und angesehene Kartenbereiche werden zwischengespeichert, Daten liegen lokal.
- **Einheit / mehrere Tablets (optional):** über ein eigenes Supabase-Projekt (anonyme Anmeldung an, Realtime „Allow public access“ aus, SQL aus der App unter ⋯ → „Supabase-Verbindung einrichten“). Stammgeräte per Stammgerät-Link ohne Freigabe, Gäste per Gast-Link mit Freigabe, Sperren und Link-Erneuerung möglich.

Kein Build-Schritt nötig: Der Ordner wird direkt über GitHub Pages ausgeliefert.
Bei Änderungen an der App `VERSION` in `sw.js` erhöhen, damit installierte Geräte aktualisieren.
