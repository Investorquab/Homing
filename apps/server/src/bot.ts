// What the Telegram bot does with each update.
//
// Wearer:  /start p_<code> (or the 6-digit code)  → pairs the glasses
//          /meet                                    → invite link for a friend
//          own live location                        → the "me" position
// Friend:  /start m_<invite>                        → may be found by that wearer
//          live location                            → shown on that wearer's lens
// Anyone:  /stop  /forget  /help

import { isValidLatLon, type Fix } from '@homing/core'
import { liveUntilFrom, type Store } from './store.js'
import type { InlineButton, Telegram, TgMessage, TgUpdate, TgUser } from './telegram.js'

export interface BotDeps {
  tg: Telegram
  store: Store
  botUsername: () => string
  clock?: () => number
  log?: (msg: string) => void
  pinTtlMs: number
}

export function displayName(u: TgUser): string {
  // Slice by Unicode code points, not UTF-16 units: a name with an emoji is a
  // surrogate pair, and cutting it in half yields a lone surrogate, which the
  // Telegram Bot API rejects with "strings must be encoded in UTF-8".
  const initial = u.last_name ? `${Array.from(u.last_name)[0] ?? ''}.` : ''
  const name = [u.first_name, initial].join(' ').trim()
  return Array.from(name).slice(0, 40).join('') || 'Friend'
}

export const BOT_COMMANDS = [
  { command: 'meet', description: 'Get a link so a friend can share their live location with you' },
  { command: 'stop', description: 'Stop being found and forget your position' },
  { command: 'forget', description: 'Delete everything Homing holds about you' },
  { command: 'help', description: 'How Homing works' },
]

const HELP = [
  'Homing points your Even G2 glasses at a friend in a crowd.',
  '',
  'Wearing the glasses? Open Homing on G2, send the 6-digit code here, then send /meet and forward the link to your friend.',
  'Tip: also share your own live location here, so the arrow knows which way you walk.',
  '',
  'Got a link from a friend? Open it, then tap 📎 → Location → Share My Live Location.',
  '',
  'Privacy: positions are kept in memory only and deleted the moment a live location ends. /stop ends it now, /forget deletes everything about you.',
].join('\n')

