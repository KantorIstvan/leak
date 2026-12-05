/**
 * The year story: a full-screen, scene-by-scene review of a year. On a desktop it reads like a product page, each
 * scene a tall section whose sticky stage plays as you scroll through it (useScroll → one 0..1 progress value). On a
 * phone it is a stack of full-height snap cards, each playing once it is in view (a spring runs its progress to 1),
 * with a segmented bar on top and tap zones to step. Every scene draws itself from the same progress value, so the two
 * layouts share one component per scene. Under reduced motion the progress is a constant 1 and nothing is hidden.
 *
 * Motion+ has ready parts for several of these (AnimateNumber, split text); as with Badge.tsx, these are our own.
 */
import { motion, useInView, useMotionTemplate, useMotionValue, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowDown, ArrowLeft, Hash, X } from '@phosphor-icons/react'
import { db, type Category, type Goal } from '../db'
import { ratiosFor, savedInYear, savingsIncome, tierOf, type Tier } from '../lib'
import { markStorySeen, yearStory, type Story } from '../story'
import { squarify } from '../charts'
import { ICONS } from '../icons'
import { Button, TIER_TEXT, useApp, usePhone } from '../ui'
import { TIER_COLS, TIERS } from './Month'
import { Backlight } from '../Backlight'
import type { Light } from '../ambient'

// --- Progress helpers -----------------------------------------------------

type P = MotionValue<number>

/**
 * A copy of a scroll value that stays on the JS path. Motion marks useScroll's values for hardware acceleration and
 * turns anything derived from them and bound to `style` into a native ScrollTimeline/ViewTimeline animation, whose
 * range is not the offset asked for here; copying through a plain value keeps one behaviour in every WebView.
 */
function useScrollCopy(v: P) {
  const copy = useMotionValue(v.get())
  useMotionValueEvent(v, 'change', (x) => copy.set(x))
  return copy
}

/** The slice [from, to] of the scene's progress as 0..1, clamped. */
const useWindow = (p: P, from: number, to: number) => useTransform(p, [from, to], [0, 1], { clamp: true })

/** Text that rises, sharpens and fades in over a slice of the progress. */
function Reveal({ p, from = 0, to = 0.3, y = 28, className = '', children, style }: { p: P; from?: number; to?: number; y?: number; className?: string; children: ReactNode; style?: CSSProperties }) {
  const k = useWindow(p, from, to)
  const ty = useTransform(k, [0, 1], [y, 0])
  const blur = useTransform(k, [0, 1], [8, 0])
  const filter = useMotionTemplate`blur(${blur}px)`
  return (
    <motion.div className={className} style={{ opacity: k, y: ty, filter, ...style }}>
      {children}
    </motion.div>
  )
}

/** Ease out: the last digits settle slowly, as a counter should. */
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3)

/** A figure counting up from zero over a slice of the progress, formatted on every frame. */
function Count({ p, from = 0.05, to = 0.5, value, format, step = 100, className = '' }: { p: P; from?: number; to?: number; value: number; format: (n: number) => string; step?: number; className?: string }) {
  const k = useWindow(p, from, to)
  // `step`: money counts in whole units, not fillér.
  const v = useTransform(k, (x) => value * easeOut(x))
  const text = useTransform(v, (n) => format(Math.round(n / step) * step))
  return <motion.span className={`num ${className}`}>{text}</motion.span>
}

// --- Scene shell -----------------------------------------------------------

/** paper: the page's own colours. ink: the inverse of them, so the scenes alternate in light and dark alike. dark: always dark. */
type Ground = 'paper' | 'ink' | 'dark'

interface SceneDef {
  id: string
  ground: Ground
  // What the scene's picture shows, as the colours of the light behind it (Backlight.tsx): any CSS colour, theme
  // variables too, each with its share. Empty: the warm light of a stage, for scenes with no colour of their own or
  // that tell no good or bad. Red is kept for what went wrong (more out than in), so spending habits and days are warm.
  light: Light
  render: (p: P) => ReactNode
}

/** The ground of each, painted by the story's one lamp (Backlight.tsx), and the text over it. */
const GROUND: Record<Ground, string> = { paper: 'bg-panel', ink: 'bg-zinc-900 dark:bg-zinc-100', dark: 'bg-zinc-950' }
const TEXT: Record<Ground, string> = { paper: 'text-ink', ink: 'text-zinc-50 dark:text-zinc-900', dark: 'text-zinc-50' }
/** The colour of the chrome (close button, segments) over each ground. */
const SEG: Record<Ground, string> = { paper: 'text-ink', ink: 'text-zinc-50 dark:text-zinc-900', dark: 'text-zinc-50' }
const CHROME: Record<Ground, string> = {
  paper: 'text-ink hover:bg-ink/10',
  ink: 'text-zinc-50 hover:bg-white/10 dark:text-zinc-900 dark:hover:bg-black/10',
  dark: 'text-zinc-50 hover:bg-white/10',
}

/**
 * One scene. Desktop: a tall section with a sticky, screen-high stage; its progress is how far the section has
 * scrolled through. Phone: one screen-high snap card; its progress springs to 1 once it is mostly in view.
 */
function Scene({ def, index, scroller, phone, still, setRef }: { def: SceneDef; index: number; scroller: RefObject<HTMLDivElement | null>; phone: boolean; still: boolean; setRef: (i: number, el: HTMLElement | null) => void }) {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, container: scroller, offset: ['start start', 'end end'] })
  const scrolled = useScrollCopy(scrollYProgress)
  const inView = useInView(ref, { root: scroller, amount: 0.6 })
  const spring = useSpring(0, { visualDuration: 1.1, bounce: 0 })
  useEffect(() => {
    if (phone) spring.set(inView ? 1 : 0)
  }, [phone, inView, spring])
  const one = useMotionValue(1)
  const p = still ? one : phone ? spring : scrolled

  return (
    <section
      ref={(el) => {
        ref.current = el
        setRef(index, el)
      }}
      aria-label={def.id}
      className={`relative ${phone ? 'h-dvh snap-start' : 'min-h-[190vh]'} ${TEXT[def.ground]}`}
    >
      <div className={`${phone ? 'h-full' : 'sticky top-0 h-dvh'} overflow-hidden`}>
        <div className={`relative mx-auto flex h-full w-full max-w-5xl flex-col justify-center px-6 ${phone ? 'pt-16 pb-[max(2rem,env(safe-area-inset-bottom))]' : 'px-10'}`}>
          {def.render(p)}
        </div>
      </div>
    </section>
  )
}

