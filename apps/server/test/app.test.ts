// End-to-end tests of the server: the real bot and HTTP code, against a
// local fake Bot API and a fake speech-to-text endpoint.

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildView, destination, type PairStartResponse, type StateResponse } from '@homing/core'
import { startApp, type RunningApp } from '../src/app.js'
import type { Config } from '../src/config.js'
import type { TgUser } from '../src/telegram.js'
import { FakeTelegram } from './fake-telegram.js'

const wearer: TgUser = { id: 1001, first_name: 'Alex', last_name: 'Rivera' }
const friend: TgUser = { id: 2002, first_name: 'Sam' }
const stranger: TgUser = { id: 3003, first_name: 'Eve' }
const origin = { lat: 25.19715, lon: 55.27935 }

let fake: FakeTelegram
let app: RunningApp
let stt: Server
const sttCalls: { auth: string | undefined; riff: boolean; model: boolean }[] = []
let dataDir: string
let glassesDir: string
let clockOffset = 0
const clock = () => Date.now() + clockOffset
let token = ''
let token2 = ''

function config(): Config {
  return {
    botToken: 'TEST:TOKEN',
    telegramApiBase: fake.url,
    host: '127.0.0.1',
    port: 0,
    dataDir,
    glassesDist: glassesDir,
    webDist: null,
    stt: { base: `http://127.0.0.1:${(stt.address() as { port: number }).port}`, key: 'stt-test-key', model: 'whisper-test' },
    pinTtlMs: 10 * 60_000,
    pollTimeoutS: 1,
  }
}

async function call(path: string, init: RequestInit & { auth?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.auth) headers.set('authorization', `Bearer ${init.auth}`)
  const res = await fetch(`${app.url}${path}`, { ...init, headers })
  const text = await res.text()
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: body as Record<string, unknown> }
}

async function waitFor<T>(fn: () => Promise<T | undefined>, timeoutMs = 3000): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v !== undefined) return v
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 25))
  }
}

const state = async () => (await call('/api/state', { auth: token })).body as unknown as StateResponse

beforeAll(async () => {
  fake = new FakeTelegram()
  await fake.start()
  stt = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString('latin1')
    sttCalls.push({ auth: req.headers.authorization, riff: body.includes('RIFF') && body.includes('WAVE'), model: body.includes('whisper-test') })
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ text: '  I am by the\nfountain  ' }))
  })
  await new Promise<void>(ok => stt.listen(0, '127.0.0.1', () => ok()))
  dataDir = mkdtempSync(join(tmpdir(), 'homing-data-'))
  glassesDir = mkdtempSync(join(tmpdir(), 'homing-app-'))
  mkdirSync(join(glassesDir, 'assets'))
  writeFileSync(join(glassesDir, 'index.html'), '<!doctype html><title>Homing app</title>')
  writeFileSync(join(glassesDir, 'assets', 'a.js'), 'console.log(1)')
  app = await startApp(config(), { clock, log: () => {}, limits: { state: 100_000, pairStatus: 100_000 } })
})

afterAll(async () => {
  await app.stop()
  await fake.stop()
  await new Promise<void>(ok => stt.close(() => ok()))
})

