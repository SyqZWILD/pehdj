# PehDJ

DJ- und Karaoke-Programm für Chromebooks. Läuft in Chrome, auch ohne Internet, auf Bosnisch, Deutsch und Englisch.

- 2 oder 4 Decks, Mixer, Sync, Loops, Hot Cues, Effekte, Sampler, Automix und Aufnahme
- Karaoke mit MP4, WebM, MP3+CDG, MP3+LRC und ZIP, auch auf einem zweiten Bildschirm
- Die Musik bleibt auf dem eigenen Gerät oder USB-Stick und wird nirgends hochgeladen

## Installieren

Die Webseite in Chrome öffnen und in der Adresszeile auf „Installieren“ klicken.

## Bauen

`python3 build.py` erzeugt `dist/pehdj.html` (eine einzelne Datei), danach erzeugt `python3 build_app.py` die App in `docs/`. Für die Symbole werden Node.js und Playwright gebraucht.
