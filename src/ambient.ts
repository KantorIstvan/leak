/**
 * The year story's backlight without React: colours in OKLCH, the palette a scene's picture gives, the lava light it
 * paints into a tiny canvas, the cap that keeps it under text, and the tunables. The why: docs/backlight-research.md.
 */

export type RGB = [r: number, g: number, b: number] // sRGB, 0..1
export type LCH = [l: number, c: number, h: number] // OKLCH, hue in degrees
/** What a scene's picture shows: its colours (any CSS colour), each with how much of the picture it covers. */
export type Light = [color: string, share: number][]

/** Every tunable of the backlight, fixed in BACKLIGHT. */
export interface Tune {
  intensity: number // strength of the light over its ground, 0..1
  saturation: number // chroma multiplier before clamping
  lightness: [number, number] // OKLCH lightness range of a glow on a dark ground
  chroma: number // most OKLCH chroma a glow keeps
  tint: number // OKLCH lightness of the tint on a light ground
  speed: number // drift speed; 1 = blobs rising and sinking over 16 to 40 s
  blur: number // CSS px of softness: the canvas gets a pixel per half of it, and the browser's stretch blurs it
  count: number // blobs in the lamp
  grain: number // opacity of the static grain over the light
  overscan: number // the light's box against the stage
  fade: number // ms, a palette changing in place
}

export const BACKLIGHT: Tune = { intensity: 0.7, blur: 48, count: 8, saturation: 1, lightness: [0.28, 0.38], chroma: 0.12, tint: 0.955, speed: 1, grain: 0.5, overscan: 1.16, fade: 800 }

// --- Colour -----------------------------------------------------------------

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
const LIN = Array.from({ length: 256 }, (_, i) => lin(i / 255))
const RAD = Math.PI / 180

export function toLch([r, g, b]: RGB): LCH {
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, Bb), (Math.atan2(Bb, A) / RAD + 360) % 360]
}

/** OKLCH to linear sRGB, unclamped: out of gamut when a channel leaves 0..1. */
function linear([L, C, h]: LCH): RGB {
  const a = C * Math.cos(h * RAD)
  const b = C * Math.sin(h * RAD)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

/** OKLCH to sRGB, lowering chroma until it fits, so hue and lightness stay (clipping channels would shift the hue). */
export function toRgb([L, C, h]: LCH): RGB {
  const fits = (c: number) => linear([L, c, h]).every((v) => v > -1e-4 && v < 1 + 1e-4)
  let [lo, hi] = [0, C]
  if (!fits(C)) for (let i = 0; i < 14; i++) [lo, hi] = fits((lo + hi) / 2) ? [(lo + hi) / 2, hi] : [lo, (lo + hi) / 2]
  return linear([L, fits(C) ? C : lo, h]).map((v) => gam(Math.min(1, Math.max(0, v)))) as RGB
}

/** Halfway colours in OkLab, so a change of palette never passes through grey. */
export function mix([l1, c1, h1]: LCH, [l2, c2, h2]: LCH, k: number): LCH {
  const a = c1 * Math.cos(h1 * RAD) * (1 - k) + c2 * Math.cos(h2 * RAD) * k
  const b = c1 * Math.sin(h1 * RAD) * (1 - k) + c2 * Math.sin(h2 * RAD) * k
  return [l1 + (l2 - l1) * k, Math.hypot(a, b), (Math.atan2(b, a) / RAD + 360) % 360]
}

// --- Palette ----------------------------------------------------------------

/** Below this OKLCH chroma a colour counts as grey: slate, near-white and near-black included. */
const NEUTRAL = 0.05
/** The light of scenes with no colour of their own, or that tell no good or bad: warm, like a stage's. */
export const WARM: LCH[] = [
  [0.78, 0.07, 75],
  [0.7, 0.08, 45],
  [0.75, 0.07, 95],
  [0.62, 0.06, 20],
]
/** How a missing colour is made from one there is: hue turned, a little darker or lighter, a little less vivid. */
const NEAR: [dh: number, dl: number, kc: number][] = [
  [28, -0.05, 0.9],
  [-24, 0.04, 0.8],
  [55, -0.08, 0.7],
  [-50, 0, 0.75],
]
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

/** A colour as light on its ground: on a dark one clamped into the glow's range, on a light one a tint of the paper. */
export function tone([L, C, h]: LCH, dark: boolean, t: Tune): LCH {
  return dark ? [Math.min(t.lightness[1], Math.max(t.lightness[0], L)), Math.min(t.chroma, C * t.saturation), h] : [t.tint, Math.min(0.035, C * t.saturation * 0.4), h]
}

/**
 * The colours a scene's light is made of, strongest first, toned for its ground. Material's Score on what the picture
 * shows (70 · share + chroma against 48, chroma in HCT-like units: OKLCH × 400); greys count only when nothing else is
 * there, and then light as a warm grey; no two hues within 20°; filled up to `n` with neighbours of the hues found.
 */
export function palette(light: [LCH, number][], dark: boolean, t: Tune, n = 4): LCH[] {
  const total = light.reduce((s, [, w]) => s + w, 0) || 1
  const score = ([[, c], w]: [LCH, number]) => 70 * (w / total) + (c * 400 - 48) * (c * 400 < 48 ? 0.1 : 0.3)
  const picked: LCH[] = []
  for (const [c] of light.filter(([[, c], w]) => c >= NEUTRAL && w > 0).sort((a, b) => score(b) - score(a))) if (picked.every((p) => hueGap(p[2], c[2]) >= 20)) picked.push(c)
  if (!picked.length) {
    const grey = [...light].sort((a, b) => b[1] - a[1])[0]?.[0]
    picked.push(...(grey ? [[grey[0], 0.035, 70] as LCH] : WARM))
  }
  for (let i = 0, base = picked.length; picked.length < n; i++) {
    const [L, C, h] = picked[i % base]
    const [dh, dl, kc] = NEAR[i % NEAR.length]
    picked.push([L + dl, C * kc, (h + dh + 360) % 360])
  }
  return picked.slice(0, n).map((c) => tone(c, dark, t))
}

// --- Painting ---------------------------------------------------------------

/** A scene's light: the ground it lies on and the five colours of its blobs (toned already). */
export interface Palette {
  bg: RGB
  c: LCH[]
}

/** A fixed pseudo-random number in 0..1 for blob `i`, draw `k`: the same lamp on every visit, and in screenshots. */
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return x - Math.floor(x)
}

