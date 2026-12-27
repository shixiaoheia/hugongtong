export interface ReleaseIdentity {
  versionCode: number
  versionName: string
  sha256: string
  size: number
}

export function normalizeUpdateSha256(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const digest = raw.trim().replace(/^sha256:/i, '').toLowerCase()
  return /^[0-9a-f]{64}$/.test(digest) ? digest : ''
}

export function isValidReleaseIdentity(value: ReleaseIdentity): boolean {
  return Number.isSafeInteger(value.versionCode) && value.versionCode > 0 &&
    /^\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?$/.test(value.versionName) &&
    normalizeUpdateSha256(value.sha256) !== '' &&
    Number.isSafeInteger(value.size) && value.size >= 0
}

/** Only equivalent bytes can be alternate sources of a selected release. */
export function isSameRelease(a: ReleaseIdentity, b: ReleaseIdentity): boolean {
  return isValidReleaseIdentity(a) && isValidReleaseIdentity(b) &&
    a.versionCode === b.versionCode && a.versionName === b.versionName &&
    normalizeUpdateSha256(a.sha256) === normalizeUpdateSha256(b.sha256) &&
    (a.size === 0 || b.size === 0 || a.size === b.size)
}

export function isHttpsDownloadUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

export function isGithubReleaseAsset(raw: string, repo: string, tag: string, name: string): boolean {
  if (!isHttpsDownloadUrl(raw)) return false
  try {
    const url = new URL(raw)
    const path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const expected = [...repo.split('/'), 'releases', 'download', tag, name]
    return url.origin === 'https://github.com' && path.length === expected.length &&
      path.every((item, index) => item === expected[index])
  } catch {
    return false
  }
}
