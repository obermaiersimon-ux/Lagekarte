# Einsatzdoku – Einrichtung mit Netlify und OneDrive

> **In der Lagekarte enthalten:** Die Einsatzdoku liegt jetzt auch unter `https://obermaiersimon-ux.github.io/Lagekarte/doku/` und wird in der Lagekarte über „Doku“ geöffnet. Für OneDrive dort in der App-Registrierung (Schritt 2) zusätzlich die Umleitungs-URIs `https://obermaiersimon-ux.github.io/Lagekarte/doku/` und `https://obermaiersimon-ux.github.io/Lagekarte/doku/index.html` eintragen und `doku/config.js` im Repository ausfüllen. Die Anmeldung öffnet sich im ganzen Fenster; danach oben links „‹ Lagekarte“ tippen.

Einsatzdoku ist eine Web-App (PWA) für die iPads auf den Fahrzeugen. Sie legt pro Einsatz einen Ordner an. Fotos, Einsatztagebuch und Messungen werden verschlüsselt auf dem iPad gespeichert. Nach dem Abschließen wird alles direkt in das OneDrive der Feuerwehr hochgeladen und danach vom iPad gelöscht.

Die App liegt bei **Netlify**. In dieser Anleitung steht `https://DEIN-NAME.netlify.app/` für eure Netlify-Adresse. Ihr findet sie in Netlify unter **Site configuration → Site details**.

## Übersicht: In 5 Schritten zur fertigen Verbindung

1. Netlify-Adresse prüfen
2. App bei Microsoft registrieren
3. `config.js` ausfüllen und neu auf Netlify hochladen
4. iPad einrichten und bei OneDrive anmelden
5. Mit einer Übung testen

## Schritt 1: Netlify-Adresse prüfen

1. Die Netlify-Adresse in Safari öffnen. Es muss die Einsatzdoku mit dem Logo der Taufkirchener Feuerwehr erscheinen.
2. Die Adresse genau so notieren, wie sie im Browser steht, mit `https://` und Schrägstrich am Ende, z. B. `https://einsatzdoku-ff-taufkirchen.netlify.app/`.
3. Optional: Den Namen ändern unter **Site configuration → Site details → Change site name**. Das am besten **vor** Schritt 2 tun, denn jede Adressänderung muss auch bei Microsoft nachgetragen werden.

Die Datei `_headers` im Paket setzt bei Netlify automatisch zusätzliche Sicherheitseinstellungen. Sie muss mit hochgeladen werden.

## Schritt 2: App bei Microsoft registrieren (einmalig, ca. 10 Minuten)

Dafür braucht es ein Konto mit Administratorrechten im Microsoft 365 der Feuerwehr. Wenn ihr keins habt, gebt diesen Schritt an denjenigen weiter, der euer Microsoft 365 verwaltet, z. B. Gemeinde oder IT-Dienstleister.

1. Unter https://entra.microsoft.com anmelden.
2. **App-Registrierungen** öffnen (über das Suchfeld oben) und **Neue Registrierung** wählen:
   - **Name:** `Einsatzdoku`
   - **Unterstützte Kontotypen:** Nur Konten in diesem Organisationsverzeichnis
   - **Umleitungs-URI:** Plattform **Single-Page-Anwendung (SPA)**, Adresse: `https://DEIN-NAME.netlify.app/`
3. **Registrieren** klicken.
4. Unter **Authentifizierung** bei „Single-Page-Anwendung“ eine zweite Umleitungs-URI ergänzen: `https://DEIN-NAME.netlify.app/index.html`. Dann klappt die Anmeldung auch, wenn die App über diese Adresse geöffnet wurde. Speichern.
5. **API-Berechtigungen → Berechtigung hinzufügen → Microsoft Graph → Delegierte Berechtigungen**:
   `Files.ReadWrite`, `offline_access`, `openid`, `profile` anhaken. Danach **Administratorzustimmung für … erteilen** klicken. Alle vier Zeilen müssen einen grünen Haken haben.
6. Auf der Seite **Übersicht** zwei Werte kopieren:
   - **Anwendungs-ID (Client)**
   - **Verzeichnis-ID (Mandant)**