/**
 * The lava light at `s` seconds into a w × h canvas (the light's box): the ground, then at `strength` the lamp's bulb
 * glowing up from below and `count` blobs added up ('lighter') that rise and sink, sway and breathe, and a vignette. On paper the blobs lie
 * over each other instead: tints added up would make a white hotspot.
 */
export function paintLava(g: CanvasRenderingContext2D, w: number, h: number, pal: Palette, s: number, count: number, strength = 1) {
  const [r0, g0, b0] = pal.bg
  const dark = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0 < 0.5
  const rgb = pal.c.map((c) => toRgb(c).map((v) => Math.round(v * 255)).join(','))
  const m = Math.min(w, h)
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = `rgb(${pal.bg.map((v) => Math.round(v * 255)).join(',')})`
  g.fillRect(0, 0, w, h)
  g.globalAlpha = strength
  const bulb = g.createRadialGradient(w / 2, h * 1.1, 0, w / 2, h * 1.1, h * 0.9)
  bulb.addColorStop(0, `rgba(${rgb[0]},.35)`)
  bulb.addColorStop(1, `rgba(${rgb[0]},0)`)
  g.fillStyle = bulb
  g.fillRect(0, 0, w, h)
  g.globalCompositeOperation = dark ? 'lighter' : 'source-over'
  for (let i = 0; i < count; i++) {
    const [x0, size, ph, sp, dr, wob] = [0.1 + 0.8 * rnd(i, 0), 0.12 + 0.14 * rnd(i, 1), 6.28 * rnd(i, 2), 0.025 + 0.035 * rnd(i, 3), 0.15 + 0.2 * rnd(i, 4), 6.28 * rnd(i, 5)]
    const y = 0.5 + 0.55 * Math.sin(s * sp * 6.28 + ph)
    const x = x0 + dr * 0.35 * Math.sin(s * sp * 4 + wob)
    const r = m * size * (1 + 0.18 * Math.sin(s * 0.4 + ph * 2)) * (1.25 - 0.35 * Math.abs(y - 0.5))
    const col = rgb[i % rgb.length]
    const blob = g.createRadialGradient(x * w, y * h, 0, x * w, y * h, r)
    blob.addColorStop(0, `rgba(${col},.95)`)
    blob.addColorStop(0.55, `rgba(${col},.55)`)
    blob.addColorStop(1, `rgba(${col},0)`)
    g.fillStyle = blob
    g.beginPath()
    g.ellipse(x * w, y * h, r, r * 1.15, 0, 0, 2 * Math.PI)
    g.fill()
  }
  g.globalAlpha = 1
  // The vignette: an ellipse 120 % × 90 % of the box, clear to 55 %, the edge darkened (on paper: no darker than the paper).
  g.globalCompositeOperation = 'source-over'
  g.save()
  g.translate(w / 2, h / 2)
  g.scale(1.2 * w, 0.9 * h)
  const vig = g.createRadialGradient(0, 0, 0, 0, 0, 1)
  vig.addColorStop(0.55, 'rgba(0,0,0,0)')
  vig.addColorStop(1, dark ? 'rgba(0,0,0,.45)' : `rgba(${pal.bg.map((v) => Math.round(v * 255)).join(',')},.45)`)
  g.fillStyle = vig
  g.fillRect(-0.5, -0.5, 1, 1)
  g.restore()
}

/**
 * Lowers every pixel of an RGBA image whose light (its colour × alpha, as it shows over a dark ground) is brighter than
 * relative luminance `max`, keeping its hue: added-up blobs must not light the ground past what text keeps 4.5:1 on.
 */
export function cap(d: Uint8ClampedArray, max: number) {
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255
    const y = a * (0.2126 * LIN[d[i]] + 0.7152 * LIN[d[i + 1]] + 0.0722 * LIN[d[i + 2]])
    if (y <= max) continue
    // Scaling sRGB by k scales linear light by about k^2.4; the gamma curve's linear foot makes that a little short.
    for (let k = Math.pow(max / y, 1 / 2.4), Y = y; Y > max; k *= 0.995) {
      const [r, g, b] = [0, 1, 2].map((c) => Math.floor(d[i + c] * k))
      Y = a * (0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b])
      if (Y <= max) [d[i], d[i + 1], d[i + 2]] = [r, g, b]
    }
  }
}

/** The brightest light `cap` lets through on a dark ground: sRGB grey 0.25, under which 70 % labels keep 4.5:1 whatever the hue. */
export const MAX_LIGHT = lin(0.25)
