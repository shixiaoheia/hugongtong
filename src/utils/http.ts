/** 保持同一个超时涵盖连接及响应正文。超时后的写操作结果未知，不能自动重试。 */
export class RequestTimeoutError extends Error {
  constructor() {
    super('请求超时，结果未确认；请检查网络或查询服务状态后重试。')
    this.name = 'RequestTimeoutError'
  }
}

export async function requestText(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000,
  request: typeof fetch = fetch,
): Promise<{ res: Response; text: string }> {
  const controller = new AbortController()
  const source = init.signal
  const abort = () => controller.abort()
  if (source?.aborted) abort()
  else source?.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const res = await request(url, { ...init, signal: controller.signal })
    const text = await res.text()
    if (timedOut) throw new RequestTimeoutError()
    return { res, text }
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError()
    throw error
  } finally {
    clearTimeout(timer)
    source?.removeEventListener('abort', abort)
  }
}
