import { describe, expect, it } from 'vitest'
import { BACKLIGHT, cap, MAX_LIGHT, mix, palette, toLch, toRgb, type LCH, type RGB } from './ambient'

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const contrast = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
const of = (...xs: [string, number][]) => xs.map(([h, w]) => [toLch(hex(h)), w] as [LCH, number])
const t = BACKLIGHT

describe('colour', () => {
  it('goes to OKLCH and back', () => {
    for (const h of ['#2f5d50', '#e3695c', '#64748b', '#f6f3ec', '#161513']) toRgb(toLch(hex(h))).forEach((v, i) => expect(v).toBeCloseTo(hex(h)[i], 3))
  })

  it('fits a colour sRGB cannot show by lowering its chroma, not by shifting its hue', () => {
    const [l, c, h] = toLch(toRgb([0.5, 0.4, 20]))
    expect([l, h]).toEqual([expect.closeTo(0.5, 2), expect.closeTo(20, 0)])
    expect(c).toBeLessThan(0.4)
  })

  it('mixes red and green to yellow, not grey', () => expect(mix(toLch(hex('#ff0000')), toLch(hex('#00ff00')), 0.5)[1]).toBeGreaterThan(0.1))
})

describe('palette', () => {
  it('scores, not averages: a vivid quarter beats a grey half', () => {
    // The sample's spending: Rent in slate, Food amber, Dining out orange, Entertainment teal.
    const [first, second] = palette(of(['#64748b', 0.48], ['#ca8a04', 0.27], ['#ea580c', 0.13], ['#0d9488', 0.03]), true, t)
    expect(first[2]).toBeCloseTo(toLch(hex('#ca8a04'))[2], 0)
    expect(second[2]).toBeCloseTo(toLch(hex('#ea580c'))[2], 0)
  })

  it('lights a grey, white or black picture in warm grey', () => {
    for (const h of ['#808080', '#f4f4f2', '#141210', '#64748b']) {
      const [[, c, hue]] = palette(of([h, 1]), true, t)
      expect(c).toBeLessThanOrEqual(0.035)
      expect(hue).toBe(70)
    }
  })

  it('falls back to the warm stage light without colours', () => expect(palette([], true, t)[0][2]).toBe(75))

  it('fills four colours from one, around its hue', () => {
    const p = palette(of(['#16a34a', 1]), true, t)
    expect(p).toHaveLength(4)
    for (const [, , h] of p) expect(Math.abs(((h - p[0][2] + 540) % 360) - 180)).toBeLessThanOrEqual(55)
  })

  it('keeps glows rich but calm, and tints pale', () => {
    for (const [l, c] of palette(of(['#ff0033', 1], ['#0047ff', 1], ['#f1c27d', 1], ['#1c1917', 1]), true, t)) {
      expect(l).toBeGreaterThanOrEqual(t.lightness[0])
      expect(l).toBeLessThanOrEqual(t.lightness[1])
      expect(c).toBeLessThanOrEqual(t.chroma)
    }
    for (const [l, c] of palette(of(['#ff0033', 1]), false, t)) expect([l, c <= 0.035]).toEqual([t.tint, true])
  })

  it('never lights the ground past 4.5:1 for body text, labels at 70% included, even at full strength', () => {
    for (let h = 0; h < 360; h += 10)
      for (const [l, c] of [[0.9, 0.3], [0.5, 0.2], [0.6, 0.05]]) {
        const glow = toRgb(palette([[[l, c, h], 1]], true, t)[0])
        for (const ink of ['#ebe5d8', '#fbfaf9'])
          for (const a of [1, 0.7]) {
            const text = hex(ink).map((v, i) => a * v + (1 - a) * glow[i]) as RGB // the label's opacity, blended as browsers do
            expect(contrast(glow, text), `hue ${h}, ${ink} at ${a}`).toBeGreaterThanOrEqual(4.5)
          }
      }
  })
})

describe('cap', () => {
  it('keeps 70% labels at 4.5:1 over glows added up (lighter), every hue, and all but leaves a single glow alone', () => {
    for (let h = 0; h < 360; h += 10)
      for (const [l, c] of [[0.9, 0.3], [0.5, 0.2], [0.6, 0.05]]) {
        const one = toRgb(palette([[[l, c, h], 1]], true, t)[0]).map((v) => Math.round(v * 255))
        const d = new Uint8ClampedArray([1, 2, 3].flatMap((n) => [...one.map((v) => v * n * 0.95), 255])) // blobs at their centre's 0.95 each
        const single = [...d.slice(0, 3)]
        cap(d, MAX_LIGHT)
        for (let i = 0; i < d.length; i += 4) {
          const glow = [0, 1, 2].map((k) => d[i + k] / 255) as RGB
          for (const ink of ['#ebe5d8', '#fbfaf9']) {
            const text = hex(ink).map((v, k) => 0.7 * v + 0.3 * glow[k]) as RGB
            expect(contrast(glow, text), `hue ${h}, ${i / 4 + 1} blobs, ${ink}`).toBeGreaterThanOrEqual(4.5)
          }
        }
        d.slice(0, 3).forEach((v, k) => expect(single[k] - v).toBeLessThanOrEqual(3)) // a single glow keeps its colour
      }
  })
})
