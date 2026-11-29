// A local stand-in for the Telegram Bot API (getMe, getUpdates,
// sendMessage, setMyCommands). Tests and the local simulator run push
// updates into it exactly as Telegram would deliver them, and read back
// what the bot sent. Shapes follow core.telegram.org/bots/api.

import { createServer, type Server } from 'node:http'
import type { TgLocation, TgUpdate, TgUser } from '../src/telegram.js'

export interface SentMessage {
  chat_id: number
  text: string
  reply_markup?: unknown
}

export class FakeTelegram {
  readonly sent: SentMessage[] = []
  private queue: TgUpdate[] = []
  private nextUpdateId = 1
  private nextMessageId = 100
  private waiters: (() => void)[] = []
  private server: Server | null = null
  url = ''
  readonly bot: TgUser = { id: 999, is_bot: true, first_name: 'Homing', username: 'HomingTestBot' }

  async start(port = 0): Promise<string> {
    this.server = createServer(async (req, res) => {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '')
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const params = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>) : {}
      const reply = (result: unknown) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, result }))
      }
      if (!m || m[1] !== 'TEST:TOKEN') {
        res.statusCode = 401
        return res.end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }))
      }
      switch (m[2]) {
        case 'getMe':
          return reply(this.bot)
        case 'setMyCommands':
          return reply(true)
        case 'sendMessage': {
          this.sent.push({ chat_id: Number(params.chat_id), text: String(params.text), reply_markup: params.reply_markup })
          return reply({ message_id: this.nextMessageId++, date: Math.floor(Date.now() / 1000), chat: { id: params.chat_id, type: 'private' }, text: params.text })
        }
        case 'getUpdates': {
          const offset = Number(params.offset ?? 0)
          this.queue = this.queue.filter(u => u.update_id >= offset)
          if (this.queue.length === 0) {
            const timeoutMs = Math.min(Number(params.timeout ?? 0), 1) * 1000
            await new Promise<void>(ok => {
              const t = setTimeout(ok, timeoutMs)
              this.waiters.push(() => {
                clearTimeout(t)
                ok()
              })
            })
          }
          return reply(this.queue.filter(u => u.update_id >= offset))
        }
        default:
          res.statusCode = 404
          return res.end(JSON.stringify({ ok: false, error_code: 404, description: 'Not Found: method not found' }))
      }
    })
    await new Promise<void>(ok => this.server!.listen(port, '127.0.0.1', () => ok()))
    const addr = this.server.address()
    this.url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}`
    return this.url
  }

  async stop(): Promise<void> {
    this.waiters.splice(0).forEach(w => w())
    this.server?.closeAllConnections()
    await new Promise<void>(ok => (this.server ? this.server.close(() => ok()) : ok()))
  }

  private push(u: Omit<TgUpdate, 'update_id'>): TgUpdate {
    const update = { update_id: this.nextUpdateId++, ...u } as TgUpdate
    this.queue.push(update)
    this.waiters.splice(0).forEach(w => w())
    return update
  }

  /** A user sends text to the bot in a private chat. */
  text(user: TgUser, text: string): TgUpdate {
    return this.push({
      message: { message_id: this.nextMessageId++, date: Math.floor(Date.now() / 1000), chat: { id: user.id, type: 'private' }, from: user, text },
    })
  }

  /** A user starts sharing a live location; returns the message id to edit later. */
  startLive(user: TgUser, loc: Omit<TgLocation, 'live_period'>, livePeriod = 900, chatId = user.id): number {
    const id = this.nextMessageId++
    this.push({
      message: {
        message_id: id,
        date: Math.floor(Date.now() / 1000),
        chat: { id: chatId, type: chatId === user.id ? 'private' : 'group' },
        from: user,
        location: { ...loc, live_period: livePeriod },
      },
    })
    return id
  }

  /** Telegram moves a live location by editing the original message. */
  moveLive(user: TgUser, messageId: number, loc: Omit<TgLocation, 'live_period'>, livePeriod = 900, chatId = user.id): void {
    const now = Math.floor(Date.now() / 1000)
    this.push({
      edited_message: {
        message_id: messageId,
        date: now - 5,
        edit_date: now,
        chat: { id: chatId, type: chatId === user.id ? 'private' : 'group' },
        from: user,
        location: { ...loc, live_period: livePeriod },
      },
    })
  }

  /** The user taps "Stop sharing": the final edit carries no live_period. */
  stopLive(user: TgUser, messageId: number, loc: Omit<TgLocation, 'live_period'>, chatId = user.id): void {
    const now = Math.floor(Date.now() / 1000)
    this.push({
      edited_message: {
        message_id: messageId,
        date: now - 5,
        edit_date: now,
        chat: { id: chatId, type: chatId === user.id ? 'private' : 'group' },
        from: user,
        location: { ...loc },
      },
    })
  }

  /** A one-off (pinned) location message. */
  pin(user: TgUser, loc: TgLocation): void {
    this.push({
      message: { message_id: this.nextMessageId++, date: Math.floor(Date.now() / 1000), chat: { id: user.id, type: 'private' }, from: user, location: loc },
    })
  }

  /** A location the user forwarded from someone else's message. */
  forwardedLocation(user: TgUser, loc: TgLocation): void {
    this.push({
      message: {
        message_id: this.nextMessageId++,
        date: Math.floor(Date.now() / 1000),
        chat: { id: user.id, type: 'private' },
        from: user,
        forward_origin: { type: 'user', date: Math.floor(Date.now() / 1000) - 60 },
        location: loc,
      },
    })
  }

  /** Wait until the bot has sent a message matching `pred` (or time out). */
  async waitForSent(pred: (m: SentMessage) => boolean, timeoutMs = 3000): Promise<SentMessage> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      const hit = this.sent.find(pred)
      if (hit) return hit
      await new Promise(r => setTimeout(r, 20))
    }
    throw new Error(`bot did not send a matching message; sent: ${JSON.stringify(this.sent.map(s => s.text.slice(0, 60)))}`)
  }
}