// --- Shared bits -----------------------------------------------------------

const kicker = 'text-[11px] font-medium tracking-[0.14em] uppercase opacity-70'
const h2 = 'font-display text-[clamp(2rem,5vw,4rem)] leading-[1.02] tracking-[-0.03em]'
const big = 'font-display text-[clamp(3.25rem,11vw,9rem)] leading-[0.95] tracking-[-0.045em]'
const sub = 'mt-5 max-w-xl text-base leading-relaxed opacity-80 md:text-xl'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A name set as large as its longest word allows in half a wrap, so it never breaks inside a word. */
function fitName(name: string) {
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length))
  const size = longest <= 6 ? big : longest <= 9 ? 'font-display text-[clamp(2.75rem,7.5vw,6.5rem)] leading-[0.95] tracking-[-0.04em]' : longest <= 13 ? 'font-display text-[clamp(2.25rem,5vw,4.5rem)] leading-[1] tracking-[-0.03em]' : h2
  return `${size} text-balance`
}

function useFormats() {
  const { t } = useApp()
  return useMemo(
    () => ({
      pct: new Intl.NumberFormat(t.locale, { style: 'percent', maximumFractionDigits: 0 }),
      change: new Intl.NumberFormat(t.locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }),
      int: new Intl.NumberFormat(t.locale),
      month: (i: number) => cap(new Intl.DateTimeFormat(t.locale, { month: 'long' }).format(new Date(2000, i, 1))),
      monthShort: (i: number) => new Intl.DateTimeFormat(t.locale, { month: 'short' }).format(new Date(2000, i, 1)).replace('.', ''),
      weekday: (i: number) => cap(new Intl.DateTimeFormat(t.locale, { weekday: 'long' }).format(new Date(Date.UTC(2024, 0, 1 + i)))), // 2024-01-01 was a Monday
      day: (d: string) => cap(new Intl.DateTimeFormat(t.locale, { month: 'long', day: 'numeric' }).format(new Date(`${d}T00:00:00`))),
    }),
    [t.locale],
  )
}

// --- Scenes ----------------------------------------------------------------

function Cover({ s, phone }: { s: Story; phone: boolean }) {
  const { t } = useApp()
  // The hero enters once on load, not with the scroll.
  const enter = (d: number) => ({ initial: { opacity: 0, y: 24, filter: 'blur(8px)' }, animate: { opacity: 1, y: 0, filter: 'blur(0px)' }, transition: { duration: 0.7, delay: d, ease: [0.16, 1, 0.3, 1] as const } })
  return (
    <div>
      <motion.p className={kicker} {...enter(0.1)}>
        {t.story.coverKicker}
      </motion.p>
      <motion.h1 className={`${big} mt-4`} {...enter(0.25)}>
        {s.year}
      </motion.h1>
      <motion.p className={sub} {...enter(0.5)}>
        {t.story.coverSub(s.txCount)}
      </motion.p>
      <motion.div className="mt-12 flex items-center gap-2 text-sm opacity-60" initial={{ opacity: 0 }} animate={{ opacity: 0.6 }} transition={{ delay: 1.2, duration: 0.6 }}>
        <motion.span animate={{ y: [0, 6, 0] }} transition={{ repeat: Infinity, duration: 1.6, ease: 'easeInOut' }} className="motion-reduce:hidden">
          <ArrowDown size={16} />
        </motion.span>
        {phone ? t.story.tapHint : t.story.scrollHint}
      </motion.div>
    </div>
  )
}

function Kept({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const f = useFormats()
  const share = Math.max(0, Math.min(1, s.keptShare))
  const k = useWindow(p, 0.5, 0.8)
  const fill = useTransform(k, [0, 1], [0, share])
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <p className={kicker}>{t.story.earned}</p>
      </Reveal>
      <Reveal p={p} from={0.03} to={0.2}>
        <p className={`${h2} mt-2`}>
          <Count p={p} from={0.05} to={0.35} value={s.income} format={money} />
        </p>
      </Reveal>
      <Reveal p={p} from={0.35} to={0.5} className="mt-10 md:mt-14">
        <p className={kicker}>{s.kept >= 0 ? t.story.keptTitle : t.story.overspent}</p>
      </Reveal>
      <Reveal p={p} from={0.38} to={0.55}>
        <p className={`${big} mt-3 ${s.kept < 0 ? 'text-expense' : ''}`}>
          <Count p={p} from={0.4} to={0.8} value={Math.abs(s.kept)} format={money} />
        </p>
      </Reveal>
      <Reveal p={p} from={0.5} to={0.65} className="mt-8 max-w-xl">
        <div className="h-1 w-full bg-current/15">
          <motion.div className="h-full origin-left bg-income" style={{ scaleX: fill }} aria-hidden />
        </div>
        <p className="num mt-2 text-sm opacity-80">
          {t.story.keptShare(f.pct.format(s.keptShare))}
          {s.invested > 0 && ` · ${t.story.invested(money(s.invested))}`}
        </p>
      </Reveal>
    </div>
  )
}

/** One month's two bars, rising in turn with the scroll. */
function MonthBars({ p, i, income, spent, max, label, mark }: { p: P; i: number; income: number; spent: number; max: number; label: string; mark?: string }) {
  const k = useWindow(p, 0.08 + (i / 12) * 0.55, 0.08 + (i / 12) * 0.55 + 0.18)
  const sy = useTransform(k, [0, 1], [0, 1])
  return (
    <div className="flex min-w-0 flex-col items-center gap-2">
      <div className="flex min-h-0 w-full flex-1 items-end justify-center gap-[3px]">
        <motion.div className="w-full max-w-5 origin-bottom bg-income" style={{ height: `${(income / max) * 100}%`, scaleY: sy }} />
        <motion.div className="w-full max-w-5 origin-bottom bg-expense" style={{ height: `${(spent / max) * 100}%`, scaleY: sy }} />
      </div>
      <motion.span className="truncate text-[10px] tracking-wide uppercase opacity-70 md:text-xs" style={{ opacity: k }}>
        <span className="md:hidden">{label.slice(0, 1)}</span>
        <span className="max-md:hidden">{label}</span>
      </motion.span>
      <span className={`h-4 text-[10px] font-medium md:text-xs ${mark ? '' : 'invisible'}`}>{mark ?? '·'}</span>
    </div>
  )
}