Ist das OneDrive ein privates Microsoft-Konto (z. B. `@outlook.de`) statt Microsoft 365? Dann in Punkt 2 als Kontotyp „Konten in einem beliebigen Organisationsverzeichnis und persönliche Microsoft-Konten“ wählen und in `config.js` bei `tenant` den Wert `common` eintragen.

## Schritt 3: config.js ausfüllen und neu auf Netlify hochladen

1. Im entpackten Ordner die Datei `config.js` mit einem Texteditor öffnen. Am Mac geht TextEdit, unter Windows Editor.
2. Die beiden Werte aus Schritt 2 eintragen:

```js
window.EINSATZDOKU_CONFIG = {
  tenant: 'Verzeichnis-ID hier einfügen',
  clientId: 'Anwendungs-ID hier einfügen',
  folder: 'Einsatzdoku'
};
```

   `folder` ist der Ordner in OneDrive, in dem alle Einsätze landen. Die Werte sind nicht geheim.

3. Speichern und den **ganzen Ordner** neu auf Netlify hochladen:
   - **Drag & Drop:** In Netlify die Seite öffnen, dann **Deploys** wählen und den Ordner in das Feld „Drag and drop your site output folder here“ ziehen. Es muss immer der ganze Ordner sein, nicht nur die geänderte Datei.
   - **Mit Git (GitHub o. ä.):** `config.js` im Repository ändern. Netlify veröffentlicht dann automatisch neu.
4. Warten, bis bei Deploys „Published“ steht.

## Schritt 4: iPad einrichten (pro Fahrzeug)

1. **iPad absichern:**
   - Code-Sperre an, mindestens 6 Stellen
   - Automatische Sperre kurz, z. B. 2 Minuten
   - iCloud-Fotos aus
   - Live Text an (Einstellungen → Allgemein → Sprache & Region → Live Text)
2. `https://DEIN-NAME.netlify.app/` in **Safari** öffnen, dann **Teilen → Zum Home-Bildschirm**. Die App ab jetzt immer über das Symbol mit dem Kirchturm starten.
3. **PIN festlegen** (4 Ziffern). Die PIN braucht nur, wer Einstellungen ändert oder alte Einsätze ansehen bzw. löschen will. Im Einsatz wird sie nicht abgefragt.
4. **⚙ Einstellungen** öffnen (PIN eingeben) und den **Fahrzeugnamen** eintragen, z. B. `HLF 20`. Er steht später in jedem Ordner- und Dateinamen.
5. Im Abschnitt **OneDrive** auf **Anmelden** tippen. Mit dem Feuerwehr-Konto anmelden, dessen OneDrive genutzt werden soll, und **„Angemeldet bleiben“** bestätigen.
6. Zurück in der App steht oben rechts grün **„OneDrive bis …“**. Damit ist die Verbindung hergestellt.

**Alle iPads mit demselben Feuerwehr-Konto anmelden.** Dann landen die Fahrzeuge eines Einsatzes im selben Einsatzordner.

## Schritt 5: Mit einer Übung testen

1. **+ Übung** tippen.
2. Kennzeichen- bzw. Hausnummern-Foto und ein, zwei weitere Fotos machen, einen Tagebucheintrag speichern.
3. **Einsatz abschließen:** Ein Fax ins Faxfeld scannen oder die Felder von Hand ausfüllen, unterschreiben, dann **Abschließen und hochladen**.
4. Im OneDrive des Feuerwehr-Kontos nachsehen, unter `Einsatzdoku/Übungen/…/HLF_20/`. Dort müssen die Fotos und das Einsatztagebuch als PDF liegen.

## Wenn die Anmeldung nicht klappt