export function createBot(deps: BotDeps) {
  const clock = deps.clock ?? Date.now
  const log = deps.log ?? (() => {})
  const { tg, store } = deps

  const inviteUrl = (token: string) => `https://t.me/${deps.botUsername()}?start=m_${token}`

  async function reply(chatId: number, text: string, buttons?: InlineButton[][]) {
    try {
      await tg.sendMessage(chatId, text, buttons)
    } catch (e) {
      log(`sendMessage failed: ${(e as Error).message}`)
    }
  }

  async function sendInvite(chatId: number, wearerUserId: number, wearerName: string) {
    const inv = store.createInvite(wearerUserId)
    const url = inviteUrl(inv.token)
    const shareText = `${wearerName} wants to find you in the crowd. Open this and share your live location:`
    await reply(
      chatId,
      `Forward this link to the friend you're meeting (valid 24 h):\n${url}\n\nWhen they share their live location, your glasses show the arrow.`,
      [[{ text: 'Share link', url: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(shareText)}` }]],
    )
  }

  async function onText(msg: TgMessage, from: TgUser) {
    const text = (msg.text ?? '').trim()
    const isPrivate = msg.chat.type === 'private'
    const [cmdRaw, ...rest] = text.split(/\s+/)
    const cmd = (cmdRaw ?? '').toLowerCase().replace(/@\w+$/, '')
    const arg = rest.join(' ')
    const name = displayName(from)

    // A bare 6-digit code also pairs, for people who type it by hand.
    const code = cmd === '/start' && arg.startsWith('p_') ? arg.slice(2) : /^\d{6}$/.test(cmd) ? cmd : null
    if (code !== null) {
      if (!isPrivate) return
      const device = store.completePairing(code, { id: from.id, name })
      if (device === 'blocked') {
        await reply(msg.chat.id, 'Too many wrong codes. Wait 10 minutes, then send the code your glasses show.')
        return
      }
      if (!device) {
        await reply(msg.chat.id, 'That code is wrong or expired. Open Homing on your glasses to get a fresh one.')
        return
      }
      log('paired a device')
      await reply(
        msg.chat.id,
        `Paired ✅ Your glasses now run Homing as ${name}.\n\nNext: send /meet and forward the link to the friend you're meeting.\nTip: share your own live location here too (📎 → Location → Share My Live Location) so the arrow knows which way you walk.`,
      )
      return
    }

    if (cmd === '/start' && arg.startsWith('m_')) {
      if (!isPrivate) return
      const device = store.acceptInvite(arg.slice(2), { id: from.id, name })
      if (!device) {
        await reply(msg.chat.id, 'This invite link has expired. Ask your friend for a new one.')
        return
      }
      if (device.telegramUserId === from.id) {
        await reply(msg.chat.id, 'That is your own invite link. Forward it to the friend you are meeting.')
        return
      }
      log('friend accepted an invite')
      await reply(
        msg.chat.id,
        `${device.name} wants to find you in the crowd.\n\nTap 📎 → Location → Share My Live Location (15 min is plenty) right here.\n\nOnly ${device.name} sees it, on their glasses. It stops when you stop sharing, and Homing forgets your position then. Send /stop at any time.`,
      )
      await reply(device.telegramUserId, `${name} opened your Homing link. Their arrow appears as soon as they share a live location.`)
      return
    }

    if (cmd === '/meet') {
      if (!isPrivate) return
      const devices = store.devicesOf(from.id)
      const device = devices[devices.length - 1]
      if (!device) {
        await reply(msg.chat.id, 'Pair your glasses first: open Homing on G2 and send the 6-digit code here.')
        return
      }
      await sendInvite(msg.chat.id, from.id, device.name)
      return
    }

    if (cmd === '/stop') {
      const n = store.stopFriend(from.id)
      await reply(msg.chat.id, n > 0 ? 'Stopped. Nobody can see your position any more, and Homing has forgotten it.' : 'Nothing to stop: you are not being found by anyone.')
      return
    }

    if (cmd === '/forget') {
      store.forgetUser(from.id)
      await reply(msg.chat.id, 'Done. Homing deleted your pairing, links and any position it held about you.')
      return
    }

    if (cmd === '/start' || cmd === '/help') {
      if (isPrivate) await reply(msg.chat.id, HELP)
      return
    }
  }

  async function onLocation(msg: TgMessage, from: TgUser, edited: boolean) {
    const loc = msg.location!
    const now = clock()
    const pos = { lat: loc.latitude, lon: loc.longitude }
    if (!isValidLatLon(pos)) return

    if (!store.isKnownUser(from.id)) {
      if (msg.chat.type === 'private' && !edited) {
        await reply(msg.chat.id, 'Homing only shows your location to someone who invited you. Open the link your friend sent first.')
      }
      return
    }

    // An edit without live_period means the live location was stopped.
    if (edited && loc.live_period === undefined) {
      if (store.endShare(from.id, msg.message_id)) log('a live location ended')
      return
    }

    const isLive = loc.live_period !== undefined
    const liveUntil = isLive ? liveUntilFrom(msg.date, loc.live_period!, now) : now + deps.pinTtlMs
    if (liveUntil <= now) {
      store.endShare(from.id, msg.message_id)
      return
    }
    const fix: Fix = {
      ...pos,
      at: (msg.edit_date ?? msg.date) * 1000 > now - 60_000 ? Math.min(now, (msg.edit_date ?? msg.date) * 1000) : now,
      ...(loc.horizontal_accuracy !== undefined ? { accuracy: loc.horizontal_accuracy } : {}),
      ...(loc.heading !== undefined ? { heading: loc.heading } : {}),
    }
    store.upsertShare({
      userId: from.id,
      name: displayName(from),
      chatId: msg.chat.id,
      messageId: msg.message_id,
      fix,
      liveUntil,
      pinned: !isLive,
    })

    if (!edited && msg.chat.type === 'private') {
      const wearer = store.devicesOf(from.id).length > 0
      await reply(
        msg.chat.id,
        isLive
          ? wearer
            ? 'Got your live location: the arrow now turns with the way you walk.'
            : 'Thanks! You now show up on your friend’s glasses. Stop sharing (or send /stop) when you’ve met.'
          : 'Got a pinned location. It shows for 10 minutes. A live location works better: 📎 → Location → Share My Live Location.',
      )
    }
  }

  async function handle(update: TgUpdate): Promise<void> {
    const edited = update.edited_message !== undefined
    const msg = update.message ?? update.edited_message
    const from = msg?.from
    if (!msg || !from || from.is_bot) return
    try {
      if (msg.proximity_alert_triggered) {
        store.markProximity(msg.proximity_alert_triggered.traveler.id)
        store.markProximity(msg.proximity_alert_triggered.watcher.id)
        return
      }
      // A forwarded location is someone else's position, not the sender's.
      if (msg.location && msg.forward_origin) return
      if (msg.location) return await onLocation(msg, from, edited)
      if (msg.text && !edited) return await onText(msg, from)
    } catch (e) {
      log(`update ${update.update_id} failed: ${(e as Error).message}`)
    }
  }

  return { handle, sendInvite, inviteUrl }
}

export type Bot = ReturnType<typeof createBot>
