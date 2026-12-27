import { isWashpayerUrl, parseWebUrl } from './serviceLinks'

export type CheckoutInput =
  | { url: string; html?: never; baseUrl?: never }
  | { html: string; baseUrl: string; url?: never }

export type CheckoutTicket = CheckoutInput & { owner: string; title: string; autoPay: boolean; expiresAt: number }

/** Only in-process, user-initiated checkout can enable authenticated WebView mode.
 * No raw checkout HTML, credentials or payment flags are accepted from deep links. */
export function createCheckoutStore(randomId: () => string, now: () => number = Date.now) {
  const pending = new Map<string, CheckoutTicket>()
  return {
    issue(input: CheckoutInput, owner: string, title: string, autoPay: boolean): string {
      if (!owner) throw new Error('请先登录充电账号')
      if (input.url !== undefined) {
        if (parseWebUrl(input.url)?.protocol !== 'https:') throw new Error('支付地址不是有效 HTTPS 链接')
      } else if (!input.html || !isWashpayerUrl(input.baseUrl)) {
        throw new Error('支付页面来源无效')
      }
      for (const [id, item] of pending) if (item.expiresAt <= now()) pending.delete(id)
      while (pending.size >= 8) {
        const first = pending.keys().next().value
        if (first === undefined) break
        pending.delete(first)
      }
      const id = randomId()
      pending.set(id, { ...input, owner, title, autoPay, expiresAt: now() + 120000 })
      return id
    },
    consume(id: string, owner: string | null): CheckoutTicket | null {
      const item = pending.get(id)
      if (!item || item.owner !== owner) return null
      pending.delete(id)
      return item.expiresAt > now() ? item : null
    },
  }
}
