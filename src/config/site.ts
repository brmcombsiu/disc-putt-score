/** Deployment settings that are safe to edit without touching the app. */
export const APP_NAME = 'Disc Putt Score'
/** Prefix for every storage, cache and channel name. Other apps share this web origin. */
export const NS = 'disc-putt-score'
/** Practice app linked from Home and Settings. Set to null to hide the link. */
export const PRACTICE_APP: { name: string; blurb: string; url: string } | null = {
  name: 'Putter Test',
  blurb: 'Compare putters by distance',
  url: 'https://brmcombsiu.github.io/putter-test/',
}
