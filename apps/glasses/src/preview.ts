// The same app in any browser: a 576×288 lens drawn in the page, driven by
// on-screen buttons or the keyboard. This is the judge path that needs no
// glasses, no simulator and no Telegram account. On the phone inside the
// Even app it doubles as a live mirror of what the lens shows.

import { ARROW_H, ARROW_W, drawArrow, type Palette } from './arrow.js'

/** In the browser we draw the lens colours directly. */
const PREVIEW_PALETTE: Palette = { on: '#4dff88', dim: '#1f9a55', bg: 'transparent' }
import type { Fix, Glasses, Input, MenuItem, Page } from './lens.js'

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Draws pages into a DOM lens. Used for the browser preview and the phone mirror. */
export class LensView {
  readonly root: HTMLDivElement
  private selected = 0
  private page: Page | null = null
  private canvas: HTMLCanvasElement

  constructor() {
    this.root = el('div', 'lens')
    this.root.setAttribute('role', 'img')
    this.root.setAttribute('aria-label', 'What the glasses show')
    this.canvas = el('canvas', 'lens-arrow')
    this.canvas.width = ARROW_W
    this.canvas.height = ARROW_H
  }

  get selectedIndex(): number {
    return this.selected
  }

  select(index: number): void {
    this.selected = index
    if (this.page) this.render(this.page)
  }

  move(delta: number): void {
    if (this.page?.kind !== 'list') return
    const n = this.page.items.length
    this.selected = Math.max(0, Math.min(n - 1, this.selected + delta))
    this.render(this.page)
  }

  render(page: Page): void {
    if (page.kind === 'list' && (this.page?.kind !== 'list' || this.page.items.join('|') !== page.items.join('|'))) this.selected = 0
    this.page = page
    this.root.replaceChildren()
    this.root.dataset.kind = page.kind
    if (page.kind === 'card') {
      const ctx = this.canvas.getContext('2d')
      if (ctx) drawArrow(ctx, page.arrow, PREVIEW_PALETTE)
      this.root.append(this.canvas, el('pre', 'lens-main', page.main), el('pre', 'lens-hint', page.hint))
    } else if (page.kind === 'list') {
      const ul = el('ul', 'lens-list')
      // The G2 list scrolls on its own; here we show a window around the selection.
      const VISIBLE = 5
      const first = Math.max(0, Math.min(this.selected - 2, page.items.length - VISIBLE))
      page.items.slice(first, first + VISIBLE).forEach((item, k) => {
        const i = first + k
        const li = el('li', i === this.selected ? 'sel' : '', item)
        li.dataset.index = String(i)
        ul.append(li)
      })
      if (first + VISIBLE < page.items.length) ul.append(el('li', 'more', '▼'))
      this.root.append(el('pre', 'lens-title', page.title), ul)
    } else {
      this.root.append(el('pre', 'lens-body', page.text))
    }
  }
}

function downsampleTo16k(input: Float32Array, rate: number): Uint8Array {
  const ratio = rate / 16_000
  const n = Math.floor(input.length / ratio)
  const out = new DataView(new ArrayBuffer(n * 2))
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] ?? 0))
    out.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Uint8Array(out.buffer)
}

export class PreviewGlasses implements Glasses {
  readonly kind = 'preview' as const
  readonly view = new LensView()
  private listeners: ((i: Input) => void)[] = []
  private menu: MenuItem[] = []
  private menuEl: HTMLDivElement
  private audio: { ctx: AudioContext; stream: MediaStream; node: ScriptProcessorNode } | null = null

