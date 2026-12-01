import { useState, type CSSProperties } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus } from '@phosphor-icons/react'
import { add, remove, update } from '../cloud'
import { db, type Goal } from '../db'
import { byMonth, parseAmount, setSaved, summarize, toInput } from '../lib'
import { Button, cardCls, ConfirmButton, Empty, Field, Form, glide, inputCls, MoneyInput, PageHeader, Sheet, useApp, usePhone } from '../ui'

export function GoalsPage() {
  const { t } = useApp()
  const year = new Date().getFullYear()
  const goals = useLiveQuery(() => db.goals.toArray())
  const txs = useLiveQuery(() => db.txs.where('date').between(`${year}-01-01`, `${year}-12-31`, true, true).toArray())
  const [editing, setEditing] = useState<Goal | 'new' | null>(null)
  const [adding, setAdding] = useState<Goal | null>(null)
  const phone = usePhone()

  // Average monthly profit over months that have data this year.
  let avgProfit = 0
  if (txs) {
    const active = byMonth(txs, year).filter((m) => m.income || m.expense).length
    const s = summarize(txs)
    avgProfit = active ? (s.income - s.expense) / active : 0
  }

  return (
    <>
      <PageHeader title={t.goalsTitle}>
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={16} weight="bold" />
          <span className="max-[359px]:sr-only">{phone ? t.add : t.newGoal}</span>
        </Button>
      </PageHeader>
      <p className="mb-6 max-w-[65ch] text-sm text-zinc-600 md:-mt-3 dark:text-zinc-400">{t.goalsHint}</p>

      {goals && !goals.length && (
        <Empty
          title={t.emptyGoals}
          action={
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus size={16} weight="bold" />
              {t.newGoal}
            </Button>
          }
        />
      )}

      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
        {goals?.map((g, i) => <GoalCard key={g.id} goal={g} i={i} avgProfit={avgProfit} onClick={() => setEditing(g)} onAdd={() => setAdding(g)} />)}
      </div>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? t.newGoal : t.editGoal}>
        {editing && <GoalForm goal={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Sheet>
      <Sheet open={adding !== null} onClose={() => setAdding(null)} title={adding ? `${t.addMoney}: ${adding.name}` : t.addMoney}>
        {adding && <AddForm goal={adding} onDone={() => setAdding(null)} />}
      </Sheet>
    </>
  )
}

/**
 * One goal. Reaching it is the high point: green from then on, and when it happens on screen (a save, an undo) the
 * card jumps and its tick draws itself in. A goal already reached when the page opens just shows it.
 */
function GoalCard({ goal: g, i, avgProfit, onClick, onAdd }: { goal: Goal; i: number; avgProfit: number; onClick: () => void; onAdd: () => void }) {
  const { t, money } = useApp()
  const left = Math.max(0, g.target - g.saved)
  const pct = g.target ? Math.min(100, (g.saved / g.target) * 100) : 0
  const reached = left === 0
  const [was, setWas] = useState(reached)
  const [cheer, setCheer] = useState(false)
  if (reached !== was) {
    setWas(reached)
    setCheer(reached)
  }
  return (
    <div style={{ '--i': i } as CSSProperties} className="anim-stagger min-w-0">
      <button
        type="button"
        onClick={onClick}
        className={`${cardCls} w-full min-w-0 pt-4 pb-2 text-left transition hover:bg-ink/[0.03] focus-visible:outline-2 focus-visible:outline-accent ${cheer ? 'anim-cheer' : ''}`}
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="truncate font-display text-[1.375rem] leading-tight font-medium">{g.name}</h2>
          <span className="num shrink-0 text-sm text-zinc-600 dark:text-zinc-400">{Math.round(pct)}%</span>
        </div>
        <div className="num mt-3 font-display tracking-[-0.02em] text-3xl leading-tight">
          {money(g.saved)} <span className="font-sans text-base tracking-normal text-zinc-500 dark:text-zinc-400">/ {money(g.target)}</span>
        </div>
        <div className="mt-3 h-2 overflow-hidden bg-line">
          <div className={`anim-grow h-full origin-left ${glide} ${reached ? 'bg-income' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {reached ? (
            <span className="flex items-center gap-1.5 font-medium text-income">
              <svg viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" pathLength={1} className={cheer ? 'anim-draw' : ''} />
              </svg>
              {t.reached}
            </span>
          ) : avgProfit > 0 ? (
            `${t.left(money(left))}, ${t.monthsToGo(Math.ceil(left / avgProfit))}`
          ) : (
            t.noEstimate
          )}
        </p>
      </button>
      <Button variant="ghost" className="mt-1" onClick={onAdd}>
        <Plus size={16} weight="bold" />
        {t.addMoney}
      </Button>
    </div>
  )
}

function GoalForm({ goal, onDone }: { goal?: Goal; onDone: () => void }) {
  const { t } = useApp()
  const [name, setName] = useState(goal?.name ?? '')
  const [target, setTarget] = useState(goal ? toInput(goal.target) : '')
  const [saved, setSavedInput] = useState(goal ? toInput(goal.saved) : '')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  async function submit() {
    const tgt = parseAmount(target)
    // Empty, "0" and "0,00" all mean nothing saved yet.
    const sv = /^[\s0.,]*$/.test(saved) ? 0 : parseAmount(saved)
    const errs = { name: name.trim() ? undefined : t.nameRequired, target: tgt ? undefined : t.amountInvalid, saved: sv === null ? t.amountInvalid : undefined }
    setErrors(errs)
    if (!name.trim() || !tgt || sv === null) return
    const data = { name: name.trim(), target: tgt }
    if (goal) await update('goals', [goal.id], sv === goal.saved ? data : { ...data, ...setSaved(goal, sv) })
    else await add('goals', [{ ...data, ...setSaved({ saved: 0 }, sv) }])
    onDone()
  }

  return (
    <Form onSubmit={submit}>
      <Field label={t.name} error={errors.name}>
        <input className={inputCls} data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.target} error={errors.target}>
          <MoneyInput value={target} onChange={setTarget} />
        </Field>
        <Field label={t.saved} error={errors.saved}>
          <MoneyInput value={saved} onChange={setSavedInput} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {goal ? (
          <ConfirmButton
            label={t.delete}
            onConfirm={async () => {
              await remove('goals', [goal.id])
              onDone()
            }}
          />
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onDone}>
            {t.cancel}
          </Button>
          <Button variant="primary" type="submit">
            {t.save}
          </Button>
        </div>
      </div>
    </Form>
  )
}

/** Puts money toward a goal without retyping its total. */
function AddForm({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const { t } = useApp()
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string>()

  async function submit() {
    const a = parseAmount(amount)
    setError(a ? undefined : t.amountInvalid)
    if (!a) return
    await update('goals', [goal.id], setSaved(goal, goal.saved + a))
    onDone()
  }

  return (
    <Form onSubmit={submit}>
      <Field label={t.amount} error={error}>
        <MoneyInput value={amount} onChange={setAmount} data-autofocus />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t.cancel}
        </Button>
        <Button variant="primary" type="submit">
          {t.add}
        </Button>
      </div>
    </Form>
  )
}
