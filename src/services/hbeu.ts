import { toByteArray } from 'base64-js'
import { requestText } from '../utils/http'

export const HBEU_BASE = 'https://hghxyx.hbeu.edu.cn'
const UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36'

export interface HbeuSession {
  access_token: string
  refresh_token: string
  sno: string
  name: string
  id: number
  mobile: string
  savedAt: number
  expiresAt?: number
}

export class HbeuError extends Error {
  status: number

  constructor(message: string, status = 0) {
    super(message)
    this.name = 'HbeuError'
    this.status = status
  }
}

export const EHALL_HOME_URL = 'https://ehall.hbeu.edu.cn/'
export const ONECARD_SSO_URL =
  'https://hghxyx.hbeu.edu.cn/berserker-auth/cas/login/wisedu?targetUrl=https%3A%2F%2Fhghxyx.hbeu.edu.cn%2Fplat%3Fname%3DloginTransit'

export function casLoginUrl(): string {
  return EHALL_HOME_URL
}

function asText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1]
    if (!part) return {}
    const raw = part.replace(/-/g, '+').replace(/_/g, '/')
    const normalized = raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')
    const bytes = toByteArray(normalized)
    const hex = Array.from(bytes, (b) => `%${b.toString(16).padStart(2, '0')}`).join('')
    const text = decodeURIComponent(hex)
    const json = JSON.parse(text) as unknown
    return json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export async function sessionFromAccessToken(rawToken: string): Promise<HbeuSession> {
  let token = rawToken.trim()
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(token); i += 1) {
    try {
      token = decodeURIComponent(token)
    } catch {
      break
    }
  }
  token = token.replace(/^bearer\s+/i, '').trim()
  if (!token) throw new HbeuError('登录成功，但没有拿到访问令牌，请重试。', 401)

  const payload = decodeJwtPayload(token)
  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    throw new HbeuError('登录凭证已过期，请重新登录。', 401)
  }
  const session: HbeuSession = {
    access_token: token,
    refresh_token: '',
    sno: asText(payload.sno ?? payload.account ?? payload.studentNo ?? payload.userName ?? payload.username),
    name: asText(payload.name ?? payload.realName ?? payload.nickname),
    id: Number(payload.id ?? payload.userId ?? 0) || 0,
    mobile: asText(payload.mobile ?? payload.phone),
    savedAt: Date.now(),
    expiresAt:
      typeof payload.exp === 'number' && payload.exp > 0
        ? payload.exp * 1000
        : Date.now() + 2 * 3600 * 1000,
  }

  try {
    const [user, cards] = await Promise.all([
      withTimeout(fetchHbeuUser(session), 7000).catch((err) => {
        if (err instanceof HbeuError && err.status === 401) throw err
        return null
      }),
      withTimeout(fetchHbeuCards(session), 7000).catch((err) => {
        if (err instanceof HbeuError && err.status === 401) throw err
        return null
      }),
    ])
    if (!user && !(cards && cards.some((card) => Boolean(card && (asText(card.account) || asText(card.sno)))))) {
      throw new HbeuError('无法验证一卡通登录状态，请检查校园网络后重试。')
    }
    if (user) {
      const sno = asText(user.sno ?? user.account ?? user.userName ?? user.username ?? user.studentNo)
      const name = asText(user.name ?? user.realName ?? user.userName ?? user.nickname)
      const mobile = asText(user.mobile ?? user.phone ?? user.tel)
      const id = Number(user.id ?? user.userId ?? 0)
      if (sno) session.sno = sno
      if (name) session.name = name
      if (mobile) session.mobile = mobile
      if (id) session.id = id
    }
    const first = cards?.[0]
    if (first) {
      if (!session.sno && first.sno) session.sno = first.sno
      if (!session.name && first.name) session.name = first.name
    }
  } catch (err) {
    if (err instanceof HbeuError && err.status === 401) {
      throw new HbeuError('登录凭证无效，请重新登录。', 401)
    }
    throw err
  }

  return session
}