function Rhythm({ p, s }: { p: P; s: Story }) {
  const { t } = useApp()
  const f = useFormats()
  const max = Math.max(1, ...s.months.flatMap((m) => [m.income, m.spent]))
  return (
    <div className="flex h-full max-h-[80vh] flex-col justify-center">
      <Reveal p={p} from={0} to={0.12}>
        <h2 className={h2}>{t.story.rhythmTitle}</h2>
        <p className={sub}>{t.story.rhythmSub}</p>
      </Reveal>
      <div data-picture className="mt-10 grid h-[32vh] min-h-40 grid-cols-12 gap-1 md:h-[36vh] md:gap-3">
        {s.months.map((m, i) => (
          <MonthBars key={i} p={p} i={i} income={m.income} spent={m.spent} max={max} label={f.monthShort(i)} mark={i === s.best ? '★' : i === s.hardest ? '▽' : undefined} />
        ))}
      </div>
      <Reveal p={p} from={0.6} to={0.75} className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-sm opacity-80">
        <span className="flex items-center gap-2">
          <span className="size-2.5 bg-income" aria-hidden />
          {t.income}
        </span>
        <span className="flex items-center gap-2">
          <span className="size-2.5 bg-expense" aria-hidden />
          {t.expenses}
        </span>
        {s.counted > 0 && <span className="num">{t.story.targetHit(s.hit, s.counted)}</span>}
      </Reveal>
    </div>
  )
}

/** Months whose scores fall in the same run of this many points share a pile in the score scene. */
const BIN = 3

/** The glow behind the year's score: its tier's colour on the scale. */
const TIER_GLOW: Record<Tier, string> = { healthy: 'var(--color-income)', coping: 'var(--color-wants)', vulnerable: 'var(--color-expense)' }

/**
 * The year's score as a gauge: the scored months land on the scale of the tiers one by one, then the needle sweeps to
 * their average as the number counts up, both taking on the colour of each tier they pass.
 */
function YearScore({ p, s }: { p: P; s: Story }) {
  const { t } = useApp()
  const score = s.score!
  const tier = tierOf(score)
  const scores = s.months.flatMap((m) => (m.score === null ? [] : [m.score]))
  // Each month a square in its tier's colour over its score (to BIN points), piled up in calendar order where months
  // score alike, so a pile is as tall as the months it holds.
  const piles = new Map<number, number>()
  const marks = scores.map((x) => {
    const bin = Math.floor(x / BIN)
    const row = piles.get(bin) ?? 0
    piles.set(bin, row + 1)
    return { at: bin * BIN + 1, row, bg: TIERS.find((b) => b.tier === tierOf(x))!.bg }
  })
  const rows = Math.max(...piles.values())
  const k = useWindow(p, 0.2, 0.6)
  const n = useTransform(k, (x) => score * easeOut(x))
  const shown = useTransform(n, (x) => String(Math.round(x)))
  const left = useTransform(n, (x) => `${x}%`)
  // The tier the needle is in, lighting its band and label: state that changes at most twice on the way up, so the
  // frames between render nothing.
  const [at, setAt] = useState(() => tierOf(Math.round(n.get())))
  useMotionValueEvent(n, 'change', (x) => setAt(tierOf(Math.round(x))))
  return (
    <div>
      <Reveal p={p} from={0} to={0.12}>
        <p className={kicker}>{t.story.scoreTitle}</p>
      </Reveal>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <Reveal p={p} from={0.15} to={0.3}>
          <p className={big}>
            <motion.span className={`num transition-colors duration-300 ${TIER_TEXT[at]}`}>{shown}</motion.span>
            <span className="ml-[0.15em] text-[0.3em] tracking-[-0.02em] opacity-50">/ 100</span>
          </p>
        </Reveal>
        <Reveal p={p} from={0.55} to={0.7}>
          <p className={`${h2} ${TIER_TEXT[tier]}`}>{t.tier[tier]}</p>
        </Reveal>
      </div>
      <Reveal p={p} from={0.04} to={0.18} className="mt-10 md:mt-14">
        {/* One progress variable drops every month's square in, in calendar order: no hook per square. */}
        <motion.div data-picture className="[--sq:7px] md:[--sq:10px]" style={{ '--k': p } as CSSProperties} aria-hidden>
          <div className="relative mb-2" style={{ height: `calc(${rows} * (var(--sq) + 2px))` }}>
            {marks.map((m, j) => (
              <span
                key={j}
                className={`absolute size-(--sq) ${m.bg}`}
                style={
                  {
                    left: `clamp(var(--sq) / 2, ${m.at}%, 100% - var(--sq) / 2)`,
                    bottom: `calc(${m.row} * (var(--sq) + 2px))`,
                    '--in': `clamp(0, calc((var(--k) - ${0.08 + (j / marks.length) * 0.25}) * 8), 1)`,
                    opacity: 'var(--in)',
                    translate: '-50% calc((var(--in) - 1) * 16px)',
                  } as CSSProperties
                }
              />
            ))}
          </div>
          <div className="relative">
            <div className={`${TIER_COLS} h-2.5 gap-px`}>
              {TIERS.map((b) => (
                <span key={b.tier} className={`block h-full transition-opacity duration-300 ${b.bg} ${b.tier === at ? '' : 'opacity-30'}`} />
              ))}
            </div>
            <motion.span className="absolute -top-2 -bottom-2 w-[3px] -translate-x-1/2 bg-current" style={{ left }} />
          </div>
        </motion.div>
        <div className={`${TIER_COLS} mt-4 gap-px text-xs whitespace-nowrap md:text-sm`}>
          {TIERS.map((b, i) => {
            const count = scores.filter((x) => tierOf(x) === b.tier).length
            return (
              <div key={b.tier} className={`flex flex-col gap-0.5 transition-opacity duration-300 ${i === TIERS.length - 1 ? 'items-end' : ''} ${b.tier === at ? '' : 'opacity-60'}`}>
                <span className="font-medium">{t.tier[b.tier]}</span>
                <span className="num opacity-70">
                  {b.from}–{b.to}
                </span>
                {count > 0 && <span className="num">{t.story.scoreMonths(count)}</span>}
              </div>
            )
          })}
        </div>
      </Reveal>
      <Reveal p={p} from={0.6} to={0.75}>
        <p className={sub}>{t.story.scoreSub(scores.length)}</p>
      </Reveal>
    </div>
  )
}

