import './style.css'
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { Api, defaultServer } from './api.js'
import { mountCompanion } from './companion.js'
import { HomingApp } from './controller.js'
import { EvenGlasses } from './even.js'
import type { Glasses } from './lens.js'
import { PreviewGlasses } from './preview.js'

/**
 * Inside the Even app (and the simulator) the page runs in a Flutter WebView
 * that injects `flutter_inappwebview`; the SDK sends every call through it.
 * In a plain browser the SDK still builds a bridge object but nothing
 * answers, so we check for the native handler instead of trusting the bridge.
 */
function hasNativeHost(): boolean {
  return typeof (window as unknown as { flutter_inappwebview?: unknown }).flutter_inappwebview !== 'undefined'
}

async function findBridge(timeoutMs: number) {
  // The handler can be injected a moment after load.
  const end = Date.now() + timeoutMs
  while (!hasNativeHost() && Date.now() < end) await new Promise(r => setTimeout(r, 100))
  if (!hasNativeHost()) return null
  return Promise.race([waitForEvenAppBridge(), new Promise<null>(ok => setTimeout(() => ok(null), timeoutMs))])
}

async function boot() {
  const appRoot = document.getElementById('app')!
  const lensHost = document.getElementById('lens')!
  const bridge = await findBridge(1500)
  console.log(`[homing] host: ${bridge ? 'even' : 'browser preview'}`)
  let glasses: Glasses
  if (bridge) {
    glasses = new EvenGlasses(bridge)
    document.body.dataset.host = 'even'
    lensHost.remove()
  } else {
    glasses = new PreviewGlasses(lensHost)
    document.body.dataset.host = 'preview'
  }
  const app = new HomingApp(glasses, new Api(defaultServer()))
  mountCompanion(appRoot, app, { preview: glasses.kind === 'preview', lensHost: glasses.kind === 'preview' ? lensHost : null })
  await app.start()
}

void boot()
