// A recorded-style meet-up so a judge can try Homing in seconds, with no
// Telegram account and no server. "You" walk out of a mall entrance, Sam
// walks toward you from the far side of a plaza, and Lina stays put a few
// hundred metres away (group mode). Positions are generated from simple
// straight-line legs, with a little GPS jitter so it looks like real data.

import { bearingDeg, destination, distanceMeters, type LatLon } from './geo.js'
import type { Fix, Friend, Me } from './view.js'

/** A public plaza; any open area works, this one just reads well on a map. */
export const DEMO_ORIGIN: LatLon = { lat: 25.19715, lon: 55.27935 }

export const DEMO_LENGTH_S = 110

/** Walk through waypoints at a steady pace over `seconds`. */
function walk(points: LatLon[], seconds: number, t: number): { pos: LatLon; heading?: number; speed: number } {
  const legs = points.slice(1).map((p, i) => ({ from: points[i]!, meters: distanceMeters(points[i]!, p), bearing: bearingDeg(points[i]!, p) }))
  const total = legs.reduce((s, l) => s + l.meters, 0)
  const speed = total / seconds
  let left = Math.max(0, Math.min(seconds, t)) * speed
  for (const leg of legs) {
    if (left <= leg.meters) {
      const done = t >= seconds
      return { pos: destination(leg.from, leg.bearing, left), heading: done ? undefined : leg.bearing, speed: done ? 0 : speed }
    }
    left -= leg.meters
  }
  return { pos: points[points.length - 1]!, speed: 0 }
}

/** Deterministic small jitter so tests are repeatable. */
function jitter(seed: number, meters: number): { bearing: number; meters: number } {
  const x = Math.sin(seed * 12.9898) * 43758.5453
  const frac = x - Math.floor(x)
  return { bearing: frac * 360, meters: frac * meters }
}

/** Where the two of them end up: a few metres apart near the middle of the plaza. */
const MEET = destination(DEMO_ORIGIN, 50, 120)
const ME_PATH: LatLon[] = [DEMO_ORIGIN, destination(DEMO_ORIGIN, 20, 60), destination(MEET, 230, 6)]
const SAM_PATH: LatLon[] = [destination(MEET, 70, 190), destination(MEET, 40, 70), destination(MEET, 50, 6)]
const WALK_S = 100

const LINA_POS = destination(DEMO_ORIGIN, 160, 420)

/** The demo world at t seconds (0 to DEMO_LENGTH_S); `now` stamps the fixes. */
export function demoWorld(t: number, now: number): { me: Me; friends: Friend[] } {
  const clamp = Math.max(0, Math.min(DEMO_LENGTH_S, t))
  const fixAt = (seed: number, p: { pos: LatLon; heading?: number; speed: number }, acc: number): Fix => {
    const j = jitter(seed, 2)
    const pos = destination(p.pos, j.bearing, j.meters)
    return { ...pos, accuracy: acc, heading: p.speed > 0 ? p.heading : undefined, speed: p.speed, at: now }
  }
  const me = walk(ME_PATH, WALK_S, clamp)
  const mePrev = walk(ME_PATH, WALK_S, Math.max(0, clamp - 3))
  const sam = walk(SAM_PATH, WALK_S, clamp)
  const samPrev = walk(SAM_PATH, WALK_S, Math.max(0, clamp - 3))
  const step = Math.floor(clamp)
  return {
    me: { fix: fixAt(step, me, 6), prev: fixAt(step + 1000, mePrev, 6), source: 'demo' },
    friends: [
      {
        id: 'demo-sam',
        name: 'Sam',
        fix: fixAt(step + 2000, sam, 9),
        prev: { ...fixAt(step + 3000, samPrev, 9), at: now - 3000 },
        liveUntil: now + 15 * 60_000,
      },
      {
        id: 'demo-lina',
        name: 'Lina',
        fix: { ...LINA_POS, accuracy: 14, at: now - 20_000 },
        liveUntil: now + 45 * 60_000,
      },
    ],
  }
}
