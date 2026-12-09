// The panel: state, worker wiring and the page layout. Presentation rules live in ../view.
import type { Snapshot } from '../protocol'
import type { AgentView } from '../protocol'
import { highlightMark, relatedKeys, type MenuItem } from '../view/extras'
import { cardsOf, elsewhereCount, filteredOutCount, filterProjects, listedKeys, unreviewedCompletedKeys, visibleProjects } from '../view/layout'
import { resolveLang, setLang, t } from '../i18n'
import { isNarrowBoardWidth, observeBoardWidth } from '../view/board'
import { ANY_PROJECT, pruneCollapsed, shouldKeepModal, validAnchor } from '../view/guards'
import { DEFAULT_PREFS, type Prefs } from '../view/prefs'
import type { CardContext } from './card'
import { FeedView } from './feed'
import { GraphView } from './graph'
import { QueueView } from './queue'
import { Header } from './header'
import { Fragment, html, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Out } from './h'
import {
  act,
  currentScheme,
  loadPrefs,
  messageOf,
  onSnapshot,
  orcaLocale,
  readSnapshot,
  refreshSnapshot,
  review,
  savePref,
  shareLocale,
  startHeartbeat
} from './host'
import { CreateWorktreeModal } from './modal'
import { Icon } from './icons'
import { ContextMenu, copyText, Tooltip } from './popups'
import { ProjectTable } from './project'

/** Durations on the cards are minutes: a 30 s tick keeps them honest without redrawing constantly. */
const TICK_MS = 30_000
const NO_KEYS: ReadonlySet<string> = new Set()
type Entry = { card: AgentView[]; elsewhere: number }

/** How long the pointer rests on a card before its tooltip shows. */
const TIP_DELAY_MS = 400

function Callout({ tone, title, children, onDismiss }: { tone: 'warn' | 'danger' | 'info'; title?: string; children?: Out; onDismiss?: () => void }): Out {
  return html`<div class=${`callout ${tone}`} role=${tone === 'danger' ? 'alert' : 'status'}>
    <div class="callout-body">
      ${title ? html`<strong>${title}</strong>` : null}
      <div>${children}</div>
    </div>
    ${onDismiss ? html`<button type="button" class="icon-btn" aria-label=${t('Dismiss')} title=${t('Dismiss')} onClick=${onDismiss}><${Icon} name="close" /></button>` : null}
  </div>`
}

function Failure({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }): Out {
  return html`<${Callout} tone="danger" title=${title}>
    <p class="gap">${message}</p>
    <button type="button" class="btn" onClick=${onRetry}>${t('Retry')}</button>
  <//>`
}

