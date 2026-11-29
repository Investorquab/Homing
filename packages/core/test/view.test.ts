import { describe, expect, it } from 'vitest'
import { destination } from '../src/geo.js'
import { DEMO_LENGTH_S, demoWorld } from '../src/demo.js'
import { cleanVoiceText, MAX_VOICE_REPLY_CHARS, QUICK_REPLIES, quickReply } from '../src/replies.js'
import { buildView, lensText, liveFriends, myHeading, shortName, type Friend, type Me } from '../src/view.js'

const NOW = 1_800_000_000_000
const origin = { lat: 25.19715, lon: 55.27935 }

function friendAt(bearing: number, meters: number, extra: Partial<Friend> = {}): Friend {
  return {
    id: 'f1',
    name: 'Sam',
    fix: { ...destination(origin, bearing, meters), accuracy: 8, at: NOW - 3000 },
    liveUntil: NOW + 600_000,
    ...extra,
  }
}

const walkingNorth: Me = { fix: { ...origin, heading: 0, speed: 1.4, accuracy: 5, at: NOW }, source: 'telegram' }

describe('buildView', () => {
  it('waits when nobody shares', () => {
    expect(buildView(walkingNorth, [], 0, NOW)).toEqual({ kind: 'waiting', total: 0 })
  })

  it('drops shares that have expired (privacy: an ended share is gone)', () => {
    const expired = friendAt(45, 100, { liveUntil: NOW - 1 })
    expect(buildView(walkingNorth, [expired], 0, NOW).kind).toBe('waiting')
  })

  it('asks for my location when only the friend is known', () => {
    const v = buildView(null, [friendAt(45, 100)], 0, NOW)
    expect(v.kind).toBe('need-me')
  })

  it('points the arrow relative to where I walk', () => {
    const v = buildView(walkingNorth, [friendAt(90, 140)], 0, NOW)
    if (v.kind !== 'track') throw new Error(v.kind)
    expect(v.arrowMode).toBe('relative')
    expect(v.arrowDeg).toBeCloseTo(90, 0)
    expect(v.directionText).toBe('right')
    expect(v.distanceText).toBe('140 m')
    expect(v.accuracyText).toBe('±9 m')
  })

  it('works out my direction from two fixes when no heading is given', () => {
    const me: Me = {
      prev: { ...destination(origin, 270, 20), at: NOW - 10_000 },
      fix: { ...origin, at: NOW },
      source: 'telegram',
    }
    expect(myHeading(me)).toBeCloseTo(90, 0)
    const v = buildView(me, [friendAt(90, 200)], 0, NOW)
    if (v.kind !== 'track') throw new Error(v.kind)
    expect(Math.abs(v.arrowDeg)).toBeLessThan(1)
    expect(v.directionText).toBe('ahead')
  })

  it('falls back to a north-up arrow when I stand still', () => {
    const still: Me = { fix: { ...origin, at: NOW }, source: 'device' }
    const v = buildView(still, [friendAt(58, 300)], 0, NOW)
    if (v.kind !== 'track') throw new Error(v.kind)
    expect(v.arrowMode).toBe('north')
    expect(v.arrowDeg).toBeCloseTo(58, 0)
    expect(v.directionText).toBe('NE of you')
  })

  it('switches to CLOSE inside 30 m or when Telegram fires a proximity alert', () => {
    expect(buildView(walkingNorth, [friendAt(10, 25)], 0, NOW).kind).toBe('close')
    expect(buildView(walkingNorth, [friendAt(10, 80, { proximity: true })], 0, NOW).kind).toBe('close')
    expect(buildView(walkingNorth, [friendAt(10, 80)], 0, NOW).kind).toBe('track')
  })

  it('marks old fixes as stale', () => {
    const old = friendAt(10, 300, {})
    old.fix.at = NOW - 120_000
    const v = buildView(walkingNorth, [old], 0, NOW)
    if (v.kind !== 'track') throw new Error(v.kind)
    expect(v.stale).toBe(true)
  })

  it('cycles through several friends in a stable order (group mode)', () => {
    const a = friendAt(0, 100, { id: 'b', name: 'Zoe' })
    const b = friendAt(90, 200, { id: 'a', name: 'Amir' })
    expect(liveFriends([a, b], NOW).map(f => f.name)).toEqual(['Amir', 'Zoe'])
    const v0 = buildView(walkingNorth, [a, b], 0, NOW)
    const v1 = buildView(walkingNorth, [a, b], 1, NOW)
    const vWrap = buildView(walkingNorth, [a, b], -1, NOW)
    expect(v0.kind !== 'waiting' && 'name' in v0 && v0.name).toBe('Amir')
    expect(v1.kind !== 'waiting' && 'name' in v1 && v1.name).toBe('Zoe')
    expect(vWrap.kind !== 'waiting' && 'name' in vWrap && vWrap.name).toBe('Zoe')
  })
})

