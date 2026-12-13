# data/

`species.json` is generated from the website by `dev/export-species.js` (run after `dev/build.py`).
The iPhone app reads it so that species, minimum sizes, closed seasons and bans always match the website.

- `format`: 1. `generated`: ISO time.
- `countries[C].regions[R]`: `name` {pt,en,es}, `lawNote` {pt,en,es} (source of the rules), `species` count. `countries[C].default`: default region.
- `species[latin]`: names (`pt`, `alt`, `en`, `es`, `fr`, `esAlt`), `fam`, `ord`, `fao`, `iucn`, `manualPage`, `desc` {pt,en,es}, `appFish` {name, sub} (the diary's fish key) or null, `onlyES`.
- `law[R][latin]`: `min` (e.g. "36 cm"), `banned`, `closed` [{from:"MM-DD", to:"MM-DD", who, area: {pt,en,es} or null (null = whole region)}]. Species without rules in a region are absent.
- `danger[latin]`: {pt,en,es} text. `presence[latin]`: {c,m,a} = y / r / n (Portugal mainland, Madeira, Azores).
