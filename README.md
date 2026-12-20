# GeoGrid – Local rank heatmaps

See where a business ranks on Google Maps from every point of a grid around it, using live data from [DataForSEO](https://dataforseo.com).

It's a static web app: it runs entirely in the browser and is hosted free on GitHub Pages.

## Use it

1. Open the app and go to **Settings**.
2. Paste your DataForSEO **API login** and **API password** (from app.dataforseo.com/api-access, not your dashboard password) and click **Test connection**.
3. **New scan** → find the business → add keywords → pick a grid size → **Run scan**.

Without a login, or with "Use demo data" ticked, scans use made-up data and cost nothing.

## Features

- Find the business three ways: name and full address; a Google Maps link, CID, Place ID, coordinates or the text the Maps app shares; or a pin dropped on the map
- Grids from 3×3 to 15×15, in km or miles, desktop or mobile results
- Live mode (~1 minute, $0.002 per point) or Standard mode (~5–15 minutes, $0.0006 per point)
- Up to 5 keywords per scan
- Average rank, average total rank, top-3 share (SoLV), found-in count
- Top results at every point, competitor list, and any competitor's grid on the map
- Ranking factors against the top 3 (rating, reviews, category) and suggestions
- Top-3 coverage by distance from the business
- Ranks, heatmap and change views on the map; compare with the previous scan of the same business
- Client report (save as PDF), PNG image with your agency name, colour and logo, and CSV export
- Scan history saved in the browser, with backup export/import

## Privacy

The DataForSEO login is stored only in your browser (or only for the session if "Remember" is off) and is sent only to `api.dataforseo.com`. Scans are stored in your browser's local storage. Location search uses OpenStreetMap Nominatim; map tiles come from OpenStreetMap.

## Files

`index.html`, `styles.css`, `app.js`, Leaflet 1.9.4 in `vendor/leaflet` (BSD-2-Clause) and the Public Sans font in `vendor/fonts` (OFL).
