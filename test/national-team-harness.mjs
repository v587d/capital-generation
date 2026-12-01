/**
 * In-memory stand-ins for the national-team desk: the official storage domain replaced by maps and
 * upstreams replaced by functions, so the sync/service contract is tested without the network.
 */
import { createStore } from '../national-team/store.js'

class MemoryTable {
  #rows = new Map()

  get(key) {
    return this.#rows.get(key)
  }

  async put(key, value) {
    this.#rows.set(key, value)
  }

  async delete(key) {
    this.#rows.delete(key)
  }

  get size() {
    return this.#rows.size
  }

  entries() {
    return this.#rows.entries()
  }
}

export function memoryDomain() {
  const tables = new Map()
  const global = {
    value: { seeded_at: 0, schema: 1 },
    get() {
      return this.value
    },
    async set(next) {
      this.value = next
    },
  }
  return {
    global,
    table(name) {
      if (!tables.has(name)) tables.set(name, new MemoryTable())
      return tables.get(name)
    },
    async close() {},
  }
}

export function memoryStore() {
  const domain = memoryDomain()
  return createStore({ openDomain: () => domain })
}

/** Wait for a background sync to settle; polling is bounded so a hung fake cannot hang the test. */
export async function settle(sync, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs
  while (sync.snapshot().running) {
    if (Date.now() > deadline) throw new Error('sync did not settle in time')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** Seed a code's series rows (`[date, shares, close]`) through the same merge path sync uses. */
export async function seedSeries(store, code, rows) {
  await store.putSeriesRows(code, rows)
}
