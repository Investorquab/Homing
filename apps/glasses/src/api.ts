// Calls to the Homing server. The token lives in the glasses' local storage
// and only ever goes to this server.

import type {
  ApiError,
  InviteResponse,
  MeLocationRequest,
  PairStartResponse,
  PairStatusResponse,
  ReplyRequest,
  ReplyResponse,
  StateResponse,
  VoiceResponse,
} from '@homing/core'

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export class Api {
  constructor(
    readonly base: string,
    private token: string | null = null,
  ) {}

  setToken(token: string | null) {
    this.token = token
  }

  get paired(): boolean {
    return this.token !== null
  }

  private async req<T>(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
    const headers = new Headers(init.headers)
    if (this.token) headers.set('authorization', `Bearer ${this.token}`)
    if (init.body && !(init.body instanceof Uint8Array)) headers.set('content-type', 'application/json')
    let res: Response
    try {
      res = await fetch(`${this.base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new ApiFailure(0, 'No connection to the Homing server')
    }
    const body = (await res.json().catch(() => ({}))) as T & Partial<ApiError>
    if (!res.ok) throw new ApiFailure(res.status, body.error ?? `HTTP ${res.status}`)
    return body
  }

  startPairing() {
    return this.req<PairStartResponse>('/api/pair', { method: 'POST' })
  }
  pairStatus(pairId: string) {
    return this.req<PairStatusResponse>(`/api/pair/${encodeURIComponent(pairId)}`)
  }
  state() {
    return this.req<StateResponse>('/api/state')
  }
  invite() {
    return this.req<InviteResponse>('/api/invite', { method: 'POST' })
  }
  reply(body: ReplyRequest) {
    return this.req<ReplyResponse>('/api/reply', { method: 'POST', body: JSON.stringify(body) })
  }
  voice(pcm: Uint8Array) {
    return this.req<VoiceResponse>('/api/voice', { method: 'POST', body: pcm as BodyInit, headers: { 'content-type': 'application/octet-stream' } }, 25_000)
  }
  myLocation(body: MeLocationRequest) {
    return this.req<{ ok: true }>('/api/me/location', { method: 'POST', body: JSON.stringify(body) })
  }
  unpair() {
    return this.req<{ ok: true }>('/api/unpair', { method: 'POST' })
  }
}

/** Where the server is: build-time setting, else same origin when hosted at /app/, else local dev. */
export function defaultServer(): string {
  const configured = (import.meta.env.VITE_HOMING_SERVER as string | undefined)?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && location.pathname.startsWith('/app')) return location.origin
  return 'http://127.0.0.1:8787'
}
