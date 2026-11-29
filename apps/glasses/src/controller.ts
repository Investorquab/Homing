// The Homing app: screens, input, pairing, live polling, demo, replies and
// voice. It talks to a `Glasses` (the real G2 or the browser preview), so
// the exact same logic runs everywhere and is tested in the simulator.

import {
  buildView,
  DEMO_LENGTH_S,
  demoWorld,
  lensText,
  liveFriends,
  MAX_VOICE_BYTES,
  QUICK_REPLIES,
  shortName,
  type Friend,
  type Me,
  type StateResponse,
  type View,
} from '@homing/core'
import { Api, ApiFailure } from './api.js'
import type { ArrowSpec, Glasses, Input, MenuItem, Page } from './lens.js'

const TOKEN_KEY = 'homing.token'
const POLL_MS = 1500
const TICK_MS = 1000
const LOCATION_POST_MS = 3000
const MAX_LISTEN_MS = 15_000

const MENU = { reply: 1, next: 2, demo: 3, leaveDemo: 4, unpair: 9 } as const

type Mode = 'start' | 'pairing' | 'live' | 'demo'

type Overlay =
  | { type: 'replies' }
  | { type: 'listening'; since: number }
  | { type: 'transcribing' }
  | { type: 'confirm'; text: string; friendId: string; friendName: string }
  | { type: 'toast'; text: string; until: number }

export interface Snapshot {
  mode: Mode
  page: Page
  name: string | null
  pair: { code: string; link: string; expiresAt: number } | null
  status: string | null
  server: string
  voice: boolean
  friends: number
}

export class HomingApp {
  private mode: Mode = 'start'
  private overlay: Overlay | null = null
  private state: StateResponse | null = null
  private status: string | null = null
  private selectedId: string | null = null
  private pair: { pairId: string; code: string; link: string; expiresAt: number } | null = null
  private demoStart = 0
  private pcm: Uint8Array[] = []
  private pcmBytes = 0
  private locationOn = false
  private lastLocationPost = 0
  private timers: ReturnType<typeof setInterval>[] = []
  private polling: Promise<void> | null = null
  private listeners: ((s: Snapshot) => void)[] = []
  private rendering: Promise<void> = Promise.resolve()
  private lastPage: Page | null = null

  constructor(
    private readonly glasses: Glasses,
    readonly api: Api,
    private readonly clock: () => number = Date.now,
  ) {}

  // ---------- lifecycle ----------

  async start(): Promise<void> {
    this.glasses.onInput(i => void this.onInput(i))
    const token = await this.glasses.getItem(TOKEN_KEY)
    if (token) {
      this.api.setToken(token)
      this.mode = 'live'
      void this.startLocation()
    }
    await this.render()
    this.timers.push(setInterval(() => void this.tick(), TICK_MS))
    this.timers.push(setInterval(() => void this.poll(), POLL_MS))
    void this.poll()
    console.log('[homing] ready')
  }

  stop(): void {
    this.timers.forEach(t => clearInterval(t))
    this.timers = []
  }

  subscribe(cb: (s: Snapshot) => void): void {
    this.listeners.push(cb)
    if (this.lastPage) cb(this.snapshot(this.lastPage))
  }

  private snapshot(page: Page): Snapshot {
    return {
      mode: this.mode,
      page,
      name: this.state?.name ?? null,
      pair: this.pair ? { code: this.pair.code, link: this.pair.link, expiresAt: this.pair.expiresAt } : null,
      status: this.status,
      server: this.api.base,
      voice: this.state?.voice ?? false,
      friends: this.state ? liveFriends(this.state.friends, this.state.serverTime).length : 0,
    }
  }

  private async tick() {
    if (this.overlay?.type === 'toast' && this.overlay.until <= this.clock()) this.overlay = null
    if (this.overlay?.type === 'listening' && this.clock() - this.overlay.since > MAX_LISTEN_MS) await this.finishListening()
    await this.render()
  }

  /** One request at a time: a second caller waits for the one in flight. */
  private poll(): Promise<void> {
    if (!this.polling) this.polling = this.pollOnce().finally(() => (this.polling = null))
    return this.polling
  }

