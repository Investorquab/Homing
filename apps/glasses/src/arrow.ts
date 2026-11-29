// Draws the arrow (and the other big glyphs) for the lens. The same drawing
// goes to the G2 as a PNG and to the browser preview canvas. Thick, flat,
// high-contrast shapes: the display is 4-bit green and read at a glance.

import type { ArrowSpec } from './lens.js'

export const ARROW_W = 176
export const ARROW_H = 144

export interface Palette {
  on: string
  dim: string
  bg: string
}

/** On the glasses: greyscale, which the display shows as shades of green. */
export const LENS_PALETTE: Palette = { on: '#ffffff', dim: '#7a7a7a', bg: '#000000' }

function arrowPath(ctx: CanvasRenderingContext2D, size: number) {
  // An arrow pointing up, centred on (0,0).
  const s = size / 2
  ctx.beginPath()
  ctx.moveTo(0, -s)
  ctx.lineTo(s * 0.72, s * 0.05)
  ctx.lineTo(s * 0.26, s * 0.05)
  ctx.lineTo(s * 0.26, s * 0.95)
  ctx.lineTo(-s * 0.26, s * 0.95)
  ctx.lineTo(-s * 0.26, s * 0.05)
  ctx.lineTo(-s * 0.72, s * 0.05)
  ctx.closePath()
}

export function drawArrow(ctx: CanvasRenderingContext2D, spec: ArrowSpec, palette: Palette = LENS_PALETTE, w = ARROW_W, h = ARROW_H): void {
  const ON = palette.on
  const DIM = palette.dim
  ctx.save()
  ctx.clearRect(0, 0, w, h)
  if (palette.bg !== 'transparent') {
    ctx.fillStyle = palette.bg
    ctx.fillRect(0, 0, w, h)
  }
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) / 2 - 4
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  switch (spec.type) {
    case 'arrow': {
      // Outer ring for orientation.
      ctx.strokeStyle = DIM
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
      if (spec.mode === 'north') {
        // North-up: mark north on the ring so it is clear this is a compass.
        ctx.fillStyle = ON
        ctx.font = 'bold 22px sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('N', cx, cy - r + 14)
      } else {
        // Relative: a small tick at the top = the way you walk.
        ctx.fillStyle = ON
        ctx.beginPath()
        ctx.moveTo(cx, cy - r - 2)
        ctx.lineTo(cx - 9, cy - r + 12)
        ctx.lineTo(cx + 9, cy - r + 12)
        ctx.closePath()
        ctx.fill()
      }
      ctx.translate(cx, cy)
      ctx.rotate((spec.deg * Math.PI) / 180)
      ctx.fillStyle = ON
      arrowPath(ctx, r * 1.45)
      ctx.fill()
      break
    }
    case 'close': {
      ctx.strokeStyle = ON
      for (const [rad, lw] of [
        [r, 6],
        [r * 0.62, 6],
        [r * 0.26, 0],
      ] as const) {
        if (lw === 0) {
          ctx.fillStyle = ON
          ctx.beginPath()
          ctx.arc(cx, cy, rad, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.lineWidth = lw
          ctx.beginPath()
          ctx.arc(cx, cy, rad, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
      // A notch on the outer ring toward the friend.
      ctx.translate(cx, cy)
      ctx.rotate((spec.deg * Math.PI) / 180)
      ctx.fillStyle = ON
      ctx.beginPath()
      ctx.moveTo(0, -r - 2)
      ctx.lineTo(-14, -r + 20)
      ctx.lineTo(14, -r + 20)
      ctx.closePath()
      ctx.fill()
      break
    }
    case 'radar': {
      ctx.strokeStyle = DIM
      ctx.lineWidth = 3
      for (const k of [1, 0.66, 0.33]) {
        ctx.beginPath()
        ctx.arc(cx, cy, r * k, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = ON
      ctx.beginPath()
      ctx.arc(cx, cy, 8, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    case 'question': {
      ctx.strokeStyle = DIM
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = ON
      ctx.font = 'bold 84px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('?', cx, cy + 4)
      break
    }
    case 'mic': {
      ctx.fillStyle = ON
      const bw = 30
      ctx.beginPath()
      ctx.roundRect(cx - bw / 2, cy - 46, bw, 62, 15)
      ctx.fill()
      ctx.strokeStyle = ON
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.arc(cx, cy - 4, 30, 0, Math.PI)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy + 26)
      ctx.lineTo(cx, cy + 46)
      ctx.stroke()
      break
    }
  }
  ctx.restore()
}

/** Render a spec to PNG bytes for `updateImageRawData`. */
export async function arrowPng(spec: ArrowSpec): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = ARROW_W
  canvas.height = ARROW_H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2d canvas unavailable')
  drawArrow(ctx, spec)
  const blob: Blob = await new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('toBlob failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}
