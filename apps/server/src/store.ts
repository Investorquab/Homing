// State for Homing.
//
// Privacy rule: coordinates live in memory only and are deleted the moment
// a live location ends, is stopped, or expires. The only thing written to
// disk is who is paired with whom (Telegram user ids, first names, hashed
// device tokens, invite tokens): never a position, never message text.

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { INVITE_TTL_MS, PAIR_CODE_TTL_MS, type Fix, type Friend, type Me } from '@homing/core'

export interface Device {
  id: string
  tokenHash: string
  telegramUserId: number
  name: string
  createdAt: number
}

interface Pairing {
  pairId: string
  code: string
  expiresAt: number
  /** filled once the wearer sends the code to the bot */
  result?: { token: string; name: string }
}

export interface Invite {
  token: string
  /** the wearer's Telegram user id: all their paired glasses see the friend */
  wearerUserId: number
  expiresAt: number
}

/** A friend who opened a wearer's invite link: they may be shown to that wearer. */
export interface Link {
  friendUserId: number
  friendName: string
  wearerUserId: number
  expiresAt: number
}

export interface Share {
  /** opaque id sent to the glasses (never the Telegram id) */
  shareId: string
  userId: number
  name: string
  chatId: number
  messageId: number
  fix: Fix
  prev?: Fix
  liveUntil: number
  /** a one-off pinned location rather than a live one */
  pinned: boolean
  proximity?: boolean
}

interface DeviceFix {
  fix: Fix
  prev?: Fix
}

interface Persisted {
  version: 1
  devices: Device[]
  invites: Invite[]
  links: Link[]
}

export const LINK_TTL_MS = 24 * 60 * 60_000
/** Paired glasses kept per Telegram account; pairing a 6th unpairs the oldest. */
export const MAX_DEVICES_PER_USER = 5
/** Wrong pairing codes a Telegram account may send per window. */
export const MAX_PAIR_FAILURES = 5
export const PAIR_FAILURE_WINDOW_MS = 10 * 60_000
/** Telegram's "until I stop" live period; we cap how long we trust it. */
const INDEFINITE_LIVE_PERIOD = 0x7fffffff
const MAX_LIVE_MS = 24 * 60 * 60_000
const DEVICE_FIX_TTL_MS = 2 * 60_000

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function newId(bytes = 16): string {
  return randomBytes(bytes).toString('base64url')
}

export function liveUntilFrom(messageDateS: number, livePeriodS: number, now: number): number {
  if (livePeriodS >= INDEFINITE_LIVE_PERIOD) return now + MAX_LIVE_MS
  return Math.min(messageDateS * 1000 + livePeriodS * 1000, now + MAX_LIVE_MS)
}

export class Store {
  private devices = new Map<string, Device>()
  private pairings = new Map<string, Pairing>()
  private codes = new Map<string, string>()
  private invites = new Map<string, Invite>()
  private links: Link[] = []
  private shares = new Map<number, Share>()
  private deviceFixes = new Map<string, DeviceFix>()
  private pairFailures = new Map<number, { n: number; until: number }>()
  private readonly file: string | null