function Best({ p, s }: { p: P; s: Story }) {
  const { t } = useApp()
  const f = useFormats()
  const m = s.months[s.best!]
  const kept = m.income ? (m.income - m.spent) / m.income : 0
  const hard = s.hardest !== undefined ? s.months[s.hardest] : null
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <p className={kicker}>{t.story.bestTitle}</p>
      </Reveal>
      <Reveal p={p} from={0.05} to={0.3}>
        <h2 className={`${big} mt-3`}>{f.month(s.best!)}</h2>
      </Reveal>
      <Reveal p={p} from={0.25} to={0.4}>
        <p className={sub}>{t.story.bestSub(m.score ?? 0, f.pct.format(kept))}</p>
      </Reveal>
      {hard && (
        <Reveal p={p} from={0.55} to={0.75} className="mt-14 border-t border-current/20 pt-6">
          <p className={kicker}>{t.story.hardestTitle}</p>
          <p className={`${h2} mt-2`}>{f.month(s.hardest!)}</p>
          <p className="mt-2 text-base opacity-80 md:text-lg">{t.story.hardestSub(hard.score ?? 0)}</p>
        </Reveal>
      )}
    </div>
  )
}

/** The spending treemap, its tiles growing out of their centres in order of size. */
function Tiles({ p, s, cat }: { p: P; s: Story; cat: Map<string, Category> }) {
  const { money } = useApp()
  const f = useFormats()
  const rows = s.categories.slice(0, 9)
  const W = 100
  const H = 62
  const rects = useMemo(() => squarify(rows.map((r) => r.amount), W, H), [rows])
  return (
    <motion.div data-picture className="relative w-full" style={{ aspectRatio: `${W} / ${H}`, '--k': p } as CSSProperties}>
      {rects.map((r, i) => {
        const c = cat.get(rows[i].id)
        const start = 0.05 + (i / rects.length) * 0.5
        const bigTile = r.w * r.h > 400
        return (
          <div
            key={rows[i].id}
            className="absolute flex flex-col justify-end overflow-hidden p-2 text-white md:p-3"
            style={{
              left: `${r.x}%`,
              top: `${(r.y / H) * 100}%`,
              width: `${r.w}%`,
              height: `${(r.h / H) * 100}%`,
              background: c?.color ?? '#a1a1aa',
              boxShadow: 'inset 0 0 0 1px var(--panel)',
              // One progress variable drives every tile: no hook per tile.
              opacity: `clamp(0, calc((var(--k) - ${start}) * 6), 1)`,
              scale: `clamp(0.6, calc(0.6 + (var(--k) - ${start}) * 2.4), 1)`,
            }}
          >
            {bigTile && (
              <>
                <span className="truncate text-xs font-medium md:text-sm">{c?.name ?? '?'}</span>
                <span className="num text-[11px] opacity-90 md:text-xs">
                  {money(rows[i].amount, true)} · {f.pct.format(rows[i].share)}
                </span>
              </>
            )}
          </div>
        )
      })}
    </motion.div>
  )
}

function Categories({ p, s }: { p: P; s: Story }) {
  const { t, money, cat } = useApp()
  const f = useFormats()
  return (
    <div className="grid gap-8 md:grid-cols-[1.4fr_1fr] md:items-center md:gap-14">
      <div className="order-2 md:order-1">
        <Tiles p={p} s={s} cat={cat} />
      </div>
      <div className="order-1 md:order-2">
        <Reveal p={p} from={0} to={0.15}>
          <h2 className={h2}>{t.story.catsTitle}</h2>
          <p className={sub}>{t.story.catsSub(s.categories.length)}</p>
        </Reveal>
        <ol className="mt-6 hidden md:block">
          {s.categories.slice(0, 5).map((r, i) => (
            <Reveal key={r.id} p={p} from={0.4 + i * 0.07} to={0.5 + i * 0.07} y={12}>
              <li className="num flex items-baseline gap-3 border-t border-current/15 py-2.5 text-sm">
                <span className="w-5 opacity-50">{i + 1}</span>
                <span className="flex items-center gap-2 truncate">
                  <span className="size-2.5 shrink-0" style={{ background: cat.get(r.id)?.color }} aria-hidden />
                  {cat.get(r.id)?.name ?? '?'}
                </span>
                <span className="ml-auto pl-4">{money(r.amount)}</span>
                <span className="w-12 text-right opacity-60">{f.pct.format(r.share)}</span>
              </li>
            </Reveal>
          ))}
        </ol>
      </div>
    </div>
  )
}

function Top({ p, s }: { p: P; s: Story }) {
  const { t, money, cat } = useApp()
  const f = useFormats()
  const c = cat.get(s.top!.id)
  const I = c?.icon ? ICONS[c.icon] : undefined
  const k = useWindow(p, 0, 0.3)
  const scale = useTransform(k, [0, 1], [0.5, 1])
  const rotate = useTransform(k, [0, 1], [-12, 0])
  return (
    <div className="grid items-center gap-8 md:grid-cols-2 md:gap-16">
      <motion.div data-picture className="grid place-items-center" style={{ scale, rotate, opacity: k, color: c?.color }}>
        {I ? <I size={200} weight="duotone" className="md:size-[280px]" /> : <span className="size-40 rounded-full" style={{ background: c?.color }} />}
      </motion.div>
      <div>
        <Reveal p={p} from={0.2} to={0.35}>
          <p className={kicker}>{t.story.topTitle}</p>
        </Reveal>
        <Reveal p={p} from={0.25} to={0.45}>
          <h2 className={`${fitName(c?.name ?? '?')} mt-3`}>{c?.name ?? '?'}</h2>
        </Reveal>
        <Reveal p={p} from={0.45} to={0.6}>
          <p className={sub}>
            {t.story.topSub(money(s.top!.amount), f.pct.format(s.top!.share), s.top!.count)} {t.story.topMonth(f.month(s.top!.month))}
          </p>
        </Reveal>
      </div>
    </div>
  )
}