describe('lensText', () => {
  it('keeps every line short enough for the lens', () => {
    const views = [
      buildView(walkingNorth, [], 0, NOW),
      buildView(null, [friendAt(45, 100)], 0, NOW),
      buildView(walkingNorth, [friendAt(90, 140)], 0, NOW),
      buildView(walkingNorth, [friendAt(90, 12)], 0, NOW),
    ]
    for (const v of views) {
      for (const paired of [true, false]) {
        const t = lensText(v, { paired, demo: false })
        for (const line of t.main.split('\n')) expect(line.length).toBeLessThanOrEqual(34)
        expect(t.hint.length).toBeLessThanOrEqual(44)
      }
    }
  })

  it('shows the name, distance, direction and ETA while tracking', () => {
    const t = lensText(buildView(walkingNorth, [friendAt(90, 140)], 0, NOW), { paired: true, demo: false })
    expect(t.main).toContain('SAM')
    expect(t.main).toContain('140 m')
    expect(t.main).toContain('right')
    expect(t.main).toMatch(/≈\d+ min/)
  })

  it('shortens long names', () => {
    expect(shortName('Maximilian Alexander')).toBe('Maximilian Al…')
    expect(shortName('   ')).toBe('Friend')
  })
})

describe('demo world', () => {
  it('starts far apart and ends CLOSE, with Sam walking toward me', () => {
    const start = demoWorld(0, NOW)
    const end = demoWorld(DEMO_LENGTH_S, NOW)
    const v0 = buildView(start.me, start.friends, 1, NOW)
    const vEnd = buildView(end.me, end.friends, 1, NOW)
    if (v0.kind !== 'track') throw new Error(v0.kind)
    expect(v0.name).toBe('Sam')
    expect(v0.distance).toBeGreaterThan(200)
    expect(vEnd.kind).toBe('close')
  })

  it('gets steadily closer over the walk', () => {
    let last = Infinity
    for (let t = 0; t <= DEMO_LENGTH_S; t += 10) {
      const w = demoWorld(t, NOW)
      const v = buildView(w.me, w.friends, 1, NOW)
      if (v.kind === 'waiting' || v.kind === 'need-me') throw new Error(v.kind)
      expect(v.distance).toBeLessThan(last + 5)
      last = v.distance
    }
  })

  it('includes a second friend for group mode', () => {
    expect(demoWorld(0, NOW).friends.map(f => f.name)).toEqual(['Sam', 'Lina'])
  })
})

describe('replies', () => {
  it('has unique preset ids and finds them', () => {
    expect(new Set(QUICK_REPLIES.map(r => r.id)).size).toBe(QUICK_REPLIES.length)
    expect(quickReply('see')?.text).toContain('I see you')
    expect(quickReply('nope')).toBeUndefined()
  })

  it('cleans voice text: one line, no control characters, bounded', () => {
    expect(cleanVoiceText('  I am\nby the\tfountain \u0007 ')).toBe('I am by the fountain')
    expect(cleanVoiceText('   ')).toBeNull()
    expect(cleanVoiceText('x'.repeat(1000))!.length).toBe(MAX_VOICE_REPLY_CHARS)
  })
})
