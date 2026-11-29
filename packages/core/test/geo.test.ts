import { describe, expect, it } from 'vitest'
import {
  bearingDeg,
  clockHour,
  compass8,
  courseFrom,
  destination,
  directionWords,
  distanceMeters,
  etaSeconds,
  formatAge,
  formatDistance,
  formatDuration,
  isValidLatLon,
  normalizeDeg,
  relativeDeg,
} from '../src/geo.js'

const origin = { lat: 25.19715, lon: 55.27935 }

describe('distance and bearing', () => {
  it('matches a known reference distance (Paris to London, about 343.5 km)', () => {
    const paris = { lat: 48.8566, lon: 2.3522 }
    const london = { lat: 51.5074, lon: -0.1278 }
    expect(distanceMeters(paris, london) / 1000).toBeCloseTo(343.5, 0)
  })

  it('is zero for the same point and symmetric', () => {
    const b = destination(origin, 30, 250)
    expect(distanceMeters(origin, origin)).toBe(0)
    expect(distanceMeters(origin, b)).toBeCloseTo(distanceMeters(b, origin), 6)
  })

  it('round-trips destination(): walking 140 m on 58° lands 140 m away on 58°', () => {
    for (const bearing of [0, 45, 58, 90, 180, 270, 359]) {
      const p = destination(origin, bearing, 140)
      expect(distanceMeters(origin, p)).toBeCloseTo(140, 1)
      expect(Math.abs(relativeDeg(bearingDeg(origin, p), bearing))).toBeLessThan(0.01)
    }
  })

  it('gives cardinal bearings', () => {
    expect(bearingDeg(origin, destination(origin, 0, 100))).toBeCloseTo(0, 1)
    expect(bearingDeg(origin, destination(origin, 90, 100))).toBeCloseTo(90, 1)
    expect(bearingDeg(origin, destination(origin, 180, 100))).toBeCloseTo(180, 1)
    expect(bearingDeg(origin, destination(origin, 270, 100))).toBeCloseTo(270, 1)
  })
})

describe('angles and words', () => {
  it('normalizes and computes relative angles across north', () => {
    expect(normalizeDeg(-10)).toBe(350)
    expect(normalizeDeg(725)).toBe(5)
    expect(relativeDeg(10, 350)).toBe(20)
    expect(relativeDeg(350, 10)).toBe(-20)
    expect(relativeDeg(180, 0)).toBe(180)
  })

  it('maps relative angles to clock hours and words', () => {
    expect(clockHour(0)).toBe(12)
    expect(clockHour(60)).toBe(2)
    expect(clockHour(-90)).toBe(9)
    expect(directionWords(0)).toBe('ahead')
    expect(directionWords(40)).toBe('ahead-right')
    expect(directionWords(-95)).toBe('left')
    expect(directionWords(179)).toBe('behind')
    expect(compass8(58)).toBe('NE')
    expect(compass8(200)).toBe('S')
  })

  it('ignores GPS noise when working out a course', () => {
    expect(courseFrom(origin, destination(origin, 90, 2))).toBeNull()
    expect(courseFrom(origin, destination(origin, 90, 20))).toBeCloseTo(90, 0)
  })
})

describe('ETA', () => {
  const friend = destination(origin, 90, 130)

  it('adds both walkers when they walk toward each other', () => {
    const eta = etaSeconds(origin, { speed: 1.3, heading: 90 }, friend, { speed: 1.3, heading: 270 })
    expect(eta).toBeCloseTo(130 / 2.6, 0)
  })

  it('returns null when nobody is closing the gap', () => {
    expect(etaSeconds(origin, {}, friend, {})).toBeNull()
    expect(etaSeconds(origin, { speed: 1.3, heading: 270 }, friend, {})).toBeNull()
  })

  it('counts only the part of the walk that points at the other person', () => {
    const eta = etaSeconds(origin, { speed: 2, heading: 30 }, friend, {})
    expect(eta).toBeCloseTo(130 / (2 * Math.cos((60 * Math.PI) / 180)), 0)
  })
})

describe('formatting', () => {
  it('formats distances for a glance', () => {
    expect(formatDistance(4)).toBe('<10 m')
    expect(formatDistance(47.4)).toBe('47 m')
    expect(formatDistance(142)).toBe('140 m')
    expect(formatDistance(1234)).toBe('1.2 km')
    expect(formatDistance(-1)).toBe('?')
  })

  it('formats durations and ages', () => {
    expect(formatDuration(5)).toBe('now')
    expect(formatDuration(44)).toBe('40 s')
    expect(formatDuration(170)).toBe('3 min')
    expect(formatDuration(3900)).toBe('1 h 5 min')
    expect(formatAge(1000)).toBe('just now')
    expect(formatAge(12_000)).toBe('12 s ago')
    expect(formatAge(180_000)).toBe('3 min ago')
  })

  it('validates coordinates at the boundary', () => {
    expect(isValidLatLon({ lat: 25, lon: 55 })).toBe(true)
    expect(isValidLatLon({ lat: 91, lon: 55 })).toBe(false)
    expect(isValidLatLon({ lat: 25, lon: Number.NaN })).toBe(false)
    expect(isValidLatLon({ lat: '25', lon: 55 })).toBe(false)
    expect(isValidLatLon(null)).toBe(false)
  })
})
