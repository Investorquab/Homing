// Exploits from the attack audit (audit.md), kept as regression tests.
// Each test asserts the attack fails.

import { mkdtempSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PairStartResponse, StateResponse } from '@homing/core'
import { startApp, type RunningApp } from '../src/app.js'
import { clientIp } from '../src/http.js'
import type { TgUser } from '../src/telegram.js'
import { FakeTelegram } from './fake-telegram.js'

const attacker: TgUser = { id: 6666, first_name: 'Mallory' }
const victim: TgUser = { id: 7777, first_name: 'Vic' }
const friend: TgUser = { id: 8888, first_name: 'Sam' }
const origin = { latitude: 25.19715, longitude: 55.27935 }

let fake: FakeTelegram
let app: RunningApp
let stt: Server

async function call(path: string, init: RequestInit & { auth?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.auth) headers.set('authorization', `Bearer ${init.auth}`)
  const res = await fetch(`${app.url}${path}`, { ...init, headers })
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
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

async function pair(user: TgUser): Promise<string> {
  const start = (await call('/api/pair', { method: 'POST' })).body as unknown as PairStartResponse
  fake.text(user, `/start p_${start.code}`)
  return waitFor(async () => {
    const b = (await call(`/api/pair/${start.pairId}`)).body
    return b.status === 'paired' ? String(b.token) : undefined
  })
}

beforeAll(async () => {
  fake = new FakeTelegram()
  await fake.start()
  stt = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ text: 'hello' }))
  })
  await new Promise<void>(ok => stt.listen(0, '127.0.0.1', () => ok()))
  app = await startApp(
    {
      botToken: 'TEST:TOKEN',
      telegramApiBase: fake.url,
      host: '127.0.0.1',
      port: 0,
      dataDir: mkdtempSync(join(tmpdir(), 'homing-sec-')),
      glassesDist: null,
      webDist: null,
      stt: { base: `http://127.0.0.1:${(stt.address() as { port: number }).port}`, key: 'k', model: 'm' },
      pinTtlMs: 600_000,
      pollTimeoutS: 1,
    },
    { log: () => {}, limits: { pair: 1000, pairStatus: 100_000, state: 100_000, voice: 3 } },
  )
})

afterAll(async () => {
  await app.stop()
  await fake.stop()
  await new Promise<void>(ok => stt.close(() => ok()))
})

describe('F-1 pairing codes cannot be brute-forced through the bot', () => {
  it('stops accepting codes from a Telegram account after 5 wrong tries, even the right one', async () => {
    const victimPair = (await call('/api/pair', { method: 'POST' })).body as unknown as PairStartResponse
    for (let i = 0; i < 5; i++) {
      const wrong = String((Number(victimPair.code) + 1 + i) % 1_000_000).padStart(6, '0')
      fake.text(attacker, wrong)
    }
    await fake.waitForSent(m => m.chat_id === attacker.id && m.text.includes('Too many wrong codes'))
    fake.text(attacker, victimPair.code)
    await new Promise(r => setTimeout(r, 400))
    expect((await call(`/api/pair/${victimPair.pairId}`)).body.status).toBe('pending')
  })
})

describe('F-2 rate limits cannot be dodged with a forged X-Forwarded-For', () => {
  const req = (remote: string, xff?: string) => ({ socket: { remoteAddress: remote }, headers: xff ? { 'x-forwarded-for': xff } : {} }) as unknown as IncomingMessage

  it('ignores X-Forwarded-For from anyone but the local proxy', () => {
    expect(clientIp(req('203.0.113.5', '1.2.3.4'))).toBe('203.0.113.5')
  })

  it('takes the address the local proxy appended, not one the client wrote', () => {
    expect(clientIp(req('127.0.0.1', '6.6.6.6, 198.51.100.7'))).toBe('198.51.100.7')
    expect(clientIp(req('::1', '198.51.100.8'))).toBe('198.51.100.8')
    expect(clientIp(req('::ffff:127.0.0.1'))).toBe('::ffff:127.0.0.1')
  })
})