async function hbeuRaw(
  session: HbeuSession,
  path: string,
  options: {
    method?: 'GET' | 'POST'
    query?: Record<string, string | number | undefined>
    form?: Record<string, string>
    json?: unknown
  } = {},
): Promise<unknown> {
  const method = options.method ?? (options.form || options.json ? 'POST' : 'GET')
  let url = `${HBEU_BASE}${path}`
  if (options.query) {
    const qs = new URLSearchParams()
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined) qs.append(key, String(value))
    }
    const queryString = qs.toString()
    if (queryString) url += `${url.includes('?') ? '&' : '?'}${queryString}`
  }
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'synjones-auth': `bearer ${session.access_token}`,
    Referer: `${HBEU_BASE}/plat/`,
    'User-Agent': UA,
  }
  let body: string | undefined
  if (options.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
    body = new URLSearchParams(options.form).toString()
  } else if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json;charset=UTF-8'
    body = JSON.stringify(options.json)
  }
  const { res, text } = await requestText(url, { method, headers, body })
  if (res.status === 401) {
    throw new HbeuError('一卡通校园服务登录已过期，请重新登录。', 401)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new HbeuError(`一卡通校园服务返回异常（${res.status}）。`, res.status)
  }
  if (!res.ok) {
    throw new HbeuError(`一卡通校园服务请求失败（${res.status}）。`, res.status)
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new HbeuError('一卡通服务响应格式异常。', res.status)
  const envelope = json as { code?: number | string; msg?: string; message?: string; success?: boolean }
  const code = envelope && (typeof envelope.code === 'number' || (typeof envelope.code === 'string' && /^\d+$/.test(envelope.code)))
    ? Number(envelope.code) : undefined
  if (envelope && (envelope.success === false || (code !== undefined && code !== 200 && code !== 0))) {
    throw new HbeuError(envelope.msg || envelope.message || '请求失败。', code ?? res.status)
  }
  return json
}

export interface HbeuCard {
  account: string
  name: string
  card_name?: string
  cardtype?: string
  unsettle_amount?: number
  db_balance?: number
  elec_accamt?: number
  lostflag?: number
  freezeflag?: number
  phone?: string
  sno?: string
}

export async function fetchHbeuCards(session: HbeuSession): Promise<HbeuCard[]> {
  const json = (await hbeuRaw(session, '/berserker-app/ykt/tsm/queryCard')) as {
    data?: { card?: HbeuCard[] }
  }
  if (!Array.isArray(json.data?.card)) throw new HbeuError('一卡通卡包响应格式异常。')
  return json.data.card.filter((card) => card && typeof card === 'object' && (asText(card.account) || asText(card.sno)))
}

export function cardBalance(card: HbeuCard): number {
  return (
    (Number(card.unsettle_amount ?? 0) +
      Number(card.db_balance ?? 0) +
      Number(card.elec_accamt ?? 0)) /
    100
  )
}

export async function fetchHbeuUser(session: HbeuSession): Promise<Record<string, unknown>> {
  const json = (await hbeuRaw(session, '/berserker-base/user')) as {
    data?: Record<string, unknown>
  }
  if (!json.data || typeof json.data !== 'object' || Array.isArray(json.data) ||
      ![json.data.id, json.data.userId, json.data.sno, json.data.account, json.data.studentNo, json.data.userName, json.data.username]
        .some((value) => asText(value) !== '' && asText(value) !== '0')) throw new HbeuError('一卡通用户响应缺少账号标识。')
  return json.data
}

export interface HbeuAppItem {
  appName: string
  appCode?: string
  appType?: number | string
  website?: string | null
  webAppWebsite?: string | null
  bh?: number
  flagIsLoginRequired?: number
  flagIsShow?: number | string
  appOrder?: number
  appDesc?: string | null
  route?: string | null
}

export async function fetchHbeuApps(session?: HbeuSession | null): Promise<HbeuAppItem[]> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'synAccessSource': 'h5',
    Referer: `${HBEU_BASE}/plat/`,
    'User-Agent': UA,
  }
  if (session?.access_token) {
    headers['synjones-auth'] = `bearer ${session.access_token}`
  }
  const { res, text } = await requestText(
    `${HBEU_BASE}/berserker-app/app/getAllApps?userType=user&synAccessSource=h5&platType=h5`,
    { headers },
  )
  if (!res.ok) throw new HbeuError(`一卡通服务目录请求失败（${res.status}）。`, res.status)
  let json: { data?: HbeuAppItem[]; code?: string | number; message?: string; msg?: string; success?: boolean }
  try {
    json = JSON.parse(text)
  } catch {
    throw new HbeuError('一卡通服务目录返回异常。', res.status)
  }
  if (!json || typeof json !== 'object' || json.success === false ||
      (json.code !== undefined && ![0, 200].includes(Number(json.code)))) {
    throw new HbeuError('一卡通服务目录请求失败。', Number(json?.code) || res.status)
  }
  if (!Array.isArray(json.data)) throw new HbeuError('一卡通服务目录响应格式异常。', res.status)
  return json.data
}

