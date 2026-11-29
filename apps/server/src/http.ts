// The HTTP API the glasses app calls, plus static hosting for the built
// glasses app (/app/) and the landing page (/).
// Every API route except pairing needs the device's bearer token.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import {
  cleanVoiceText,
  isValidLatLon,
  MAX_VOICE_BYTES,
  quickReply,
  type InviteResponse,
  type MeLocationRequest,
  type PairStartResponse,
  type PairStatusResponse,
  type ReplyResponse,
  type StateResponse,
  type VoiceResponse,
} from '@homing/core'
import type { Bot } from './bot.js'
import { MINIAPP_HTML } from './miniapp.js'
import type { Device, Store } from './store.js'
import type { Telegram } from './telegram.js'
import { verifyInitData } from './webapp-auth.js'

/** How long a Telegram Mini App sign-in (initData) is accepted after it was issued. */
const WEBAPP_MAX_AGE_MS = 24 * 60 * 60_000

export interface HttpDeps {
  store: Store
  tg: Telegram
  bot: Bot
  /** the bot token, used only to verify Mini App initData signatures */
  botToken: string
  botUsername: () => string
  transcribe: ((pcm: Uint8Array) => Promise<string>) | null
  glassesDist: string | null
  webDist: string | null
  clock?: () => number
  log?: (msg: string) => void
  /** requests per minute; tests raise these */
  limits?: Partial<Limits>
}

export interface Limits {
  pair: number
  pairStatus: number
  state: number
  reply: number
  voice: number
}

export const DEFAULT_LIMITS: Limits = { pair: 10, pairStatus: 120, state: 240, reply: 20, voice: 10 }

/** Fixed-window rate limiter keyed by IP or device. */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>()
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly clock: () => number = Date.now,
  ) {}
  allow(key: string): boolean {
    const now = this.clock()
    const h = this.hits.get(key)
    if (!h || h.reset <= now) {
      if (this.hits.size > 10_000) this.hits.clear()
      this.hits.set(key, { n: 1, reset: now + this.windowMs })
      return true
    }
    h.n += 1
    return h.n <= this.limit
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const MAX_JSON_BYTES = 8 * 1024

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
}

function cors(res: ServerResponse) {
  // The app runs in a WebView with an unpredictable origin. Auth is a bearer
  // token (no cookies), so a wildcard origin cannot be abused for CSRF.
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  res.setHeader('access-control-allow-headers', 'authorization, content-type')
  res.setHeader('access-control-max-age', '600')
}

function security(res: ServerResponse) {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('x-frame-options', 'DENY')
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > max) throw new HttpError(413, 'body too large')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > max) throw new HttpError(413, 'body too large')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const buf = await readBody(req, MAX_JSON_BYTES)
  if (buf.length === 0) return {}
  try {
    const v = JSON.parse(buf.toString('utf8')) as unknown
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error()
    return v as Record<string, unknown>
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * The caller's IP for rate limits. X-Forwarded-For is trusted only from the
 * local reverse proxy (the app listens on 127.0.0.1 behind Caddy), and then
 * only its last entry, which the proxy itself appended; earlier entries are
 * whatever the client wrote.
 */
export function clientIp(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? 'unknown'
  if (!LOOPBACK.has(remote)) return remote
  const fwd = req.headers['x-forwarded-for']
  const last = (Array.isArray(fwd) ? fwd.join(',') : fwd)?.split(',').pop()?.trim()
  return last || remote
}

function optionalNumber(v: unknown, min: number, max: number): number | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new HttpError(400, 'invalid number')
  return v
}

async function serveStatic(root: string, urlPath: string, res: ServerResponse, spaFallback: boolean): Promise<boolean> {
  const base = resolve(root)
  let rel: string
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return false
  }
  if (rel.includes('\0')) return false
  let file = resolve(base, `.${sep}${normalize(rel)}`)
  if (file !== base && !file.startsWith(base + sep)) return false
  try {
    const s = await stat(file)
    if (s.isDirectory()) file = join(file, 'index.html')
  } catch {
    if (!spaFallback) return false
    file = join(base, 'index.html')
  }
  try {
    const data = await readFile(file)
    res.statusCode = 200
    res.setHeader('content-type', MIME[extname(file).toLowerCase()] ?? 'application/octet-stream')
    res.setHeader('cache-control', file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600')
    res.end(data)
    return true
  } catch {
    return false
  }
}

