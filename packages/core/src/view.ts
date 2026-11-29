// Turns raw positions into the one thing the glasses should show.
// Everything the wearer sees is decided here, so it is unit-tested.

import {
  bearingDeg,
  compass8,
  courseFrom,
  directionWords,
  distanceMeters,
  etaSeconds,
  formatAge,
  formatDistance,
  formatDuration,
  relativeDeg,
  walkingEtaSeconds,
  type LatLon,
} from './geo.js'

export interface Fix extends LatLon {
  /** horizontal accuracy in metres, if known */
  accuracy?: number
  /** direction of travel in degrees, if known (Telegram sends it while moving) */
  heading?: number
  /** metres per second, if known */
  speed?: number
  /** when this fix was taken, unix ms */
  at: number
}

export interface Friend {
  id: string
  name: string
  fix: Fix
  /** the previous fix, used to work out their direction if Telegram gave none */
  prev?: Fix
  /** unix ms after which Telegram stops updating this live location */
  liveUntil: number
  /** Telegram's own proximity alert fired for this person */
  proximity?: boolean
}

export type MeSource = 'device' | 'telegram' | 'demo'

export interface Me {
  fix: Fix
  prev?: Fix
  source: MeSource
}

export type ArrowMode = 'relative' | 'north'

export interface TrackView {
  kind: 'track' | 'close'
  name: string
  index: number
  total: number
  distance: number
  distanceText: string
  /** where to point the arrow, in degrees: relative to travel ('relative') or to north ('north') */
  arrowDeg: number
  arrowMode: ArrowMode
  directionText: string
  etaText: string | null
  accuracyText: string | null
  ageText: string
  stale: boolean
  meSource: MeSource
}

export type View =
  | { kind: 'waiting'; total: 0 }
  | { kind: 'need-me'; name: string; index: number; total: number; ageText: string }
  | TrackView

export interface ViewOptions {
  /** inside this many metres the screen switches to CLOSE */
  closeRadius?: number
  /** a fix older than this is shown as stale */
  staleAfterMs?: number
}

export const CLOSE_RADIUS_M = 30
export const STALE_AFTER_MS = 60_000

/** Friends whose live location is still running, in a stable order. */
export function liveFriends(friends: Friend[], now: number): Friend[] {
  return friends.filter(f => f.liveUntil > now).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** My direction of travel: the heading the source gave, or my course from the last two fixes. */
export function myHeading(me: Me): number | null {
  if (me.fix.heading !== undefined && (me.fix.speed === undefined || me.fix.speed > 0.3)) return me.fix.heading
  if (me.prev && me.fix.at - me.prev.at < 90_000) return courseFrom(me.prev, me.fix)
  return null
}

function friendMotion(f: Friend): { speed?: number; heading?: number } {
  if (f.fix.heading !== undefined) return { speed: f.fix.speed ?? 1.3, heading: f.fix.heading }
  if (f.prev && f.fix.at > f.prev.at) {
    const course = courseFrom(f.prev, f.fix)
    if (course !== null) {
      const speed = distanceMeters(f.prev, f.fix) / ((f.fix.at - f.prev.at) / 1000)
      return { speed, heading: course }
    }
  }
  return {}
}

export function buildView(me: Me | null, friends: Friend[], selected: number, now: number, opts: ViewOptions = {}): View {
  const closeRadius = opts.closeRadius ?? CLOSE_RADIUS_M
  const staleAfter = opts.staleAfterMs ?? STALE_AFTER_MS
  const live = liveFriends(friends, now)
  if (live.length === 0) return { kind: 'waiting', total: 0 }
  const index = ((selected % live.length) + live.length) % live.length
  const f = live[index]!
  const ageMs = Math.max(0, now - f.fix.at)
  const ageText = formatAge(ageMs)

  if (!me) return { kind: 'need-me', name: f.name, index, total: live.length, ageText }

  const d = distanceMeters(me.fix, f.fix)
  const bearing = bearingDeg(me.fix, f.fix)
  const heading = myHeading(me)
  const arrowMode: ArrowMode = heading === null ? 'north' : 'relative'
  const arrowDeg = heading === null ? bearing : relativeDeg(bearing, heading)
  const directionText = heading === null ? `${compass8(bearing)} of you` : directionWords(arrowDeg)

  const meMotion = heading === null ? {} : { speed: me.fix.speed ?? 1.3, heading }
  let eta = etaSeconds(me.fix, meMotion, f.fix, friendMotion(f))
  if (eta === null) eta = walkingEtaSeconds(d)

  const acc = Math.round(Math.hypot(me.fix.accuracy ?? 0, f.fix.accuracy ?? 0))
  const accuracyText = acc > 0 ? `±${acc} m` : null

  const close = d <= closeRadius || f.proximity === true
  return {
    kind: close ? 'close' : 'track',
    name: f.name,
    index,
    total: live.length,
    distance: d,
    distanceText: formatDistance(d),
    arrowDeg,
    arrowMode,
    directionText,
    etaText: close ? null : formatDuration(eta),
    accuracyText,
    ageText,
    stale: ageMs > staleAfter,
    meSource: me.source,
  }
}

/** Trim a display name so it fits the left column of the lens. */
export function shortName(name: string, max = 14): string {
  const clean = name.replace(/\s+/g, ' ').trim() || 'Friend'
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export interface LensText {
  /** big top-right block next to the arrow */
  main: string
  /** footer hint line */
  hint: string
}

/** The words on the lens for a view. Kept short: one glance, a few words. */
export function lensText(view: View, opts: { paired: boolean; demo: boolean }): LensText {
  if (view.kind === 'waiting') {
    return {
      main: opts.paired
        ? 'HOMING\n\nNo one is sharing yet.\nIn the bot, send /meet and\nforward the link to a friend.'
        : 'HOMING\n\nNot paired yet.',
      hint: 'Tap then hold: menu · Double-tap: exit',
    }
  }
  if (view.kind === 'need-me') {
    return {
      main: `${shortName(view.name).toUpperCase()}\nis sharing (${view.ageText}).\n\nShare YOUR live location\nwith the bot to get the arrow.`,
      hint: view.total > 1 ? `${view.index + 1}/${view.total} · Swipe: next · Tap: reply` : 'Tap: reply · Double-tap: exit',
    }
  }
  const name = shortName(view.name).toUpperCase()
  const pos = view.total > 1 ? ` ${view.index + 1}/${view.total}` : ''
  if (view.kind === 'close') {
    return {
      main: `${name}${pos}\nIS CLOSE\n${view.distanceText} · ${view.directionText}\nLook up and wave`,
      hint: 'Tap: reply · Hold: speak',
    }
  }
  const lines = [`${name}${pos}`, view.distanceText, view.directionText]
  const meta = [view.etaText ? `≈${view.etaText}` : null, view.accuracyText].filter(Boolean).join(' · ')
  if (meta) lines.push(meta)
  lines.push(view.stale ? `! last seen ${view.ageText}` : `seen ${view.ageText}`)
  return {
    main: lines.join('\n'),
    hint: view.total > 1 ? 'Swipe: next · Tap: reply · Hold: speak' : 'Tap: reply · Hold: speak',
  }
}
