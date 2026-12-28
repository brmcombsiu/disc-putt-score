# Disc Putt Score

Phone-first scoring for disc golf putting leagues, party games and tournaments. It works offline and lets several phones score one event together.

One codebase, two versions:

| | Cloudflare (`npm run build:cloud`) | GitHub Pages (`npm run build`) |
|---|---|---|
| Live scores | Through a server that is always on | Directly between phones that are open at the same time |
| Watch link | Works when every scorer's phone is off | Needs a scorer's phone open |
| Backup, sign-in, player stats, notifications | Yes | No |

On GitHub Pages, **Sign in** explains how to move to the Cloudflare version. Its address is `MAIN_SITE` in `src/config/site.ts`: change it to yours, or set it to `null` to hide the button.

## Put it on Cloudflare

Fits the free plan. Nothing to create by hand: the first deploy makes the storage.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**, choose **Create application**, then pick this GitHub repository.
2. Name the project `disc-putt-score` (it must match `name` in `wrangler.jsonc`). Leave the build command empty and the deploy command as `npx wrangler deploy`.
3. Deploy. The app appears at `https://disc-putt-score.<your-subdomain>.workers.dev`. Every push to `main` deploys again, even if the tests on GitHub fail: Cloudflare does not wait for them. Only a build that fails is held back.

### Turn on Google sign-in