function Habits({ p, s }: { p: P; s: Story }) {
  const { t } = useApp()
  const f = useFormats()
  const max = Math.max(1, ...s.weekdays)
  const hmax = s.hours ? Math.max(1, ...s.hours) : 1
  const hsum = s.hours ? Math.max(1, s.hours.reduce((a, b) => a + b, 0)) : 1
  const topHour = s.hours ? s.hours.indexOf(hmax) : 0
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.habitsTitle}</h2>
        {s.topWeekday !== undefined && <p className={sub}>{t.story.weekdayLine(f.weekday(s.topWeekday))}</p>}
      </Reveal>
      <motion.div data-picture className="mt-10 grid grid-cols-7 gap-2 md:gap-4" style={{ '--k': p } as CSSProperties}>
        {s.weekdays.map((v, i) => (
          <div key={i} className="flex flex-col items-center gap-2">
            <div className="flex h-36 w-full items-end md:h-48">
              <div
                className={`w-full origin-bottom ${i === s.topWeekday ? 'bg-expense' : 'bg-current/25'}`}
                style={{ height: `${Math.max(2, (v / max) * 100)}%`, scale: `1 clamp(0, calc((var(--k) - ${0.15 + i * 0.05}) * 5), 1)` }}
              />
            </div>
            <span className="text-[11px] tracking-wide uppercase opacity-70">{f.weekday(i).slice(0, 3)}</span>
          </div>
        ))}
      </motion.div>
      {s.hours && (
        <Reveal p={p} from={0.55} to={0.7} className="mt-10">
          <p className={kicker}>{t.story.hoursSub}</p>
          <p className="mt-2 text-base md:text-lg">{t.story.hoursLine(t.story.hours[topHour], f.pct.format(s.hours[topHour] / hsum))}</p>
          <div className="num mt-4 grid grid-cols-4 gap-2 md:gap-4">
            {s.hours.map((v, i) => (
              <div key={i}>
                <div className="flex h-10 items-end md:h-14">
                  <div className={`w-full ${i === topHour ? 'bg-expense' : 'bg-current/25'}`} style={{ height: `${Math.max(4, (v / hmax) * 100)}%` }} />
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-1 text-[11px]">
                  <span className="truncate opacity-70">{t.story.hours[i]}</span>
                  <span>{f.pct.format(v / hsum)}</span>
                </div>
              </div>
            ))}
          </div>
        </Reveal>
      )}
    </div>
  )
}

/** The year as a grid of days, one cell a day, lighting up in order of the calendar. */
function Days({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const f = useFormats()
  const cells = useMemo(() => {
    const out: { key: string; week: number; dow: number; v: number }[] = []
    const first = new Date(Date.UTC(s.year, 0, 1))
    const offset = (first.getUTCDay() + 6) % 7
    for (let d = new Date(first), i = 0; d.getUTCFullYear() === s.year; d.setUTCDate(d.getUTCDate() + 1), i++) {
      const key = d.toISOString().slice(0, 10)
      out.push({ key, week: Math.floor((i + offset) / 7), dow: (i + offset) % 7, v: s.days.get(key) ?? 0 })
    }
    return out
  }, [s])
  const weeks = cells[cells.length - 1].week + 1
  const max = Math.max(1, ...cells.map((c) => c.v))
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.daysTitle}</h2>
        <p className={sub}>{t.story.activeDays(s.activeDays)}</p>
      </Reveal>
      <motion.svg data-picture viewBox={`0 0 ${weeks * 10} 70`} className="mt-8 w-full" style={{ '--k': p } as CSSProperties} aria-hidden>
        {cells.map((c, i) => {
          const start = 0.1 + (i / cells.length) * 0.55
          return (
            <rect
              key={c.key}
              x={c.week * 10}
              y={c.dow * 10}
              width={8.5}
              height={8.5}
              className={c.v ? 'fill-expense' : 'fill-current'}
              style={{ opacity: `clamp(0, calc((var(--k) - ${start}) * 12), ${c.v ? 0.35 + 0.65 * Math.sqrt(c.v / max) : 0.12})` }}
            />
          )
        })}
      </motion.svg>
      <Reveal p={p} from={0.7} to={0.85} className="mt-8 grid gap-3 text-base md:grid-cols-2 md:text-lg">
        {s.costliestDay && <p>{t.story.costliestDay(f.day(s.costliestDay.date), money(s.costliestDay.amount), s.costliestDay.count)}</p>}
        {s.streak && <p>{t.story.streak(s.streak.days)}</p>}
      </Reveal>
    </div>
  )
}

function Regular({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const r = s.regular!
  const lines: [string, string][] = [
    [t.story.receiptTimes(r.count), ''],
    [t.story.receiptTotal, money(r.amount)],
    [t.story.receiptAvg, money(Math.round(r.amount / r.count / 100) * 100)],
  ]
  return (
    <div className="grid items-center gap-10 md:grid-cols-2">
      <Reveal p={p} from={0} to={0.15}>
        <p className={kicker}>{t.story.regularTitle}</p>
        <h2 className={`${big} mt-3 break-words`}>{r.note}</h2>
      </Reveal>
      <div data-picture className="num mx-auto w-full max-w-sm bg-zinc-50 px-6 py-5 font-mono text-sm text-zinc-900 shadow-[6px_6px_0_rgb(0_0_0/0.15)]">
        <Reveal p={p} from={0.3} to={0.4} y={8} className="border-b border-dashed border-zinc-400 pb-3 text-center text-xs tracking-[0.2em] uppercase">
          {s.year}
        </Reveal>
        {lines.map(([a, b], i) => (
          <Reveal key={a} p={p} from={0.42 + i * 0.1} to={0.5 + i * 0.1} y={8} className="flex justify-between py-2">
            <span>{a}</span>
            <span>{b}</span>
          </Reveal>
        ))}
        <Reveal p={p} from={0.75} to={0.85} y={8} className="mt-2 border-t border-dashed border-zinc-400 pt-3 text-center text-xs text-zinc-500">
          ★ ★ ★
        </Reveal>
      </div>
    </div>
  )
}

function Subs({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const x = s.subs!
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <p className={kicker}>{t.story.subsTitle}</p>
      </Reveal>
      <Reveal p={p} from={0.05} to={0.25}>
        <p className={`${big} mt-3`}>
          <Count p={p} from={0.1} to={0.5} value={x.yearly} format={money} />
        </p>
      </Reveal>
      <Reveal p={p} from={0.4} to={0.55}>
        <p className={sub}>
          {t.story.subsSub(x.count, money(x.yearly))} {t.story.subsTop(x.priciest.name, money(x.priciest.yearly))}
        </p>
      </Reveal>
    </div>
  )
}

function Abroad({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const a = s.abroad!
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.abroadTitle}</h2>
      </Reveal>
      <div className="mt-8 flex flex-wrap gap-3">
        {a.currencies.map((c, i) => (
          <Reveal key={c} p={p} from={0.15 + i * 0.08} to={0.28 + i * 0.08} y={16}>
            <span className="num inline-block border border-current px-5 py-2.5 font-display text-2xl tracking-wide md:text-4xl">{c}</span>
          </Reveal>
        ))}
      </div>
      <Reveal p={p} from={0.5} to={0.65}>
        <p className={sub}>{t.story.abroadSub(a.count, money(a.amount))}</p>
      </Reveal>
    </div>
  )
}

