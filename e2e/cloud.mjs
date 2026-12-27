// The real Worker in Cloudflare's local runtime, with stand-ins for Google and the push service.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'

const root = new URL('..', import.meta.url).pathname
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
const b64 = (s) => Buffer.from(s).toString('base64url')

/** What Google would put in ?code= for this person. */
export const googleCode = (person, authorizeUrl) => {
  const q = new URL(authorizeUrl).searchParams
  return b64(JSON.stringify({ person, nonce: q.get('nonce'), aud: q.get('client_id'), challenge: q.get('code_challenge') }))
}

export async function startCloud({ port = 0, bindings = {} } = {}) {
  const pushes = []
  const state = { pushStatus: 201, secret: 'test-secret' }
  const { outputFiles } = await build({ entryPoints: [join(root, 'worker/index.ts')], bundle: true, format: 'esm', target: 'es2023', write: false, external: ['cloudflare:workers'], conditions: ['workerd', 'worker', 'browser'] })
  const mf = new Miniflare(convertV4MiniflareOptions({
    port, host: '127.0.0.1', modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01',
    bindings: { GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'test-secret', ...bindings },
    durableObjects: Object.fromEntries([['ROOM', 'EventRoom'], ['ACCOUNT', 'Account'], ['DIRECTORY', 'Directory'], ['PLAYER', 'PlayerIndex'], ['SEASON', 'SeasonBook']].map(([k, className]) => [k, { className, useSQLite: true }])),
    serviceBindings: {
      ASSETS: async (req) => {
        const path = new URL(req.url).pathname.slice(1) || 'index.html'
        // As Cloudflare does.
        if (new URL(req.url).pathname === '/index.html') return new Response(null, { status: 307, headers: { location: '/' } })
        try {
          return new Response(await readFile(join(process.env.DIST ?? join(root, 'dist-cloud'), normalize(path))), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' } })
        } catch {
          return new Response('Not found', { status: 404 })
        }
      },
    },
    outboundService: async (req) => {
      const url = new URL(req.url)
      if (url.hostname === 'fcm.googleapis.com') {
        pushes.push({ url: req.url, headers: Object.fromEntries(req.headers), body: Buffer.from(await req.arrayBuffer()) })
        return new Response('', { status: state.pushStatus })
      }
      if (req.url === 'https://oauth2.googleapis.com/token') {
        const f = new URLSearchParams(await req.text())
        const c = JSON.parse(Buffer.from(f.get('code'), 'base64url').toString())
        // As Google does, the secret is checked before the code.
        if (f.get('client_secret') !== state.secret) return Response.json({ error: 'invalid_client' }, { status: 401 })
        if (createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== c.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({ id_token: `x.${b64(JSON.stringify({ iss: 'https://accounts.google.com', aud: c.aud, nonce: c.nonce, exp: Date.now() / 1000 + 600, ...c.person }))}.x` })
      }
      return new Response('', { status: 599 })
    },
  }))
  return { mf, pushes, state, url: (await mf.ready).origin }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { url } = await startCloud({ port: Number(process.env.PORT ?? 4180) })
  console.log(url)
}
