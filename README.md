# Ernährungs-App

Kalorien-, Makro- und Wasser-Tracker als PWA (iPhone-Home-Bildschirm).

- Die Daten liegen im eigenen **Synology Daten-Hub** (`https://hub.ruecker-cloud.de`, Pfad `/api/v1/ernaehrung/...`). Dieses Repository enthält nur den App-Code, keine Daten.
- Zugriff über einen Bearer-Token (`hub_…`), der nur im Browser (localStorage) dieses Geräts liegt. Kein GitHub-Token, keine App-Verschlüsselung nötig.
- Offline-first: Änderungen landen lokal und in einer Warteschlange (mit Idempotency-Key) und werden synchronisiert, sobald der Hub erreichbar ist. Statusanzeige oben rechts, „Verbindung testen“ und „Jetzt synchronisieren“ in den Einstellungen.
- Widget: `widget/Ernaehrung-Widget.js` (Scriptable) liest `GET /api/v1/summary/ernaehrung` mit demselben Hub-Token aus dem iPhone-Schlüsselbund.