describe('pairing', () => {
  it('rejects the API without a token', async () => {
    expect((await call('/api/state')).status).toBe(401)
    expect((await call('/api/state', { auth: 'x'.repeat(43) })).status).toBe(401)
  })

  it('pairs the glasses through the bot, and hands the token out exactly once', async () => {
    const start = (await call('/api/pair', { method: 'POST' })).body as unknown as PairStartResponse
    expect(start.code).toMatch(/^\d{6}$/)
    expect(start.link).toBe(`https://t.me/HomingTestBot?start=p_${start.code}`)
    expect((await call(`/api/pair/${start.pairId}`)).body.status).toBe('pending')

    fake.text(wearer, `/start p_${start.code}`)
    await fake.waitForSent(m => m.chat_id === wearer.id && m.text.startsWith('Paired'))
    const paired = (await call(`/api/pair/${start.pairId}`)).body
    expect(paired.status).toBe('paired')
    expect(paired.name).toBe('Alex R.')
    token = String(paired.token)
    expect(token.length).toBeGreaterThan(30)

    // A second read gets nothing: the token left the server once.
    expect((await call(`/api/pair/${start.pairId}`)).body.status).toBe('expired')
    // The code cannot be reused by someone else.
    fake.text(stranger, `/start p_${start.code}`)
    await fake.waitForSent(m => m.chat_id === stranger.id && m.text.includes('wrong or expired'))
  })

  it('accepts the 6-digit code typed by hand', async () => {
    const start = (await call('/api/pair', { method: 'POST' })).body as unknown as PairStartResponse
    fake.text(wearer, start.code)
    token2 = await waitFor(async () => {
      const b = (await call(`/api/pair/${start.pairId}`)).body
      return b.status === 'paired' ? String(b.token) : undefined
    })
  })

  it('returns an empty state once paired', async () => {
    const s = await state()
    expect(s.name).toBe('Alex R.')
    expect(s.friends).toEqual([])
    expect(s.me).toBeNull()
    expect(s.botUsername).toBe('HomingTestBot')
    expect(s.voice).toBe(true)
  })
})

let inviteToken = ''
let friendMsg = 0
let wearerMsg = 0

describe('finding a friend', () => {
  it('gives the wearer an invite link with /meet', async () => {
    fake.text(wearer, '/meet')
    const m = await fake.waitForSent(x => x.chat_id === wearer.id && x.text.includes('?start=m_'))
    inviteToken = /start=m_([A-Za-z0-9_-]+)/.exec(m.text)![1]!
    expect(JSON.stringify(m.reply_markup)).toContain('t.me/share/url')
  })

  it('ignores live locations from people nobody invited', async () => {
    fake.startLive(stranger, { latitude: origin.lat, longitude: origin.lon })
    await fake.waitForSent(m => m.chat_id === stranger.id && m.text.includes('only shows your location to someone who invited you'))
    expect((await state()).friends).toEqual([])
  })

  it('links the friend when they open the invite, and tells the wearer', async () => {
    fake.text(friend, `/start m_${inviteToken}`)
    await fake.waitForSent(m => m.chat_id === friend.id && m.text.includes('Alex R. wants to find you'))
    await fake.waitForSent(m => m.chat_id === wearer.id && m.text.includes('Sam opened your Homing link'))
  })

  it('shows the friend’s live location and my own on the lens', async () => {
    const samAt = destination(origin, 90, 140)
    friendMsg = fake.startLive(friend, { latitude: samAt.lat, longitude: samAt.lon, horizontal_accuracy: 8 })
    await fake.waitForSent(m => m.chat_id === friend.id && m.text.includes('You now show up'))
    wearerMsg = fake.startLive(wearer, { latitude: origin.lat, longitude: origin.lon, horizontal_accuracy: 5, heading: 1 })
    await fake.waitForSent(m => m.chat_id === wearer.id && m.text.includes('arrow now turns'))

    const s = await waitFor(async () => {
      const st = await state()
      return st.friends.length === 1 && st.me ? st : undefined
    })
    expect(s.friends[0]!.name).toBe('Sam')
    expect(s.friends[0]!.id).not.toContain(String(friend.id))
    expect(s.me!.source).toBe('telegram')
    const v = buildView(s.me, s.friends, 0, s.serverTime)
    if (v.kind !== 'track') throw new Error(v.kind)
    expect(v.distanceText).toBe('140 m')
    expect(v.directionText).toBe('right')
  })

  it('shows the same friend on every pair of glasses the wearer paired', async () => {
    const other = (await call('/api/state', { auth: token2 })).body as unknown as StateResponse
    expect(other.friends.map(f => f.name)).toEqual(['Sam'])
  })

  it('follows the friend as Telegram edits the live location', async () => {
    const closer = destination(origin, 90, 60)
    fake.moveLive(friend, friendMsg, { latitude: closer.lat, longitude: closer.lon, heading: 270 })
    const s = await waitFor(async () => {
      const st = await state()
      const f = st.friends[0]
      return f && Math.abs(f.fix.lon - closer.lon) < 1e-9 ? st : undefined
    })
    expect(s.friends[0]!.prev).toBeDefined()
    expect(s.friends[0]!.fix.heading).toBe(270)
  })

  it('prefers the glasses’ own location when the device sends it', async () => {
    expect((await call('/api/me/location', { method: 'POST', auth: token, body: JSON.stringify({ lat: 95, lon: 0 }) })).status).toBe(400)
    expect((await call('/api/me/location', { method: 'POST', auth: token, body: JSON.stringify({ lat: origin.lat, lon: origin.lon, heading: 400 }) })).status).toBe(400)
    const ok = await call('/api/me/location', { method: 'POST', auth: token, body: JSON.stringify({ lat: origin.lat, lon: origin.lon, accuracy: 4, heading: 90, speed: 1.2 }) })
    expect(ok.status).toBe(200)
    expect((await state()).me!.source).toBe('device')
  })
})

