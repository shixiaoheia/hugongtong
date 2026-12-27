export interface StringStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}

/** Serialize operations. A non-secret durable marker prevents fallback to old plaintext
 * after a logout or a partial storage failure. Never overwrite secure storage on read failure. */
export function createMigratedSecretStore(secure: StringStorage, legacy: StringStorage) {
  const queues = new Map<string, Promise<unknown>>()
  const blocked = new Set<string>()
  const marker = (key: string) => `${key}.secure-state`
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
        if (blocked.has(key)) return null
        let state: string | null
        let current: string | null
        try {
          state = await legacy.getItem(marker(key))
          if (state === 'blocked') return null
          current = await secure.getItem(key)
        } catch {
          // A storage error is not evidence that the secret is absent.
          return null
        }
        if (current !== null) {
          await legacy.setItem(marker(key), 'secure').catch(() => undefined)
          await legacy.removeItem(key).catch(() => undefined)
          return current
        }
        if (state === 'secure') return null
        const old = await legacy.getItem(key).catch(() => null)
        if (old === null) return null
        try {
          await secure.setItem(key, old)
          await legacy.setItem(marker(key), 'secure')
          await legacy.removeItem(key).catch(() => undefined)
          return old
        } catch {
          // Preserve legacy data for a later successful migration, not for use now.
          return null
        }
      })
    },
    setItem(key: string, value: string) {
      return queued(key, async () => {
        blocked.add(key)
        await legacy.setItem(marker(key), 'blocked')
        await secure.setItem(key, value)
        await legacy.setItem(marker(key), 'secure')
        blocked.delete(key)
        await legacy.removeItem(key).catch(() => undefined)
      })
    },
    removeItem(key: string) {
      return queued(key, async () => {
        blocked.add(key)
        const durable = await legacy.setItem(marker(key), 'blocked').then(() => true, () => false)
        const removed = await Promise.allSettled([secure.removeItem(key), legacy.removeItem(key)])
        if (!durable && removed.some((item) => item.status === 'rejected')) {
          throw new Error('无法确认本地登录凭据已清除，请重试退出。')
        }
        // The durable marker prevents rehydration even if a deletion failed.
      })
    },
  }
}
