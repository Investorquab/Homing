// Geometry for walking toward a person: distance, bearing, the arrow's
// angle relative to the way you are moving, and an honest ETA.
// Pure functions only, so the server, the glasses app and the tests
// all share exactly the same maths.

export interface LatLon {
  lat: number
  lon: number
}

/** Mean Earth radius (IUGG), in metres. */
const EARTH_RADIUS_M = 6_371_008.8

/** Default walking pace when we know someone is moving but not how fast. */
export const WALKING_SPEED_MPS = 1.3

const toRad = (deg: number) => (deg * Math.PI) / 180
const toDeg = (rad: number) => (rad * 180) / Math.PI

export function isValidLatLon(p: unknown): p is LatLon {
  if (typeof p !== 'object' || p === null) return false
  const { lat, lon } = p as Record<string, unknown>
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  )
}

/** Great-circle distance in metres (haversine). */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Initial bearing from a to b, in degrees clockwise from true north, 0 to <360. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = toRad(a.lat)
  const φ2 = toRad(b.lat)
  const Δλ = toRad(b.lon - a.lon)
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  return normalizeDeg(toDeg(Math.atan2(y, x)))
}

/** Move from a point along a bearing for a distance (used by the demo route and tests). */
export function destination(from: LatLon, bearing: number, meters: number): LatLon {
  const δ = meters / EARTH_RADIUS_M
  const θ = toRad(bearing)
  const φ1 = toRad(from.lat)
  const λ1 = toRad(from.lon)
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ))
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2))
  return { lat: toDeg(φ2), lon: ((toDeg(λ2) + 540) % 360) - 180 }
}

/** Wrap any angle to 0 to <360. */
export function normalizeDeg(deg: number): number {
  const r = deg % 360
  return r < 0 ? r + 360 : r
}

/** Angle of the target relative to where you face: -180 (left/behind) to 180 (right). */
export function relativeDeg(bearing: number, heading: number): number {
  let r = normalizeDeg(bearing - heading)
  if (r > 180) r -= 360
  return r
}

/** "2 o'clock" style direction: 12 is straight ahead. */
export function clockHour(relative: number): number {
  const h = Math.round(normalizeDeg(relative) / 30) % 12
  return h === 0 ? 12 : h
}

const SIDE_WORDS = ['ahead', 'ahead-right', 'right', 'behind-right', 'behind', 'behind-left', 'left', 'ahead-left']

/** Plain-words direction for a relative angle (8 sectors of 45°). */
export function directionWords(relative: number): string {
  const i = Math.round(normalizeDeg(relative) / 45) % 8
  return SIDE_WORDS[i] ?? 'ahead'
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** 8-point compass label for an absolute bearing. */
export function compass8(bearing: number): string {
  const i = Math.round(normalizeDeg(bearing) / 45) % 8
  return COMPASS[i] ?? 'N'
}

/** Course over ground from two fixes, or null if we barely moved (GPS noise). */
export function courseFrom(prev: LatLon, cur: LatLon, minMeters = 4): number | null {
  if (distanceMeters(prev, cur) < minMeters) return null
  return bearingDeg(prev, cur)
}

/** Human distance: "<10 m", "45 m", "140 m", "1.2 km". */
export function formatDistance(m: number): string {
  if (!Number.isFinite(m) || m < 0) return '?'
  if (m < 10) return '<10 m'
  if (m < 100) return `${Math.round(m)} m`
  if (m < 1000) return `${Math.round(m / 5) * 5} m`
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`
  return `${Math.round(m / 1000)} km`
}

export interface Motion {
  /** metres per second, if known */
  speed?: number
  /** direction of travel in degrees, if known */
  heading?: number
}

/**
 * Seconds until two people meet, from the speed at which the gap is closing.
 * Each person's velocity is projected onto the line between them.
 * Returns null when the gap is not closing (nobody walking toward the other).
 */
export function etaSeconds(me: LatLon, meMotion: Motion, friend: LatLon, friendMotion: Motion): number | null {
  const d = distanceMeters(me, friend)
  if (d < 1) return 0
  const toFriend = bearingDeg(me, friend)
  const toMe = bearingDeg(friend, me)
  const component = (m: Motion, line: number) => {
    if (m.speed === undefined || m.heading === undefined || m.speed <= 0) return 0
    return m.speed * Math.cos(toRad(relativeDeg(line, m.heading)))
  }
  const closing = component(meMotion, toFriend) + component(friendMotion, toMe)
  if (closing < 0.2) return null
  return d / closing
}

/** Walking-pace ETA when only the distance is known (I walk, they wait). */
export function walkingEtaSeconds(distance: number): number {
  return distance / WALKING_SPEED_MPS
}

/** "now", "40 s", "3 min", "1 h 5 min". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '?'
  if (seconds < 10) return 'now'
  if (seconds < 60) return `${Math.round(seconds / 10) * 10} s`
  const min = Math.round(seconds / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return `${h} h ${min % 60} min`
}

/** "just now", "12 s ago", "3 min ago". */
export function formatAge(ms: number): string {
  if (ms < 5_000) return 'just now'
  if (ms < 60_000) return `${Math.round(ms / 1000)} s ago`
  return `${Math.round(ms / 60_000)} min ago`
}
