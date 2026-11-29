# Homing

**Find your friend in a crowd from your Even G2 glasses.** Your friend shares their Telegram live location, and the lens shows one arrow, the distance and the time to meet. The arrow turns as you walk. When you see them, tap to send "I see you", or hold the touchpad and say a reply.

Built for **Heads Up: the Even Realities hackathon** (Even Realities × TVM Ventures × Daos Hub, 23 to 29 November 2026).
- **Track:** Messaging & News.
- **Also entered for:** Best Telegram integration.

**Try it (live):**
- **Landing page:** https://homing.185.7.81.139.sslip.io
- **Browser demo, no glasses or account needed:** https://homing.185.7.81.139.sslip.io/app/ — choose *Try the demo walk*. (Or [run it locally](#run-it-locally).)
- **Telegram bot:** https://t.me/homingtg_bot
- **Telegram Mini App (phone-first, no glasses needed):** open [@homingtg_bot](https://t.me/homingtg_bot) and tap the menu button — it signs you in with Telegram, asks for your location, and points an arrow at a friend who is sharing a live location.
- **On G2 or in the Even Hub simulator:** load the app from `apps/glasses` (see below).

![The G2 lens: tracking, replying, sent, close](docs/screenshots/lens-tour.png)

*Real captures from the Even Hub simulator (576 × 288), from the end-to-end run in `scripts/sim-e2e.mjs`:*
- *top left: Sam is 290 m ahead, about 2 minutes away;*
- *top right: the quick replies;*
- *bottom left: a reply sent;*
- *bottom right: Sam is within 13 m.*

| | |
|---|---|
| Runs on | Even G2 (Even Hub SDK 0.0.16, WebView app), any phone with Telegram for the friend |
| Telegram | Bot API: live location updates (`live_period`, `heading`, `horizontal_accuracy`), the proximity alert, deep links, replies back into the chat |
| Stack | TypeScript; Node.js 22 server with no web framework; Vite for the glasses app; pnpm workspace |
| Tests | **81 automated tests** (30 core, 15 glasses app, 36 server, including 9 security tests), plus an **end-to-end run in the Even Hub simulator** (8 checks, all PASS) |
| Security | [Internal attack audit](audit.md): 5 findings, all fixed, each with a regression test |
| Privacy | Positions in memory only, deleted when the share ends. On disk: pairings only |
| Licence | MIT |

## Contents

- [Why this exists](#why-this-exists)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Bot commands and the glasses API](#bot-commands-and-the-glasses-api)
- [Architecture](#architecture)
- [Security and privacy](#security-and-privacy)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Extend it](#extend-it)
- [Repository layout](#repository-layout)
- [Limitations](#limitations)
- [Credits and licence](#credits-and-licence)

## Why this exists

Meeting someone in a crowd is a small, everyday problem: an arrivals hall, a festival, a stadium exit, a busy mall, a station pickup, a child at a theme park.

Today, one of you shares a location in Telegram and the other walks with a phone held up. They spin the map to work out which way is which, and bump into people. Their hands are usually busy: luggage, a coffee, a child. A phone map is the wrong tool for a moment when you need your eyes on the crowd.

Telegram already has the hard part. **Live location** is how millions of people say "where are you?". It is opt-in, lasts 15 minutes, 1 hour or 8 hours, stops on its own, and needs no new app. Homing puts it where it belongs during a meet-up: one glance on the lens.

Even Realities asks for apps that show "one thing that matters, then let you act on it in seconds". Homing shows one thing, the way to your friend, and one action, a reply into their chat.

## What it does

| | |
|---|---|
| ![Arrow, distance, ETA](docs/screenshots/lens-tracking.png) | **Walk toward the arrow.** It points relative to the way you walk. The lens also shows the distance, an ETA from both people's speed and direction, the combined GPS accuracy, and how fresh the fix is. |
| ![Close](docs/screenshots/lens-close.png) | **CLOSE inside 30 m**, or when Telegram's proximity alert fires: "Look up and wave". |
| ![Quick replies](docs/screenshots/lens-replies.png) | **Tap to reply.** Five quick replies go straight into the friend's Telegram chat. "Speak a reply" is there too. |
| ![Pairing](docs/screenshots/lens-pairing.png) | **Pair once.** A 6-digit code, or one tap on "Open Telegram" on the phone. |
| ![Need my location](docs/screenshots/lens-need-me.png) | **Honest states.** If Homing doesn't know where *you* are yet, it says so rather than guessing. |
| ![Menu](docs/screenshots/lens-menu.png) | **The glasses menu** (tap then hold): reply, next friend, try the demo, unpair. |

More:
- **Hold to speak.** Your words are transcribed and shown as `Send to Sam? "…"`. Nothing is sent until you tap. A double-tap cancels.
- **Group mode.** Swipe between everyone who is sharing with you, for example a guide with a tour group, or a parent with two teenagers.
- **Demo walk.** A recorded-style meet-up: Sam walks toward you across a plaza while Lina waits further away. It runs with no server, account or Telegram, and is marked DEMO on the lens.
- **Browser preview.** The same app runs in any browser with an on-screen touchpad (Tap, Swipe, Hold to speak, Double-tap, Menu) and keyboard shortcuts. On the phone inside the Even app, the same page is a live mirror of the lens, with pairing and invite buttons.

| Browser preview (phone width) | Browser preview (desktop) |
|---|---|
| ![Preview on a phone](docs/screenshots/preview-phone.png) | ![Preview on desktop](docs/screenshots/preview-desktop.png) |

## How it works

```mermaid
sequenceDiagram
    participant W as Wearer (G2 + phone)
    participant H as Homing server
    participant T as Telegram
    participant F as Friend (Telegram)
    W->>H: POST /api/pair → code 482193
    W->>T: /start p_482193 to the bot
    T->>H: update (long polling)
    H-->>W: token (handed out once)
    W->>T: /meet
    H->>T: invite link t.me/<bot>?start=m_…
    W-->>F: forwards the link
    F->>T: opens it, shares Live Location (15 min)
    T->>H: location, then edits as F moves
    loop every 1.5 s
        W->>H: GET /api/state
        H-->>W: my position + friends sharing with me
    end
    Note over W: arrow, distance, ETA on the lens
    W->>H: POST /api/reply {friend, "see"}
    H->>T: sendMessage to F: "Alex (via Homing): I see you 👋"
    F->>T: stops sharing
    T->>H: final edit without live_period
    Note over H: position deleted at once
```

**Where your own position comes from.** On real G2, the Even app's location service (`startAppLocationUpdates`) provides it. You can also share your own live location with the bot, which works everywhere, including the simulator, which has no location service. Your direction of travel comes from the location's heading, or failing that from your last two fixes. When you stand still, the arrow switches to north-up and the ring shows an **N**, so it is never wrong about which mode it is in.

**Why it is safe:**
- Your friend chooses to share, in Telegram's own interface, for a time they pick.
- Only the wearer who invited them sees them.
- Homing holds the position in memory and deletes it the moment the share stops or runs out.
- The glasses can send only preset replies or a transcript the wearer confirmed, and only to someone sharing with them right now.

## Bot commands and the glasses API

**Bot commands:**

| Command | Who | What it does |
|---|---|---|
| `/start p_<code>` or the 6 digits | wearer | pairs the glasses (5 wrong codes per 10 minutes, then blocked) |
| `/meet` | wearer | an invite link (valid 24 h) with a Share button |
| `/start m_<invite>` | friend | lets that wearer find you, then asks you to share a live location |
| `/stop` | friend | stop being found now; your position is forgotten |
| `/forget` | anyone | delete your pairings, links and any position |
| `/help` | anyone | how it works |

**HTTP API** (used by the glasses app; every route except pairing and info needs `Authorization: Bearer <device token>`):

| Route | Purpose |
|---|---|
| `POST /api/pair` · `GET /api/pair/:id` | get a code; poll until paired (the token is returned once) |
| `GET /api/state` | my position and the friends sharing with me |
| `POST /api/me/location` | the glasses' own position from the phone |
| `POST /api/invite` | an invite link from the phone page |
| `POST /api/reply` | `{friendId, replyId}` or `{friendId, text}` |
| `POST /api/voice` | raw PCM (16 kHz, s16le, mono, 20 s at most) → `{text}`, which is **not** sent |
| `POST /api/unpair` | forget these glasses |
| `GET /api/info` · `GET /healthz` | the bot's username; health |

## Architecture

```mermaid
flowchart LR
    subgraph Phone["Phone: Even Realities app"]
        WV["apps/glasses (WebView)<br/>controller, companion page"]
    end
    G2["Even G2 lens<br/>576×288, touchpads, R1 ring, mics"]
    WV <-- "Even Hub SDK (Bluetooth)" --> G2
    WV -- "HTTPS, bearer token" --> S["apps/server<br/>HTTP API + bot"]
    S -- "long polling, sendMessage" --> TG["Telegram Bot API"]
    TG --- F["Friend's Telegram<br/>(live location)"]
    S -. "optional" .-> STT["Speech-to-text API"]
    S --- D[("homing.json<br/>pairings only")]
```

- **`packages/core`:** pure TypeScript shared by both apps.
  - geometry: distance, bearing, the arrow relative to the way you walk, an ETA from both walkers' motion;
  - the view model that decides every word on the lens;
  - quick replies, the demo walk, and the API types.
- **`apps/server`:** a Node.js 22 server with no framework.
  - the Bot API client and the bot logic;
  - a store that keeps positions in memory and persists only pairings;
  - the HTTP API, the speech-to-text call, and static hosting of `/` and `/app/`.
- **`apps/glasses`:** the Even Hub app.
  - one controller that drives the screens;
  - two "glasses": `EvenGlasses` (the real SDK) and `PreviewGlasses` (a browser lens);
  - the arrow drawn on a canvas and sent as a greyscale image;
  - the phone companion page.
- **`apps/web`:** the landing page.
- **`deploy/`:** a hardened systemd service, Caddy, releases with rollback, backups, and a PASS/FAIL verify script.

## Security and privacy

| Kept | Where | For how long |
|---|---|---|
| Live positions (yours and your friends') | server memory only | until the share stops, expires, or `/stop` |
| Pairings: Telegram user ids, first names, SHA-256 of device tokens | `homing.json`, mode 600 | until `/forget` or unpair |
| Invites and links (who may find whom) | `homing.json` | 24 hours |
| Voice audio | not stored; forwarded once to the speech-to-text API | none |
| Message text | never read; the bot only sees commands and locations | none |

Other protections:
- Device tokens are random, stored hashed, and compared in constant time.
- Pairing codes expire after 10 minutes, are single-use, and can't be brute-forced (5 tries).
- Rate limits are counted per IP and per Telegram account.
- Request bodies are capped and requests time out.
- Static files are served with path-traversal protection.
- The server listens on localhost behind Caddy (HTTPS).

The attacks that were tried, the 5 findings and their fixes are in [audit.md](audit.md).

## Run it locally

You need Node.js 22 or newer and pnpm 10.

```bash
pnpm install
```

```bash
pnpm check
```

**Try everything with no Telegram account.** `dev-stack` runs the real server against a local fake of the Telegram Bot API, with a small control API so you can play the friend:

```bash
pnpm --filter @homing/server exec tsx scripts/dev-stack.ts
```

```bash
VITE_HOMING_SERVER=http://127.0.0.1:8787 pnpm --filter @homing/glasses dev
```

Open http://127.0.0.1:5173 in a browser for the preview lens, or run it in the Even Hub simulator:

```bash
pnpm --filter @homing/glasses exec evenhub-simulator http://127.0.0.1:5173 --automation-port 9898
```

Then run the whole flow on the simulated lens: pairing, invite, the friend sharing and moving, a reply, CLOSE, and the share ending. Screenshots of every step go to `private/evidence/sim-e2e/`:

```bash
node scripts/sim-e2e.mjs
```

**With your real bot:** copy `apps/server/.env.example` to `apps/server/.env`, put your bot token in it, then:

```bash
pnpm --filter @homing/server dev
```

**On real G2:** serve the app on your network, then scan the QR code with the Even Realities app (developer mode on):

```bash
pnpm --filter @homing/glasses exec evenhub qr --url http://<your-computer-ip>:5173
```

## Deploy

See [deploy/README.md](deploy/README.md). In short:
1. run `server-setup.sh` once on the server;
2. put the bot token in `/etc/homing/homing.env`;
3. run `deploy/scripts/release.sh user@server your.domain`;
4. package the glasses app with `HOMING_SERVER=https://your.domain pnpm --filter @homing/glasses pack`.

## Extend it

- **Add a quick reply:** add an entry to `QUICK_REPLIES` in `packages/core/src/replies.ts`. The lens picker and the server's allow-list both read it.
- **Change what the lens says:** `lensText()` in `packages/core/src/view.ts`. Its tests keep every line short enough for the lens.
- **Add a menu action:** add it to `menu()` and `onMenu()` in `apps/glasses/src/controller.ts`.
- **Use another speech-to-text provider:** set `STT_API_BASE`, `STT_API_KEY` and `STT_MODEL`. Any OpenAI-compatible `/audio/transcriptions` endpoint works.

## Repository layout

```
apps/
  glasses/    Even Hub app (WebView): controller, G2 + browser lenses, companion page, pack script
  server/     Telegram bot + HTTP API; test/ has the fake Bot API, integration and security tests
  web/        landing page
packages/
  core/       geometry, lens view model, replies, demo walk, API types
deploy/       systemd service, Caddy, setup / release / backup / restore / verify scripts
scripts/      sim-e2e.mjs: end-to-end run in the Even Hub simulator
docs/         screenshots
audit.md  AI_USAGE.md  LICENSE
```

## Limitations

- **Tested in the Even Hub simulator, not yet on G2 hardware.** The simulator has no location service, IMU or real Bluetooth timing. On hardware, your position comes from the phone through the SDK's location API; that path is written to the documented API but hasn't run on a device yet. Sharing your own Telegram live location works in both.
- **The arrow follows the way you walk, not your head.** When you stand still it switches to north-up. Turning the arrow with your head needs the G2 IMU, which was not testable without hardware.
- **GPS is GPS.** Indoors it can be 20 to 50 m off. The lens shows the combined accuracy (±m), and the CLOSE state tells you to look up rather than pretending to be precise.
- **Telegram limits.** A live location lasts at most what the friend chose (15 minutes to 8 hours, or until they stop). Friends must open the invite link once, so that the bot is allowed to message them back.
- **Voice replies need a speech-to-text API key on the server.** Without one, quick replies still work.
- **No third-party security review** (see [audit.md](audit.md)).

## Credits and licence

- Built with the [Even Hub SDK](https://www.npmjs.com/package/@evenrealities/even_hub_sdk), CLI and simulator by Even Realities. The project started from the official [minimal template](https://github.com/even-realities/evenhub-templates).
- Uses the [Telegram Bot API](https://core.telegram.org/bots/api).
- Tooling: TypeScript, Vite, esbuild, Vitest, ESLint, jsdom.
- No fonts or design kits are bundled; the pages use system fonts.
- Everything in this repository was written during the hackathon, from 29 November 2026. Nothing existed before 23 November.
- How AI was used: [AI_USAGE.md](AI_USAGE.md).
- Licence: [MIT](LICENSE).
