// The HTTP contract between the glasses app and the Homing server.
// Both sides import these types, so a change breaks the build, not the demo.

import type { Friend, Me } from './view.js'

export interface PairStartResponse {
  /** opaque id the glasses poll with; never shown */
  pairId: string
  /** six digits the wearer sends to the bot */
  code: string
  /** one-tap link that opens the bot with the code filled in */
  link: string
  expiresAt: number
}

export type PairStatusResponse =
  | { status: 'pending'; expiresAt: number }
  | { status: 'expired' }
  | { status: 'paired'; token: string; name: string }

export interface StateResponse {
  serverTime: number
  name: string
  me: Me | null
  /** friends with an active live location for this wearer; ids are opaque */
  friends: Friend[]
  /** names of friends who accepted an invite but are not sharing a location yet */
  waiting: string[]
  botUsername: string
  /** server can transcribe voice replies */
  voice: boolean
}

export interface InviteResponse {
  url: string
  expiresAt: number
}

export type ReplyRequest = { friendId: string; replyId: string } | { friendId: string; text: string }

export interface ReplyResponse {
  ok: true
  delivered: string
}

export interface VoiceResponse {
  text: string
}

export interface MeLocationRequest {
  lat: number
  lon: number
  accuracy?: number
  heading?: number
  speed?: number
}

export interface ApiError {
  error: string
}

export const PAIR_CODE_TTL_MS = 10 * 60_000
export const INVITE_TTL_MS = 24 * 60 * 60_000
/** Mic audio the glasses send for one voice reply: PCM s16le, 16 kHz, mono, at most 20 s. */
export const MAX_VOICE_BYTES = 16_000 * 2 * 20
