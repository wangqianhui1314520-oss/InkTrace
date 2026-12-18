/**
 * Accept a whole, unescaped work URL, not substrings, shortened links or arbitrary parameters.
 * Rebuild it from an exact host and route; never resolve redirects or contact the platform.
 * This checks the URL shape, not existence, ownership or publication order.
 */
export function sourceLink(value: string): string | null {
  if (typeof value !== 'string' || value.length > 512 || /[^ -~]/.test(value)) return null
  const match = /^https:\/\/(?:www\.)?([a-z.]+)(\/[a-z0-9_/?=-]+)$/i.exec(value.trim())
  if (!match) return null
  const host = match[1].toLowerCase()
  const path = match[2].includes('?') ? match[2] : match[2].replace(/\/$/, '')
  if (
    (host === 'douyin.com' && /^\/video\/[1-9]\d{5,19}$/.test(path)) ||
    (host === 'bilibili.com' && /^\/video\/(?:BV[A-Za-z0-9]{10}|av[1-9]\d{0,15})$/.test(path)) ||
    (host === 'youtube.com' && /^\/(?:watch\?v=|shorts\/)[A-Za-z0-9_-]{11}$/.test(path)) ||
    (host === 'kuaishou.com' && /^\/short-video\/[A-Za-z0-9]{8,24}$/.test(path))
  ) {
    return 'https://www.' + host + path
  }
  return null
}
