// The real G2, through the Even Hub bridge.
// One page at a time; the layout is rebuilt only when the page kind
// changes, otherwise text is upgraded in place and the arrow image is
// resent only when it visibly changed (BLE is slow).

import {
  AppLocationAccuracy,
  AudioInputSource,
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { ARROW_H, ARROW_W, arrowPng } from './arrow.js'
import { arrowKey, type Fix, type Glasses, type Input, type MenuItem, type Page } from './lens.js'

const ID = { input: 1, arrow: 2, main: 3, hint: 4, title: 5, list: 6, body: 7 } as const

function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  // CLICK_EVENT is 0 and protobuf omits zero values: resolve it inside the envelope.
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

function menuOf(items: MenuItem[]): MenuContainerProperty | undefined {
  if (items.length === 0) return undefined
  return new MenuContainerProperty({ menuItems: items.slice(0, 10).map(i => new MenuItemProperty({ itemName: i.label, itemID: i.id })) })
}

export class EvenGlasses implements Glasses {
  readonly kind = 'even' as const
  private created = false
  private layout = ''
  private text = new Map<number, string>()
  private arrow = ''
  private imageQueue: Promise<unknown> = Promise.resolve()
  private listeners: ((i: Input) => void)[] = []
  private micOn = false
  private onPcm: ((c: Uint8Array) => void) | null = null

  constructor(private readonly bridge: EvenAppBridge) {
    bridge.onEvenHubEvent(event => {
      const menuId = event.menuItemClickEvent?.itemID
      if (menuId !== undefined) return this.emit({ type: 'menu', id: menuId })

      if (event.audioEvent?.audioPcm && this.micOn && this.onPcm) {
        this.onPcm(event.audioEvent.audioPcm)
        return
      }

      const sys = event.sysEvent?.eventType
      if (sys === OsEventTypeList.LONG_PRESS_EVENT) return this.emit({ type: 'hold' })
      if (sys === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) return this.emit({ type: 'release' })
      if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) return this.emit({ type: 'exit' })
      if (sys === OsEventTypeList.IMU_DATA_REPORT || sys === OsEventTypeList.FOREGROUND_ENTER_EVENT || sys === OsEventTypeList.FOREGROUND_EXIT_EVENT) return

      const list = event.listEvent
      if (list) {
        const t = eventTypeOf(list)
        if (t === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.emit({ type: 'double' })
        if (t === OsEventTypeList.CLICK_EVENT) return this.emit({ type: 'select', index: list.currentSelectItemIndex ?? 0 })
        return
      }
      const sysType = eventTypeOf(event.sysEvent)
      const textType = eventTypeOf(event.textEvent)
      if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) return this.emit({ type: 'double' })
      if (textType === OsEventTypeList.SCROLL_TOP_EVENT) return this.emit({ type: 'up' })
      if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) return this.emit({ type: 'down' })
      if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) return this.emit({ type: 'tap' })
    })
  }

  private emit(i: Input) {
    for (const l of this.listeners) l(i)
  }

  onInput(cb: (input: Input) => void): void {
    this.listeners.push(cb)
  }

  private containers(page: Page) {
    if (page.kind === 'card') {
      return {
        containerTotalNum: 4,
        textObject: [
          new TextContainerProperty({ xPosition: 0, yPosition: 0, width: 576, height: 288, borderWidth: 0, paddingLength: 0, containerID: ID.input, containerName: 'input', content: ' ', isEventCapture: 1 }),
          new TextContainerProperty({ xPosition: 204, yPosition: 20, width: 364, height: 220, borderWidth: 0, paddingLength: 4, containerID: ID.main, containerName: 'main', content: page.main, isEventCapture: 0 }),
          new TextContainerProperty({ xPosition: 12, yPosition: 248, width: 556, height: 36, borderWidth: 0, paddingLength: 4, containerID: ID.hint, containerName: 'hint', content: page.hint, isEventCapture: 0, textColor: 2 }),
        ],
        imageObject: [new ImageContainerProperty({ xPosition: 16, yPosition: 56, width: ARROW_W, height: ARROW_H, containerID: ID.arrow, containerName: 'arrow' })],
      }
    }
    if (page.kind === 'list') {
      return {
        containerTotalNum: 2,
        textObject: [new TextContainerProperty({ xPosition: 12, yPosition: 6, width: 552, height: 40, borderWidth: 0, paddingLength: 4, containerID: ID.title, containerName: 'title', content: page.title, isEventCapture: 0 })],
        listObject: [
          new ListContainerProperty({
            xPosition: 12,
            yPosition: 50,
            width: 552,
            height: 232,
            borderWidth: 0,
            paddingLength: 4,
            containerID: ID.list,
            containerName: 'list',
            isEventCapture: 1,
            itemContainer: new ListItemContainerProperty({ itemCount: page.items.length, itemWidth: 540, isItemSelectBorderEn: 1, itemName: page.items }),
          }),
        ],
      }
    }
    return {
      containerTotalNum: 1,
      textObject: [new TextContainerProperty({ xPosition: 0, yPosition: 0, width: 576, height: 288, borderWidth: 0, paddingLength: 16, containerID: ID.body, containerName: 'body', content: page.text, isEventCapture: 1 })],
    }
  }

  private layoutKey(page: Page, menu: MenuItem[]): string {
    const m = menu.map(i => `${i.id}:${i.label}`).join('|')
    if (page.kind === 'list') return `list:${page.title}:${page.items.join('|')}:${m}`
    return `${page.kind}:${m}`
  }

  async show(page: Page, menu: MenuItem[]): Promise<void> {
    const key = this.layoutKey(page, menu)
    if (key !== this.layout || !this.created) {
      const spec = { ...this.containers(page), menuObject: menuOf(menu) }
      if (!this.created) {
        await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(spec))
        this.created = true
      } else {
        await this.bridge.rebuildPageContainer(new RebuildPageContainer(spec))
      }
      this.layout = key
      this.text.clear()
      this.arrow = ''
      if (page.kind === 'card') {
        this.text.set(ID.main, page.main)
        this.text.set(ID.hint, page.hint)
      }
      if (page.kind === 'text') this.text.set(ID.body, page.text)
    }
    if (page.kind === 'card') {
      await this.setText(ID.main, 'main', page.main)
      await this.setText(ID.hint, 'hint', page.hint)
      const k = arrowKey(page.arrow)
      if (k !== this.arrow) {
        this.arrow = k
        const spec = page.arrow
        this.imageQueue = this.imageQueue
          .then(async () => {
            const bytes = await arrowPng(spec)
            await this.bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: ID.arrow, containerName: 'arrow', imageData: bytes }))
          })
          .catch(e => console.error('[homing] image update failed', e))
      }
    }
    if (page.kind === 'text') await this.setText(ID.body, 'body', page.text)
  }

  private async setText(id: number, name: string, content: string) {
    if (this.text.get(id) === content) return
    this.text.set(id, content)
    await this.bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: id, containerName: name, content }))
  }

  async startMic(onPcm: (chunk: Uint8Array) => void): Promise<boolean> {
    try {
      this.onPcm = onPcm
      this.micOn = true
      const ok = await this.bridge.audioControl(true, AudioInputSource.Glasses)
      if (!ok) this.micOn = false
      return ok
    } catch (e) {
      console.warn('[homing] mic unavailable', e)
      this.micOn = false
      return false
    }
  }

  async stopMic(): Promise<void> {
    this.micOn = false
    this.onPcm = null
    try {
      await this.bridge.audioControl(false)
    } catch {
      /* already stopped */
    }
  }

  async startLocation(onFix: (fix: Fix) => void): Promise<boolean> {
    try {
      if (typeof this.bridge.startAppLocationUpdates !== 'function') return false
      const ok = await this.bridge.startAppLocationUpdates({ accuracy: AppLocationAccuracy.High, intervalMs: 2000, distanceFilter: 2 })
      if (!ok) return false
      this.bridge.onAppLocationChanged(loc => {
        if (!loc) return
        onFix({
          lat: loc.latitude,
          lon: loc.longitude,
          ...(loc.accuracy !== undefined ? { accuracy: loc.accuracy } : {}),
          ...(loc.heading !== undefined && loc.heading >= 0 ? { heading: loc.heading } : {}),
          ...(loc.speed !== undefined && loc.speed >= 0 ? { speed: loc.speed } : {}),
        })
      })
      return true
    } catch (e) {
      // The simulator has no location service; on device this needs the `location` permission.
      console.warn('[homing] location unavailable', String(e))
      return false
    }
  }

  async getItem(key: string): Promise<string | null> {
    try {
      const v = await this.bridge.getLocalStorage(key)
      return v ? v : null
    } catch {
      return null
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.bridge.setLocalStorage(key, value)
  }

  async exit(): Promise<void> {
    await this.bridge.shutDownPageContainer(1)
  }
}
