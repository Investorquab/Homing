// A small Telegram Bot API client: just the calls Homing needs, with the
// base URL configurable so tests run against a local fake Bot API.
// Only the fields we read are typed.

export interface TgUser {
  id: number
  is_bot?: boolean
  first_name: string
  last_name?: string
  username?: string
}

export interface TgChat {
  id: number
  type: 'private' | 'group' | 'supergroup' | 'channel'
  title?: string
}

export interface TgLocation {
  latitude: number
  longitude: number
  horizontal_accuracy?: number
  live_period?: number
  heading?: number
  proximity_alert_radius?: number
}

export interface TgMessage {
  message_id: number
  date: number
  edit_date?: number
  chat: TgChat
  from?: TgUser
  text?: string
  location?: TgLocation
  /** set when the message was forwarded from somewhere else */
  forward_origin?: { type: string; date: number }
  proximity_alert_triggered?: { traveler: TgUser; watcher: TgUser; distance: number }
}

export interface TgUpdate {
  update_id: number
  message?: TgMessage
  edited_message?: TgMessage
}

export interface InlineButton {
  text: string
  url: string
}

export class TelegramError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    description: string,
  ) {
    super(`Telegram ${method} failed (${code}): ${description}`)
  }
}

export class Telegram {
  private readonly root: string

  constructor(token: string, apiBase: string) {
    // The token is part of the URL by Bot API design; never log `root`.
    this.root = `${apiBase}/bot${token}`
  }

  async call<T>(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${this.root}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal,
    })
    let body: { ok: boolean; result?: T; error_code?: number; description?: string }
    try {
      body = (await res.json()) as typeof body
    } catch {
      throw new TelegramError(method, res.status, 'invalid JSON from Bot API')
    }
    if (!body.ok) throw new TelegramError(method, body.error_code ?? res.status, body.description ?? 'unknown error')
    return body.result as T
  }

  getMe(): Promise<TgUser> {
    return this.call<TgUser>('getMe')
  }

  getUpdates(offset: number, timeout: number, signal?: AbortSignal): Promise<TgUpdate[]> {
    return this.call<TgUpdate[]>(
      'getUpdates',
      { offset, timeout, allowed_updates: ['message', 'edited_message'] },
      signal,
    )
  }

  sendMessage(chatId: number, text: string, buttons?: InlineButton[][]): Promise<TgMessage> {
    return this.call<TgMessage>('sendMessage', {
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: true },
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
    })
  }

  setMyCommands(commands: { command: string; description: string }[]): Promise<boolean> {
    return this.call<boolean>('setMyCommands', { commands })
  }
}
