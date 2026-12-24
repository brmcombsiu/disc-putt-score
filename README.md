# Disc Putt Score

Phone-first scoring for disc golf putting leagues, party games and tournaments. It runs entirely in the browser, works offline, and lets several phones score one event together. There is no server or account.

## Put it on GitHub Pages

1. Push this project to the `main` branch of a GitHub repository. On a free plan the repository must be public.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open **Actions → Test and deploy → Run workflow**, or push again. (A run from before step 2 fails at the deploy step.)

The app appears at `https://<your-username>.github.io/<repository-name>/`. The build uses relative paths, so any repository name or a custom domain works with no changes. To force an absolute path, build with `BASE_PATH=/some/path/`.

On your phone, open the address and choose **Add to Home Screen**.

## Run it locally

Needs Node 22.12 or newer.

```sh
npm install
npm run dev        # development server
npm run check      # lint, types, unit tests, production build
npm run e2e        # browser tests against the production build
```

`npm run e2e` needs a browser once: `npx playwright install chromium`.

## Formats

| Preset | Default rules |
|---|---|
| 5-Station Ladder | 15 to 35 ft, 5 putts each, worth ×1 to ×5 |
| 10-Frame Bowling | 2 putts a frame at 25 ft, tenpin rollover, 300 maximum |
| Lane Match to 21 | 4 putts an inning, matching makes cancel |
| Skins | 9 holes, 3 putts each, ties carry, last hole goes to a putt-off |
| Stroke Play | 9 holes, putt until it drops (5 at most), countback on ties |
| More | Doubles Ladder, Sweep Ladder, Match Play, 18-Hole Net Medal, P-U-T-T, Around the World, Ring of Fire |

Tap **Change rules** on any of them to adjust distances, points, foot faults, bonuses, teams, handicaps and tiebreakers, then save the result as your own or share it as a link. Rules can also change mid-event: every score so far is re-scored, and the change is kept in the history.

## Scoring on several phones

Each event has two codes, shared by QR, link or typing:

- **Viewer code** (`V-…`): watch the live board.
- **Scorer code** (`S-…`): enter and correct scores. Treat it like a key.

Every tap is saved on the phone first. When phones are connected they compare what they hold and swap only what's missing. If two scorers enter different results for the same putt, the later entry counts and the putt is flagged under **History** until someone picks.

Good to know:

- Phones exchange scores only while both are open. Leave one phone or a laptop on the board all night.
- Free public Nostr relays introduce the phones to each other. They can see connection details such as IP addresses, but not scores. Then the phones talk directly (WebRTC, encrypted), which means connected phones can also see each other's IP address.
- Some mobile networks block direct links. Use the same Wi-Fi, or set a TURN server under **Settings → Connection, advanced**.
- With no connection, use **Share → Send event file** and open it on the other phone. It merges without double counting.
- Browsers can clear a site's data after long disuse. Use **Settings → Back up**.

## How it works

```
src/engine/    pure scoring: no UI, clock, network or randomness
src/presets/   formats as plain data
src/store/     IndexedDB, the open event, device library
src/sync/      transports, sync protocol, signing, share links and files
src/ui/        screens
src/config/    name and links that are safe to edit
```

**Everything is an event log.** Check-ins, putts, undos, corrections and rule changes are appended and never edited (`LogEvent` in `src/engine/types.ts`). Standings are computed from the log by `project()`. Entries have a fixed order that ignores phone clocks, so any two phones with the same entries show the same result.

**A format is an `EventConfig`:** structure, outcomes, scorer, bonuses, contest, sides and ranking, combined freely. The engine never checks which preset is in use.

**Adding a mechanic:** add a kind to `ContestConfig` or `ScorerConfig` and implement it in `src/engine/contest/` or `src/engine/scoring/units.ts`. The compiler points out what else needs a case.

**Adding a hosted backend:** implement `SyncAdapter` in `src/sync/adapter.ts` (connect, send to a peer, report peers) and pass it as `remote` to `LiveEvent.connect()`. The log, outbox, merging and signatures stay the same.

**Signatures:** the scorer code derives an Ed25519 key, and the viewer code is a fingerprint of its public half. Phones drop entries not signed with the event's key. Scorers share one key, so the name beside a score is a label, not proof of who entered it.

## Sharing an address with other apps

Every project on `<username>.github.io` shares one browser storage area. This app prefixes everything with `disc-putt-score`, checks its offline files at each launch, and restores any that another app removed.

[Putter Test](https://brmcombsiu.github.io/putter-test/) currently deletes other apps' offline files whenever it updates. Scores aren't affected, but if that happens this app needs a connection the next time it opens. The link to Putter Test is set in `src/config/site.ts`.
