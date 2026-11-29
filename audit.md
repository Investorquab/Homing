# Internal security audit

This is an **internal** attack audit of Homing, done by the team that built it. No third party has reviewed it.

**What was attacked:**
- the source code;
- the running server, against a local stand-in for the Telegram Bot API;
- the real glasses app inside the Even Hub simulator.

**How:** every attack below was written down first and then run. Each confirmed issue got a fix and a regression test, and was attacked again after the fix.

There was no live deployment when this audit ran, so no production server was attacked.

| | |
|---|---|
| Date | 29 November 2026 |
| Commit audited | the commit that adds this file |
| Test counts | 79 automated tests: 30 core, 13 glasses app, 36 server, including 9 security tests in `apps/server/test/security.test.ts` |
| End-to-end | `scripts/sim-e2e.mjs`: 8 checks, all PASS, in Even Hub simulator 0.9.5 with SDK 0.0.16 |
| Dependencies | `pnpm audit`: no known vulnerabilities, after upgrading the dev tooling (see below) |

## Summary

| Area | Checks | Result | Notes |
|---|---|---|---|
| Leaks | secrets in the working tree and all 27 commits up to this report; the built glasses bundle | ✅ | The only hits are fake test tokens (`tok_…`) in a test file |
| Pairing and identity | code guessing, code reuse, token handed out twice, token guessing, the token comparison | ✅ after F-1 | F-1 fixed |
| Who sees whom | wearer B reading or messaging wearer A's friend; using someone else's invite; strangers sharing locations; forwarded locations | ✅ after F-4 | Wearer isolation held from the start |
| Privacy promises | positions on disk, positions after a share ends or expires, `/stop`, `/forget`, restarts | ✅ | Tested in `app.test.ts` › privacy |
| Abuse and cost | rate limits, the X-Forwarded-For header, devices per account, speech-to-text spend, body sizes, slow clients | ✅ after F-2, F-3, F-5 | |
| Web | path traversal on static files, CORS, security headers, bad JSON, oversized bodies | ✅ | |
| Dependencies | `pnpm audit` | ✅ after upgrade | Advisories were in dev tooling only (vite, vitest, esbuild), never in production code |

**Result:** 5 findings, all fixed and re-tested. The worst possible impact, before F-1 was fixed:
1. An attacker guesses the 6-digit code that someone's glasses are showing, and pairs those glasses to the attacker's Telegram account.
2. Any friend the victim then invites from the app is linked to the attacker's account.
3. The attacker can then see that friend's live location on another pair of glasses.

## Threat model

**Promises the product makes** (README, landing page, bot messages):

1. Only the person who invited your friend sees them, on their own glasses.
2. Positions are kept in memory only, and are deleted the moment a live location ends, is stopped or expires.
3. Nothing about a position or a message's text is written to disk.
4. `/stop` ends being found now. `/forget` deletes everything about you.
5. A voice reply is never sent until the wearer confirms it on the lens.
6. The glasses can only send one of the preset replies, or a confirmed transcript, and only to a friend who is sharing with them right now.

**Attackers assumed:**
- **An anonymous Telegram user:** knows the bot's username and can send it anything.
- **A malicious wearer:** has their own paired glasses and a valid token.
- **An anonymous web client:** can reach the HTTPS API.
- **A judge reading the public repository.**

**Trusted:**
- Telegram: updates arrive by long polling, so there is no webhook to forge.
- The server's operator.
- The Even Realities app's WebView.

## Pairing and identity

- **Code guessing through the bot (F-1).** Before the fix, the bot accepted unlimited code attempts. Now it allows 5 wrong codes per Telegram account in 10 minutes, and then refuses every code, even the right one.
  - Test: `F-1 pairing codes cannot be brute-forced through the bot`.
- **Token handed out once.** The pairing result is deleted the moment the glasses read it, so a second read returns `expired`, and a used code can't be reused by someone else.
  - Test: `app.test.ts` › `pairs the glasses through the bot, and hands the token out exactly once`.
- **Token strength and storage.** Device tokens are 32 random bytes. Only their SHA-256 hash is stored, and they are compared in constant time.
  - Tests: forged and missing tokens get 401 (`rejects the API without a token`), and the token never appears in the data file (`never writes a position to disk`).

## Who sees whom

- **Wearer B can't read or message wearer A's friend**, even using the friend's share id from A's view. It held from the start.
  - Test: `held: one wearer cannot see or message another wearer's friend`.
- **Using someone else's invite** only makes you that wearer's *friend*. It never makes you their wearer.
  - Test: `does not let Bob use Alice's invite to become her wearer`.
- **Strangers' live locations are ignored.** The bot answers them with "Homing only shows your location to someone who invited you".
  - Test: `ignores live locations from people nobody invited`.
- **Forwarded locations (F-4).** A friend who forwarded someone else's location was shown at that other place. Forwarded messages are now ignored.
  - Test: `F-4 a forwarded location is not taken as the sender's own position`.
