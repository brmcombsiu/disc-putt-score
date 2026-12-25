import type { Miniflare } from 'miniflare'
export function googleCode(person: { sub: string; name: string; email: string }, authorizeUrl: string): string
export function startCloud(o?: { port?: number; bindings?: Record<string, string> }): Promise<{ mf: Miniflare; url: string; state: { pushStatus: number; secret: string }; pushes: { url: string; headers: Record<string, string>; body: Buffer }[] }>