export function createHttpServer(deps: HttpDeps) {
  const clock = deps.clock ?? Date.now
  const log = deps.log ?? (() => {})
  const { store, tg } = deps
  const limits = { ...DEFAULT_LIMITS, ...deps.limits }
  const pairLimiter = new RateLimiter(limits.pair, 60_000, clock)
  const statusLimiter = new RateLimiter(limits.pairStatus, 60_000, clock)
  const replyLimiter = new RateLimiter(limits.reply, 60_000, clock)
  const voiceLimiter = new RateLimiter(limits.voice, 60_000, clock)
  const stateLimiter = new RateLimiter(limits.state, 60_000, clock)

  function auth(req: IncomingMessage): Device {
    const h = req.headers.authorization ?? ''
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(h)
    const device = m ? store.deviceByToken(m[1]!) : undefined
    if (!device) throw new HttpError(401, 'not paired')
    return device
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET'

    if (path === '/api/pair' && method === 'POST') {
      if (!pairLimiter.allow(clientIp(req))) throw new HttpError(429, 'slow down')
      const p = store.startPairing()
      const body: PairStartResponse = {
        pairId: p.pairId,
        code: p.code,
        link: `https://t.me/${deps.botUsername()}?start=p_${p.code}`,
        expiresAt: p.expiresAt,
      }
      return sendJson(res, 200, body)
    }

    if (path === '/api/info' && method === 'GET') {
      return sendJson(res, 200, { botUsername: deps.botUsername(), botUrl: `https://t.me/${deps.botUsername()}`, voice: deps.transcribe !== null })
    }

    if (path === '/api/tg/auth' && method === 'POST') {
      if (!pairLimiter.allow(clientIp(req))) throw new HttpError(429, 'slow down')
      const b = await readJson(req)
      const initData = typeof b.initData === 'string' ? b.initData : ''
      const user = verifyInitData(initData, deps.botToken, clock(), WEBAPP_MAX_AGE_MS)
      if (!user) throw new HttpError(401, 'could not verify your Telegram sign-in')
      const { token, device } = store.pairDirect(user)
      log('mini app sign-in')
      return sendJson(res, 200, { token, name: device.name, botUsername: deps.botUsername() })
    }

    const pairMatch = /^\/api\/pair\/([A-Za-z0-9_-]{10,64})$/.exec(path)
    if (pairMatch && method === 'GET') {
      if (!statusLimiter.allow(clientIp(req))) throw new HttpError(429, 'slow down')
      const pairId = pairMatch[1]!
      const result = store.takePairingResult(pairId)
      let body: PairStatusResponse
      if (result) body = { status: 'paired', token: result.token, name: result.name }
      else {
        const p = store.pairingStatus(pairId)
        body = p ? { status: 'pending', expiresAt: p.expiresAt } : { status: 'expired' }
      }
      return sendJson(res, 200, body)
    }

    const device = auth(req)

    if (path === '/api/state' && method === 'GET') {
      if (!stateLimiter.allow(device.id)) throw new HttpError(429, 'slow down')
      const v = store.viewFor(device)
      const body: StateResponse = {
        serverTime: clock(),
        name: device.name,
        me: v.me,
        friends: v.friends,
        waiting: v.waiting,
        botUsername: deps.botUsername(),
        voice: deps.transcribe !== null,
      }
      return sendJson(res, 200, body)
    }

    if (path === '/api/me/location' && method === 'POST') {
      const b = (await readJson(req)) as Partial<MeLocationRequest>
      const pos = { lat: b.lat, lon: b.lon }
      if (!isValidLatLon(pos)) throw new HttpError(400, 'invalid position')
      const accuracy = optionalNumber(b.accuracy, 0, 10_000)
      const heading = optionalNumber(b.heading, 0, 360)
      const speed = optionalNumber(b.speed, 0, 100)
      store.setDeviceFix(device.id, {
        ...pos,
        at: clock(),
        ...(accuracy !== undefined ? { accuracy } : {}),
        ...(heading !== undefined ? { heading } : {}),
        ...(speed !== undefined ? { speed } : {}),
      })
      return sendJson(res, 200, { ok: true })
    }

    if (path === '/api/invite' && method === 'POST') {
      const inv = store.createInvite(device.telegramUserId)
      const body: InviteResponse = { url: deps.bot.inviteUrl(inv.token), expiresAt: inv.expiresAt }
      return sendJson(res, 200, body)
    }

    if (path === '/api/reply' && method === 'POST') {
      if (!replyLimiter.allow(`tg:${device.telegramUserId}`)) throw new HttpError(429, 'slow down')
      const b = await readJson(req)
      const friendId = typeof b.friendId === 'string' ? b.friendId : ''
      const share = store.viewFor(device).shareOwners.get(friendId)
      if (!share) throw new HttpError(404, 'that friend is no longer sharing')
      let text: string | null = null
      if (typeof b.replyId === 'string') text = quickReply(b.replyId)?.text ?? null
      else if (typeof b.text === 'string') text = cleanVoiceText(b.text)
      if (!text) throw new HttpError(400, 'nothing to send')
      const message = `${device.name} (via Homing): ${text}`
      try {
        await tg.sendMessage(share.userId, message)
      } catch {
        // The friend may have shared in a group instead of a private chat.
        await tg.sendMessage(share.chatId, message)
      }
      log('delivered a reply')
      const body: ReplyResponse = { ok: true, delivered: text }
      return sendJson(res, 200, body)
    }

    if (path === '/api/voice' && method === 'POST') {
      if (!deps.transcribe) throw new HttpError(501, 'voice replies are not configured on this server')
      // Keyed on the Telegram account, so extra devices do not buy extra spend.
      if (!voiceLimiter.allow(`tg:${device.telegramUserId}`)) throw new HttpError(429, 'slow down')
      const pcm = await readBody(req, MAX_VOICE_BYTES)
      if (pcm.length < 3200) throw new HttpError(400, 'too short: hold to speak a little longer')
      let raw: string
      try {
        raw = await deps.transcribe(new Uint8Array(pcm))
      } catch (e) {
        log(`transcription failed: ${(e as Error).message}`)
        throw new HttpError(502, 'could not transcribe, try again')
      }
      const body: VoiceResponse = { text: cleanVoiceText(raw) ?? '' }
      return sendJson(res, 200, body)
    }

    if (path === '/api/unpair' && method === 'POST') {
      store.unpair(device.id)
      return sendJson(res, 200, { ok: true })
    }

    throw new HttpError(404, 'not found')
  }

  const server = createServer(async (req, res) => {
    security(res)
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname
    try {
      if (path === '/healthz') return sendJson(res, 200, { ok: true })
      if (path.startsWith('/api/')) {
        cors(res)
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          return res.end()
        }
        return await api(req, res, path)
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed')
      if (path === '/tg' || path === '/tg/') {
        // The Telegram Mini App: self-contained, so it needs no build step and
        // deploys inside the server bundle. It loads inside Telegram's webview,
        // so the global X-Frame-Options: DENY must not apply here.
        res.removeHeader('x-frame-options')
        res.statusCode = 200
        res.setHeader('content-type', 'text/html; charset=utf-8')
        res.setHeader('cache-control', 'no-cache')
        return res.end(MINIAPP_HTML)
      }
      if (path === '/app') {
        res.statusCode = 301
        res.setHeader('location', '/app/')
        return res.end()
      }
      if (path.startsWith('/app/') && deps.glassesDist) {
        if (await serveStatic(deps.glassesDist, path.slice('/app'.length), res, true)) return
      } else if (deps.webDist) {
        if (await serveStatic(deps.webDist, path, res, false)) return
      }
      throw new HttpError(404, 'not found')
    } catch (e) {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message })
      log(`request failed: ${(e as Error).message}`)
      return sendJson(res, 500, { error: 'internal error' })
    }
  })
  // Slow clients cannot hold sockets open indefinitely.
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  server.keepAliveTimeout = 5_000
  return server
}
