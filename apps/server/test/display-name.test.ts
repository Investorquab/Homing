import { describe, expect, it } from 'vitest'
import { displayName } from '../src/bot.js'
import type { TgUser } from '../src/telegram.js'

const user = (first_name: string, last_name?: string): TgUser => ({ id: 1, first_name, last_name })

// A string is invalid UTF-8 (and rejected by Telegram's sendMessage) if it
// contains an unpaired UTF-16 surrogate.
function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i++ // valid high+low pair, skip the low half
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true // a low surrogate with no preceding high surrogate
    }
  }
  return false
}

describe('displayName', () => {
  it('keeps plain ASCII names unchanged', () => {
    expect(displayName(user('Sam', 'Lee'))).toBe('Sam L.')
    expect(displayName(user('Sam'))).toBe('Sam')
  })

  it('falls back to "Friend" when there is no usable name', () => {
    expect(displayName(user(''))).toBe('Friend')
  })

  // Regression: the friend's name carried an emoji, and slicing it by UTF-16
  // units split the surrogate pair, so the bot's sendMessage failed with
  // "Bad Request: strings must be encoded in UTF-8" when the friend accepted.
  it('never emits a lone surrogate for an emoji name', () => {
    expect(hasLoneSurrogate(displayName(user('🎉Party', '🚀Rocket')))).toBe(false)
    expect(hasLoneSurrogate(displayName(user('Sam', '😀Smith')))).toBe(false)
  })

  it('truncates a long name by code point without splitting a surrogate pair', () => {
    const long = '😀'.repeat(60) // 60 emoji, each a UTF-16 surrogate pair
    const name = displayName(user(long))
    expect(hasLoneSurrogate(name)).toBe(false)
    expect(Array.from(name).length).toBeLessThanOrEqual(40)
  })
})
