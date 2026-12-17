# 💣 Minesveiper

En moderne klone av det klassiske minesveiperspillet, med jevn canvas-grafikk, realistiske sjøminer og eksplosjoner med ild, gnister, røyk og trykkbølge.

**Spill nå:** https://rolf-william.github.io/minesveiper/

## Funksjoner
- Tre nivåer: **Lett** (9×9, 10 miner), **Middels** (16×16, 40), **Ekspert** (30×16, 99)
- Første trykk er alltid trygt
- Animerte avdekkinger, vaiende flagg, kjedeeksplosjoner, skjermrystelse og konfetti ved seier
- Syntetisert lyd (Web Audio), ingen lydfiler
- Rekorder og statistikk lagres lokalt i nettleseren
- **Fungerer uten nett** (PWA med service worker), kan installeres på PC og iPad
- Tilpasset mus og berøring; brettet snus automatisk på stående skjerm

## Kontroller
| | PC | iPad / berøring |
|---|---|---|
| Grav | Venstreklikk | Trykk |
| Flagg | Høyreklikk | Hold inne, eller slå på flaggmodus 🚩 |
| Åpne naboer (akkord) | Klikk på tall / venstre+høyre | Trykk på tall |
| Nytt spill | `N` / `F2` / smilefjeset | Smilefjeset |
| Flaggmodus | `F` | Knappen «Grav/Flagg» |

## Installere som app
- **iPad (Safari):** Åpne lenken → Del-knappen → *Legg til på Hjem-skjerm*.
- **PC (Chrome/Edge):** Åpne lenken → installer-ikonet i adressefeltet.

Etter første besøk fungerer spillet uten nett.

## Kjøre lokalt
Åpne `index.html` direkte for å spille, eller start en lokal server for å teste offline-funksjonen:
```
python -m http.server 8000
```
og gå til http://localhost:8000.

## Filer
- `index.html`, `style.css`, `game.js` – selve spillet (ingen avhengigheter)
- `sw.js` – service worker for offline-bruk (øk `CACHE`-versjonen ved endringer)
- `manifest.webmanifest`, `icons/` – PWA-oppsett

MIT-lisens.