1. In [Google Cloud](https://console.cloud.google.com/auth/overview), create a project and set up **Google Auth Platform**: an app name, your email, and audience **External**. Under **Audience**, choose **Publish app** so it leaves testing mode.
2. Under **Clients**, create a **Web application** client. Add this redirect URI, with your own address: `https://disc-putt-score.<your-subdomain>.workers.dev/api/auth/callback/google`
3. In Cloudflare, open the Worker's **Settings → Variables and Secrets** and add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, both as type **Secret**. The button appears by itself.

Microsoft, Discord and Facebook work the same way: `MICROSOFT_…`, `DISCORD_…` or `FACEBOOK_…` in the two names, and that word at the end of the redirect URI. If you move to your own domain, add its redirect URI too.

If sign-in fails, the message says why. "Sign-in key was refused" means the client secret is wrong: paste it again.

### What the server keeps

- **Events:** the full log, under the event's code. Anyone with the viewer code can read it; only entries signed with the scorer code are accepted. A scorer can delete the online copy under **Manage**.
- **Seasons:** a season's name, points and which nights belong to it. Anyone with its link can read the standings; only the organizer's phones can change it. Deleting the season takes the page down.
- **Accounts:** name, email, roster, seasons, saved formats and scorer codes, so another phone can pick up scoring. Deleting the account erases them.
- **Players:** each roster player's final results and up to 10 phones to notify. These are found by the player's random ID, which anyone who can watch one of their events can see.

### Run it locally

`npm run dev:cloud` runs the Worker and the app together. For sign-in, put the Google settings in `.dev.vars` and add `http://localhost:8787/api/auth/callback/google` as a redirect URI.

## Put it on GitHub Pages

1. Push this project to the `main` branch of a GitHub repository. On a free plan the repository must be public.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open **Actions → Test and deploy → Run workflow**, or push again. (A run from before step 2 fails at the deploy step.)

The app appears at `https://<your-username>.github.io/<repository-name>/`. The build uses relative paths, so any repository name or a custom domain works with no changes. To force an absolute path, build with `BASE_PATH=/some/path/`.

On your phone, open the address and choose **Add to Home Screen**.

## Updates

Raise the version with `npm version <number> --no-git-tag-version` in each change you publish. The app looks for a new version when it opens and when it comes back to the screen, downloads it, and reloads itself once. It waits while someone is scoring or filling something in, and never reloads until every score is saved. **Settings → Check for updates** does it on the spot.

## Run it locally

Needs Node 22.12 or newer.

```sh
npm install
npm run dev        # development server
npm run check      # lint, types, unit tests, production build
npm run e2e        # browser tests against the production build
npm run build:cloud && npm run e2e:cloud   # the same for the Cloudflare version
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
| 12-Station Short and Long | 2 rounds of 12 stations, 2 putts each: short putts first, then long. 1 point a make |
| More | Doubles Ladder, Sweep Ladder, Match Play, 18-Hole Net Medal, P-U-T-T, Around the World, Ring of Fire |

Tap **Change rules** on any of them to adjust distances, points, foot faults, bonuses, teams, handicaps and tiebreakers, then save the result as your own or share it as a link. Rules can also change mid-event: every score so far is re-scored, and the change is kept in the history.

## League night

1. **Start:** tap **Repeat** on the home screen for the same players, rules and cards as last time, or pick a format.
2. **Check in:** **Open check-in, deal cards later** shows a code to scan. Deal once everyone is here, and deal again any time before the first putt.
3. **Late arrivals:** add them in **Manage** and pick a card, or let the app choose one.
4. **Extra points and penalties:** open a scorecard, or a player in **Manage**. They're listed in the history and can be removed.
5. **Finish:** the app lists unfinished cards, people with no putts and putts scorers disagree on before it makes results final. Payouts can have a purse for each division.
6. **Season:** points add up across nights, overall or by division. On the Cloudflare version, **Send season link** gives everyone a page that updates itself.

People who checked in but never putted get no place, prize money or season points.

## Scoring on several phones

Each event has two codes, shared by QR, link or typing:

- **Viewer code** (`V-…`): watch the live board.
- **Scorer code** (`S-…`): enter and correct scores. Treat it like a key.

Players who ask to play from their own phone can also score **their own card**, with no code. The scorer decides when adding them, and can turn a phone off under **Manage**. That phone can enter, correct and undo putts on its card, and nothing else.

Every tap is saved on the phone first. When phones are connected they compare what they hold and swap only what's missing. If two scorers enter different results for the same putt, the later entry counts and the putt is flagged under **History** until someone picks.

Good to know, on the GitHub Pages version:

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
src/cloud/     account, backup and notifications on the phone (Cloudflare version)
worker/        the server: event rooms, accounts, players, sign-in, push
src/config/    name and links that are safe to edit
```

**Everything is an event log.** Check-ins, putts, undos, corrections and rule changes are appended and never edited (`LogEvent` in `src/engine/types.ts`). Standings are computed from the log by `project()`. Entries have a fixed order that ignores phone clocks, so any two phones with the same entries show the same result.

**A format is an `EventConfig`:** structure, outcomes, scorer, bonuses, contest, sides and ranking, combined freely. The engine never checks which preset is in use.

**Adding a mechanic:** add a kind to `ContestConfig` or `ScorerConfig` and implement it in `src/engine/contest/` or `src/engine/scoring/units.ts`. The compiler points out what else needs a case.

**The server is another phone.** An event room (`worker/room.ts`) is one Durable Object that speaks the same sync protocol, runs the same engine and checks the same signatures. Phones save first and send second, so scoring never waits for it.

**Adding a different backend:** implement `SyncAdapter` in `src/sync/adapter.ts` (connect, send to a peer, report peers) and pass it as `remote` to `LiveEvent.connect()`. The log, outbox, merging and signatures stay the same.

**Signatures:** the scorer code derives an Ed25519 key, and the viewer code is a fingerprint of its public half. Phones drop entries not signed with the event's key, or with the key of a player's phone the scorer has let in. What such a phone may change is decided when the log is replayed (`foldLog`), so every phone agrees. A season's page works the same way, with a key of its own. Scorers share one key, so the name beside a score is a label, not proof of who entered it.

## Sharing an address with other apps

Every project on `<username>.github.io` shares one browser storage area. This app prefixes everything with `disc-putt-score`, checks its offline files at each launch, and restores any that another app removed.

[Putter Test](https://brmcombsiu.github.io/putter-test/) only clears its own offline files. The link to it is set in `src/config/site.ts`.