| Meldung / Verhalten | Ursache | Lösung |
|---|---|---|
| „The redirect URI … does not match“ (AADSTS50011) | Adresse bei Microsoft weicht ab | Umleitungs-URI exakt wie die Netlify-Adresse eintragen, mit `https://` und Schrägstrich am Ende (Schritt 2, Punkte 2 und 4) |
| „Need admin approval“ / „Administratorgenehmigung erforderlich“ | Zustimmung fehlt | In Entra bei API-Berechtigungen „Administratorzustimmung erteilen“ klicken |
| „Application … not found in the directory“ (AADSTS700016) | Falsche IDs in `config.js` | Anwendungs-ID und Verzeichnis-ID prüfen und neu hochladen |
| Knopf „Anmelden“ ist grau | `config.js` noch leer oder alte Version geladen | Neu hochladen, App ganz schließen und neu starten |
| „Upload nicht abgeschlossen“ | Kein Internet oder Anmeldung abgelaufen | Einsatz bleibt verschlüsselt gespeichert und wird automatisch hochgeladen, sobald beides wieder da ist |

## Was in OneDrive ankommt

```
Einsatzdoku/
  2026-12-06_B_1_1_1234567/                    (ein Ordner pro Einsatz: Datum + Einsatznummer)
    HLF_20/                                    (ein Unterordner pro Fahrzeug bzw. iPad)
      Fotos/
        B_1_1_1234567_2026-12-06_HLF_20_Foto_001.jpg     (Wasserzeichen, Kommentar in den Metadaten)
        …
      B_1_1_1234567_2026-12-06_HLF_20_Einsatztagebuch.pdf
      B_1_1_1234567_2026-12-06_HLF_20_Messprotokoll.pdf  (nur wenn gemessen wurde)
    LF_10/
      …
  Übungen/
    2026-12-10_ohne_Nr/ …
```

Alle Dateien beginnen mit Einsatznummer, Datum und Fahrzeug. So lassen sie sich auch außerhalb des Ordners eindeutig zuordnen.

## Im Einsatz

1. **+ Neuer Einsatz** tippen. Für Übungen **+ Übung** wählen: Sie landen im Ordner `Übungen`, Fotos und Einsatztagebuch sind mit „ÜBUNG“ gekennzeichnet.
2. **Fotos:** Zuerst die rot umrandete Kachel mit dem Kennzeichen-/Hausnummer-Symbol antippen und das **Kennzeichen** bzw. die **Hausnummer des Einsatzorts** fotografieren. Das ist Pflicht. Weitere Fotos gehen über **Foto aufnehmen**. Kommentare kannst du tippen oder mit dem Mikrofon der Tastatur diktieren.
3. **Einsatztagebuch:** Eintrag und optional eine Bemerkung schreiben und speichern. Datum und Uhrzeit kommen automatisch dazu. Mit **Uhrzeit ändern** lassen sich Einträge nachtragen, sie sind dann im PDF als „nachgetragen“ gekennzeichnet.
4. **Messprotokoll (bei Bedarf, ganz unten):** Gerät und Messenden eintragen, dann jede Messung mit Messort und den Werten O2, CO, H2S und Ex speichern. Bereits verwendete Messorte stehen in der Auswahl „Bereits gemessen an“. Werte über A1 werden gelb markiert, über A2 rot. Das Messprotokoll wird als eigene PDF abgelegt, im Einsatztagebuch stehen nur Beginn und letzte Messung.
   **Alarmschwellen** stehen in den Einstellungen. Voreingestellt sind CO A1 20 / A2 200 ppm (Dräger-Empfehlung für Feuerwehren) und O2 19–23 Vol-%. H2S und Ex bitte mit den Werten eures Geräts füllen.
5. **Einsatz abschließen:**
   - Ins Faxfeld tippen, „Text scannen“ wählen, die Kamera aufs Fax halten und „Einfügen“ tippen.
   - **Daten übernehmen** und prüfen.
   - **Einsatzleiter und Tagebuchführer** unterschreiben mit dem Finger.
   - **Abschließen und hochladen**.

   Falls sich die Kamera beim Scannen nicht öffnet: **Fax fotografieren** wählen, im Foto lange auf den Text drücken, dann „Alles auswählen“ und „Kopieren“. Den Text ins Faxfeld einfügen. Das Fax-Foto wird nicht gespeichert.

Ohne Internet oder ohne gültige Anmeldung wartet der Einsatz verschlüsselt auf dem iPad. Er wird automatisch hochgeladen, sobald beides wieder da ist.

