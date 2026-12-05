/**
 * The light behind the year story: a lava lamp seen through frosted glass, in the colours the scene in view shows. One
 * canvas a pixel per half the blur across (the screen × overscan), stretched smooth by the browser, redrawn every frame
 * (still under reduced motion). The stretch is the blur: a CSS blur on a layer this large leaves the
 * light out on WebKitGTK in fullscreen, and its canvas filter does nothing. See ambient.ts
 * and docs/backlight-research.md.
 */
import { useReducedMotion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { BACKLIGHT, cap, MAX_LIGHT, mix, paintLava, palette, toLch, type LCH, type Light, type Palette, type RGB } from './ambient'

const t = BACKLIGHT

// --- Reading colours from the page -------------------------------------------------------------------------------

let probe: CanvasRenderingContext2D | null = null
const parsed = new Map<string, [RGB, number]>()
/** Any computed CSS colour as sRGB and alpha, through a 1-px canvas (computed colours can be oklch(), color-mix()…). */
function rgba(color: string): [RGB, number] {
  let hit = parsed.get(color)
  if (!hit) {
    probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    probe.clearRect(0, 0, 1, 1)
    probe.fillStyle = color
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
    parsed.set(color, (hit = [[r / 255, g / 255, b / 255], a / 255]))
  }
  return hit
}

const isDark = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5

/**
 * The story's one lamp, fixed behind every scene: `light` is the scene in view's colours, `ground` the classes of its
 * background. Both ease in (the palette in OkLab) when the scene changes, so scenes hand over without an edge.
 */
export function Backlight({ light, ground }: { light: Light; ground: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const probeEl = useRef<HTMLSpanElement>(null)
  const still = useReducedMotion()
  // What is on screen (easing towards `to`) and the clock in s.
  const st = useRef<{ pal: Palette | null; to: Palette | null; s: number }>({ pal: null, to: null, s: 0 })
  const key = JSON.stringify(light) + ground

  /** Size the canvas, work out the palette (at once when `jump`, else eased in by the clock) and draw. */
  const paint = (jump: boolean) => {
    const root = ref.current
    const canvas = cv.current
    if (!root || !canvas || !probeEl.current || !root.clientWidth) return
    const bg = rgba(getComputedStyle(probeEl.current).backgroundColor)[0]
    // The colours, resolved against the page (theme variables included); invalid and see-through ones are dropped.
    const lch = light.flatMap(([color, w]): [LCH, number][] => {
      if (!CSS.supports('color', color)) return []
      root.style.color = color
      const [c, a] = rgba(getComputedStyle(root).color)
      return a < 0.5 ? [] : [[toLch(c), w]]
    })
    root.style.color = ''
    const res = Math.min(0.22, 2 / Math.max(1, t.blur)) // a canvas pixel per half the blur, at most 22 % like lava.html
    const [w, h] = [Math.max(1, Math.round(root.clientWidth * t.overscan * res)), Math.max(1, Math.round(root.clientHeight * t.overscan * res))]
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h]
    const cur = st.current
    cur.to = { bg, c: palette(lch, isDark(bg), t, 5) }
    if (!cur.pal || jump || still || t.fade <= 0) cur.pal = cur.to
    draw()
  }
  const draw = () => {
    const { pal, s } = st.current
    const canvas = cv.current
    if (!pal || !canvas) return
    const g = canvas.getContext('2d', { willReadFrequently: true })!
    paintLava(g, canvas.width, canvas.height, pal, s, t.count, t.intensity)
    if (!isDark(pal.bg)) return
    const img = g.getImageData(0, 0, canvas.width, canvas.height)
    cap(img.data, MAX_LIGHT)
    g.putImageData(img, 0, 0)
  }
  const latestDraw = useRef(draw)
  const latest = useRef(paint)
  useLayoutEffect(() => {
    latestDraw.current = draw
    latest.current = paint
  })

  // Painted before the first frame, so the story never opens unlit; again whenever the scene in view changes.
  useLayoutEffect(() => latest.current(false), [key])
  // And on resize, at once (no fade: the same light, moved).
  useEffect(() => {
    const ro = new ResizeObserver(() => latest.current(true))
    ro.observe(ref.current!)
    return () => ro.disconnect()
  }, [])
  // The clock runs, and a new scene's ground and palette ease in, unless motion is reduced.
  useEffect(() => {
    if (still) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const cur = st.current
      cur.s += dt * t.speed
      if (cur.pal && cur.to && cur.pal !== cur.to) {
        const k = 1 - Math.exp((-dt * 3000) / t.fade) // about settled after `fade` ms
        const to = cur.to
        cur.pal = { bg: cur.pal.bg.map((v, i) => v + (to.bg[i] - v) * k) as RGB, c: cur.pal.c.map((c, i) => mix(c, to.c[i], k)) }
      }
      latestDraw.current()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [still])

  return (
    <div ref={ref} aria-hidden className="bl" style={{ '--bl-grain': t.grain, '--bl-over': `${(t.overscan - 1) * -50}%` } as CSSProperties}>
      <span ref={probeEl} className={`hidden ${ground}`} />
      <canvas ref={cv} className="bl-box" />
    </div>
  )
}