function Tags({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.tagsTitle}</h2>
      </Reveal>
      <ul className="mt-8">
        {s.tags.map((x, i) => (
          <Reveal key={x.tag} p={p} from={0.2 + i * 0.15} to={0.35 + i * 0.15}>
            <li className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-current/20 py-4">
              <span className="flex items-center gap-1 font-display text-[clamp(1.75rem,5vw,3.5rem)] leading-none tracking-[-0.03em] break-all">
                <Hash className="shrink-0 opacity-50" size={28} />
                {x.tag}
              </span>
              <span className="num text-lg opacity-80 md:text-2xl">{money(x.amount)}</span>
            </li>
          </Reveal>
        ))}
      </ul>
    </div>
  )
}

function Goals({ p, s, goals, year }: { p: P; s: Story; goals: Goal[]; year: number }) {
  const { t, money } = useApp()
  const g = s.goals!
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.goalsTitle}</h2>
        <p className={sub}>
          {t.story.goalsSub(money(g.saved))} {t.story.goalsReached(g.reached, g.count)}
        </p>
      </Reveal>
      <motion.ul data-picture className="mt-8 grid gap-4" style={{ '--k': p } as CSSProperties}>
        {goals.slice(0, 5).map((x, i) => {
          const y = savedInYear(x, year)
          return (
            <li key={x.id} className="num">
              <div className="flex justify-between text-sm">
                <span className="truncate">{x.name}</span>
                <span className="shrink-0 pl-4">
                  {y > 0 && '+'}
                  {money(y)} <span className="opacity-70">· {money(x.saved)} / {money(x.target)}</span>
                </span>
              </div>
              <div className="mt-1.5 h-2 w-full bg-current/15">
                <div
                  className={`h-full origin-left ${x.target > 0 && x.saved >= x.target ? 'bg-income' : 'bg-current'}`}
                  style={{ width: `${x.target ? Math.min(100, (x.saved / x.target) * 100) : 0}%`, scale: `clamp(0, calc((var(--k) - ${0.25 + i * 0.08}) * 3), 1) 1` }}
                />
              </div>
            </li>
          )
        })}
      </motion.ul>
    </div>
  )
}

function Versus({ p, s }: { p: P; s: Story }) {
  const { t, money } = useApp()
  const f = useFormats()
  const v = s.vsLast!
  const rows: { label: string; now: number; prev: number; goodUp: boolean }[] = [
    { label: t.story.vsIncome, now: v.income, prev: v.prevIncome, goodUp: true },
    { label: t.story.vsSpent, now: v.spent, prev: v.prevSpent, goodUp: false },
    { label: t.story.vsKept, now: v.kept, prev: v.prevKept, goodUp: true },
  ]
  return (
    <div>
      <Reveal p={p} from={0} to={0.15}>
        <h2 className={h2}>{t.story.vsTitle(s.year - 1)}</h2>
      </Reveal>
      <div className="mt-8 grid gap-6 md:grid-cols-3 md:gap-10">
        {rows.map((r, i) => {
          const delta = r.prev ? r.now / r.prev - 1 : null
          const good = delta === null ? null : delta === 0 ? null : delta > 0 === r.goodUp
          return (
            <Reveal key={r.label} p={p} from={0.15 + i * 0.15} to={0.3 + i * 0.15} className="border-t-2 border-current pt-3">
              <p className={kicker}>{r.label}</p>
              <p className="num mt-2 font-display text-[clamp(1.75rem,3.4vw,3rem)] leading-none tracking-[-0.03em]">
                <Count p={p} from={0.15 + i * 0.15} to={0.5 + i * 0.15} value={r.now} format={money} />
              </p>
              <p className={`num mt-2 text-base ${good === null ? 'opacity-70' : good ? 'text-income' : 'text-expense'}`}>
                {delta === null ? money(r.prev) : f.change.format(delta)} <span className="opacity-60">· {money(r.prev)}</span>
              </p>
            </Reveal>
          )
        })}
      </div>
    </div>
  )
}

interface Cell {
  label: string
  value: string
  detail?: string
  tone?: string
}

