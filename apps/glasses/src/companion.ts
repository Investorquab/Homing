// The phone side of the app (what the Even app's WebView shows on the
// phone), and the page around the preview lens in a browser: pairing with
// one tap, inviting a friend, and a live mirror of the lens.

import type { Snapshot, HomingApp } from './controller.js'
import { el, LensView } from './preview.js'

export function mountCompanion(root: HTMLElement, app: HomingApp, opts: { preview: boolean; lensHost: HTMLElement | null }): void {
  const status = el('p', 'status')
  const pairCard = el('section', 'card pair')
  const inviteCard = el('section', 'card invite')
  const mirror = opts.preview ? null : new LensView()

  if (mirror) {
    const wrap = el('section', 'card mirror')
    const frame = el('div', 'lens-frame')
    frame.append(mirror.root)
    wrap.append(el('h2', '', 'On your glasses now'), frame)
    root.append(wrap)
  }
  root.append(status, pairCard, inviteCard, howItWorks())

  // Pairing: the code, and a link that opens Telegram with it filled in.
  const pairTitle = el('h2', '', 'Pair with Telegram')
  const code = el('div', 'code')
  const open = el('a', 'button primary', 'Open Telegram')
  open.target = '_blank'
  open.rel = 'noopener'
  const pairNote = el('p', 'muted', 'Telegram opens your chat with the Homing bot. Press Start, and your glasses pair.')
  pairCard.append(pairTitle, code, open, pairNote)

  // Inviting: a link the friend opens to share their live location.
  const inviteBtn = el('button', 'button primary', 'Invite a friend')
  inviteBtn.type = 'button'
  const inviteOut = el('p', 'muted invite-out')
  inviteCard.append(
    el('h2', '', 'Meeting someone?'),
    el('p', 'muted', 'Send them a link. When they share their live location in Telegram, the arrow appears on your glasses.'),
    inviteBtn,
    inviteOut,
  )
  inviteBtn.addEventListener('click', async () => {
    inviteBtn.disabled = true
    try {
      const inv = await app.api.invite()
      inviteOut.replaceChildren()
      const a = el('a', '', inv.url)
      a.href = inv.url
      a.target = '_blank'
      a.rel = 'noopener'
      inviteOut.append('Link (valid 24 h): ', a)
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> }
      if (nav.share) await nav.share({ title: 'Find me with Homing', text: 'Open this and share your live location so I can find you:', url: inv.url }).catch(() => {})
      else await navigator.clipboard?.writeText(inv.url).catch(() => {})
    } catch (e) {
      inviteOut.textContent = e instanceof Error ? e.message : 'Could not create a link'
    } finally {
      inviteBtn.disabled = false
    }
  })

  const update = (s: Snapshot) => {
    mirror?.render(s.page)
    const parts: string[] = []
    if (s.mode === 'demo') parts.push('Demo walk: Sam is walking toward you. Lina waits across the plaza.')
    else if (s.mode === 'live') parts.push(s.name ? `Paired as ${s.name}. ${s.friends === 0 ? 'Nobody is sharing yet.' : `${s.friends} sharing now.`}` : 'Paired. Connecting...')
    else if (s.mode === 'pairing') parts.push('Waiting for you to send the code to the bot...')
    else parts.push('Not paired. Try the demo walk, or pair with Telegram.')
    if (s.status && s.mode === 'live') parts.push(`(${s.status})`)
    status.textContent = parts.join(' ')

    pairCard.hidden = !(s.mode === 'pairing' && s.pair)
    if (s.pair) {
      code.textContent = s.pair.code.replace(/(\d{3})(\d{3})/, '$1 $2')
      open.href = s.pair.link
    }
    inviteCard.hidden = s.mode !== 'live'
  }
  app.subscribe(update)
}

function howItWorks(): HTMLElement {
  const s = el('section', 'card how')
  s.append(el('h2', '', 'How Homing works'))
  const ol = el('ol')
  for (const step of [
    'Pair your G2 with the Homing bot in Telegram (one code, once).',
    'Send /meet in the bot and forward the link to the friend you are meeting.',
    'They share a live location in Telegram. No app to install.',
    'Your lens shows one arrow, the distance and the time to meet. Tap to reply, hold to speak.',
  ])
    ol.append(el('li', '', step))
  const privacy = el(
    'p',
    'muted',
    'Privacy: Telegram live locations are opt-in and stop on their own. Homing keeps positions in memory only, and forgets them the moment the share ends.',
  )
  s.append(ol, privacy)
  return s
}
