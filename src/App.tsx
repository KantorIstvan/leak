import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ClerkFailed, ClerkLoading, useAuth } from '@clerk/react'
import { ArrowsClockwise, CalendarBlank, CaretRight, ChartBar, CloudSlash, DotsThree, Drop, GearSix, GithubLogo, GoogleLogo, MagnifyingGlass, Plus, Question, SidebarSimple, Tag, Target, type Icon } from '@phosphor-icons/react'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'
import { EmailSignIn, UserButton } from './Auth'
import { clerk, desktop, finishSso, startSso } from './clerk'
import { setKeyStore } from './crypt'
import { Commands } from './Commands'
import { clearLocal, refresh, setToken, syncFailed } from './cloud'
import { DATA_COLORS, db, DEFAULT_SETTINGS, type Theme, type Tx } from './db'
import { dicts } from './i18n'
import { formatMoney, monthOf, ssoReturn, today } from './lib'
import { TxForm } from './TxSheet'
import { Button, Ctx, Sheet, Spinner, type AppCtx } from './ui'
import { MonthPage } from './pages/Month'
import { YearPage } from './pages/Year'
import { YearStory } from './pages/Story'
import { StoryOffer } from './StoryOffer'
import { markStorySeen, storyDue, storySeen } from './story'
import { GoalsPage } from './pages/Goals'
import { CategoriesPage } from './pages/Categories'
import { SettingsPage } from './pages/Settings'
import { HelpPage } from './pages/Help'
import { Updater } from './Updater'
import { SubsPage } from './pages/Subs'

type Page = 'month' | 'year' | 'subs' | 'goals' | 'categories' | 'settings' | 'help'
const NAV: { id: Page; icon: Icon }[] = [
  { id: 'month', icon: CalendarBlank },
  { id: 'year', icon: ChartBar },
  { id: 'subs', icon: ArrowsClockwise },
  { id: 'goals', icon: Target },
  { id: 'categories', icon: Tag },
  { id: 'settings', icon: GearSix },
  { id: 'help', icon: Question },
]

// Phones: a tab bar holds five things at most, so three pages and the add button get a slot and the rest sit behind More.
const TABS: Page[] = ['month', 'year', 'subs']
const MORE: Page[] = ['goals', 'categories', 'settings', 'help']
const icon = (id: Page) => NAV.find((n) => n.id === id)!.icon

/** One slot of the phone tab bar: 56px tall, a rule on top of the current one. */
function Tab({ icon: I, label, on, onClick, shot }: { icon: Icon; label: string; on: boolean; onClick: () => void; shot?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={on ? 'page' : undefined}
      data-shot={shot}
      className={`flex h-14 min-w-0 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
        on ? 'text-zinc-900 shadow-[inset_0_2px_0_var(--color-ink)] dark:text-white' : 'text-zinc-500 dark:text-zinc-400'
      }`}
    >
      <I size={22} weight={on ? 'fill' : 'regular'} />
      <span className="max-w-full truncate px-1">{label}</span>
    </button>
  )
}

const readPage = (): Page => {
  const h = location.hash.slice(1) as Page
  return NAV.some((n) => n.id === h) ? h : 'month'
}

function usePage() {
  const [page, setPage] = useState(readPage)
  useEffect(() => {
    const on = () => setPage(readPage())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return [page, (p: Page) => (location.hash = p)] as const
}

/** Light/dark from the setting (or the OS). Before settings load it keeps what index.html set. */
function useTheme(theme: Theme | undefined) {
  useEffect(() => {
    if (!theme) return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme !== 'light' && mq.matches))
    apply()
    mq.addEventListener('change', apply)
    // index.html paints this before the app loads, so a dark window never opens white.
    try {
      localStorage.setItem('leak-look', JSON.stringify({ theme }))
    } catch {
      // storage blocked: the next start just follows the OS
    }
    return () => mq.removeEventListener('change', apply)
  }, [theme])
}

/** Sidebar collapsed to an icon rail; remembered on this device. */
function useCollapsed() {
  const [collapsed, set] = useState(() => {
    try {
      return localStorage.getItem('leak-sidebar') === 'rail'
    } catch {
      return false
    }
  })
  const toggle = () => {
    set(!collapsed)
    try {
      localStorage.setItem('leak-sidebar', collapsed ? 'full' : 'rail')
    } catch {
      // storage blocked: collapsed for this session only
    }
  }
  return [collapsed, toggle] as const
}