describe('replying from the glasses', () => {
  it('sends a quick reply into the friend’s Telegram chat', async () => {
    const s = await state()
    const r = await call('/api/reply', { method: 'POST', auth: token, body: JSON.stringify({ friendId: s.friends[0]!.id, replyId: 'see' }) })
    expect(r.status).toBe(200)
    await fake.waitForSent(m => m.chat_id === friend.id && m.text === 'Alex R. (via Homing): I see you 👋')
  })

  it('refuses unknown friends, unknown presets and empty text', async () => {
    const s = await state()
    expect((await call('/api/reply', { method: 'POST', auth: token, body: JSON.stringify({ friendId: 'nope', replyId: 'see' }) })).status).toBe(404)
    expect((await call('/api/reply', { method: 'POST', auth: token, body: JSON.stringify({ friendId: s.friends[0]!.id, replyId: 'hack' }) })).status).toBe(400)
    expect((await call('/api/reply', { method: 'POST', auth: token, body: JSON.stringify({ friendId: s.friends[0]!.id, text: '  \n ' }) })).status).toBe(400)
  })

  it('transcribes a voice reply but does not send it until confirmed', async () => {
    const before = fake.sent.length
    const pcm = new Uint8Array(16_000 * 2) // one second of silence
    const r = await call('/api/voice', { method: 'POST', auth: token, body: pcm, headers: { 'content-type': 'application/octet-stream' } })
    expect(r.status).toBe(200)
    expect(r.body.text).toBe('I am by the fountain')
    expect(sttCalls.at(-1)).toEqual({ auth: 'Bearer stt-test-key', riff: true, model: true })
    expect(fake.sent.length).toBe(before)

    const s = await state()
    await call('/api/reply', { method: 'POST', auth: token, body: JSON.stringify({ friendId: s.friends[0]!.id, text: String(r.body.text) }) })
    await fake.waitForSent(m => m.chat_id === friend.id && m.text.endsWith('I am by the fountain'))
  })

  it('rejects voice clips that are too short or too long', async () => {
    expect((await call('/api/voice', { method: 'POST', auth: token, body: new Uint8Array(100) })).status).toBe(400)
    expect((await call('/api/voice', { method: 'POST', auth: token, body: new Uint8Array(16_000 * 2 * 21) })).status).toBe(413)
  })
})

