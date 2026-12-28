/** Deployment settings that are safe to edit without touching the app. */
export const APP_NAME = 'Disc Putt Score'
/** From package.json. Change it with `npm version <number> --no-git-tag-version`. */
export const VERSION = String(import.meta.env.VITE_VERSION)
/** Prefix for every storage, cache and channel name. Other apps share this web origin. */
export const NS = 'disc-putt-score'
/** Built for Cloudflare (`npm run build:cloud`): scores sync through the server, with sign-in and notifications. */
export const CLOUD = import.meta.env.VITE_CLOUD === '1'
/** Where the Cloudflare version lives. The GitHub Pages version sends people there to sign in. Set to null to hide the button. */
export const MAIN_SITE: string | null = 'https://disc-putt-score.brmcombsiu.workers.dev/'
/** Practice app linked from Home and Settings. Set to null to hide the link. */
export const PRACTICE_APP: { name: string; blurb: string; url: string } | null = {
  name: 'Putter Test',
  blurb: 'Compare putters by distance',
  url: 'https://brmcombsiu.github.io/putter-test/',
}
