// The app logic with a fake pair of glasses and a stubbed server: every
// screen transition a wearer can trigger, without hardware.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { destination, type StateResponse } from '@homing/core'
import { Api } from '../src/api.js'
import { arrowFor, HomingApp } from '../src/controller.js'
import { arrowKey, type Glasses, type Input, type MenuItem, type Page } from '../src/lens.js'

class FakeGlasses implements Glasses {
  readonly kind = 'preview' as const
  pages: Page[] = []
  menus: MenuItem[][] = []
  store = new Map<string, string>()
  exited = 0
  mic = false
  private cb: ((i: Input) => void) | null = null
  async show(page: Page, menu: MenuItem[]) {
    this.pages.push(page)
    this.menus.push(menu)
  }
  onInput(cb: (i: Input) => void) {
    this.cb = cb
  }
  async send(i: Input) {
    this.cb?.(i)
    await new Promise(r => setTimeout(r, 0))
  }
  async startMic(on: (c: Uint8Array) => void) {
    this.mic = true
    on(new Uint8Array(32_000))
    return true
  }
  async stopMic() {
    this.mic = false
  }
  async startLocation() {
    return false
  }
  async getItem(k: string) {
    return this.store.get(k) ?? null
  }
  async setItem(k: string, v: string) {
    this.store.set(k, v)
  }
  async exit() {
    this.exited++
  }
  get last(): Page {
    return this.pages[this.pages.length - 1]!
  }
}

const NOW = 1_800_000_000_000
const origin = { lat: 25.19715, lon: 55.27935 }

function stateWithSam(): StateResponse {
  const sam = destination(origin, 90, 140)
  return {
    serverTime: NOW,
    name: 'Alex',
    botUsername: 'HomingBot',
    voice: true,
    me: { fix: { ...origin, heading: 0, speed: 1.3, at: NOW }, source: 'telegram' },
    friends: [{ id: 'share-1', name: 'Sam', fix: { ...sam, accuracy: 8, at: NOW - 2000 }, liveUntil: NOW + 600_000 }],
    waiting: [],
  }
}

type Route = (init: RequestInit | undefined) => unknown
function stubFetch(routes: Record<string, Route>) {
  const calls: { path: string; init?: RequestInit }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    calls.push({ path, init })
    const r = routes[`${init?.method ?? 'GET'} ${path}`] ?? routes[path]
    if (!r) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    const body = r(init)
    if (body instanceof Response) return body
    return new Response(JSON.stringify(body), { status: 200 })
  })
  return calls
}

let g: FakeGlasses
let app: HomingApp
let now = NOW
const clock = () => now

beforeEach(() => {
  now = NOW
  g = new FakeGlasses()
})
afterEach(() => {
  app?.stop()
  vi.unstubAllGlobals()
})

