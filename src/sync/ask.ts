/** Someone who joined and wants to be added as a player. Only a scorer can act on it. */
export interface Ask {
  id: string
  name: string
  /** Their phone's public key, so the scorer can let it score their own card. */
  pub?: string
}

/** A scorer may add them under a roster entry with the same name instead of the ID they asked with. */
export const isSame = (a: Ask, x: { id: string; name: string }) => a.id === x.id || a.name.trim().toLowerCase() === x.name.trim().toLowerCase()
export const readAsk = (x: unknown): Ask | null => {
  const a = x as Partial<Ask> | null | undefined
  const name = typeof a?.name === 'string' ? a.name.trim().slice(0, 40) : ''
  return name && typeof a?.id === 'string' && /^[\w-]{1,40}$/.test(a.id) ? { id: a.id, name, ...(typeof a.pub === 'string' && /^[\w-]{43}$/.test(a.pub) ? { pub: a.pub } : {}) } : null
}