/** The whole year on one last screen: the months again, and what each scene told in one cell. */
function Close({ p, s, onClose }: { p: P; s: Story; onClose: () => void }) {
  const { t, money, cat } = useApp()
  const f = useFormats()
  const bars = useTransform(p, [0.05, 0.45], [0, 1]) // the months rise sooner than in their own scene
  const max = Math.max(1, ...s.months.flatMap((m) => [m.income, m.spent]))
  const points = (i: number) => {
    const m = s.months[i]
    return t.recapPoints(m.score ?? 0, f.pct.format(m.income ? (m.income - m.spent) / m.income : 0))
  }
  const v = s.vsLast
  const cells = (
    [
      { label: t.story.earned, value: money(s.income) },
      { label: t.story.vsSpent, value: money(s.spent) },
      { label: t.story.vsKept, value: money(s.kept), detail: s.income > 0 ? t.story.keptShare(f.pct.format(s.keptShare)) : undefined, tone: s.kept < 0 ? 'text-expense' : undefined },
      s.invested > 0 && { label: t.bucket.investments, value: money(s.invested), detail: s.counted ? t.story.sumHit(s.hit, s.counted) : undefined },
      s.score !== undefined && { label: t.story.scoreTitle, value: String(s.score), detail: t.tier[tierOf(s.score)], tone: TIER_TEXT[tierOf(s.score)] },
      s.best !== undefined && { label: t.recapBest, value: f.month(s.best), detail: points(s.best) },
      s.hardest !== undefined && { label: t.story.hardestTitle, value: f.month(s.hardest), detail: points(s.hardest) },
      !!s.top && { label: t.recapTop, value: cat.get(s.top.id)?.name ?? '?', detail: `${money(s.top.amount)} · ${f.pct.format(s.top.share)}` },
      s.topWeekday !== undefined && { label: t.story.sumWeekday, value: f.weekday(s.topWeekday) },
      { label: t.story.entries, value: f.int.format(s.txCount), detail: s.activeDays ? t.story.sumActive(s.activeDays) : undefined },
      !!s.costliestDay && { label: t.story.sumCostliest, value: f.day(s.costliestDay.date), detail: money(s.costliestDay.amount) },
      !!s.streak && { label: t.story.sumStreak, value: t.story.sumDays(s.streak.days) },
      !!s.regular && { label: t.recapRegular, value: s.regular.note, detail: t.recapTimes(s.regular.count, money(s.regular.amount)) },
      !!s.subs && { label: t.story.subsTitle, value: money(s.subs.yearly) },
      !!s.abroad && { label: t.story.abroadTitle, value: money(s.abroad.amount), detail: s.abroad.currencies.join(', ') },
      s.tags.length > 0 && { label: t.recapTag, value: `#${s.tags[0].tag}`, detail: money(s.tags[0].amount) },
      !!s.goals && { label: t.story.goalsTitle, value: `${s.goals.saved > 0 ? '+' : ''}${money(s.goals.saved)}`, detail: t.story.goalsReached(s.goals.reached, s.goals.count) },
      !!v &&
        v.prevSpent > 0 && {
          label: t.recapVsLast(s.year - 1),
          value: f.change.format(v.spent / v.prevSpent - 1),
          detail: `${s.year - 1}: ${money(v.prevSpent)}`,
          tone: v.spent > v.prevSpent ? 'text-expense' : v.spent < v.prevSpent ? 'text-income' : undefined,
        },
    ] as (Cell | false)[]
  ).filter((c): c is Cell => !!c)

  // Scrolls on its own when the screen is too short for all of it (a phone): the scene's stage never grows.
  return (
    <div className="-mx-2 min-h-0 overflow-y-auto px-2">
      <Reveal p={p} from={0} to={0.15} className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div>
          <h2 className={h2}>{t.story.closeTitle(s.year)}</h2>
          <p className="mt-2 text-base opacity-80 md:text-lg">{t.story.closeSub}</p>
        </div>
        <Button onClick={onClose}>
          <ArrowLeft size={16} />
          {t.story.back}
        </Button>
      </Reveal>
      <div className="mt-6 grid h-24 grid-cols-12 gap-1 md:mt-8 md:gap-3">
        {s.months.map((m, i) => (
          <MonthBars key={i} p={bars} i={i} income={m.income} spent={m.spent} max={max} label={f.monthShort(i)} mark={i === s.best ? '★' : i === s.hardest ? '▽' : undefined} />
        ))}
      </div>
      <Reveal p={p} from={0.2} to={0.4} y={16} className="mt-4 border-t-2 border-current pt-5 md:mt-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4 md:gap-y-5">
          {cells.map((c) => (
            <div key={c.label} className="min-w-0">
              <dt className={kicker}>{c.label}</dt>
              <dd className={`num mt-1 truncate font-display text-xl tracking-[-0.02em] md:text-2xl ${c.tone ?? ''}`}>{c.value}</dd>
              {c.detail && <dd className="num mt-0.5 text-xs opacity-70">{c.detail}</dd>}
            </div>
          ))}
        </dl>
      </Reveal>
    </div>
  )
}

/** Desktop: how far through the whole story, as one rule across the top. Its own component, mounted with the scroller. */
function ProgressRule({ scroller }: { scroller: RefObject<HTMLDivElement | null> }) {
  const { scrollYProgress } = useScroll({ container: scroller })
  const overall = useScrollCopy(scrollYProgress)
  return <motion.div className="h-0.5 origin-left bg-accent-strong" style={{ scaleX: overall }} aria-hidden />
}

// --- The page --------------------------------------------------------------

