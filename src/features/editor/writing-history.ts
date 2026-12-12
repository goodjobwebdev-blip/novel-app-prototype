type Counts = { added: number; removed: number }
export type DailyActivity = Counts & {
  elapsedMs: number
  sessions: number
  scenes: Record<string, Counts>
}
type Day = {
  elapsedMs: number
  sessions: number
  scenes: Record<string, Counts & { aiAdded: number; aiRemoved: number }>
}
type Ledger = { date: string; day: Day; lastEdit?: number }

export function dayKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function periodTotals(days: Record<string, DailyActivity>, now: Date) {
  const today = dayKey(now)
  const monday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7))
  const total = (since: string) => {
    let net = 0, elapsedMs = 0
    for (const [date, day] of Object.entries(days)) {
      if (date < since || date > today) continue
      net += day.added - day.removed
      elapsedMs += day.elapsedMs
    }
    return { net, elapsedMs }
  }
  return { today: total(today), week: total(monday), month: total(today.slice(0, 7) + '-01') }
}

function emptyDay(): Day {
  return { elapsedMs: 0, sessions: 0, scenes: {} }
}

function summarize(day: Day, includeAI: boolean): DailyActivity {
  const result: DailyActivity = { elapsedMs: day.elapsedMs, sessions: day.sessions, added: 0, removed: 0, scenes: {} }
  for (const [id, counts] of Object.entries(day.scenes)) {
    const added = counts.added + (includeAI ? counts.aiAdded : 0)
    const removed = counts.removed + (includeAI ? counts.aiRemoved : 0)
    result.scenes[id] = { added, removed }
    result.added += added
    result.removed += removed
  }
  return result
}

// The active day is the only record serialized on each edit. Older totals
// are loaded when the sheet opens or when the date changes.
export function createWritingHistory(bookId: string, pauseAfter: number) {
  const key = 'arc.writing-history.v1.' + bookId
  const archiveKey = key + '.past'
  let active: Ledger | undefined
  let past: Record<string, Day> | undefined
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved?.day?.scenes && typeof saved.date === 'string') active = saved
  } catch { /* Continue in memory if storage is unavailable. */ }

  function archive(): Record<string, Day> {
    if (!past) {
      try { past = JSON.parse(localStorage.getItem(archiveKey) ?? '{}') }
      catch { past = {} }
    }
    return past ??= {}
  }

  function save() {
    try {
      if (active) localStorage.setItem(key, JSON.stringify(active))
    } catch { /* A storage error must never block typing. */ }
  }

  function select(date: string) {
    if (active?.date === date) return active
    if (active) {
      const days = archive()
      days[active.date] = active.day
      try { localStorage.setItem(archiveKey, JSON.stringify(days)) } catch { /* Keep in memory. */ }
    }
    active = { date, day: archive()[date] ?? emptyDay() }
    return active
  }

  // Settle the idle-capped tail once on the next edit/reset. For a live
  // preview, apply the same calculation to a copy. Local days can be 23/25 h.
  function accrue(now: number, getDay: (date: string) => Pick<Day, 'elapsedMs' | 'sessions'>) {
    if (active?.lastEdit === undefined) return
    const start = active.lastEdit
    const end = Math.min(now, start + pauseAfter)
    let cursor = start
    while (cursor < end) {
      const date = new Date(cursor)
      const day = getDay(dayKey(date))
      if (cursor > start) day.sessions++
      const next = Math.min(end, new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime())
      day.elapsedMs += next - cursor
      cursor = next
    }
  }

  return {
    record(now: number, sceneId: string, origin: 'writer' | 'ai', delta: number, continuing: boolean) {
      accrue(now, date => select(date).day)
      const date = dayKey(new Date(now))
      // Crossing midnight during active writing already counted this session.
      const newSession = !continuing || active?.date !== date
      const entry = select(date)
      const day = entry.day
      if (newSession) day.sessions++
      const counts = day.scenes[sceneId] ??= { added: 0, removed: 0, aiAdded: 0, aiRemoved: 0 }
      if (origin === 'ai') {
        counts.aiAdded += Math.max(0, delta)
        counts.aiRemoved += Math.max(0, -delta)
      } else {
        counts.added += Math.max(0, delta)
        counts.removed += Math.max(0, -delta)
      }
      entry.lastEdit = now
      save()
    },
    reset(now: number) {
      if (!active) return
      accrue(now, date => select(date).day)
      delete active.lastEdit
      save()
    },
    history(now: number, includeAI: boolean) {
      const result: Record<string, DailyActivity> = {}
      for (const [date, day] of Object.entries(archive())) result[date] = summarize(day, includeAI)
      if (active) result[active.date] = summarize(active.day, includeAI)
      accrue(now, date => result[date] ??= summarize(emptyDay(), includeAI))
      return result
    },
  }
}