  constructor(private readonly host: HTMLElement) {
    this.menuEl = el('div', 'lens-menu')
    this.menuEl.hidden = true
    const frame = el('div', 'lens-frame')
    frame.append(this.view.root, this.menuEl)
    host.append(frame, this.controls(), el('p', 'keys', 'Keys: Enter = tap · ↑ ↓ = swipe · hold Space = speak · Esc = double-tap · M = menu. You can also click the lens.'))
    this.view.root.addEventListener('click', e => {
      const li = (e.target as HTMLElement).closest('li[data-index]') as HTMLElement | null
      if (li) {
        const index = Number(li.dataset.index)
        this.view.select(index)
        this.emit({ type: 'select', index })
        return
      }
      this.press('tap')
    })
    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.repeat) return
      const map: Record<string, () => void> = {
        Enter: () => this.press('tap'),
        ArrowUp: () => this.press('up'),
        ArrowDown: () => this.press('down'),
        Escape: () => this.press('double'),
        m: () => this.toggleMenu(),
      }
      if (e.key === ' ') {
        e.preventDefault()
        this.emit({ type: 'hold' })
        return
      }
      const f = map[e.key]
      if (f) {
        e.preventDefault()
        f()
      }
    })
    window.addEventListener('keyup', e => {
      if (e.key === ' ') this.emit({ type: 'release' })
    })
  }

  private controls(): HTMLElement {
    const bar = el('div', 'controls')
    const btn = (label: string, title: string, on: () => void) => {
      const b = el('button', 'ctl', label)
      b.type = 'button'
      b.title = title
      b.addEventListener('click', on)
      bar.append(b)
      return b
    }
    btn('Tap', 'Tap the temple (Enter)', () => this.press('tap'))
    btn('Swipe ▲', 'Swipe up (↑)', () => this.press('up'))
    btn('Swipe ▼', 'Swipe down (↓)', () => this.press('down'))
    const hold = el('button', 'ctl ctl-hold', 'Hold to speak')
    hold.type = 'button'
    hold.title = 'Long press (hold Space)'
    hold.addEventListener('pointerdown', e => {
      hold.setPointerCapture(e.pointerId)
      hold.classList.add('on')
      this.emit({ type: 'hold' })
    })
    const up = () => {
      if (!hold.classList.contains('on')) return
      hold.classList.remove('on')
      this.emit({ type: 'release' })
    }
    hold.addEventListener('pointerup', up)
    hold.addEventListener('pointercancel', up)
    bar.append(hold)
    btn('Double-tap', 'Double-tap: back or exit (Esc)', () => this.press('double'))
    btn('Menu', 'The glasses menu (M)', () => this.toggleMenu())
    return bar
  }

  private toggleMenu() {
    if (!this.menuEl.hidden) {
      this.menuEl.hidden = true
      return
    }
    this.menuEl.replaceChildren()
    for (const item of this.menu) {
      const b = el('button', 'menu-item', item.label)
      b.type = 'button'
      b.addEventListener('click', () => {
        this.menuEl.hidden = true
        this.emit({ type: 'menu', id: item.id })
      })
      this.menuEl.append(b)
    }
    const close = el('button', 'menu-item dim', 'Close menu')
    close.type = 'button'
    close.addEventListener('click', () => (this.menuEl.hidden = true))
    this.menuEl.append(close)
    this.menuEl.hidden = false
    ;(this.menuEl.firstElementChild as HTMLButtonElement | null)?.focus()
  }

  private press(kind: 'tap' | 'up' | 'down' | 'double') {
    if (!this.menuEl.hidden) this.menuEl.hidden = true
    const page = this.currentKind()
    if (page === 'list') {
      if (kind === 'up') return this.view.move(-1)
      if (kind === 'down') return this.view.move(1)
      if (kind === 'tap') return this.emit({ type: 'select', index: this.view.selectedIndex })
    }
    this.emit({ type: kind })
  }

  private currentKind(): string | undefined {
    return this.view.root.dataset.kind
  }

  private emit(i: Input) {
    for (const l of this.listeners) l(i)
  }

  onInput(cb: (input: Input) => void): void {
    this.listeners.push(cb)
  }

  async show(page: Page, menu: MenuItem[]): Promise<void> {
    this.menu = menu
    this.view.render(page)
  }

  async startMic(onPcm: (chunk: Uint8Array) => void): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } })
      const ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(stream)
      const node = ctx.createScriptProcessor(4096, 1, 1)
      node.onaudioprocess = e => onPcm(downsampleTo16k(e.inputBuffer.getChannelData(0), ctx.sampleRate))
      src.connect(node)
      node.connect(ctx.destination)
      this.audio = { ctx, stream, node }
      return true
    } catch (e) {
      console.warn('[homing] browser mic unavailable', e)
      return false
    }
  }

  async stopMic(): Promise<void> {
    if (!this.audio) return
    this.audio.node.disconnect()
    this.audio.stream.getTracks().forEach(t => t.stop())
    await this.audio.ctx.close()
    this.audio = null
  }

  async startLocation(onFix: (fix: Fix) => void): Promise<boolean> {
    if (!('geolocation' in navigator)) return false
    navigator.geolocation.watchPosition(
      p =>
        onFix({
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: p.coords.accuracy,
          ...(p.coords.heading !== null && !Number.isNaN(p.coords.heading) ? { heading: p.coords.heading } : {}),
          ...(p.coords.speed !== null ? { speed: p.coords.speed } : {}),
        }),
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000 },
    )
    return true
  }

  async getItem(key: string): Promise<string | null> {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* private mode: the session still works */
    }
  }

  async exit(): Promise<void> {
    this.emit({ type: 'exit' })
  }
}