describe('first run', () => {
  it('opens on a two-item start list', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    expect(g.last).toEqual({ kind: 'list', title: 'HOMING  ·  find your friend in a crowd', items: ['Try the demo walk', 'Pair with Telegram'] })
  })

  it('runs the demo with no server at all, and replies locally', async () => {
    const calls = stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    const card = g.last
    expect(card.kind).toBe('card')
    if (card.kind !== 'card') return
    expect(card.main).toContain('SAM')
    expect(card.hint.startsWith('DEMO')).toBe(true)
    expect(card.arrow.type).toBe('arrow')

    await g.send({ type: 'tap' })
    expect(g.last.kind).toBe('list')
    await g.send({ type: 'select', index: 0 })
    expect(g.last).toEqual({ kind: 'text', text: 'Sent to Sam (demo)\n\n"I see you"' })
    expect(calls.filter(c => c.path === '/api/reply')).toHaveLength(0)
  })

  it('reaches CLOSE by the end of the demo walk', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    now = NOW + 105_000
    await g.send({ type: 'up' })
    await g.send({ type: 'down' })
    const card = g.last
    if (card.kind !== 'card') throw new Error(card.kind)
    expect(card.main).toContain('IS CLOSE')
  })

  it('stops at the meeting point instead of looping, and offers a replay', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    now = NOW + 300_000
    await g.send({ type: 'menu', id: 999 }) // any input re-renders
    const card = g.last
    if (card.kind !== 'card') throw new Error(card.kind)
    expect(card.main).toContain('IS CLOSE')
    expect(card.hint).toBe('DEMO done · Menu: replay · Double-tap: leave')
    expect(g.menus.at(-1)!.map(m => m.label)).toContain('Replay the demo walk')
  })

  it('explains voice in the demo, and the message survives letting go', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    await g.send({ type: 'hold' })
    await g.send({ type: 'release' })
    const page = g.last
    expect(page.kind === 'text' && page.text).toContain('Voice replies need paired glasses')
    expect(g.mic).toBe(false)
  })

  it('swipes between friends in the demo (group mode)', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    await g.send({ type: 'down' })
    const card = g.last
    if (card.kind !== 'card') throw new Error(card.kind)
    expect(card.main).toContain('LINA')
  })

  it('double-tap leaves the demo, and exits from the start list', async () => {
    stubFetch({})
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 0 })
    await g.send({ type: 'double' })
    expect(g.last.kind).toBe('list')
    await g.send({ type: 'double' })
    expect(g.exited).toBe(1)
  })
})

