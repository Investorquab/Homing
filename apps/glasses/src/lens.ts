// What a "page" on the lens is, independent of where it is drawn: the real
// G2 (through the Even Hub bridge) or the in-browser preview lens.

export type ArrowSpec =
  | { type: 'arrow'; deg: number; mode: 'relative' | 'north' }
  | { type: 'close'; deg: number }
  | { type: 'radar' }
  | { type: 'question' }
  | { type: 'mic' }

export type Page =
  | { kind: 'card'; main: string; hint: string; arrow: ArrowSpec }
  | { kind: 'list'; title: string; items: string[] }
  | { kind: 'text'; text: string }

export type Input =
  | { type: 'tap' }
  | { type: 'double' }
  | { type: 'up' }
  | { type: 'down' }
  | { type: 'hold' }
  | { type: 'release' }
  | { type: 'select'; index: number }
  | { type: 'menu'; id: number }
  | { type: 'exit' }

export interface MenuItem {
  id: number
  label: string
}

export interface Fix {
  lat: number
  lon: number
  accuracy?: number
  heading?: number
  speed?: number
}

/** Everything the app needs from the glasses. */
export interface Glasses {
  readonly kind: 'even' | 'preview'
  show(page: Page, menu: MenuItem[]): Promise<void>
  onInput(cb: (input: Input) => void): void
  /** Start mic capture; chunks are PCM s16le 16 kHz mono. Returns false if unavailable. */
  startMic(onPcm: (chunk: Uint8Array) => void): Promise<boolean>
  stopMic(): Promise<void>
  /** Start location updates from the phone. Returns false if unavailable. */
  startLocation(onFix: (fix: Fix) => void): Promise<boolean>
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  exit(): Promise<void>
}

/** Angle bucket so the arrow image is only resent when it visibly changes. */
export function arrowKey(a: ArrowSpec): string {
  switch (a.type) {
    case 'arrow':
      return `arrow:${a.mode}:${Math.round(a.deg / 10) * 10}`
    case 'close':
      return `close:${Math.round(a.deg / 30) * 30}`
    default:
      return a.type
  }
}
