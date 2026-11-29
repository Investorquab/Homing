// Validate a Telegram Mini App's initData, so the Mini App can sign a wearer in
// without a pairing code. The signature proves the data came from Telegram and
// names the user; we never trust the client's claimed identity otherwise.
//
// Algorithm (Telegram Bot API, "Validating data received via the Mini App"):
//   secret_key   = HMAC_SHA256(key = "WebAppData", message = bot_token)
//   expected_hash = hex(HMAC_SHA256(key = secret_key, message = data_check_string))
// where data_check_string is every field except `hash`, as `key=value`, sorted
// by key and joined with "\n".

import { createHmac, timingSafeEqual } from 'node:crypto'
import { displayName } from './bot.js'

export interface WebAppUser {
  id: number
  name: string
}

const MAX_INITDATA_BYTES = 4096

export function verifyInitData(initData: string, botToken: string, now: number, maxAgeMs: number): WebAppUser | null {
  if (typeof initData !== 'string' || initData.length === 0 || initData.length > MAX_INITDATA_BYTES) return null

  let params: URLSearchParams
  try {
    params = new URLSearchParams(initData)
  } catch {
    return null
  }

  const hash = params.get('hash')
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null

  const pairs: string[] = []
  for (const [key, value] of params) {
    if (key !== 'hash') pairs.push(`${key}=${value}`)
  }
  pairs.sort()
  const dataCheckString = pairs.join('\n')

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(hash, 'hex')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  // Reject stale sign-ins (a leaked initData string should not work forever).
  const authDate = Number(params.get('auth_date'))
  if (!Number.isFinite(authDate) || authDate <= 0) return null
  if (now - authDate * 1000 > maxAgeMs) return null

  const userRaw = params.get('user')
  if (!userRaw) return null
  let u: { id?: unknown; first_name?: unknown; last_name?: unknown }
  try {
    u = JSON.parse(userRaw) as typeof u
  } catch {
    return null
  }
  if (typeof u.id !== 'number' || !Number.isInteger(u.id) || u.id <= 0) return null

  const name = displayName({
    id: u.id,
    first_name: typeof u.first_name === 'string' ? u.first_name : '',
    last_name: typeof u.last_name === 'string' ? u.last_name : undefined,
  })
  return { id: u.id, name }
}
