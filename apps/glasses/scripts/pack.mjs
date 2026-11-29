// Build and package Homing as an .ehpk for the Even Hub.
// Usage: HOMING_SERVER=https://homing.example.com pnpm --filter @homing/glasses pack
// The server origin is baked into the build and is the only host the
// app may call (the network whitelist in the packaged app.json).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const server = (process.env.HOMING_SERVER ?? '').trim().replace(/\/+$/, '')
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(server)) {
  console.error('Set HOMING_SERVER to your server origin, for example HOMING_SERVER=https://homing.example.com')
  process.exit(1)
}
const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
for (const p of manifest.permissions) if (p.name === 'network') p.whitelist = [server]
const dir = mkdtempSync(join(tmpdir(), 'homing-pack-'))
const packed = join(dir, 'app.json')
writeFileSync(packed, JSON.stringify(manifest, null, 2))

execFileSync('npx', ['vite', 'build'], { stdio: 'inherit', env: { ...process.env, VITE_HOMING_SERVER: server } })
execFileSync('npx', ['evenhub', 'pack', packed, 'dist', '--sdk-ver', '0.0.16', '-o', 'homing.ehpk'], { stdio: 'inherit' })
console.log(`Packed homing.ehpk for ${server}`)
