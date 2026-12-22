# Darts Trainer

A personal darts training app that installs on an Android phone. It's a plain HTML/CSS/JavaScript web app with no build step, and it works offline once installed.

## What's in it
- **1-hour practice**: a guided session with a timer per block: 15 min warm-up (20, 6, 3, 11, bull), 15 min scoring (20s survival, 20·19·18 survival, 65+ visits), 10 min singles ladders (1→20, 20→1, odds then evens), 10 min checkouts 41→60, 10 min bullseye (bull finishes from 81, bull-up). At the end it compares your results with your previous session and your average (green better, white same, red worse)
- **Score entry**: type your total per visit (default), or switch to dart by dart on the pad. Works in X01, vs bot, checkouts, the ladder, 65+ and 41→60
- **X01 practice** (301/501/701): double-out, bust rules, checkout routes, averages, first-9, darts at double
- **Vs bot**: match play against a computer opponent, levels 40–75 (its 3-dart average), 1 leg / best of 3 / best of 5
- **Treble drill**: 10 or 20 visits at T20/T19/T18/T17
- **Doubles round the clock**: D1–D20, then Bull
- **Bob's 27**: doubles pressure drill
- **Cricket practice**: close 15–20 and Bull in as few darts as possible (MPR)
- **Chase the Dragon**: T10 → T20 (or T1 → T20), then the outer bull and the bull, in as few darts as possible
- **Halve-It**: 8 rounds (20, 16, any double, 17, any treble, 18, 19, Bull); a round with no hits halves your score
- **Checkout practice**: random finishes in a range you pick, 3 visits each
- **121 ladder**: up one on a checkout, down one on a miss
- **Stats**: progress charts, dartboard heatmap, hit rate on every double, bot record, personal bests, history, backup export/import

### How the bot works
`js/bot.js` throws simulated darts at a real board layout with a random spread. Each level has one spread for scoring at trebles and a tighter one for singles and doubles. They are calibrated so the bot's 501 match average matches the level and its first 9 darts are only about 10% better than that. The bot's visits are stored with each match, so your history never changes later.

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
- `js/hour.js`: rules and timers for the 1-hour practice session
- `js/input.js`: typed visit scores
- `js/store.js`: saving, backup
- `js/chart.js`: progress chart
- `sw.js`, `manifest.webmanifest`, `icons/`: what makes it installable and offline
- `tools/`: local test server and the icon generator
