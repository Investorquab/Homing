import { startApp } from './app.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const app = await startApp(config)

const shutdown = async (signal: string) => {
  console.log(`[homing] ${signal}: shutting down`)
  await app.stop()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