  constructor(dataDir: string | null, private readonly clock: () => number = Date.now) {
    this.file = dataDir ? join(dataDir, 'homing.json') : null
    if (this.file && dataDir) {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 })
      this.load()
    }
  }

  // ---------- persistence (no coordinates) ----------

  private load(): void {
    if (!this.file) return
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch {
      return
    }
    const data = JSON.parse(raw) as Persisted
    if (data.version !== 1) throw new Error(`Unknown data version ${String(data.version)} in ${this.file}`)
    for (const d of data.devices) this.devices.set(d.id, d)
    for (const i of data.invites) this.invites.set(i.token, i)
    this.links = data.links
    this.prune()
  }

  private save(): void {
    if (!this.file) return
    const data: Persisted = {
      version: 1,
      devices: [...this.devices.values()],
      invites: [...this.invites.values()],
      links: this.links,
    }
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** Drop everything that has expired. Called on every read path. */
  prune(): void {
    const now = this.clock()
    let dirty = false
    for (const [id, p] of this.pairings) {
      if (p.expiresAt <= now) {
        this.pairings.delete(id)
        if (this.codes.get(p.code) === id) this.codes.delete(p.code)
      }
    }
    for (const [t, i] of this.invites) {
      if (i.expiresAt <= now) {
        this.invites.delete(t)
        dirty = true
      }
    }
    const before = this.links.length
    this.links = this.links.filter(l => l.expiresAt > now && this.devicesOf(l.wearerUserId).length > 0)
    if (this.links.length !== before) dirty = true
    for (const [uid, s] of this.shares) if (s.liveUntil <= now) this.shares.delete(uid)
    for (const [id, f] of this.deviceFixes) if (now - f.fix.at > DEVICE_FIX_TTL_MS) this.deviceFixes.delete(id)
    if (dirty) this.save()
  }

  // ---------- pairing ----------

  startPairing(): Pairing {
    this.prune()
    if (this.pairings.size > 5000) throw new Error('too many pending pairings')
    let code = ''
    for (let i = 0; i < 20; i++) {
      code = String(randomInt(0, 1_000_000)).padStart(6, '0')
      if (!this.codes.has(code)) break
    }
    if (this.codes.has(code)) throw new Error('could not allocate a pairing code')
    const p: Pairing = { pairId: newId(), code, expiresAt: this.clock() + PAIR_CODE_TTL_MS }
    this.pairings.set(p.pairId, p)
    this.codes.set(code, p.pairId)
    return p
  }

  pairingStatus(pairId: string): Pairing | undefined {
    this.prune()
    return this.pairings.get(pairId)
  }

  /** Consume a pairing result once: the token leaves the server a single time. */
  takePairingResult(pairId: string): { token: string; name: string } | undefined {
    const p = this.pairings.get(pairId)
    if (!p?.result) return undefined
    this.pairings.delete(pairId)
    this.codes.delete(p.code)
    return p.result
  }

  /**
   * The bot calls this when a user sends a code. Returns the new device,
   * 'blocked' after too many wrong codes (brute-force guard), or null for a bad code.
   */
  completePairing(code: string, user: { id: number; name: string }): Device | 'blocked' | null {
    this.prune()
    const now = this.clock()
    const fails = this.pairFailures.get(user.id)
    if (fails && fails.until > now && fails.n >= MAX_PAIR_FAILURES) return 'blocked'
    const pairId = this.codes.get(code)
    const p = pairId ? this.pairings.get(pairId) : undefined
    if (!p || p.result) {
      const f = fails && fails.until > now ? fails : { n: 0, until: now + PAIR_FAILURE_WINDOW_MS }
      f.n += 1
      this.pairFailures.set(user.id, f)
      if (this.pairFailures.size > 50_000) this.pairFailures.clear()
      return f.n >= MAX_PAIR_FAILURES ? 'blocked' : null
    }
    // Cap devices per account so one account cannot multiply per-device limits.
    const existing = this.devicesOf(user.id).sort((a, b) => a.createdAt - b.createdAt)
    while (existing.length >= MAX_DEVICES_PER_USER) this.unpair(existing.shift()!.id)
    const token = newId(32)
    const device: Device = {
      id: newId(),
      tokenHash: hashToken(token),
      telegramUserId: user.id,
      name: user.name,
      createdAt: this.clock(),
    }
    this.devices.set(device.id, device)
    p.result = { token, name: user.name }
    this.codes.delete(code)
    this.save()
    return device
  }

  /**
   * Pair a wearer straight from a verified Telegram identity (the Mini App),
   * with no 6-digit code. Same per-account device cap as code pairing.
   */
  pairDirect(user: { id: number; name: string }): { device: Device; token: string } {
    this.prune()
    const existing = this.devicesOf(user.id).sort((a, b) => a.createdAt - b.createdAt)
    while (existing.length >= MAX_DEVICES_PER_USER) this.unpair(existing.shift()!.id)
    const token = newId(32)
    const device: Device = {
      id: newId(),
      tokenHash: hashToken(token),
      telegramUserId: user.id,
      name: user.name,
      createdAt: this.clock(),
    }
    this.devices.set(device.id, device)
    this.save()
    return { device, token }
  }

  deviceByToken(token: string): Device | undefined {
    if (!token || token.length > 200) return undefined
    const h = Buffer.from(hashToken(token), 'hex')
    for (const d of this.devices.values()) {
      const dh = Buffer.from(d.tokenHash, 'hex')
      if (dh.length === h.length && timingSafeEqual(dh, h)) return d
    }
    return undefined
  }

  devicesOf(telegramUserId: number): Device[] {
    return [...this.devices.values()].filter(d => d.telegramUserId === telegramUserId)
  }

  unpair(deviceId: string): void {
    const device = this.devices.get(deviceId)
    this.devices.delete(deviceId)
    this.deviceFixes.delete(deviceId)
    if (device && this.devicesOf(device.telegramUserId).length === 0) {
      // Last pair of glasses gone: drop their invites and links too.
      for (const [t, i] of this.invites) if (i.wearerUserId === device.telegramUserId) this.invites.delete(t)
      this.links = this.links.filter(l => l.wearerUserId !== device.telegramUserId)
    }
    this.save()
  }

  // ---------- invites and links ----------

  createInvite(wearerUserId: number): Invite {
    this.prune()
    const inv: Invite = { token: newId(12), wearerUserId, expiresAt: this.clock() + INVITE_TTL_MS }
    this.invites.set(inv.token, inv)
    this.save()
    return inv
  }

  /** A friend opened an invite link. Returns the wearer's newest device, or null if the link is dead. */
  acceptInvite(token: string, friend: { id: number; name: string }): Device | null {
    this.prune()
    const inv = this.invites.get(token)
    const devices = inv ? this.devicesOf(inv.wearerUserId) : []
    const device = devices[devices.length - 1]
    if (!inv || !device) return null
    if (inv.wearerUserId === friend.id) return device
    const expiresAt = this.clock() + LINK_TTL_MS
    const existing = this.links.find(l => l.wearerUserId === inv.wearerUserId && l.friendUserId === friend.id)
    if (existing) {
      existing.expiresAt = expiresAt
      existing.friendName = friend.name
    } else {
      this.links.push({ friendUserId: friend.id, friendName: friend.name, wearerUserId: inv.wearerUserId, expiresAt })
    }
    this.save()
    return device
  }

  isKnownUser(userId: number): boolean {
    return this.links.some(l => l.friendUserId === userId) || this.devicesOf(userId).length > 0
  }

  /** Friend stops: forget their links and any live position. Returns how many wearers lost them. */
  stopFriend(userId: number): number {
    const before = this.links.length
    this.links = this.links.filter(l => l.friendUserId !== userId)
    this.shares.delete(userId)
    this.save()
    return before - this.links.length
  }

  /** Delete everything held about a Telegram user. */
  forgetUser(userId: number): void {
    for (const d of this.devicesOf(userId)) this.unpair(d.id)
    this.links = this.links.filter(l => l.wearerUserId !== userId)
    for (const [t, i] of this.invites) if (i.wearerUserId === userId) this.invites.delete(t)
    this.stopFriend(userId)
  }

  // ---------- live locations (memory only) ----------

  upsertShare(input: {
    userId: number
    name: string
    chatId: number
    messageId: number
    fix: Fix
    liveUntil: number
    pinned: boolean
  }): Share {
    const old = this.shares.get(input.userId)
    const sameMessage = old && old.messageId === input.messageId && old.chatId === input.chatId
    const share: Share = {
      shareId: sameMessage ? old.shareId : newId(9),
      userId: input.userId,
      name: input.name,
      chatId: input.chatId,
      messageId: input.messageId,
      fix: input.fix,
      prev: sameMessage ? old.fix : undefined,
      liveUntil: input.liveUntil,
      pinned: input.pinned,
      proximity: sameMessage ? old.proximity : undefined,
    }
    this.shares.set(input.userId, share)
    return share
  }

  shareOf(userId: number): Share | undefined {
    const s = this.shares.get(userId)
    if (s && s.liveUntil <= this.clock()) {
      this.shares.delete(userId)
      return undefined
    }
    return s
  }

  endShare(userId: number, messageId?: number): boolean {
    const s = this.shares.get(userId)
    if (!s || (messageId !== undefined && s.messageId !== messageId)) return false
    this.shares.delete(userId)
    return true
  }

  markProximity(userId: number): void {
    const s = this.shares.get(userId)
    if (s) s.proximity = true
  }

  setDeviceFix(deviceId: string, fix: Fix): void {
    const old = this.deviceFixes.get(deviceId)
    this.deviceFixes.set(deviceId, { fix, prev: old?.fix })
  }

  /** What one wearer may see: their own position and the friends linked to them. */
  viewFor(device: Device): { me: Me | null; friends: Friend[]; waiting: string[]; shareOwners: Map<string, Share> } {
    this.prune()
    const now = this.clock()
    let me: Me | null = null
    const dev = this.deviceFixes.get(device.id)
    const own = this.shareOf(device.telegramUserId)
    if (dev && now - dev.fix.at < 30_000) me = { fix: dev.fix, prev: dev.prev, source: 'device' }
    else if (own) me = { fix: own.fix, prev: own.prev, source: 'telegram' }
    else if (dev) me = { fix: dev.fix, prev: dev.prev, source: 'device' }

    const friends: Friend[] = []
    const waiting: string[] = []
    const shareOwners = new Map<string, Share>()
    const seen = new Set<number>()
    for (const l of this.links) {
      if (l.wearerUserId !== device.telegramUserId || seen.has(l.friendUserId) || l.friendUserId === device.telegramUserId) continue
      seen.add(l.friendUserId)
      const s = this.shareOf(l.friendUserId)
      if (!s) {
        // Accepted the invite, but is not sharing a live location yet.
        waiting.push(l.friendName)
        continue
      }
      shareOwners.set(s.shareId, s)
      friends.push({ id: s.shareId, name: s.name, fix: s.fix, prev: s.prev, liveUntil: s.liveUntil, proximity: s.proximity })
    }
    return { me, friends, waiting, shareOwners }
  }

  /** For tests and the privacy check: how many positions are held right now. */
  positionsHeld(): number {
    return this.shares.size + this.deviceFixes.size
  }
}