export function App(): Out {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  /** Why the worker could not be reached at all (distinct from a snapshot in `error`). */
  const [unreachable, setUnreachable] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [notice, setNoticeState] = useState<{ text: string; tone: 'warn' | 'info' } | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  const [creating, setCreating] = useState<string | null>(null)
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [tip, setTip] = useState<{ key: string; rect: { x: number; y: number; w: number; h: number } } | null>(null)
  const [menu, setMenu] = useState<{ key: string; at: { x: number; y: number } } | null>(null)
  const [boardNarrow, setBoardNarrow] = useState(false)
  const [completedExpanded, setCompletedExpanded] = useState<Record<string, boolean>>({})
  const [boardElement, setBoardElement] = useState<HTMLDivElement | null>(null)
  const tipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [now, setNow] = useState(() => Date.now())
  const [scheme, setScheme] = useState(currentScheme)
  /** The latest prefs, for updates that must not build on a stale render. */
  const prefsRef = useRef<Prefs | null>(null)
  prefsRef.current = prefs
  // The language is module state read by every label: set it before anything below renders.
  const lang = resolveLang(prefs?.language ?? 'auto', orcaLocale())
  setLang(lang)
  useEffect(() => {
    document.documentElement.lang = lang
    shareLocale(lang)
  }, [lang])

  useEffect(() => {
    let alive = true
    void loadPrefs().then((loaded) => alive && setPrefs(loaded))
    const stop = onSnapshot((next) => {
      setSnapshot(next)
      setUnreachable(null)
    })
    readSnapshot()
      .then((first) => alive && setSnapshot(first))
      .catch((error: unknown) => alive && setUnreachable(messageOf(error)))
    const stopBeat = startHeartbeat()
    const tick = setInterval(() => setNow(Date.now()), TICK_MS)
    // The `--orca-*` variables already changed in place; only the Codex icon depends on the scheme.
    const theme = orca.on('theme', () => setScheme(currentScheme()))
    return () => {
      alive = false
      stop()
      stopBeat()
      clearInterval(tick)
      theme.dispose()
    }
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      setSnapshot(await refreshSnapshot())
      setUnreachable(null)
    } catch (error) {
      setUnreachable(messageOf(error))
    } finally {
      setRefreshing(false)
    }
  }, [])

  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    prefsRef.current = { ...(prefsRef.current ?? DEFAULT_PREFS), [key]: value }
    setPrefs(prefsRef.current)
    savePref(key, value)
  }, [])

  const setNotice = useCallback((text: string | null, tone: 'warn' | 'info' = 'warn') => {
    clearTimeout(noticeTimer.current)
    setNoticeState(text === null ? null : { text, tone })
    // A confirmation fades by itself; a failure stays until dismissed.
    if (text !== null && tone === 'info') noticeTimer.current = setTimeout(() => setNoticeState(null), 2500)
  }, [])

  const hideTip = useCallback(() => {
    clearTimeout(tipTimer.current)
    setTip(null)
  }, [])

  // The tooltip never outlives the things that should dismiss it: Escape and any scroll.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && hideTip()
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', hideTip, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', hideTip, true)
      clearTimeout(tipTimer.current)
      clearTimeout(noticeTimer.current)
    }
  }, [hideTip])

  const run = useCallback(async (kind: 'supervisor.open' | 'supervisor.close', key: string) => {
    setBusyKey(key)
    setNotice(null)
    try {
      const result = await act(kind, key)
      if (!result.ok) setNotice(result.reason ?? t('The action did not happen.'))
    } catch (error) {
      setNotice(messageOf(error))
    } finally {
      setBusyKey(null)
    }
  }, [setNotice])

  /** Marks agents reviewed (or not). Board-only: the chat, agent and worktree stay as they are. */
  const markReviewed = useCallback(async (keys: string[], reviewed = true) => {
    if (keys.length === 0) return
    setNotice(null)
    try {
      const result = await review(keys, reviewed)
      if (!result.ok) setNotice(result.reason ?? t('The action did not happen.'))
      else if (result.changed > 0) {
        setNotice(
          reviewed ? t('Marked {n} as reviewed.', { n: result.changed }) : t('Marked {n} as not reviewed.', { n: result.changed }),
          'info'
        )
      }
    } catch (error) {
      setNotice(messageOf(error))
    }
  }, [setNotice])

  const closeModal = useCallback((projectId: string) => {
    setCreating(null)
    // Focus returns to the "+" that opened the modal.
    setTimeout(() => {
      const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-add-for]'))
      buttons.find((b) => b.getAttribute('data-add-for') === projectId)?.focus()
    }, 0)
  }, [])

  // Hover, tooltip and menu belong to the view they were made in.
  const view = prefs?.view
  useEffect(() => {
    setHoverKey(null)
    setMenu(null)
    hideTip()
  }, [view, hideTip])

  // The Create worktree modal closes when the snapshot is no longer ready; it picks its own project.
  useEffect(() => {
    if (creating !== null && snapshot && !shouldKeepModal(creating, snapshot)) setCreating(null)
  }, [creating, snapshot])

  // Forget folded state of projects that no longer exist (not on a partial read: a project may be missing only for now).
  useEffect(() => {
    const current = prefsRef.current
    if (!snapshot || snapshot.status !== 'ready' || snapshot.warnings.length > 0 || !current) return
    const pruned = pruneCollapsed(current.collapsed, snapshot.projects.map((p) => p.id))
    if (pruned !== current.collapsed) setPref('collapsed', pruned)
  }, [snapshot, prefs, setPref])

  useLayoutEffect(() => {
    if (prefs?.view !== 'board' || !boardElement) return
    const updateWidth = (width: number) => setBoardNarrow(isNarrowBoardWidth(width))
    return observeBoardWidth(boardElement, updateWidth)
  }, [boardElement, prefs?.view])

  // Per-snapshot derivations: the 30 s tick and hover state must not recompute them.
  /** Every card with its `+N`, to resolve the hovered or menu card and its relations. */
  const cards = useMemo(() => {
    const map = new Map<string, Entry>()
    for (const project of snapshot?.projects ?? []) {
      for (const card of cardsOf(project.agents)) map.set(card[0].key, { card, elsewhere: elsewhereCount(project, card) })
    }
    return map
  }, [snapshot])
  // Outside the board every row or node is one agent, so its tooltip and menu describe that agent alone.
  const entries = useMemo(() => {
    if (view === 'board') return cards
    const map = new Map<string, Entry>()
    for (const project of snapshot?.projects ?? []) for (const agent of project.agents) map.set(agent.key, { card: [agent], elsewhere: 0 })
    return map
  }, [snapshot, cards, view])
  const listed = useMemo(() => listedKeys(snapshot?.projects ?? []), [snapshot])

  const lost = unreachable
  if (!snapshot || snapshot.status === 'loading' || !prefs) {
    if (lost) return html`<main class="page"><${Failure} title=${t('Agent Supervisor could not start')} message=${lost} onRetry=${refresh} /></main>`
    return html`<main class="page" aria-busy="true" aria-label=${t('Loading agents')}>
      <div class="skeleton"></div><div class="skeleton"></div><div class="skeleton short"></div>
    </main>`
  }
  if (snapshot.status === 'error') {
    return html`<main class="page"><${Failure} title=${t('Could not read your agents')} message=${snapshot.error ?? t('Unknown error')} onRetry=${refresh} /></main>`
  }

  const projects = visibleProjects(snapshot.projects, prefs)
  // The graph leaves out what the board leaves out; the queue and feed never list Completed agents.
  const shownSnapshot: Snapshot = { ...snapshot, projects: filterProjects(snapshot.projects, prefs) }
  const hiddenCount = filteredOutCount(snapshot.projects, prefs)
  const unreviewed = unreviewedCompletedKeys(snapshot.projects)
  const graphView = prefs.view === 'graph'
  const hovered = hoverKey && prefs.view === 'board' ? cards.get(hoverKey) : undefined
  const related = hovered ? relatedKeys(hovered.card, [...cards.values()].map((c) => c.card)) : NO_KEYS
  const tipped = tip ? entries.get(tip.key) : undefined
  const menued = menu ? entries.get(menu.key) : undefined
  const overlayBlocked = creating !== null

  const closeMenu = (refocus: boolean) => {
    const key = menu?.key
    setMenu(null)
    if (!refocus || !key) return
    setTimeout(() => {
      const card = Array.from(document.querySelectorAll<HTMLElement>('[data-card-key]')).find((c) => c.getAttribute('data-card-key') === key)
      // A board card focuses its summary button; a graph node is focusable itself.
      ;(card?.querySelector<HTMLElement>('.summary') ?? card)?.focus()
    }, 0)
  }
  const pick = (entry: { card: AgentView[]; elsewhere: number }, item: MenuItem) => {
    const key = entry.card[0].key
    closeMenu(true)
    if (item.id === 'open') void run('supervisor.open', key)
    else if (item.id === 'review') void markReviewed(item.keys ?? [], true)
    else if (item.id === 'unreview') void markReviewed(item.keys ?? [], false)
    else if (item.id === 'close') void run('supervisor.close', key)
    else if (item.id === 'highlight') setHighlighted((prev) => {
      const mark = highlightMark(entry.card, entry.elsewhere)
      return prev === mark ? null : mark
    })
    else if (item.value !== undefined) {
      const what = item.what ?? item.label
      void copyText(item.value).then((ok) =>
        setNotice(ok ? t('Copied {what}.', { what }) : t('Could not copy the {what}.', { what }), ok ? 'info' : 'warn')
      )
    }
  }

  const ctx: CardContext = {
    now,
    scheme,
    listed,
    highlighted,
    related,
    tipKey: tip && tipped ? tip.key : null,
    busyKey,
    openSections,
    open: (key) => void run('supervisor.open', key),
    close: (key) => void run('supervisor.close', key),
    review: (keys) => void markReviewed(keys, true),
    highlight: (mark) => setHighlighted((prev) => (prev === mark ? null : mark)),
    hover: (key, el) => {
      setHoverKey(key)
      hideTip()
      if (key === null || !el || overlayBlocked || menu) return
      tipTimer.current = setTimeout(() => {
        const r = el.getBoundingClientRect()
        if (!validAnchor({ x: r.left, y: r.top, w: r.width, h: r.height })) return
        setTip({ key, rect: { x: r.left, y: r.top, w: r.width, h: r.height } })
      }, TIP_DELAY_MS)
    },
    menu: (key, at) => {
      if (overlayBlocked) return
      hideTip()
      setMenu({ key, at })
    },
    toggleSection: (id) => setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  }
  const actions = {
    toggleCollapsed: (id: string) => {
      const collapsed = prefsRef.current?.collapsed ?? {}
      setPref('collapsed', { ...collapsed, [id]: !collapsed[id] })
    },
    openCreate: (id: string) => setCreating(id),
    reviewAll: (keys: string[]) => void markReviewed(keys, true)
  }
  const modalOpen = creating !== null && snapshot.status === 'ready'
  const noProjects = snapshot.projects.length === 0

  return html`<${Fragment}>
    <main class=${`page${prefs.density === 'comfortable' ? ' comfortable' : ''}${graphView ? ' graph-page' : ''}`} inert=${modalOpen}>
      <${Header}
        totals=${snapshot.totals}
        reviewedTotal=${snapshot.reviewedTotal ?? 0}
        unreviewed=${unreviewed.length}
        markAllReviewed=${() => void markReviewed(unreviewed, true)}
        prefs=${prefs}
        refreshing=${refreshing}
        setPref=${setPref}
        refresh=${refresh}
        create=${snapshot.status === 'ready' ? () => setCreating(ANY_PROJECT) : undefined}
      />
      ${lost ? html`<${Callout} tone="warn">${t('Could not reach the worker ({reason}). Showing the last known state.', { reason: lost })}<//>` : null}
      ${notice ? html`<${Callout} tone=${notice.tone} onDismiss=${() => setNotice(null)}>${notice.text}<//>` : null}
      ${snapshot.warnings.length > 0
        ? html`<${Callout} tone="warn" title=${t('Partial data')}>${snapshot.warnings.map((w, i) => html`<p key=${i} class="gap small">${t(w)}</p>`)}<//>`
        : null}
      ${graphView
        ? html`<${GraphView} snapshot=${shownSnapshot} hideEmpty=${prefs.hideEmpty} ctx=${ctx} />`
        : prefs.view === 'queue'
        ? html`<${QueueView} snapshot=${snapshot} ctx=${ctx} />`
        : prefs.view === 'feed'
        ? html`<${FeedView} snapshot=${snapshot} ctx=${ctx} />`
        : projects.length === 0
        ? noProjects || hiddenCount === 0
          ? html`<div class="empty">
              <strong>${noProjects ? t('No projects in Orca') : t('No agents running')}</strong>
              <span class="muted">${noProjects ? t('Add a project to Orca to see its agents here.') : t('Agents you start in any project appear here.')}</span>
            </div>`
          : html`<div class="empty">
              <strong>${t('All caught up')}</strong>
              <span class="muted">${t('{n} completed agents are hidden by your settings.', { n: hiddenCount })}</span>
            </div>`
        : html`<div class="board" ref=${setBoardElement}>
        ${projects.map(
            (project) => html`<${ProjectTable}
              key=${project.id}
              project=${project}
              collapsed=${prefs.collapsed[project.id] === true}
              narrow=${boardNarrow}
              completedExpanded=${completedExpanded[project.id] === true}
              modalOpen=${modalOpen}
              ctx=${ctx}
              actions=${{ ...actions, toggleCompleted: (id: string) => setCompletedExpanded((current) => ({ ...current, [id]: !current[id] })) }}
              launchable=${snapshot.launchableAgents}
            />`
          )}
        </div>`}
    </main>
    ${tip && tipped && !menu && !overlayBlocked ? html`<${Tooltip} key=${tip.key} card=${tipped.card} now=${now} anchor=${tip.rect} />` : null}
    ${menu && menued && !overlayBlocked
      ? html`<${ContextMenu} key=${menu.key} card=${menued.card} elsewhere=${menued.elsewhere} without=${prefs.view !== 'board' ? 'highlight' : undefined} at=${menu.at} onPick=${(item: MenuItem) => pick(menued, item)} onClose=${closeMenu} />`
      : null}
    ${modalOpen
      ? html`<${CreateWorktreeModal}
          key=${creating}
          projects=${snapshot.projects}
          initialProjectId=${creating === ANY_PROJECT ? null : creating}
          launchable=${snapshot.launchableAgents}
          onClose=${() => closeModal(creating ?? ANY_PROJECT)}
        />`
      : null}
  <//>`
}
