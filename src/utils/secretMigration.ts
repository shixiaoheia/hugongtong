export interface StringStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}

/** Serializes migration, login and logout for each secret; new writes never use plaintext storage. */
export function createMigratedSecretStore(secure: StringStorage, legacy: StringStorage) {
  const queues = new Map<string, Promise<unknown>>()
  function queued<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(work)
    queues.set(key, next)
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key)
    }).catch(() => undefined)
    return next
  }
  return {
    getItem(key: string) {
      return queued(key, async () => {
        const current = await secure.getItem(key).catch(() => null)
        if (current !== null) {
          await legacy.removeItem(key).catch(() => undefined)
          return current
        }
        const old = await legacy.getItem(key).catch(() => null)
        if (old !== null) {
          try {
            await secure.setItem(key, old)
            await legacy.removeItem(key)
          } catch {
            // Keep the legacy value until a successful secure write; retry next time.
          }
        }
        return old
      })
    },
    setItem(key: string, value: string) {
      return queued(key, async () => {
        await secure.setItem(key, value)
        await legacy.removeItem(key)
      })
    },
    removeItem(key: string) {
      return queued(key, async () => {
        await Promise.all([secure.removeItem(key), legacy.removeItem(key)])
      })
    },
  }
}
