// Every setting comes from the environment (see .env.example).
// Nothing secret is ever logged: the token is only used to build URLs.

export interface Config {
  botToken: string
  telegramApiBase: string
  host: string
  port: number
  dataDir: string
  /** where the built glasses app lives, served at /app/ (optional) */
  glassesDist: string | null
  /** landing page folder, served at / (optional) */
  webDist: string | null
  stt: { base: string; key: string; model: string } | null
  /** how long a pinned (non-live) location stays on the lens */
  pinTtlMs: number
  /** Telegram long-poll timeout in seconds */
  pollTimeoutS: number
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name]?.trim()
  if (!v) throw new Error(`Missing ${name}. Copy apps/server/.env.example to .env and fill it in.`)
  return v
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const sttKey = env.STT_API_KEY?.trim()
  const port = Number(env.PORT ?? 8787)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('PORT must be a port number')
  return {
    botToken: required(env, 'TELEGRAM_BOT_TOKEN'),
    telegramApiBase: (env.TELEGRAM_API_BASE?.trim() || 'https://api.telegram.org').replace(/\/+$/, ''),
    host: env.HOST?.trim() || '127.0.0.1',
    port,
    dataDir: env.DATA_DIR?.trim() || './data',
    glassesDist: env.GLASSES_DIST?.trim() || null,
    webDist: env.WEB_DIST?.trim() || null,
    stt: sttKey
      ? {
          base: (env.STT_API_BASE?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
          key: sttKey,
          model: env.STT_MODEL?.trim() || 'whisper-large-v3-turbo',
        }
      : null,
    pinTtlMs: 10 * 60_000,
    pollTimeoutS: Number(env.TELEGRAM_POLL_TIMEOUT ?? 25),
  }
}
