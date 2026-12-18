# Darts Trainer

A personal darts training app that installs on an Android phone. It's a plain HTML/CSS/JavaScript web app with no build step, and it works offline once installed.

## What's in it
- **X01 practice** (301/501/701): double-out, bust rules, checkout routes, averages, first-9, darts at double
- **Treble drill**: 10 or 20 visits at T20/T19/T18/T17
- **Doubles round the clock**: D1–D20, then Bull
- **Checkout practice**: random finishes in a range you pick, 3 visits each
- **Stats**: progress charts, hit rate on every double, personal bests, history, backup export/import

All data stays on the phone (browser localStorage). Use **Stats → Export backup** now and then.

## Test on this PC
Start the local server, then open http://localhost:8080:

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1
```

## Put it on your phone (GitHub Pages, free)
1. Create a free account at github.com and a new **public** repository, e.g. `darts-trainer`.
2. Upload every file in this folder (drag and drop on the repo page works). Keep the folder structure.
3. In the repo, open **Settings → Pages**, set Source to **Deploy from a branch**, branch `main`, folder `/ (root)`, then Save.
4. After a minute your app is at `https://<your-username>.github.io/darts-trainer/`.
5. Open that link in **Chrome on your phone**, tap **⋮ → Install app** (or *Add to Home screen*).

## Updating the app
Edit the files, upload them again, and bump `VERSION` in `sw.js` (e.g. `darts-v2`). The phone gets the new version the next time you open the app (sometimes on the second open).

## Files
- `index.html`, `css/styles.css`: page and styling
- `js/app.js`: screens and navigation
- `js/core.js`: scoring, bust rules, checkout routes
- `js/stats.js`: turns saved darts into statistics
- `js/store.js`: saving, backup
- `js/chart.js`: progress chart
- `sw.js`, `manifest.webmanifest`, `icons/`: what makes it installable and offline
- `tools/`: local test server and the icon generator