## Gut zu wissen

- **Anmeldung alle 24 Stunden:** Microsoft lässt Web-Apps höchstens 24 Stunden angemeldet. Oben rechts steht, bis wann die Anmeldung gilt. Danach reicht meist ein Tipp auf „Bei OneDrive anmelden“ und auf das Konto. Im Einsatz selbst wird keine Anmeldung gebraucht, der Upload wartet.
- **Updates:** Neue Version wie in Schritt 3 als ganzen Ordner auf Netlify hochladen. Dabei die eigene `config.js` behalten, also nicht mit der leeren Vorlage überschreiben. Die iPads holen sich die neue Version beim nächsten Start mit Internet.
- **PIN vergessen:** Im PIN-Fenster „PIN vergessen?“ wählen und eine neue PIN festlegen. Laufende und noch nicht hochgeladene Einsätze bleiben erhalten. Bereits hochgeladene werden vom iPad entfernt, sie liegen ja in OneDrive.
- **Wie stark schützt die PIN?** In der App sperrt sie nach Fehlversuchen zuverlässig. Gegen jemanden, der die gespeicherten Daten mit Technik aus dem iPad holt, schützen 4 Ziffern aber nur kurz. Der wichtigste Schutz bei Verlust oder Diebstahl bleibt deshalb der Gerätecode des iPads, zusammen mit dem zügigen Upload.
- **Nicht wochenlang liegen lassen:** iPadOS kann Daten von Web-Apps löschen, die lange nicht benutzt wurden.

## Datenschutz – was die App technisch sicherstellt

- **Verschlüsselung auf dem iPad:** Alle Einsatzdaten (Fotos, Kommentare, Tagebuch, Messungen, Faxdaten) werden mit AES-256 verschlüsselt, jeder Einsatz mit eigenem Schlüssel.
- **PIN nur bei Bedarf:** Laufende und noch nicht hochgeladene Einsätze sind mit einem Schlüssel geschützt, der an das iPad gebunden ist. Bereits hochgeladene Einsätze lassen sich auf dem iPad nur noch mit der PIN öffnen.
- **Alarmfax:** Es wird nur auf dem iPad gelesen, mit der Apple-Funktion „Text scannen“. Bild und Text des Fax werden nicht gespeichert, nur die übernommenen Felder.
- **Fotos:** Sie landen nicht in der Mediathek oder in der iCloud. Standortdaten (GPS) werden beim Speichern entfernt.
- **Keine fremden Dienste:** Alle Programmteile liegen in der App selbst. Eine Sicherheitsrichtlinie erlaubt nur Verbindungen zu Microsoft 365.
- **Upload mit Gegenprüfung:** Erst wenn jede Datei vollständig in OneDrive liegt, wird der Einsatz vom iPad gelöscht.
- **Netlify:** Dort liegt nur der Programmcode, nie Einsatzdaten. Netlify sieht beim Laden der App die IP-Adresse des iPads (Server-Protokolle). Netlify ist ein US-Anbieter, das gehört in die Dokumentation für den Datenschutzbeauftragten.

## Für den Datenschutzbeauftragten

- **Verarbeitete Daten:** Einsatzfotos (können Personen und Kennzeichen zeigen), Einsatzdaten aus dem Alarmfax (Adresse, Mitteiler mit Telefonnummer, Lage), Einsatztagebuch, Messwerte, Unterschriften.
- **Speicherorte:** verschlüsselt auf dem iPad (vorübergehend), danach Microsoft 365 / OneDrive der Feuerwehr.
- **Hosting des Programmcodes:** Netlify (keine Einsatzdaten, nur Abruf der App-Dateien).
- **Keine weiteren Empfänger.** Keine Auswertung durch KI- oder andere Cloud-Dienste.
- **Zu klären:**
  - Eintrag im Verzeichnis von Verarbeitungstätigkeiten
  - Vertrag zur Auftragsverarbeitung mit Microsoft (über den Microsoft-365-Vertrag)
  - Bewertung des Hostings bei Netlify
  - Zugriffsrechte auf den OneDrive-Ordner
  - Löschfristen in OneDrive