  private async pollOnce() {
    try {
      if (this.mode === 'pairing' && this.pair) await this.pollPairing()
      else if (this.api.paired && (this.mode === 'live' || this.mode === 'demo')) {
        this.state = await this.api.state()
        this.status = null
      }
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) {
        await this.forgetToken('These glasses were unpaired.')
      } else {
        this.status = e instanceof Error ? e.message : 'Connection problem'
      }
    }
    await this.render()
  }

  private async pollPairing() {
    const pair = this.pair!
    if (pair.expiresAt <= this.clock()) {
      this.pair = null
      this.mode = 'start'
      this.toast('The code expired. Start again.')
      return
    }
    const s = await this.api.pairStatus(pair.pairId)
    if (s.status === 'paired') {
      await this.glasses.setItem(TOKEN_KEY, s.token)
      this.api.setToken(s.token)
      this.pair = null
      this.mode = 'live'
      this.toast(`Paired as ${shortName(s.name, 20)}`)
      void this.startLocation()
    } else if (s.status === 'expired') {
      this.pair = null
      this.mode = 'start'
      this.toast('The code expired. Start again.')
    }
  }

  private async forgetToken(message: string) {
    this.api.setToken(null)
    this.state = null
    await this.glasses.setItem(TOKEN_KEY, '')
    this.mode = 'start'
    this.overlay = null
    this.toast(message)
  }

  private async startLocation() {
    if (this.locationOn) return
    this.locationOn = await this.glasses.startLocation(fix => {
      if (!this.api.paired || this.clock() - this.lastLocationPost < LOCATION_POST_MS) return
      this.lastLocationPost = this.clock()
      this.api.myLocation(fix).catch(() => {})
    })
  }

  // ---------- what to show ----------

  private world(): { me: Me | null; friends: Friend[]; now: number } {
    const now = this.clock()
    if (this.mode === 'demo') {
      // The walk plays once and stops at the meeting point; "Replay" restarts it.
      const t = Math.min(DEMO_LENGTH_S, (now - this.demoStart) / 1000)
      const w = demoWorld(t, now)
      return { ...w, now }
    }
    if (this.state) {
      // Re-base server times onto our clock so ages stay right if clocks differ.
      const skew = now - this.state.serverTime
      const shift = <T extends { at: number }>(f: T): T => ({ ...f, at: f.at + skew })
      return {
        me: this.state.me ? { ...this.state.me, fix: shift(this.state.me.fix), prev: this.state.me.prev ? shift(this.state.me.prev) : undefined } : null,
        friends: this.state.friends.map(f => ({ ...f, fix: shift(f.fix), prev: f.prev ? shift(f.prev) : undefined, liveUntil: f.liveUntil + skew })),
        now,
      }
    }
    return { me: null, friends: [], now }
  }

  private currentView(): { view: View; friends: Friend[] } {
    const w = this.world()
    const live = liveFriends(w.friends, w.now)
    let index = this.selectedId ? live.findIndex(f => f.id === this.selectedId) : 0
    if (index < 0) index = 0
    if (live[index]) this.selectedId = live[index]!.id
    // Demo: start on Sam (index of 'demo-sam'), the friend who walks toward you.
    return { view: buildView(w.me, w.friends, index, w.now), friends: live }
  }

  private selectedFriend(): Friend | null {
    const { friends } = this.currentView()
    return friends.find(f => f.id === this.selectedId) ?? friends[0] ?? null
  }

  private menu(): MenuItem[] {
    if (this.mode === 'live')
      return [
        { id: MENU.reply, label: 'Reply' },
        { id: MENU.next, label: 'Next friend' },
        { id: MENU.demo, label: 'Try the demo walk' },
        { id: MENU.unpair, label: 'Unpair glasses' },
      ]
    if (this.mode === 'demo')
      return [
        { id: MENU.reply, label: 'Reply' },
        { id: MENU.next, label: 'Next friend' },
        { id: MENU.demo, label: 'Replay the demo walk' },
        { id: MENU.leaveDemo, label: 'Leave the demo' },
      ]
    return [{ id: MENU.demo, label: 'Try the demo walk' }]
  }

  private startItems(): string[] {
    return ['Try the demo walk', 'Pair with Telegram']
  }

  private page(): Page {
    const o = this.overlay
    if (o?.type === 'toast') return { kind: 'text', text: o.text }
    if (o?.type === 'replies') {
      const f = this.selectedFriend()
      return { kind: 'list', title: `Reply to ${f ? shortName(f.name) : 'friend'}   (double-tap: back)`, items: [...QUICK_REPLIES.map(r => r.label), 'Speak a reply'] }
    }
    if (o?.type === 'confirm') {
      return { kind: 'text', text: `Send to ${shortName(o.friendName)}?\n\n"${o.text}"\n\nTap: send   Double-tap: cancel` }
    }

    if (this.mode === 'start') {
      return { kind: 'list', title: 'HOMING  ·  find your friend in a crowd', items: this.startItems() }
    }
    if (this.mode === 'pairing') {
      if (!this.pair) return { kind: 'text', text: 'Getting a pairing code...' }
      const mins = Math.max(1, Math.ceil((this.pair.expiresAt - this.clock()) / 60_000))
      const bot = /t\.me\/([^?]+)/.exec(this.pair.link)?.[1] ?? 'the Homing bot'
      return {
        kind: 'text',
        text: `PAIR WITH TELEGRAM\n\nOpen @${bot} and send:\n/start ${this.pair.code}\n\nOr tap "Open Telegram" on your phone.\nCode valid ${mins} min.   Double-tap: back`,
      }
    }

    const { view } = this.currentView()
    if (o?.type === 'listening') {
      return { kind: 'card', main: 'LISTENING\n\nSay your reply,\nthen let go.', hint: 'Release: done   Double-tap: cancel', arrow: { type: 'mic' } }
    }
    if (o?.type === 'transcribing') {
      return { kind: 'card', main: 'Writing it down...', hint: ' ', arrow: { type: 'mic' } }
    }

    const text = lensText(view, { paired: this.api.paired, demo: this.mode === 'demo' })
    let hint = text.hint
    if (this.mode === 'demo') {
      const done = (this.clock() - this.demoStart) / 1000 >= DEMO_LENGTH_S
      hint = done ? 'DEMO done · Menu: replay · Double-tap: leave' : `DEMO · ${hint}`
    }
    if (this.status && this.mode === 'live') hint = `! ${this.status}`
    return { kind: 'card', main: text.main, hint, arrow: arrowFor(view) }
  }

  private async render(): Promise<void> {
    const page = this.page()
    const menu = this.menu()
    this.rendering = this.rendering.then(async () => {
      try {
        await this.glasses.show(page, menu)
      } catch (e) {
        console.error('[homing] render failed', e)
      }
    })
    await this.rendering
    this.lastPage = page
    const snap = this.snapshot(page)
    for (const l of this.listeners) l(snap)
  }

  private toast(text: string, ms = 1800) {
    this.overlay = { type: 'toast', text, until: this.clock() + ms }
  }

  // ---------- input ----------

  async onInput(i: Input): Promise<void> {
    if (i.type === 'exit') {
      this.stop()
      return
    }
    if (i.type === 'menu') return this.onMenu(i.id)
    const o = this.overlay

    if (o?.type === 'toast') {
      if (i.type === 'release') return // the hold that raised this toast just ended
      this.overlay = null
      return this.render()
    }
    if (o?.type === 'replies') {
      if (i.type === 'double') this.overlay = null
      if (i.type === 'select') await this.onReplyChoice(i.index)
      return this.render()
    }
    if (o?.type === 'confirm') {
      if (i.type === 'double') this.overlay = null
      if (i.type === 'tap') await this.send({ friendId: o.friendId, text: o.text }, o.friendName, o.text)
      return this.render()
    }
    if (o?.type === 'listening') {
      if (i.type === 'release') await this.finishListening()
      if (i.type === 'double') {
        await this.glasses.stopMic()
        this.overlay = null
      }
      return this.render()
    }
    if (o?.type === 'transcribing') return

    if (this.mode === 'start') {
      if (i.type === 'select') {
        if (i.index === 0) this.enterDemo()
        else await this.beginPairing()
      }
      if (i.type === 'double') await this.glasses.exit()
      return this.render()
    }
    if (this.mode === 'pairing') {
      if (i.type === 'double') {
        this.pair = null
        this.mode = 'start'
      }
      return this.render()
    }

    // Tracking (live or demo).
    switch (i.type) {
      case 'tap':
        if (this.selectedFriend()) this.overlay = { type: 'replies' }
        else this.toast(this.mode === 'live' ? 'Nobody is sharing yet. In the bot, send /meet.' : 'Nobody to reply to yet.')
        break
      case 'up':
        this.cycle(-1)
        break
      case 'down':
        this.cycle(1)
        break
      case 'hold':
        await this.startListening()
        break
      case 'double':
        if (this.mode === 'demo') this.leaveDemo()
        else await this.glasses.exit()
        break
      default:
        break
    }
    return this.render()
  }

  private async onMenu(id: number) {
    this.overlay = null
    if (id === MENU.reply && this.selectedFriend()) this.overlay = { type: 'replies' }
    if (id === MENU.next) this.cycle(1)
    if (id === MENU.demo) this.enterDemo()
    if (id === MENU.leaveDemo) this.leaveDemo()
    if (id === MENU.unpair) {
      try {
        await this.api.unpair()
      } catch {
        /* forget locally anyway */
      }
      await this.forgetToken('Unpaired. Homing forgot these glasses.')
    }
    await this.render()
  }

  private cycle(delta: number) {
    const { friends } = this.currentView()
    if (friends.length < 2) return
    const i = Math.max(0, friends.findIndex(f => f.id === this.selectedId))
    this.selectedId = friends[(i + delta + friends.length) % friends.length]!.id
  }

  private enterDemo() {
    this.mode = 'demo'
    this.demoStart = this.clock()
    this.selectedId = 'demo-sam'
    this.overlay = null
  }

  private leaveDemo() {
    this.mode = this.api.paired ? 'live' : 'start'
    this.selectedId = null
    this.overlay = null
  }

  private async beginPairing() {
    this.mode = 'pairing'
    this.pair = null
    await this.render()
    try {
      const p = await this.api.startPairing()
      this.pair = p
    } catch (e) {
      this.mode = 'start'
      this.toast(e instanceof Error ? `Can't pair: ${e.message}` : "Can't pair right now", 3000)
    }
  }

  private async onReplyChoice(index: number) {
    const f = this.selectedFriend()
    const preset = QUICK_REPLIES[index]
    if (preset && f) {
      this.overlay = null
      await this.send({ friendId: f.id, replyId: preset.id }, f.name, preset.label)
      return
    }
    if (index === QUICK_REPLIES.length) {
      this.overlay = null
      if (this.voiceAvailable()) this.toast('Hold the touchpad and speak,\nthen let go.', 2200)
      else this.toast(this.voiceUnavailableText(), 3500)
      return
    }
    this.overlay = null
  }

  private async send(body: { friendId: string; replyId: string } | { friendId: string; text: string }, name: string, label: string) {
    if (this.mode === 'demo') {
      this.toast(`Sent to ${shortName(name)} (demo)\n\n"${label}"`)
      return
    }
    try {
      await this.api.reply(body)
      this.toast(`Sent to ${shortName(name)}\n\n"${label}"`)
    } catch (e) {
      this.toast(e instanceof Error ? `Not sent: ${e.message}` : 'Not sent', 2500)
    }
  }

  // ---------- voice ----------

  private voiceAvailable(): boolean {
    return this.mode === 'live' && this.api.paired && this.state?.voice === true
  }

  private voiceUnavailableText(): string {
    if (this.mode === 'demo') return 'Voice replies need paired glasses\nand a server with speech-to-text.\nIn the demo, pick a quick reply.'
    return 'Voice replies are off on this server.\nPick a quick reply instead.'
  }

  private async startListening() {
    if (!this.selectedFriend()) {
      this.toast('Nobody to reply to yet.')
      return
    }
    if (!this.voiceAvailable()) {
      this.toast(this.voiceUnavailableText(), 3500)
      return
    }
    this.pcm = []
    this.pcmBytes = 0
    const ok = await this.glasses.startMic(chunk => {
      if (this.pcmBytes + chunk.byteLength > MAX_VOICE_BYTES) return
      this.pcm.push(chunk)
      this.pcmBytes += chunk.byteLength
    })
    if (!ok) {
      this.toast('The microphone is not available.')
      return
    }
    this.overlay = { type: 'listening', since: this.clock() }
  }

  private async finishListening() {
    await this.glasses.stopMic()
    const f = this.selectedFriend()
    if (!f) {
      this.overlay = null
      return
    }
    const audio = new Uint8Array(this.pcmBytes)
    let off = 0
    for (const c of this.pcm) {
      audio.set(c, off)
      off += c.byteLength
    }
    this.pcm = []
    this.overlay = { type: 'transcribing' }
    await this.render()
    try {
      const { text } = await this.api.voice(audio)
      this.overlay = text ? { type: 'confirm', text, friendId: f.id, friendName: f.name } : null
      if (!text) this.toast("Didn't catch that. Try again.")
    } catch (e) {
      this.overlay = null
      this.toast(e instanceof Error ? e.message : 'Could not transcribe', 2500)
    }
  }
}

export function arrowFor(view: View): ArrowSpec {
  if (view.kind === 'waiting') return { type: 'radar' }
  if (view.kind === 'need-me') return { type: 'question' }
  if (view.kind === 'close') return { type: 'close', deg: view.arrowDeg }
  return { type: 'arrow', deg: view.arrowDeg, mode: view.arrowMode }
}
