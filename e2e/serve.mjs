// Serves dist/ the way GitHub Pages does (project subfolder, 404.html), plus a tiny Nostr relay for sync tests.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { WebSocketServer } from 'ws'

const PORT = Number(process.env.PORT ?? 4179)
const BASE = '/disc-putt-score/'
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' }
const root = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const send = async (file, status) => {
    const body = await readFile(join(root, normalize(file)))
    res.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  }
  try {
    if (!path.startsWith(BASE)) throw new Error('outside')
    await send(path.slice(BASE.length) || 'index.html', 200)
  } catch {
    await send('404.html', 404).catch(() => res.end())
  }
})
const events = []
const wss = new WebSocketServer({ server })
const matches = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && Object.entries(f).every(([k, v]) => k[0] !== '#' || e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])))
wss.on('connection', (ws) => {
  ws.subs = new Map()
  ws.on('message', (raw) => {
    const [type, a, ...rest] = JSON.parse(raw)
    if (type === 'REQ') {
      ws.subs.set(a, rest)
      for (const e of events.slice(-200)) if (rest.some((f) => matches(f, e))) ws.send(JSON.stringify(['EVENT', a, e]))
      ws.send(JSON.stringify(['EOSE', a]))
    } else if (type === 'CLOSE') ws.subs.delete(a)
    else if (type === 'EVENT') {
      events.push(a)
      ws.send(JSON.stringify(['OK', a.id, true, '']))
      for (const c of wss.clients) for (const [id, fs] of c.subs ?? []) if (fs.some((f) => matches(f, a))) c.send(JSON.stringify(['EVENT', id, a]))
    }
  })
})
server.listen(PORT, () => console.log(`http://localhost:${PORT}${BASE}`))