describe('F-3 one Telegram account cannot multiply devices to multiply speech-to-text spend', () => {
  it('keeps at most 5 paired devices per account; the oldest is unpaired', async () => {
    const tokens: string[] = []
    for (let i = 0; i < 6; i++) tokens.push(await pair(victim))
    expect((await call('/api/state', { auth: tokens[0] })).status).toBe(401)
    expect((await call('/api/state', { auth: tokens[5] })).status).toBe(200)
  })

  it('limits voice transcriptions per account, not per device', async () => {
    const a = await pair(friend)
    const b = await pair(friend)
    const pcm = new Uint8Array(32_000)
    const codes = []
    for (const t of [a, a, b, b]) codes.push((await call('/api/voice', { method: 'POST', auth: t, body: pcm })).status)
    expect(codes).toEqual([200, 200, 200, 429])
  })
})

describe('F-4 a forwarded location is not taken as the sender’s own position', () => {
  it('ignores forwarded location messages', async () => {
    const token = await pair(attacker === victim ? victim : { id: 9999, first_name: 'Wes' })
    fake.text({ id: 9999, first_name: 'Wes' }, '/meet')
    const m = await fake.waitForSent(x => x.chat_id === 9999 && x.text.includes('?start=m_'))
    const invite = /start=m_([A-Za-z0-9_-]+)/.exec(m.text)![1]
    const fwd: TgUser = { id: 1234, first_name: 'Fwd' }
    fake.text(fwd, `/start m_${invite}`)
    await fake.waitForSent(x => x.chat_id === 1234 && x.text.includes('wants to find you'))
    fake.forwardedLocation(fwd, origin)
    await new Promise(r => setTimeout(r, 400))
    const s = (await call('/api/state', { auth: token })).body as unknown as StateResponse
    expect(s.friends).toEqual([])
  })
})

describe('F-5 slow clients cannot hold connections open forever', () => {
  it('sets request and header timeouts on the HTTP server', () => {
    expect(app.server.requestTimeout).toBeGreaterThan(0)
    expect(app.server.requestTimeout).toBeLessThanOrEqual(30_000)
    expect(app.server.headersTimeout).toBeLessThanOrEqual(15_000)
  })
})

describe('held: one wearer cannot see or message another wearer’s friend', () => {
  it('keeps friends, positions and replies separate between wearers', async () => {
    const alice: TgUser = { id: 4001, first_name: 'Alice' }
    const bob: TgUser = { id: 4002, first_name: 'Bob' }
    const carol: TgUser = { id: 4003, first_name: 'Carol' }
    const aliceToken = await pair(alice)
    const bobToken = await pair(bob)
    fake.text(alice, '/meet')
    const m = await fake.waitForSent(x => x.chat_id === alice.id && x.text.includes('?start=m_'))
    fake.text(carol, `/start m_${/start=m_([A-Za-z0-9_-]+)/.exec(m.text)![1]}`)
    await fake.waitForSent(x => x.chat_id === carol.id && x.text.includes('Alice wants to find you'))
    fake.startLive(carol, origin)
    const aliceView = await waitFor(async () => {
      const s = (await call('/api/state', { auth: aliceToken })).body as unknown as StateResponse
      return s.friends.length === 1 ? s : undefined
    })
    const carolShare = aliceView.friends[0]!.id
    const bobView = (await call('/api/state', { auth: bobToken })).body as unknown as StateResponse
    expect(bobView.friends).toEqual([])
    const r = await call('/api/reply', { method: 'POST', auth: bobToken, body: JSON.stringify({ friendId: carolShare, replyId: 'see' }) })
    expect(r.status).toBe(404)
    expect(fake.sent.some(x => x.chat_id === carol.id && x.text.startsWith('Bob'))).toBe(false)
  })

  it('does not let Bob use Alice’s invite to become her wearer', async () => {
    const bob: TgUser = { id: 4002, first_name: 'Bob' }
    fake.text({ id: 4001, first_name: 'Alice' }, '/meet')
    const m = await fake.waitForSent(x => x.chat_id === 4001 && x.text.includes('?start=m_') && !fake.sent.slice(0, -1).includes(x))
    fake.text(bob, `/start m_${/start=m_([A-Za-z0-9_-]+)/.exec(m.text)![1]}`)
    // Bob becomes one of Alice's friends (that is what an invite is), never the other way round.
    await fake.waitForSent(x => x.chat_id === bob.id && x.text.includes('Alice wants to find you'))
    const bobToken = await pair(bob)
    const s = (await call('/api/state', { auth: bobToken })).body as unknown as StateResponse
    expect(s.friends.map(f => f.name)).not.toContain('Alice')
  })
})