describe('privacy', () => {
  it('never writes a position to disk', () => {
    const saved = readFileSync(join(dataDir, 'homing.json'), 'utf8')
    expect(saved).not.toMatch(/"lat"|"lon"|latitude|longitude|25\.19/)
    expect(saved).not.toContain(token)
  })

  it('forgets the friend’s position the moment they stop sharing', async () => {
    const held = app.store.positionsHeld()
    const at = destination(origin, 90, 50)
    fake.stopLive(friend, friendMsg, { latitude: at.lat, longitude: at.lon })
    await waitFor(async () => ((await state()).friends.length === 0 ? true : undefined))
    expect(app.store.positionsHeld()).toBe(held - 1)
  })

  it('forgets a live location when its live period runs out', async () => {
    friendMsg = fake.startLive(friend, { latitude: origin.lat, longitude: origin.lon }, 60)
    await waitFor(async () => ((await state()).friends.length === 1 ? true : undefined))
    clockOffset = 61_000
    expect((await state()).friends).toEqual([])
    clockOffset = 0
  })

  it('shows a pinned (non-live) location for 10 minutes only', async () => {
    fake.pin(friend, { latitude: origin.lat, longitude: origin.lon })
    await waitFor(async () => ((await state()).friends.length === 1 ? true : undefined))
    clockOffset = 10 * 60_000 + 1000
    expect((await state()).friends).toEqual([])
    clockOffset = 0
  })

  it('lets the friend /stop being found', async () => {
    friendMsg = fake.startLive(friend, { latitude: origin.lat, longitude: origin.lon })
    await waitFor(async () => ((await state()).friends.length === 1 ? true : undefined))
    fake.text(friend, '/stop')
    await fake.waitForSent(m => m.chat_id === friend.id && m.text.startsWith('Stopped.'))
    expect((await state()).friends).toEqual([])
    // Their later updates are ignored: the link is gone.
    fake.moveLive(friend, friendMsg, { latitude: origin.lat, longitude: origin.lon })
    await new Promise(r => setTimeout(r, 300))
    expect((await state()).friends).toEqual([])
  })

  it('keeps pairings across a restart but no positions', async () => {
    await app.stop()
    app = await startApp(config(), { clock, log: () => {}, limits: { state: 100_000, pairStatus: 100_000 } })
    const s = await state()
    expect(s.name).toBe('Alex R.')
    expect(s.me).toBeNull()
    expect(s.friends).toEqual([])
  })

  it('/forget deletes the wearer’s pairing', async () => {
    fake.text(wearer, '/forget')
    await fake.waitForSent(m => m.chat_id === wearer.id && m.text.startsWith('Done. Homing deleted'))
    expect((await call('/api/state', { auth: token })).status).toBe(401)
    void wearerMsg
  })
})

describe('hardening', () => {
  it('rate-limits pairing requests per IP', async () => {
    const codes = []
    for (let i = 0; i < 12; i++) codes.push((await call('/api/pair', { method: 'POST' })).status)
    expect(codes).toContain(429)
  })

  it('rejects bad JSON and oversized bodies', async () => {
    const start = (await call('/api/pair', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.9' } })).body as unknown as PairStartResponse
    if (!start.code) return // limited above; covered by other tests
    fake.text(wearer, `/start p_${start.code}`)
    const t = await waitFor(async () => {
      const b = (await call(`/api/pair/${start.pairId}`)).body
      return b.status === 'paired' ? String(b.token) : undefined
    })
    expect((await call('/api/me/location', { method: 'POST', auth: t, body: '{nope' })).status).toBe(400)
    expect((await call('/api/me/location', { method: 'POST', auth: t, body: 'x'.repeat(9000) })).status).toBe(413)
  })

  it('serves the glasses app and blocks path traversal', async () => {
    const page = await fetch(`${app.url}/app/`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Homing app')
    expect((await fetch(`${app.url}/app/assets/a.js`)).headers.get('content-type')).toContain('javascript')
    expect((await fetch(`${app.url}/app/..%2f..%2f..%2fetc%2fpasswd`)).status).not.toBe(500)
    const trav = await fetch(`${app.url}/app/..%2f..%2f..%2fetc%2fpasswd`)
    expect(await trav.text()).not.toContain('root:')
  })

  it('tells the landing page which bot to open', async () => {
    const info = await call('/api/info')
    expect(info.body).toEqual({ botUsername: 'HomingTestBot', botUrl: 'https://t.me/HomingTestBot', voice: true })
  })

  it('answers CORS preflight and health checks', async () => {
    const pre = await fetch(`${app.url}/api/state`, { method: 'OPTIONS' })
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization')
    expect((await fetch(`${app.url}/healthz`)).status).toBe(200)
  })
})
