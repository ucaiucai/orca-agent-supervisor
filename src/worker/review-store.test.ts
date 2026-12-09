import { assert, test } from 'orca/testing'
import { STORAGE_KEYS } from '../protocol'
import { MARK_TTL_MS, ReviewStore } from './review-store'

function memoryStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial }
  let writes = 0
  const storage = {
    get: async (key: string) => (key in data ? data[key] : null),
    set: async (key: string, value: unknown) => {
      writes += 1
      data[key] = structuredClone(value)
      return { ok: true }
    },
    delete: async (key: string) => {
      delete data[key]
      return { ok: true }
    },
    keys: async () => Object.keys(data),
    onDidChange: () => ({ dispose() {} })
  }
  return { storage: storage as never, data, writes: () => writes }
}

const done = (sessionId: string, since = 100) => ({ sessionId, key: `s:${sessionId}`, state: 'done' as const, since })

test('marks persist by session id and survive a reload of the store', async () => {
  let now = 1_000
  const mem = memoryStorage()
  const store = new ReviewStore(mem.storage, () => {}, { now: () => now, intervalMs: 0 })
  await store.load()
  assert.equal(store.mark(done('a')), true)
  assert.equal(store.mark(done('a')), false, 'marking twice changes nothing')
  assert.equal(store.mark({ ...done('w'), state: 'working' }), false, 'only a done agent can be marked')
  await store.flush()
  assert.deepEqual(mem.data[STORAGE_KEYS.reviewed], { 's:a': { turn: 100, at: 1_000 } })

  now = 2_000
  const again = new ReviewStore(mem.storage, () => {}, { now: () => now })
  await again.load()
  assert.equal(again.isReviewed(done('a')), true, 'still reviewed after a restart')
  assert.equal(again.isReviewed(done('a', 5_000)), false, 'a new result is unreviewed')
})

test('seen working again, the mark goes, so the next result is unreviewed even with clock skew', async () => {
  const mem = memoryStorage()
  const store = new ReviewStore(mem.storage, () => {}, { now: () => 10_000, intervalMs: 0 })
  await store.load()
  store.mark(done('a', 100))
  assert.equal(store.observe([{ sessionId: 'a', key: 's:a', state: 'done' }]), false)
  assert.equal(store.observe([{ sessionId: 'a', key: 's:a', state: 'working' }]), true)
  // A remote host whose clock runs behind reports a new done state that "started" before the mark.
  assert.equal(store.isReviewed(done('a', 5_000)), false)
})

test('unmark takes the mark away; old marks expire on load', async () => {
  const now = 100 * 24 * 60 * 60_000
  const mem = memoryStorage({ [STORAGE_KEYS.reviewed]: { 's:old': { turn: 1, at: now - MARK_TTL_MS - 1 }, 's:new': { turn: 1, at: now - 1 } } })
  const store = new ReviewStore(mem.storage, () => {}, { now: () => now, intervalMs: 0 })
  await store.load()
  assert.equal(store.size, 1)
  assert.equal(store.isReviewed(done('new', 1)), true)
  assert.equal(store.unmark(done('new', 1)), true)
  assert.equal(store.isReviewed(done('new', 1)), false)
})

test('a storage failure is logged, never thrown', async () => {
  const logs: string[] = []
  const storage = {
    get: async () => {
      throw new Error('disk')
    },
    set: async () => {
      throw new Error('disk')
    },
    onDidChange: () => ({ dispose() {} })
  }
  const store = new ReviewStore(storage as never, (m) => logs.push(m), { intervalMs: 0 })
  await store.load()
  store.mark(done('a'))
  await store.flush()
  assert.ok(logs.some((l) => /Could not read the saved review marks/.test(l)))
  assert.ok(logs.some((l) => /Could not save the review marks/.test(l)))
})