/** Sidebar entry. Collapsed, the label hides and shows as a tooltip; icons keep their place, so nothing jumps. */
function SideItem({ icon: I, label, on, collapsed, onClick }: { icon: Icon; label: string; on?: boolean; collapsed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={on ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      data-tip={collapsed ? label : undefined}
      data-tip-side="right"
      className={`flex h-9 min-w-0 items-center gap-3 px-[13px] text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-accent ${
        on
          ? 'bg-ink/5 text-zinc-900 shadow-[inset_2px_0_0_var(--color-ink)] dark:text-white'
          : 'text-zinc-600 hover:bg-ink/5 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
      }`}
    >
      <I size={18} weight={on ? 'fill' : 'regular'} className="shrink-0" />
      {!collapsed && <span className="overflow-hidden whitespace-nowrap">{label}</span>}
    </button>
  )
}

const reload = () => location.reload()

/** The year whose story is due and not yet offered on this device, or null. */
const dueOffer = () => {
  const due = storyDue()
  return due && due > storySeen() ? due : null
}

export default function App() {
  const { isLoaded, isSignedIn, getToken } = useAuth()
  // When Main can show: at once if this device holds the account's data from the last session, else after the first sync.
  const [data, setData] = useState<'wait' | 'ready' | 'failed'>('wait')
  const [finishing, setFinishing] = useState(false)
  // Desktop return from Google/GitHub: the OS hands the running app Clerk's leakbudget:// link, or starts Leak with it.
  useEffect(() => {
    if (!desktop || !isLoaded) return
    const finish = (links: string[] | null) => {
      const link = links?.find((l) => ssoReturn(l))
      if (!link) return
      setFinishing(true)
      finishSso(link)
        .catch((e) => {
          console.error(e)
          alert(`${dicts[DEFAULT_SETTINGS.lang].signInFailed}\n\n${e?.message ?? e}`)
        })
        .finally(() => setFinishing(false))
    }
    void getCurrent().then(finish)
    const off = onOpenUrl(finish)
    return () => void off.then((stop) => stop())
  }, [isLoaded])
  useEffect(() => {
    if (!isLoaded) return
    setData('wait')
    // A signed-out device keeps none of the account's data. Failures surface through main.tsx's rejection handler.
    if (!isSignedIn) return void clearLocal()
    setToken(() => getToken())
    // The key that encrypts the account's data in Supabase lives with the Clerk user (crypt.ts), never in Supabase.
    setKeyStore({
      read: async (fresh) => {
        if (fresh) await clerk.user?.reload()
        const k = clerk.user?.unsafeMetadata.leakKey
        return typeof k === 'string' ? k : undefined
      },
      write: async (k) => {
        const user = clerk.user
        if (!user) throw new Error('Not signed in')
        await user.update({ unsafeMetadata: { ...user.unsafeMetadata, leakKey: k } })
      },
    })
    let live = true
    ;(async () => {
      // The sync refreshes the last session's data in the background; offline that data stays, under a banner (Main).
      if ((await db.settings.count()) && live) setData('ready')
      await refresh().catch(console.error)
      // Dev-only sample data (demo.ts); seeded after the sync so it lands in the signed-in account with its categories.
      if (import.meta.env.DEV && live && location.search.includes('demo')) await import('./demo').then((m) => m.seedDemo())
      if (live) setData((await db.settings.count()) ? 'ready' : 'failed')
    })()
    return () => {
      live = false
    }
  }, [isLoaded, isSignedIn, getToken])

  // Clerk could not load (offline, or its servers are down), so nobody can sign in: show what this device has.
  if (!isLoaded)
    return (
      <>
        <ClerkLoading>
          <Loading />
        </ClerkLoading>
        <ClerkFailed>
          <OfflineStart />
        </ClerkFailed>
      </>
    )
  if (finishing) return <Loading />
  if (!isSignedIn) return <SignedOut />
  if (data === 'failed') return <NoConnection />
  return data === 'ready' ? <Main /> : <Loading />
}

/** The window while Clerk loads, a new device syncs or a sign-in finishes: empty for 400ms, then a spinner. */
function Loading() {
  return (
    <div className="late grid min-h-dvh place-items-center text-zinc-500 dark:text-zinc-400">
      <Spinner className="size-6" />
    </div>
  )
}

/** Full-window message under the logo, for the screens before the app proper. */
function Notice({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  useTheme('system')
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <div className="grid max-w-sm justify-items-center gap-4 text-center">
        <span className="grid size-12 place-items-center bg-accent text-accent-fg">
          <Drop size={26} weight="fill" />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{hint}</p>
        {children}
      </div>
    </div>
  )
}

function SignedOut() {
  const t = dicts[DEFAULT_SETTINGS.lang]
  const [waiting, setWaiting] = useState(false)
  // Web: the email form; its "Other ways to sign in" opens Clerk's modal, with Google and GitHub.
  if (!desktop)
    return (
      <Notice title="Leak" hint={t.accountHint}>
        <EmailSignIn t={t} />
      </Notice>
    )
  // Desktop: Google/GitHub finish in the browser, and App hears back from it.
  if (waiting)
    return (
      <Notice title="Leak" hint={t.ssoWaiting}>
        <Button variant="ghost" onClick={() => setWaiting(false)}>
          {t.cancel}
        </Button>
      </Notice>
    )
  const sso = (strategy: 'oauth_google' | 'oauth_github') =>
    startSso(strategy).then(
      () => setWaiting(true),
      (e) => {
        console.error(e)
        alert(`${t.signInFailed}\n\n${e?.message ?? e}`)
      },
    )
  return (
    <Notice title="Leak" hint={t.accountHint}>
      <div className="grid w-full gap-2">
        <Button onClick={() => sso('oauth_google')}>
          <GoogleLogo size={18} weight="bold" />
          {t.continueGoogle}
        </Button>
        <Button onClick={() => sso('oauth_github')}>
          <GithubLogo size={18} weight="bold" />
          {t.continueGithub}
        </Button>
        <div className="my-3 flex items-center gap-3 text-xs tracking-[0.12em] text-zinc-500 uppercase">
          <span className="h-px flex-1 bg-line" />
          {t.or}
          <span className="h-px flex-1 bg-line" />
        </div>
        <EmailSignIn t={t} />
      </div>
    </Notice>
  )
}

function NoConnection() {
  const t = dicts[DEFAULT_SETTINGS.lang]
  return (
    <Notice title={t.noConnection} hint={t.noConnectionHint}>
      <Button variant="primary" onClick={reload}>
        {t.retry}
      </Button>
    </Notice>
  )
}

/** Clerk could not load: this device's data from the last session, read-only, or why there is nothing to show. */
function OfflineStart() {
  const cached = useLiveQuery(() => db.settings.count())
  // Clerk only tries again on a reload.
  useEffect(() => {
    addEventListener('online', reload)
    return () => removeEventListener('online', reload)
  }, [])
  if (cached === undefined) return null
  return cached ? <Main clerkDown /> : <NoConnection />
}

function Main({ clerkDown = false }: { clerkDown?: boolean }) {
  const settings = useLiveQuery(async () => (await db.settings.get('app')) ?? DEFAULT_SETTINGS)
  const cats = useLiveQuery(() => db.categories.toArray())
  const failed = useSyncExternalStore(syncFailed.subscribe, syncFailed.get)
  const [page, go] = usePage()
  const [month, setMonth] = useState(() => monthOf(today()))
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [editing, setEditing] = useState<Tx | 'new' | null>(null)
  const [collapsed, toggleSidebar] = useCollapsed()
  const [palette, setPalette] = useState(false)
  const [more, setMore] = useState(false)
  // The year story: the year open as a full-screen overlay, and the year-end offer as a modal (from 20 December, through January).
  const [story, setStory] = useState<number | null>(null)
  const [offer, setOffer] = useState(dueOffer)
  // A desktop app stays open for days: look again whenever the window comes back, so 20 December is not missed. Not
  // over another dialog (a half-filled entry): the offer waits for the next time the window comes back.
  useEffect(() => {
    const check = () => setOffer((o) => o ?? (document.querySelector('dialog[open]') ? null : dueOffer()))
    addEventListener('focus', check)
    return () => removeEventListener('focus', check)
  }, [])
  // Opening the story of the year that is due counts as seeing it, so the offer does not come back for it. Before
  // 20 December the running year's story is still unfinished: opening it then leaves the year-end offer to come.
  const openStory = (y: number) => {
    if (y === storyDue()) {
      markStorySeen(y)
      setOffer(null)
    }
    setStory(y)
  }
  useTheme(settings?.theme)
  // On focus, fetch what other devices changed meanwhile, then charge subscriptions in case the app stayed open past
  // a charge day (App did both on start). Offline this fails quietly: the banner says so, and an alert would refocus
  // the window and loop.
  useEffect(() => {
    if (clerkDown) return
    const sync = () => void refresh().catch(console.error)
    addEventListener('focus', sync)
    addEventListener('online', sync)
    return () => {
      removeEventListener('focus', sync)
      removeEventListener('online', sync)
    }
  }, [clerkDown])
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    root.lang = settings.lang
    root.toggleAttribute('data-colorblind', !!settings.colorblind)
    // Colours picked in Settings, inline so they win over the defaults in light and dark. Colour-blind mode locks them out.
    for (const k of DATA_COLORS) {
      const c = !settings.colorblind && settings.colors?.[k]
      if (c) root.style.setProperty(`--color-${k}`, c)
      else root.style.removeProperty(`--color-${k}`)
    }
  }, [settings])

  const ctx = useMemo<AppCtx | null>(() => {
    if (!settings || !cats) return null
    const t = dicts[settings.lang]
    return {
      s: settings,
      t,
      cats,
      cat: new Map(cats.map((c) => [c.id, c])),
      money: (minor, compact) => formatMoney(minor, settings.currency, t.locale, compact),
    }
  }, [settings, cats])

  if (!ctx) return null
  const { t } = ctx

  const add = () => setEditing('new')
  const openMonth = (m: string) => {
    setMonth(m)
    go('month')
  }
  // New entries default to today when viewing the current month, else the 1st of the viewed month.
  const defaultDate = monthOf(today()) === month ? today() : `${month}-01`

  return (
    <Ctx.Provider value={ctx}>
      {/* Desktop: the sidebar sits on the canvas and the page scrolls inside an inset panel. Phones scroll the window. */}
      <div
        className="min-h-dvh md:grid md:h-dvh md:min-h-0 md:grid-cols-[var(--side)_minmax(0,1fr)] md:motion-safe:transition-[grid-template-columns] md:motion-safe:duration-200"
        style={{ '--side': collapsed ? '4.25rem' : '15rem' } as CSSProperties}
      >
        <aside className="hidden min-w-0 flex-col px-3 pt-4 pb-3 md:flex">
          {/* Tile centred on the nav icons below, wordmark on their labels; text-box trims to the caps so they centre on the tile. */}
          <div className="mb-6 flex h-9 items-center gap-1.5 overflow-hidden px-2">
            <span className="grid size-7 shrink-0 place-items-center bg-accent text-accent-fg">
              <Drop size={16} weight="fill" />
            </span>
            {!collapsed && <span className="font-display text-2xl font-medium tracking-tight whitespace-nowrap [text-box:trim-both_cap_alphabetic]">Leak</span>}
          </div>
          <nav className="grid gap-0.5">
            {NAV.filter((n) => n.id !== 'settings' && n.id !== 'help').map(({ id, icon }) => (
              <SideItem key={id} icon={icon} label={t.nav[id]} on={page === id} collapsed={collapsed} onClick={() => go(id)} />
            ))}
          </nav>
          <div className="mt-auto grid gap-0.5">
            <Button
              variant="primary"
              className={`mb-3 ${collapsed ? 'w-11 px-0' : ''}`}
              onClick={add}
              aria-label={collapsed ? t.addTx : undefined}
              data-tip={collapsed ? t.addTx : undefined}
              data-tip-side="right"
            >
              <Plus size={16} weight="bold" className="shrink-0" />
              {!collapsed && <span className="overflow-hidden">{t.addTx}</span>}
            </Button>
            <SideItem icon={MagnifyingGlass} label={t.paletteHint} collapsed={collapsed} onClick={() => setPalette(true)} />
            <SideItem icon={Question} label={t.nav.help} on={page === 'help'} collapsed={collapsed} onClick={() => go('help')} />
            <SideItem icon={SidebarSimple} label={collapsed ? t.expandSidebar : t.collapseSidebar} collapsed={collapsed} onClick={toggleSidebar} />
            {/* Settings live in the account menu; without an account (Clerk down) they keep their own item. */}
            <div className="mt-2 border-t border-line pt-2">
              <UserButton
                t={t}
                collapsed={collapsed}
                current={page === 'settings'}
                onSettings={() => go('settings')}
                fallback={<SideItem icon={GearSix} label={t.nav.settings} on={page === 'settings'} collapsed={collapsed} onClick={() => go('settings')} />}
              />
            </div>
          </div>
        </aside>

        {/* relative: absolutely placed descendants (sr-only file inputs, popovers) belong to this scroller. Without it
            they hang off the window and stretch it, so the window scrolls past the app into nothing. */}
        <main className="relative px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:my-2 md:mr-2 md:overflow-y-auto md:bg-panel md:px-10 md:pt-10 md:pb-16 md:ring-1 md:ring-line">
          {(failed || clerkDown) && (
            <div
              role="status"
              className="anim-fade mx-auto mb-6 flex max-w-6xl items-center gap-3 rounded-xl bg-zinc-100 py-2 pr-2 pl-4 text-sm text-zinc-700 max-md:mt-3 max-md:mb-0 dark:bg-zinc-800/70 dark:text-zinc-300"
            >
              <CloudSlash size={18} className="shrink-0" aria-hidden />
              <span className="flex-1">{t.offline}</span>
              <Button variant="ghost" className="h-8 px-3" onClick={clerkDown ? reload : () => refresh().catch(console.error)}>
                {t.retry}
              </Button>
            </div>
          )}
          <div key={page} className="anim-fade-up mx-auto max-w-6xl">
            {page === 'month' && <MonthPage month={month} setMonth={setMonth} onAdd={add} onEdit={setEditing} />}
            {page === 'year' && <YearPage year={year} setYear={setYear} openMonth={openMonth} openStory={() => openStory(year)} />}
            {page === 'subs' && <SubsPage />}
            {page === 'goals' && <GoalsPage />}
            {page === 'categories' && <CategoriesPage />}
            {page === 'settings' && <SettingsPage />}
            {page === 'help' && <HelpPage go={go} onAdd={add} />}
          </div>
        </main>
      </div>

      {story !== null && <YearStory year={story} onClose={() => setStory(null)} />}
      {offer !== null && story === null && (
        <StoryOffer
          year={offer}
          onLater={() => {
            markStorySeen(offer)
            setOffer(null)
          }}
          onOpen={() => openStory(offer)}
        />
      )}

      {/* Phones: the tab bar. Three pages, the add button in the middle where the thumb rests, and More for the rest. */}
      <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-ink bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
        {TABS.slice(0, 2).map((id) => (
          <Tab key={id} icon={icon(id)} label={t.nav[id]} on={page === id} onClick={() => go(id)} />
        ))}
        <button type="button" onClick={add} aria-label={t.addTx} data-shot="add" className="group grid h-14 place-items-center focus-visible:outline-none">
          <span className="grid size-11 place-items-center bg-accent text-accent-fg transition group-active:scale-95 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent">
            <Plus size={22} weight="bold" />
          </span>
        </button>
        <Tab icon={icon('subs')} label={t.navShort.subs} on={page === 'subs'} onClick={() => go('subs')} />
        <Tab icon={DotsThree} label={t.more} on={MORE.includes(page)} onClick={() => setMore(true)} shot="more" />
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title={t.more}>
        <ul className="-mx-4 border-t border-line">
          {[
            ...MORE.map((id) => ({ id: id as string, icon: icon(id), label: t.nav[id], on: page === id, run: () => go(id) })),
            { id: 'search', icon: MagnifyingGlass, label: t.paletteHint, on: false, run: () => setPalette(true) },
          ].map(({ id, icon: I, label, on, run }) => (
            <li key={id} className="border-b border-line last:border-0">
              <button
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => {
                  setMore(false)
                  run()
                }}
                className={`flex h-14 w-full items-center gap-4 px-4 text-left text-base transition-colors active:bg-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${on ? 'font-semibold' : ''}`}
              >
                <I size={22} weight={on ? 'fill' : 'regular'} className="shrink-0" />
                <span className="flex-1 truncate">{label}</span>
                <CaretRight size={16} className="shrink-0 text-zinc-500" />
              </button>
            </li>
          ))}
        </ul>
      </Sheet>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? t.addTx : t.editTx}>
        {editing && <TxForm tx={editing === 'new' ? undefined : editing} defaultDate={defaultDate} onDone={() => setEditing(null)} />}
      </Sheet>
      <Commands
        page={page}
        go={go}
        add={add}
        edit={setEditing}
        month={month}
        setMonth={setMonth}
        year={year}
        setYear={setYear}
        toggleSidebar={toggleSidebar}
        palette={palette}
        setPalette={setPalette}
      />
      <Updater />
    </Ctx.Provider>
  )
}
