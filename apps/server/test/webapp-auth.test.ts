import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { verifyInitData } from '../src/webapp-auth.js'

const TOKEN = '123456:TEST-bot-token'
const DAY = 24 * 60 * 60 * 1000

// Build a correctly signed initData string, the way Telegram does.
function sign(fields: Record<string, string>, token = TOKEN): string {
  const dataCheckString = Object.keys(fields)
    .sort()
    .map(k => `${k}=${fields[k]}`)
    .join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  const params = new URLSearchParams(fields)
  params.set('hash', hash)
  return params.toString()
}

describe('verifyInitData', () => {
  const now = 1_700_000_000_000
  const fresh = String(Math.floor(now / 1000) - 60)
  const user = JSON.stringify({ id: 42, first_name: 'Sam', last_name: 'Lee' })

  it('accepts a correctly signed payload and returns the user', () => {
    const init = sign({ auth_date: fresh, query_id: 'AAA', user })
    expect(verifyInitData(init, TOKEN, now, DAY)).toEqual({ id: 42, name: 'Sam L.' })
  })

  it('rejects a tampered field (hash no longer matches)', () => {
    const init = sign({ auth_date: fresh, user })
    expect(verifyInitData(init.replace('Sam', 'Eve'), TOKEN, now, DAY)).toBeNull()
  })

  it('rejects a payload signed with a different bot token', () => {
    const init = sign({ auth_date: fresh, user }, 'someone-elses:token')
    expect(verifyInitData(init, TOKEN, now, DAY)).toBeNull()
  })

  it('rejects a stale sign-in past the max age', () => {
    const old = String(Math.floor(now / 1000) - 2 * 24 * 60 * 60)
    expect(verifyInitData(sign({ auth_date: old, user }), TOKEN, now, DAY)).toBeNull()
  })

  it('rejects empty, missing-hash, and over-long input', () => {
    expect(verifyInitData('', TOKEN, now, DAY)).toBeNull()
    expect(verifyInitData(`user=${encodeURIComponent(user)}&auth_date=${fresh}`, TOKEN, now, DAY)).toBeNull()
    expect(verifyInitData('x'.repeat(5000), TOKEN, now, DAY)).toBeNull()
  })

  it('does not split an emoji in the name (reuses the fixed displayName)', () => {
    const emojiUser = JSON.stringify({ id: 7, first_name: 'Zoe', last_name: '🚀Rocket' })
    const got = verifyInitData(sign({ auth_date: fresh, user: emojiUser }), TOKEN, now, DAY)
    expect(got).not.toBeNull()
    // a lone surrogate would be a code unit in [0xD800,0xDFFF] without its pair
    const name = got!.name
    for (let i = 0; i < name.length; i++) {
      const c = name.charCodeAt(i)
      if (c >= 0xd800 && c <= 0xdbff) {
        expect(name.charCodeAt(i + 1) >= 0xdc00 && name.charCodeAt(i + 1) <= 0xdfff).toBe(true)
        i++
      } else {
        expect(c < 0xdc00 || c > 0xdfff).toBe(true)
      }
    }
  })
})