- **Friend ids** sent to the glasses are random share ids, not Telegram user ids.
  - Test: `shows the friend's live location and my own on the lens`.

## Privacy promises

- **No positions on disk.** After a full session, the data file contains no `lat`, `lon` or coordinates, and no token.
  - Test: `never writes a position to disk`.
  - The server's `verify.sh` checks this again on a live server.
- **Deleted when sharing stops.** The moment Telegram reports the stop (an edit without `live_period`), the share is deleted and the number of positions held in memory drops by one.
  - Test: `forgets the friend's position the moment they stop sharing`.
  - Simulator check: `lens went back to "No one is sharing" once the share ended`.
- **Expiry.** A live period that runs out, and a pinned location after 10 minutes, are both removed.
  - Tests: `forgets a live location when its live period runs out` and `shows a pinned (non-live) location for 10 minutes only`.
- **`/stop` and `/forget` work, and survive a restart.** Pairings persist across a restart; positions don't.
  - Tests: `lets the friend /stop being found`, `/forget deletes the wearer's pairing` and `keeps pairings across a restart but no positions`.
- **Voice is confirmed first.** Transcription returns text only; nothing reaches Telegram until a separate reply request.
  - Tests: `transcribes a voice reply but does not send it until confirmed` (server) and `records a voice reply, shows it for confirmation, and only sends on tap` (app).

## Abuse and cost

- **Forged X-Forwarded-For (F-2).** Rate limits used the first X-Forwarded-For entry, which the client writes, so limits could be dodged whenever the app was reached directly. The header is now trusted only from a loopback peer (the bundled Caddy proxy), and only its last entry, which the proxy appended.
  - Test: `F-2 rate limits cannot be dodged with a forged X-Forwarded-For`.
- **Unlimited devices (F-3).** One Telegram account could pair unlimited glasses, and each pair had its own voice limit, so speech-to-text spend could be multiplied. Now:
  - an account keeps at most 5 paired devices;
  - voice and reply limits are counted per Telegram account.
  - Tests: `F-3 …` (two tests).
- **Slow clients (F-5).** No request or header timeouts were set. They now are: 30 s per request and 15 s for headers.
  - Test: `F-5 slow clients cannot hold connections open forever`.
- **Body limits.** JSON bodies are capped at 8 KB and voice clips at 20 s of audio. Clips that are too short or too long are refused.
  - Tests: `rejects bad JSON and oversized bodies` and `rejects voice clips that are too short or too long`.
- **Pairing requests** are limited per IP.
  - Test: `rate-limits pairing requests per IP`.

## Web

- **Path traversal.** `/app/..%2f..%2f..%2fetc%2fpasswd` does not escape the app folder.
  - Test: `serves the glasses app and blocks path traversal`.
- **CORS** allows any origin, on purpose: the Even app's WebView has no predictable origin. This can't be abused for cross-site request forgery, because the API uses bearer tokens, never cookies.
- **Headers.** Every response carries `nosniff`, `no-referrer` and `X-Frame-Options: DENY`; Caddy adds HSTS. The server's `verify.sh` checks them on a live server.

## Findings

| ID | Severity | What was wrong, and its impact | Fix | Re-verified |
|---|---|---|---|---|
| F-1 | High | Unlimited code attempts through the bot let a Telegram account take over someone's pending pairing, and then see the friends that victim invited from the app | 5 wrong codes per account per 10 minutes, then every code is refused · commit `1c46322` | exploit test fails before, passes after |
| F-2 | Medium | Rate limits trusted a client-written X-Forwarded-For when reached without the proxy | trust the header only from loopback, and use only its last entry · `e6003e3` | unit test |
| F-3 | Medium | Unlimited devices per account multiplied voice (paid speech-to-text) and reply limits | at most 5 devices per account; limits per account · `1c46322`, `e6003e3` | two tests |
| F-4 | Low | A forwarded location was shown as the forwarder's own position | ignore forwarded location messages · `1c46322` | test |
| F-5 | Low | No HTTP request or header timeouts | 30 s request, 15 s header, 5 s keep-alive · `e6003e3` | test |

**Dependency advisories:** `pnpm audit` reported 16 advisories in dev tooling (vite, vitest and its worker pool, esbuild). None of these packages ships in the production server or the glasses bundle. All 16 were cleared by upgrading in `bbcfd00`.

## Limitations

- **No live deployment yet.** HTTPS, the proxy, the systemd hardening and backups are covered by `deploy/scripts/verify.sh`, which has to be run on the real server.
- **Not tested against the real Telegram.** The server was tested against a local stand-in that follows the Bot API's documented shapes. The real-network run happens at deployment.
- **No real G2 hardware.** The simulator does not emulate location, the IMU or Bluetooth timing.
- **No third-party review**, no fuzzing campaign, and no load testing.
- **Group chats.** A linked friend who also shares a live location in a group that the bot is in (with privacy mode turned off) is shown to their wearer. That is the same consent they gave by opening the invite. This path wasn't tested beyond the code review.
