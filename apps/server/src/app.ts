// Wires the bot, the store and the HTTP server together.
// `startApp` is what main.ts runs and what the integration tests start
// against a fake Bot API.

import type { Server } from 'node:http'
import { BOT_COMMANDS, createBot } from './bot.js'
import type { Config } from './config.js'
import { createHttpServer, type Limits } from './http.js'
import { Store } from './store.js'
import { transcribe } from './stt.js'
import { Telegram } from './telegram.js'

export interface RunningApp {
  server: Server
  store: Store
  url: string
  stop: () => Promise<void>
}

export async function startApp(config: Config, opts: { clock?: () => number; log?: (m: string) => void; limits?: Partial<Limits> } = {}): Promise<RunningApp> {
  const clock = opts.clock ?? Date.now
  const log = opts.log ?? ((m: string) => console.log(`[homing] ${m}`))
  const tg = new Telegram(config.botToken, config.telegramApiBase)
  const me = await tg.getMe()
  if (!me.username) throw new Error('getMe returned no username: is this a bot token?')
  const botUsername = me.username
  log(`bot @${botUsername} ready`)
  try {
    await tg.setMyCommands(BOT_COMMANDS)
  } catch (e) {
    log(`setMyCommands failed (non-fatal): ${(e as Error).message}`)
  }

  const store = new Store(config.dataDir, clock)
  const bot = createBot({ tg, store, botUsername: () => botUsername, clock, log, pinTtlMs: config.pinTtlMs })
  const stt = config.stt
  const server = createHttpServer({
    store,
    tg,
    bot,
    botToken: config.botToken,
    botUsername: () => botUsername,
    transcribe: stt ? pcm => transcribe(pcm, stt) : null,
    glassesDist: config.glassesDist,
    webDist: config.webDist,
    clock,
    log,
    limits: opts.limits,
  })

  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(config.port, config.host, () => ok())
  })
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : config.port
  const url = `http://${config.host}:${port}`
  log(`HTTP on ${url}${stt ? ' (voice replies on)' : ' (voice replies off: no STT_API_KEY)'}`)

  // Long-poll Telegram for updates.
  const abort = new AbortController()
  let offset = 0
  const loop = (async () => {
    let backoff = 1000
    while (!abort.signal.aborted) {
      try {
        const updates = await tg.getUpdates(offset, config.pollTimeoutS, abort.signal)
        backoff = 1000
        for (const u of updates) {
          offset = Math.max(offset, u.update_id + 1)
          await bot.handle(u)
        }
      } catch (e) {
        if (abort.signal.aborted) break
        log(`getUpdates failed: ${(e as Error).message}; retrying in ${backoff / 1000}s`)
        await new Promise(r => setTimeout(r, backoff))
        backoff = Math.min(backoff * 2, 30_000)
      }
    }
  })()

  // Expire positions promptly even when nobody is polling.
  const sweeper = setInterval(() => store.prune(), 5_000)
  sweeper.unref()

  return {
    server,
    store,
    url,
    stop: async () => {
      abort.abort()
      clearInterval(sweeper)
      await loop
      await new Promise<void>(ok => server.close(() => ok()))
    },
  }
}
