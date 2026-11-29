// Local end-to-end stack with no Telegram account: the real Homing server,
// a fake Bot API, and a small control API to act as the wearer and the
// friend in Telegram. Used for simulator runs, screenshots and the video.
//
//   pnpm --filter @homing/server exec tsx scripts/dev-stack.ts
//
//   Homing API     http://127.0.0.1:8787   (point the glasses app here)
//   Control API    http://127.0.0.1:8790
//     POST /wearer/text   {"text":"/start p_123456"}
//     POST /wearer/live   {"bearing":0,"meters":0,"heading":45}
//     POST /friend/text   {"text":"/start m_<invite>"}
//     POST /friend/live   {"bearing":58,"meters":290,"heading":250}
//     POST /friend/stop
//     GET  /sent          what the bot sent (JSON)
//     GET  /invite        the last invite token the bot sent
//     GET  /code          the last pairing code the glasses showed

import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEMO_ORIGIN, destination } from '@homing/core'
import { startApp } from '../src/app.js'
import type { TgUser } from '../src/telegram.js'
import { FakeTelegram } from '../test/fake-telegram.js'

const wearer: TgUser = { id: 1001, first_name: 'Alex' }
const friend: TgUser = { id: 2002, first_name: 'Sam' }

const fake = new FakeTelegram()
await fake.start(Number(process.env.FAKE_TG_PORT ?? 8781))
const app = await startApp(
  {
    botToken: 'TEST:TOKEN',
    telegramApiBase: fake.url,
    host: '127.0.0.1',
    port: Number(process.env.PORT ?? 8787),
    dataDir: mkdtempSync(join(tmpdir(), 'homing-dev-')),
    glassesDist: process.env.GLASSES_DIST ?? null,
    webDist: process.env.WEB_DIST ?? null,
    stt: process.env.STT_API_KEY ? { base: process.env.STT_API_BASE ?? 'https://api.groq.com/openai/v1', key: process.env.STT_API_KEY, model: process.env.STT_MODEL ?? 'whisper-large-v3-turbo' } : null,
    pinTtlMs: 10 * 60_000,
    pollTimeoutS: 1,
  },
  { limits: { state: 10_000, pairStatus: 10_000, pair: 1000 } },
)

// Remember the last pairing code the glasses asked for, so scripts can "type" it.
let lastCode: string | null = null
const startPairing = app.store.startPairing.bind(app.store)
app.store.startPairing = () => {
  const p = startPairing()
  lastCode = p.code
  return p
}

let friendMsg: number | null = null
let wearerMsg: number | null = null

const control = createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, number | string>) : {}
  const json = (v: unknown) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(v))
  }
  const at = () => destination(DEMO_ORIGIN, Number(body.bearing ?? 0), Number(body.meters ?? 0))
  const loc = () => {
    const p = at()
    return {
      latitude: p.lat,
      longitude: p.lon,
      horizontal_accuracy: Number(body.accuracy ?? 8),
      ...(body.heading !== undefined ? { heading: Number(body.heading) } : {}),
    }
  }
  switch (`${req.method} ${req.url}`) {
    case 'POST /wearer/text':
      fake.text(wearer, String(body.text))
      return json({ ok: true })
    case 'POST /friend/text':
      fake.text(friend, String(body.text))
      return json({ ok: true })
    case 'POST /wearer/live':
      if (wearerMsg === null) wearerMsg = fake.startLive(wearer, loc())
      else fake.moveLive(wearer, wearerMsg, loc())
      return json({ ok: true })
    case 'POST /friend/live':
      if (friendMsg === null) friendMsg = fake.startLive(friend, loc())
      else fake.moveLive(friend, friendMsg, loc())
      return json({ ok: true })
    case 'POST /friend/stop':
      if (friendMsg !== null) fake.stopLive(friend, friendMsg, loc())
      friendMsg = null
      return json({ ok: true })
    case 'GET /code':
      return json({ code: lastCode })
    case 'GET /sent':
      return json(fake.sent)
    case 'GET /invite': {
      const m = [...fake.sent].reverse().find(s => s.text.includes('?start=m_'))
      return json({ token: m ? /start=m_([A-Za-z0-9_-]+)/.exec(m.text)?.[1] : null })
    }
    default:
      res.statusCode = 404
      return json({ error: 'unknown control route' })
  }
})
control.listen(Number(process.env.CONTROL_PORT ?? 8790), '127.0.0.1')
console.log(`[dev-stack] Homing ${app.url} · fake Telegram ${fake.url} · control http://127.0.0.1:${process.env.CONTROL_PORT ?? 8790}`)
