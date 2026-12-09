// Zentrale Einstellungen für alle iPads. Einmal vor dem Hochladen auf den Webspace ausfüllen.
// Die Werte stammen aus der App-Registrierung in Microsoft Entra (siehe ANLEITUNG.md).
// Sie sind nicht geheim. Auf einzelnen iPads können sie in den Einstellungen überschrieben werden.
window.EINSATZDOKU_CONFIG = {
  tenant: '',          // Verzeichnis-ID (Mandant), z. B. '1a2b3c4d-....' oder 'feuerwehr-xyz.de'
  clientId: '',        // Anwendungs-ID (Client-ID) der App-Registrierung
  folder: 'Einsatzdoku' // Ordner in OneDrive, in dem die Einsatzordner angelegt werden
};