export function YearStory({ year, onClose }: { year: number; onClose: () => void }) {
  const { t, s: settings, cats } = useApp()
  const phone = usePhone()
  const still = !!useReducedMotion()
  const scroller = useRef<HTMLDivElement>(null)
  const sections = useRef<(HTMLElement | null)[]>([])
  const [at, setAt] = useState(0)
  const [lamp, setLamp] = useState(0) // the scene the lamp behind the story shows

  const txs = useLiveQuery(() => db.txs.where('date').between(`${year}-01-01`, `${year}-12-31`, true, true).toArray(), [year])
  const prevTxs = useLiveQuery(() => db.txs.where('date').between(`${year - 1}-01-01`, `${year - 1}-12-31`, true, true).toArray(), [year])
  const subs = useLiveQuery(() => db.subs.toArray(), [])
  const goals = useLiveQuery(() => db.goals.toArray(), [])

  const story = useMemo(
    () => (txs && prevTxs && subs && goals ? yearStory({ txs, prevTxs, subs, goals, cats, year, ratiosAt: (m) => ratiosFor(settings.ratios, settings.ratioHistory, m), fromSavings: savingsIncome(cats) }) : null),
    [txs, prevTxs, subs, goals, cats, year, settings.ratios, settings.ratioHistory],
  )

  useEffect(() => {
    markStorySeen(year)
  }, [year])

  const { cat } = useApp()
  const scenes = useMemo<SceneDef[]>(() => {
    if (!story) return []
    const s = story
    const colour = (id: string) => cat.get(id)?.color
    const scored = s.months.flatMap((m) => (m.score === null ? [] : [tierOf(m.score)]))
    const list: (SceneDef | false)[] = [
      { id: 'cover', ground: 'dark', light: [], render: () => <Cover s={s} phone={phone} /> },
      s.income > 0 && { id: 'kept', ground: 'paper', light: [[s.kept < 0 ? 'var(--color-expense)' : 'var(--color-income)', 1]], render: (p) => <Kept p={p} s={s} /> },
      { id: 'rhythm', ground: 'paper', light: [['var(--color-income)', s.income], ['var(--color-expense)', s.spent]], render: (p) => <Rhythm p={p} s={s} /> },
      s.score !== undefined && { id: 'score', ground: 'paper', light: Object.entries(TIER_GLOW).map(([tier, c]) => [c, scored.filter((x) => x === tier).length]), render: (p) => <YearScore p={p} s={s} /> },
      s.best !== undefined && { id: 'best', ground: 'ink', light: [], render: (p) => <Best p={p} s={s} /> },
      s.categories.length > 1 && { id: 'categories', ground: 'paper', light: s.categories.slice(0, 9).flatMap((r): Light => (colour(r.id) ? [[colour(r.id)!, r.share]] : [])), render: (p) => <Categories p={p} s={s} /> },
      !!s.top && { id: 'top', ground: 'ink', light: colour(s.top.id) ? [[colour(s.top.id)!, 1]] : [], render: (p) => <Top p={p} s={s} /> },
      s.spent > 0 && { id: 'habits', ground: 'paper', light: [], render: (p) => <Habits p={p} s={s} /> },
      s.activeDays > 0 && { id: 'days', ground: 'paper', light: [], render: (p) => <Days p={p} s={s} /> },
      !!s.regular && { id: 'regular', ground: 'ink', light: [], render: (p) => <Regular p={p} s={s} /> },
      !!s.subs && { id: 'subs', ground: 'paper', light: [], render: (p) => <Subs p={p} s={s} /> },
      !!s.abroad && { id: 'abroad', ground: 'ink', light: [], render: (p) => <Abroad p={p} s={s} /> },
      s.tags.length > 0 && { id: 'tags', ground: 'paper', light: [], render: (p) => <Tags p={p} s={s} /> },
      !!s.goals && { id: 'goals', ground: 'paper', light: [['var(--color-income)', 1]], render: (p) => <Goals p={p} s={s} goals={goals ?? []} year={year} /> },
      !!s.vsLast && { id: 'versus', ground: 'ink', light: [[s.vsLast.kept < s.vsLast.prevKept ? 'var(--color-expense)' : 'var(--color-income)', 1]], render: (p) => <Versus p={p} s={s} /> },
      { id: 'close', ground: 'paper', light: s.score !== undefined ? [[TIER_GLOW[tierOf(s.score)], 1]] : [], render: (p) => <Close p={p} s={s} onClose={onClose} /> },
    ]
    return list.filter((x): x is SceneDef => !!x)
  }, [story, phone, cat, goals, year, onClose])

  // Which scene the viewport is in, for the segmented bar and stepping.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const on = () => {
      const mid = el.scrollTop + el.clientHeight / 2
      // The lamp turns late, once the scene before has all but left: a new scene starts nearly blank (its reveals run
      // on scroll), while the old one's text would sit on the new ground.
      const late = el.scrollTop + el.clientHeight * (phone ? 0.5 : 0.12)
      let [i, l] = [0, 0]
      sections.current.forEach((sec, j) => {
        if (sec && sec.offsetTop <= mid) i = j
        if (sec && sec.offsetTop <= late) l = j
      })
      setAt(i)
      setLamp(l)
    }
    on()
    el.addEventListener('scroll', on, { passive: true })
    return () => el.removeEventListener('scroll', on)
  }, [scenes.length, phone])

  const go = (i: number) => {
    const sec = sections.current[Math.max(0, Math.min(scenes.length - 1, i))]
    const el = scroller.current
    if (!sec || !el) return
    // Desktop: land where the scene has played most of the way, not on its blank first frame.
    const top = phone ? sec.offsetTop : sec.offsetTop + Math.max(0, sec.offsetHeight - el.clientHeight) * 0.7
    el.scrollTo({ top, behavior: still ? 'auto' : 'smooth' })
  }

  useEffect(() => {
    scroller.current?.focus({ preventScroll: true })
  }, [story])

  if (!story) return null

  return (
    <div
      ref={scroller}
      tabIndex={-1}
      role="dialog"
      aria-modal
      aria-label={t.story.open}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
          e.preventDefault()
          go(at + 1)
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
          e.preventDefault()
          go(at - 1)
        }
      }}
      className={`fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-panel text-ink outline-none ${phone ? 'snap-y snap-mandatory' : ''}`}
    >
      {/* Top: the progress (one rule on a desktop, one segment a scene on a phone) and the close button. */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-10 pt-[env(safe-area-inset-top)]">
        {phone ? (
          <div className="flex gap-1 px-3 pt-3" role="progressbar" aria-valuemin={1} aria-valuemax={scenes.length} aria-valuenow={at + 1} aria-label={t.story.progress(at + 1, scenes.length)}>
            {scenes.map((sc, i) => (
              <span key={sc.id} className={`h-0.5 flex-1 transition-colors duration-300 ${SEG[scenes[lamp].ground]} ${i <= at ? 'bg-current' : 'bg-current/25'}`} />
            ))}
          </div>
        ) : (
          <ProgressRule scroller={scroller} />
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t.story.close}
          className={`pointer-events-auto absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 grid size-11 place-items-center transition-colors md:top-4 md:right-4 ${CHROME[scenes[lamp].ground]}`}
        >
          <X size={20} />
        </button>
      </div>

      {/* Phone: tap the left edge to step back, anywhere else on the right to step on. Scrolling still works; the
          last scene keeps its button free. */}
      {phone && at < scenes.length - 1 && (
        <div className="pointer-events-none fixed inset-y-24 inset-x-0 z-[5] grid grid-cols-[1fr_2fr]">
          <button type="button" className="pointer-events-auto opacity-0" aria-label={t.story.prev} onClick={() => go(at - 1)} />
          <button type="button" className="pointer-events-auto opacity-0" aria-label={t.story.next} onClick={() => go(at + 1)} />
        </div>
      )}

      <Backlight light={scenes[lamp].light} ground={GROUND[scenes[lamp].ground]} />
      {scenes.map((def, i) => (
          <Scene key={def.id} def={def} index={i} scroller={scroller} phone={phone} still={still} setRef={(j, el) => (sections.current[j] = el)} />
      ))}
    </div>
  )
}