export async function fetchChargeUser(
  session: HbeuSession,
): Promise<Record<string, unknown>> {
  const json = (await hbeuRaw(session, '/charge/user/caslogin_userxx')) as {
    user?: Record<string, unknown>
  }
  return json.user ?? {}
}

export interface ChargeOption {
  label: string
  value: string
}

export interface ChargeArea {
  xiaoqu: ChargeOption
  loudong: ChargeOption
  room: ChargeOption
}

export async function fetchChargeAreas(session: HbeuSession): Promise<ChargeOption[]> {
  const json = (await hbeuRaw(session, '/charge/feeitem/getThirdData', {
    method: 'POST',
    form: { feeitemid: '429', type: 'select', level: '0' },
  })) as { map?: { data?: { name: string; value: string }[] } }
  return (json.map?.data ?? []).map((item) => ({
    label: item.name,
    value: item.value,
  }))
}

export async function fetchChargeBuildings(
  session: HbeuSession,
  xiaoqu: string,
): Promise<ChargeOption[]> {
  const json = (await hbeuRaw(session, '/charge/feeitem/getThirdData', {
    method: 'POST',
    form: { feeitemid: '429', type: 'select', level: '1', xiaoqu_id: xiaoqu },
  })) as { map?: { data?: { name: string; value: string }[] } }
  return (json.map?.data ?? []).map((item) => ({
    label: item.name,
    value: item.value,
  }))
}

export async function fetchChargeRooms(
  session: HbeuSession,
  xiaoqu: string,
  loudong: string,
): Promise<ChargeOption[]> {
  const json = (await hbeuRaw(session, '/charge/feeitem/getThirdData', {
    method: 'POST',
    form: {
      feeitemid: '429',
      type: 'select',
      level: '2',
      xiaoqu_id: xiaoqu,
      loudong_id: loudong,
    },
  })) as { map?: { data?: { name: string; value: string }[] } }
  return (json.map?.data ?? []).map((item) => ({
    label: item.name,
    value: item.value,
  }))
}

export interface ElectricityInfo {
  surplus: number
  totalAmp: number
  usedAmp: number
  roomId?: string
}

export async function queryElectricity(
  session: HbeuSession,
  area: { xiaoqu: string; loudong: string; room: string },
): Promise<ElectricityInfo> {
  const json = (await hbeuRaw(session, '/charge/feeitem/getThirdData', {
    method: 'POST',
    form: {
      feeitemid: '429',
      type: 'IEC',
      level: '3',
      xiaoqu_id: area.xiaoqu,
      loudong_id: area.loudong,
      room_id: area.room,
    },
  })) as {
    map?: {
      surplusCharge?: string | number
      data?: { allAmp?: string; usedAmp?: string; room_id?: string }
      tipinfo?: string
    }
  }
  const map = json.map ?? {}
  const rawSurplus = map.surplusCharge
  return {
    surplus: Number.parseFloat(String(rawSurplus ?? 0)) || 0,
    totalAmp: Number.parseFloat(String(map.data?.allAmp ?? 0)) || 0,
    usedAmp: Number.parseFloat(String(map.data?.usedAmp ?? 0)) || 0,
    roomId: map.data?.room_id,
  }
}

export interface ChargeOrder {
  orderid: string
  tranamt?: number
  actulamt?: number
  status?: number
  commitdate?: string
  successdate?: string
  paycard?: string
  source?: string
  payid?: number
  abstracts?: string
}

export async function fetchChargeOrders(
  session: HbeuSession,
): Promise<ChargeOrder[]> {
  const json = (await hbeuRaw(session, '/charge/order/oldOrders_pc', {
    query: { onoff_line: 1 },
  })) as { data?: ChargeOrder[] }
  return Array.isArray(json.data) ? json.data : []
}

export async function fetchHbeuTurnover (
  session: HbeuSession,
  page = 1,
  size = 20,
): Promise<{ total: number; list: Record<string, unknown>[] }> {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const timeTo = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const from = new Date(now.getTime() - 30 * 24 * 3600 * 1000)
  const timeFrom = `${from.getFullYear()}-${pad(from.getMonth() + 1)}-${pad(from.getDate())}`
  const json = (await hbeuRaw(session, '/berserker-search/search/personal/turnover', {
    query: { size, current: page, timeFrom, timeTo },
  })) as { data?: { records?: Record<string, unknown>[]; total?: number } }
  return {
    total: Number(json.data?.total ?? 0),
    list: json.data?.records ?? [],
  }
}
