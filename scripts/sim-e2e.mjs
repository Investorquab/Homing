// End-to-end run of the real glasses app in the Even Hub simulator against
// the real Homing server and a fake Telegram (apps/server/scripts/dev-stack.ts).
// Drives the touchpad through the simulator's automation API, acts as the
// wearer and the friend in "Telegram", saves a screenshot of every step and
// checks what the bot actually sent.
//
// Prerequisites (three terminals):
//   pnpm --filter @homing/server exec tsx scripts/dev-stack.ts
//   VITE_HOMING_SERVER=http://127.0.0.1:8787 pnpm --filter @homing/glasses dev
//   evenhub-simulator http://127.0.0.1:5173 --automation-port 9898
// Then: node scripts/sim-e2e.mjs [outDir]

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SIM = process.env.SIM ?? 'http://127.0.0.1:9898'
const CTL = process.env.CONTROL ?? 'http://127.0.0.1:8790'
const OUT = process.argv[2] ?? 'private/evidence/sim-e2e'
mkdirSync(OUT, { recursive: true })

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = []
const step = msg => {
  const line = `${new Date().toISOString()}  ${msg}`
  log.push(line)
  console.log(line)
}
let failures = 0
const check = (ok, what) => {
  step(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}

async function input(action) {
  const r = await fetch(`${SIM}/api/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
  if (!r.ok) throw new Error(`input ${action}: ${r.status}`)
  await sleep(700)
}
let shot = 0
async function screenshot(name) {
  const r = await fetch(`${SIM}/api/screenshot/glasses`)
  const buf = Buffer.from(await r.arrayBuffer())
  const file = join(OUT, `${String(++shot).padStart(2, '0')}-${name}.png`)
  writeFileSync(file, buf)
  step(`screenshot ${file}`)
  return buf
}
async function ctl(path, body) {
  const r = await fetch(`${CTL}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`control ${path} failed: ${r.status}`)
  return r.json()
}
async function consoleSince(id = 0) {
  return (await (await fetch(`${SIM}/api/console?since_id=${id}`)).json()).entries
}
async function waitForConsole(marker, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if ((await consoleSince()).some(e => e.message.includes(marker))) return true
    await sleep(250)
  }
  return false
}

check((await (await fetch(`${SIM}/api/ping`)).text()).includes('pong'), 'simulator is up')
check(await waitForConsole('[homing] ready'), 'app logged ready')
await sleep(1500)
await screenshot('start')

// Pair through "Telegram".
await input('down')
await input('click')
await sleep(1500)
await screenshot('pairing-code')
const { code } = await ctl('/code')
check(/^\d{6}$/.test(code ?? ''), `glasses got a pairing code (${code ? 'six digits' : 'none'})`)
await ctl('/wearer/text', { text: `/start p_${code}` })
await sleep(2500)
await screenshot('paired')
let sent = await ctl('/sent')
check(sent.some(m => m.chat_id === 1001 && m.text.startsWith('Paired')), 'bot confirmed pairing to the wearer')
await sleep(2000)
const waitingShot = await screenshot('live-waiting')

// Invite a friend; they share a live location.
await ctl('/wearer/text', { text: '/meet' })
await sleep(800)
const { token } = await ctl('/invite')
check(Boolean(token), 'bot sent an invite link')
await ctl('/friend/text', { text: `/start m_${token}` })
await sleep(800)
await ctl('/friend/live', { bearing: 58, meters: 290, heading: 250 })
await sleep(2500)
await screenshot('friend-shares-need-me')
await ctl('/wearer/live', { bearing: 0, meters: 0, heading: 45 })
await sleep(2500)
await screenshot('tracking-290m')

await ctl('/friend/live', { bearing: 55, meters: 150, heading: 240 })
await ctl('/wearer/live', { bearing: 45, meters: 40, heading: 50 })
await sleep(2500)
await screenshot('tracking-closer')

// Reply "Wait there" from the glasses.
await input('click')
await sleep(800)
await screenshot('reply-list')
await input('down')
await input('click')
await sleep(1500)
await screenshot('reply-sent')
sent = await ctl('/sent')
check(sent.some(m => m.chat_id === 2002 && m.text === 'Alex (via Homing): Wait there, I’m coming to you.'), 'friend received the reply in Telegram')

// Friend arrives: CLOSE.
await ctl('/friend/live', { bearing: 50, meters: 52, heading: 230 })
await sleep(2500)
await screenshot('close')

// Friend stops sharing: gone from the lens.
await ctl('/friend/stop', {})
await sleep(2500)
const stoppedShot = await screenshot('friend-stopped')
check(stoppedShot.equals(waitingShot), 'lens went back to "No one is sharing" once the share ended')

// The glasses menu.
await input('context_menu')
await sleep(800)
await screenshot('menu')
await input('context_menu')

const errors = (await consoleSince()).filter(e => e.level === 'error')
check(errors.length === 0, `no console errors (${errors.length})`)
for (const e of errors) step(`  console error: ${e.message.slice(0, 200)}`)

writeFileSync(join(OUT, 'run.log'), log.join('\n') + '\n')
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
