# Lagekarte

PWA fürs iPad zum Erstellen von Lagekarten im Einsatz.

- **Lagekarte:** Satellitenbild (Esri), OSM oder basemap.de, taktische Zeichen (angelehnt an DV 102), Pfeile, Linien, Absperrungen, Bereiche, Text, Einsatzverlauf mit Zeitstrahl, PNG-Export.
- **Grundriss:** Skizze → gerade Wände, Türen, Fenster, Treppen, Zeichen; Gebäudeumriss per Lasso aus dem Luftbild; mehrere Geschosse.
- **Offline:** App und angesehene Kartenbereiche werden zwischengespeichert, Daten liegen lokal.
- **Gemeinsam bearbeiten (optional):** über ein eigenes Supabase-Projekt (SQL in der App unter ⋯ → „Supabase-Verbindung einrichten“).

Kein Build-Schritt nötig: Der Ordner wird direkt über GitHub Pages ausgeliefert.
Bei Änderungen an der App `VERSION` in `sw.js` erhöhen, damit installierte Geräte aktualisieren.
