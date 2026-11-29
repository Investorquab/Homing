// Quick replies the wearer can send from the glasses, and the rules for
// free-text (voice) replies. The server only ever sends one of these
// presets or a confirmed voice transcript, never anything else.

export interface QuickReply {
  id: string
  /** what the lens shows in the picker */
  label: string
  /** what the friend receives in Telegram */
  text: string
}

export const QUICK_REPLIES: readonly QuickReply[] = [
  { id: 'see', label: 'I see you', text: 'I see you 👋' },
  { id: 'wait', label: 'Wait there', text: 'Wait there, I’m coming to you.' },
  { id: 'coming', label: 'On my way', text: 'On my way to you now.' },
  { id: 'come', label: 'Come to me', text: 'Can you come to me? I’ll stay here.' },
  { id: 'late', label: '5 more min', text: 'Give me 5 more minutes.' },
] as const

export function quickReply(id: string): QuickReply | undefined {
  return QUICK_REPLIES.find(r => r.id === id)
}

export const MAX_VOICE_REPLY_CHARS = 280

/** Clean a transcript before it can be sent: one line, trimmed, bounded. */
export function cleanVoiceText(raw: string): string | null {
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const text = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > MAX_VOICE_REPLY_CHARS ? `${text.slice(0, MAX_VOICE_REPLY_CHARS - 1)}…` : text
}