describe('pairing and live mode', () => {
  it('shows the code, stores the token once paired, then tracks the friend', async () => {
    let paired = false
    stubFetch({
      'POST /api/pair': () => ({ pairId: 'pair-abcdefghij', code: '482193', link: 'https://t.me/HomingBot?start=p_482193', expiresAt: NOW + 600_000 }),
      '/api/pair/pair-abcdefghij': () => (paired ? { status: 'paired', token: 'tok_abcdefghijklmnopqrstuvwxyz', name: 'Alex' } : { status: 'pending', expiresAt: NOW + 600_000 }),
      '/api/state': () => stateWithSam(),
    })
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await g.send({ type: 'select', index: 1 })
    const pairing = g.pages.find(p => p.kind === 'text' && p.text.includes('/start 482193'))
    expect(pairing).toBeDefined()
    if (pairing?.kind === 'text') expect(pairing.text).toContain('@HomingBot')

    paired = true
    await (app as unknown as { poll: () => Promise<void> }).poll()
    expect(g.store.get('homing.token')).toBe('tok_abcdefghijklmnopqrstuvwxyz')
    await (app as unknown as { poll: () => Promise<void> }).poll()
    await g.send({ type: 'tap' }) // dismiss the "Paired" toast
    const card = g.pages.filter(p => p.kind === 'card').at(-1)
    if (card?.kind !== 'card') throw new Error('no card')
    expect(card.main).toContain('140 m')
    expect(card.main).toContain('right')
    expect(g.menus.at(-1)!.map(m => m.label)).toContain('Unpair glasses')
  })

  it('sends a quick reply to the server and confirms on the lens', async () => {
    const calls = stubFetch({ '/api/state': () => stateWithSam(), 'POST /api/reply': () => ({ ok: true, delivered: 'Wait there' }) })
    g.store.set('homing.token', 'tok_abcdefghijklmnopqrstuvwxyz')
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await (app as unknown as { poll: () => Promise<void> }).poll()
    await g.send({ type: 'tap' })
    await g.send({ type: 'select', index: 1 })
    const reply = calls.find(c => c.path === '/api/reply')!
    expect(JSON.parse(String(reply.init!.body))).toEqual({ friendId: 'share-1', replyId: 'wait' })
    expect(new Headers(reply.init!.headers).get('authorization')).toBe('Bearer tok_abcdefghijklmnopqrstuvwxyz')
    expect(g.last).toEqual({ kind: 'text', text: 'Sent to Sam\n\n"Wait there"' })
  })

  it('records a voice reply, shows it for confirmation, and only sends on tap', async () => {
    const calls = stubFetch({
      '/api/state': () => stateWithSam(),
      'POST /api/voice': () => ({ text: 'I am by the fountain' }),
      'POST /api/reply': () => ({ ok: true, delivered: 'I am by the fountain' }),
    })
    g.store.set('homing.token', 'tok_abcdefghijklmnopqrstuvwxyz')
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await (app as unknown as { poll: () => Promise<void> }).poll()
    await g.send({ type: 'hold' })
    expect(g.mic).toBe(true)
    await g.send({ type: 'release' })
    await new Promise(r => setTimeout(r, 10))
    expect(g.last).toEqual({ kind: 'text', text: 'Send to Sam?\n\n"I am by the fountain"\n\nTap: send   Double-tap: cancel' })
    expect(calls.filter(c => c.path === '/api/reply')).toHaveLength(0)
    await g.send({ type: 'tap' })
    const reply = calls.find(c => c.path === '/api/reply')!
    expect(JSON.parse(String(reply.init!.body))).toEqual({ friendId: 'share-1', text: 'I am by the fountain' })
  })

  it('cancels a voice reply with a double-tap', async () => {
    const calls = stubFetch({ '/api/state': () => stateWithSam(), 'POST /api/voice': () => ({ text: 'oops' }) })
    g.store.set('homing.token', 'tok_abcdefghijklmnopqrstuvwxyz')
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await (app as unknown as { poll: () => Promise<void> }).poll()
    await g.send({ type: 'hold' })
    await g.send({ type: 'release' })
    await new Promise(r => setTimeout(r, 10))
    await g.send({ type: 'double' })
    expect(calls.filter(c => c.path === '/api/reply')).toHaveLength(0)
    expect(g.last.kind).toBe('card')
  })

  it('forgets the token and returns to the start list when the server says unpaired', async () => {
    stubFetch({ '/api/state': () => new Response(JSON.stringify({ error: 'not paired' }), { status: 401 }) })
    g.store.set('homing.token', 'tok_abcdefghijklmnopqrstuvwxyz')
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await (app as unknown as { poll: () => Promise<void> }).poll()
    expect(g.store.get('homing.token')).toBe('')
    expect(g.last).toEqual({ kind: 'text', text: 'These glasses were unpaired.' })
  })

  it('keeps showing the last position and says so when the server is unreachable', async () => {
    let up = true
    stubFetch({ '/api/state': () => (up ? stateWithSam() : new Response('{}', { status: 502 })) })
    g.store.set('homing.token', 'tok_abcdefghijklmnopqrstuvwxyz')
    app = new HomingApp(g, new Api('http://srv'), clock)
    await app.start()
    await (app as unknown as { poll: () => Promise<void> }).poll()
    up = false
    await (app as unknown as { poll: () => Promise<void> }).poll()
    const card = g.last
    if (card.kind !== 'card') throw new Error(card.kind)
    expect(card.main).toContain('SAM')
    expect(card.hint.startsWith('!')).toBe(true)
  })
})

describe('arrow images', () => {
  it('only changes the image key when the arrow visibly moves', () => {
    expect(arrowKey({ type: 'arrow', deg: 41, mode: 'relative' })).toBe(arrowKey({ type: 'arrow', deg: 44, mode: 'relative' }))
    expect(arrowKey({ type: 'arrow', deg: 41, mode: 'relative' })).not.toBe(arrowKey({ type: 'arrow', deg: 60, mode: 'relative' }))
    expect(arrowKey({ type: 'arrow', deg: 40, mode: 'north' })).not.toBe(arrowKey({ type: 'arrow', deg: 40, mode: 'relative' }))
    expect(arrowKey({ type: 'radar' })).toBe('radar')
  })

  it('maps each view to its glyph', () => {
    expect(arrowFor({ kind: 'waiting', total: 0 })).toEqual({ type: 'radar' })
    expect(arrowFor({ kind: 'need-me', name: 'Sam', index: 0, total: 1, ageText: 'now' })).toEqual({ type: 'question' })
  })
})
