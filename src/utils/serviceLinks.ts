const PORTAL_ORIGIN = 'https://hghxyx.hbeu.edu.cn'
const EHALL_ORIGIN = 'https://ehall.hbeu.edu.cn'

export function parseWebUrl(raw: string, base?: string): URL | null {
  try {
    if (!raw.trim() || /[\u0000-\u001f\u007f]/.test(raw)) return null
    const url = base ? new URL(raw.trim(), base) : new URL(raw.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

export function isHbeuPortalUrl(raw: string): boolean {
  return parseWebUrl(raw)?.origin === PORTAL_ORIGIN
}

export function isEhallLoggedUrl(raw: string): boolean {
  const url = parseWebUrl(raw)
  return Boolean(url && url.origin === EHALL_ORIGIN &&
    !/^\/(?:login|caslogin|logout|auth)(?:\/|$)/i.test(url.pathname) &&
    !/\/authserver\//i.test(url.pathname))
}

export function isWashpayerUrl(raw: string): boolean {
  const url = parseWebUrl(raw)
  return Boolean(url && url.protocol === 'https:' && !url.port &&
    /(^|\.)washpayer\.com$/i.test(url.hostname))
}

/** 服务端可能仅提供 webAppWebsite；无效 URL 不应阻止回退到有效入口。 */
export function pickHbeuWebsite(item: {
  website?: string | null
  webAppWebsite?: string | null
}): string {
  for (const raw of [item.website, item.webAppWebsite]) {
    if (typeof raw !== 'string') continue
    const url = parseWebUrl(raw, PORTAL_ORIGIN)
    if (url) return url.toString()
  }
  return ''
}

/** 仅将一卡通凭据附加到 HTTPS 的确切校园卡服务 origin。 */
export function makeHbeuAppUrl(raw: string, appId?: number, token?: string | null): string {
  const url = parseWebUrl(raw, PORTAL_ORIGIN)
  if (!url) return ''
  // 不能将一卡通令牌发给外域、伪造子域或明文 HTTP 页面。
  if (url.origin !== PORTAL_ORIGIN) return url.toString()
  const feeId = url.searchParams.get('feeitemid')
  if (/^\/charge\/feeitem\/toAppitem$/i.test(url.pathname) && feeId && /^\d+$/.test(feeId)) {
    const charge = new URL('/charge-app/', PORTAL_ORIGIN)
    charge.searchParams.set('name', 'pays')
    charge.searchParams.set('id', feeId)
    if (token) charge.searchParams.set('token', token)
    return charge.toString()
  }
  if (token) {
    url.searchParams.set('synjones-auth', token)
    url.searchParams.set('loginFrom', 'h5')
    url.searchParams.set('synAccessSource', 'h5')
    if (appId) url.searchParams.set('appId', String(appId))
  }
  return url.toString()
}

export function replacePortalToken(target: string, token: string): string | null {
  if (!isHbeuPortalUrl(target) || !target.includes('__HGT_TOKEN__')) return null
  const result = target.replace(/__HGT_TOKEN__/g, encodeURIComponent(token))
  return isHbeuPortalUrl(result) ? result : null
}
