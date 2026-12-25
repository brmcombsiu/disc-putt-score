import { openDB } from 'idb'
import { expect, it } from 'vitest'
import { NS } from '../src/config/site'
import { db } from '../src/store/db'

it('keeps everything when a phone moves from the first version', async () => {
  const old = await openDB(NS, 1, {
    upgrade(d) {
      d.createObjectStore('events', { keyPath: 'id' })
      d.createObjectStore('log', { keyPath: 'id' }).createIndex('eventId', 'eventId')
      for (const s of ['roster', 'formats', 'seasons']) d.createObjectStore(s, { keyPath: 'id' })
      d.createObjectStore('kv')
    },
  })
  await old.put('roster', { id: 'p1', name: 'Ana', handicap: 0 })
  await old.put('log', { id: 'w-1', eventId: 'E' })
  old.close()
  const d = await db()
  expect(await d.getAll('roster')).toHaveLength(1)
  expect(await d.getAllFromIndex('log', 'eventId', 'E')).toHaveLength(1)
  expect([...d.objectStoreNames]).toEqual(expect.arrayContaining(['claims', 'dirty']))
})
