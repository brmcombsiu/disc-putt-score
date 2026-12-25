/** Someone who joined and wants to be added as a player. Only a scorer can act on it. */
export interface Ask { id: string; name: string }

/** A scorer may add them under a roster entry with the same name instead of the ID they asked with. */
export const isSame = (a: Ask, x: { id: string; name: string }) => a.id === x.id || a.name.trim().toLowerCase() === x.name.trim().toLowerCase()
export const readAsk = (x: unknown): Ask | null => {
  const a = x as Partial<Ask> | null | undefined
  const name = typeof a?.name === 'string' ? a.name.trim().slice(0, 40) : ''
  return name && typeof a?.id === 'string' && /^[\w-]{1,40}$/.test(a.id) ? { id: a.id, name } : null
}
