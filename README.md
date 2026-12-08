# Lagekarte

PWA fürs iPad zum Erstellen von Lagekarten im Einsatz.

- **Lagekarte:** Satellitenbild (Esri), OSM oder basemap.de, taktische Zeichen (angelehnt an DV 102), Pfeile, Linien, Absperrungen, Bereiche, Text, Einsatzverlauf, PNG-Export.
- **Aufzeichnung:** Lagekarte und Grundriss werden automatisch alle 15 Minuten (einstellbar) auf dem Gerät gesichert (IndexedDB, `js/record.js`); frühere Stände lassen sich in der Präsentation ansehen und als Bild exportieren.
- **Grundriss:** Skizze → gerade Wände, Türen, Fenster, Treppen, Zeichen; Gebäudeumriss per Lasso aus dem Luftbild; mehrere Geschosse.
- **Offline:** App und angesehene Kartenbereiche werden zwischengespeichert, Daten liegen lokal.
- **Einheit / mehrere Tablets (optional):** über ein eigenes Supabase-Projekt (anonyme Anmeldung an, Realtime „Allow public access“ aus, SQL aus der App unter ⋯ → „Supabase-Verbindung einrichten“). Stammgeräte per Stammgerät-Link ohne Freigabe, Gäste per Gast-Link mit Freigabe, Sperren und Link-Erneuerung möglich.

Kein Build-Schritt nötig: Der Ordner wird direkt über GitHub Pages ausgeliefert.
Bei Änderungen an der App `VERSION` in `sw.js` erhöhen, damit installierte Geräte aktualisieren.
