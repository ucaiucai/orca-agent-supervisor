// Pure presentation rules of the panel: which projects and cards show, in what order, and the
// small facts each card needs. No DOM, no host calls: the renderer in ../html only draws these.
import { COLUMNS } from '../domain'
import {
  LONG_WAIT_MS,
  type AgentView,
  type Column,
  type Counts,
  type MessageView,
  type ProjectView,
  type RefView,
  type SubagentView
} from '../protocol'

import { t } from '../i18n'

export { COLUMNS }

const COLUMN_TEXT: Record<Column, string> = {
  attention: 'Needs attention',
  working: 'Working',
  completed: 'Completed'
}

/** Column names in the panel's current language. */
export const COLUMN_LABEL: Readonly<Record<Column, string>> = {
  get attention() {
    return t(COLUMN_TEXT.attention)
  },
  get working() {
    return t(COLUMN_TEXT.working)
  },
  get completed() {
    return t(COLUMN_TEXT.completed)
  }
}

export type Tone = 'neutral' | 'warning' | 'danger' | 'accent' | 'success'

/** Which Completed agents stay off the board and graph. Board-only: nothing is closed or deleted. */
export interface CompletedFilter {
  /** Leave out Completed agents marked reviewed. */
  hideReviewed?: boolean
  /** Leave out every Completed agent. */
  hideCompleted?: boolean
}

export interface ViewOptions extends CompletedFilter {
  hideEmpty: boolean
  attentionFirst: boolean
}

/** Whether the filter keeps this agent off the board. Only Completed agents are ever hidden. */
export function isFilteredOut(agent: AgentView, filter: CompletedFilter): boolean {
  if (agent.column !== 'completed') return false
  return filter.hideCompleted === true || (filter.hideReviewed === true && agent.reviewed === true)
}

/**
 * Projects with the filtered agents taken out. A project that had agents and has none left to
 * show is dropped: nothing in it needs a look. Projects without agents stay (hideEmpty decides).
 */
export function filterProjects(projects: readonly ProjectView[], filter: CompletedFilter): ProjectView[] {
  if (!filter.hideCompleted && !filter.hideReviewed) return [...projects]
  const out: ProjectView[] = []
  for (const project of projects) {
    const agents = project.agents.filter((a) => !isFilteredOut(a, filter))
    if (agents.length === project.agents.length) out.push(project)
    else if (agents.length > 0) out.push({ ...project, agents })
  }
  return out
}

/** How many agents the filter keeps off the board, over every project. */
export function filteredOutCount(projects: readonly ProjectView[], filter: CompletedFilter): number {
  let n = 0
  for (const p of projects) for (const a of p.agents) if (isFilteredOut(a, filter)) n += 1
  return n
}

/** Keys of the Completed agents not yet reviewed: what Mark all as reviewed sends. */
export function unreviewedCompletedKeys(projects: readonly ProjectView[]): string[] {
  return projects.flatMap((p) => p.agents.filter((a) => a.column === 'completed' && a.reviewed !== true).map((a) => a.key))
}

/**
 * Projects to list: filtered Completed agents taken out, empty ones hidden (unless nothing has an
 * agent), attention ones first when asked.
 */
export function visibleProjects(projects: readonly ProjectView[], opts: ViewOptions): ProjectView[] {
  const filtered = filterProjects(projects, opts)
  const anyAgent = filtered.some((p) => p.agents.length > 0)
  const shown = !anyAgent ? [] : opts.hideEmpty ? filtered.filter((p) => p.agents.length > 0) : filtered
  // Array.sort is stable, so projects keep their order inside each group.
  return opts.attentionFirst ? shown.sort((a, b) => Number(b.counts.attention > 0) - Number(a.counts.attention > 0)) : shown
}

/**
 * Agents shown on one card. Orca can only open a chat agent's worktree, not the chat itself, so
 * chat agents of one worktree in one column share a card: one click, one place. Terminal agents
 * are focused exactly and keep their own card.
 */
export function cardsOf(agents: readonly AgentView[]): AgentView[][] {
  const cards: AgentView[][] = []
  const byWorktree = new Map<string, AgentView[]>()
  for (const agent of agents) {
    if (agent.terminalId !== null) {
      cards.push([agent])
      continue
    }
    const shared = byWorktree.get(agent.workspaceId)
    if (shared) shared.push(agent)
    else {
      const card = [agent]
      byWorktree.set(agent.workspaceId, card)
      cards.push(card)
    }
  }
  return cards
}

/** Chat agents of the card's worktree that sit on other cards (other columns): the `+N` marker. */
export function elsewhereCount(project: ProjectView, card: readonly AgentView[]): number {
  if (card[0].terminalId !== null) return 0
  const chats = project.agents.filter((a) => a.terminalId === null && a.workspaceId === card[0].workspaceId).length
  return chats - card.length
}

/** A Needs attention wait this long is about the person; waits in other columns are not. */
export function isLongWait(agent: AgentView, now: number): boolean {
  return agent.column === 'attention' && now - agent.since >= LONG_WAIT_MS
}

export interface Badge {
  label: string
  tone: Tone
}

export function badgeOf(agent: AgentView): Badge | null {
  if (agent.state === 'blocked') return { label: t('blocked'), tone: 'danger' }
  if (agent.state === 'waiting') return { label: t('waiting'), tone: 'warning' }
  if (agent.state === 'done') {
    // A finished turn is not a verified success: name the outcome only when Orca reports it.
    if (agent.outcome === 'failure') return { label: t('failed'), tone: 'danger' }
    if (agent.outcome === 'cancellation') return { label: t('cancelled'), tone: 'neutral' }
    if (agent.outcome === 'interruption') return { label: t('interrupted'), tone: 'neutral' }
    if (agent.outcome === 'superseded') return { label: t('superseded'), tone: 'neutral' }
  }
  // The Completed column already says done; a badge would only repeat it.
  return null
}

export const SUBAGENT_TONE: Record<SubagentView['status'], Tone> = {
  running: 'accent',
  waiting: 'warning',
  done: 'success',
  failed: 'danger',
  stopped: 'neutral'
}

export interface CardFacts {
  /** The first agent: its key, workspace, branch and refs stand for the card. */
  first: AgentView
  title: string
  where: string
  canClose: boolean
  /** Every agent on the card is done and at least one is not reviewed yet. */
  canReview: boolean
  /** Every agent on the card is done and reviewed. */
  reviewed: boolean
  /** Keys of the card's agents not reviewed yet (what Mark as reviewed sends). */
  reviewKeys: string[]
  groups: number[]
  refs: RefView[]
  subagents: SubagentView[]
  messages: MessageView[]
  subagentsTitle: string | null
  messagesTitle: string | null
  /** `worktree:<workspace id>`: the highlight mark of the `+N` marker. */
  worktreeMark: string
  /** Whether a highlight mark (`link:<group>` or `worktree:<id>`) outlines this card. */
  isLit(mark: string | null): boolean
  /** Whether the row under the summary (refs, markers, close) has anything to show. */
  hasFooter(elsewhere: number): boolean
}

export function cardFacts(agents: readonly AgentView[]): CardFacts {
  const first = agents[0]
  // The title falls back to the workspace name: never print it twice.
  const where = first.branch ?? (agents.every((a) => a.title === null) ? t('folder') : first.workspaceName)
  const single = agents.length === 1 ? first : null
  const canClose = single !== null && single.state === 'done' && single.terminalId !== null
  const allDone = agents.every((a) => a.state === 'done')
  const reviewKeys = allDone ? agents.filter((a) => a.reviewed !== true).map((a) => a.key) : []
  const reviewed = allDone && reviewKeys.length === 0
  const groups = [...new Set(agents.map((a) => a.linkGroup).filter((g): g is number => g !== null))]
  const worktreeMark = `worktree:${first.workspaceId}`
  const subagents = agents.flatMap((a) => a.subagents)
  const messages = agents.flatMap((a) => a.messages).sort((a, b) => b.at - a.at)
  const running = subagents.filter((s) => s.status === 'running').length
  const unanswered = messages.filter((m) => m.needsReply).length
  return {
    first,
    title: first.title ?? first.workspaceName,
    where,
    canClose,
    canReview: reviewKeys.length > 0,
    reviewed,
    reviewKeys,
    groups,
    refs: first.refs,
    subagents,
    messages,
    subagentsTitle:
      subagents.length > 0
        ? `${t('Subagents')} · ${subagents.length}${running > 0 ? ` (${t('{n} running', { n: running })})` : ''}`
        : null,
    messagesTitle:
      messages.length > 0
        ? `${t('Messages')} · ${messages.length}${unanswered > 0 ? ` (${t('{n} unanswered', { n: unanswered })})` : ''}`
        : null,
    worktreeMark,
    isLit: (mark) => mark !== null && (mark === worktreeMark || groups.some((g) => mark === `link:${g}`)),
    hasFooter: (elsewhere) => first.refs.length > 0 || groups.length > 0 || elsewhere > 0 || canClose || reviewKeys.length > 0
  }
}

/** Keys of every listed card, so subagents and messages can jump to the card of a session. */
export function listedKeys(projects: readonly ProjectView[]): Set<string> {
  return new Set(projects.flatMap((p) => p.agents.map((a) => a.key)))
}

/** The card key of a listed session, else null. */
export function sessionKey(sessionId: string | null, listed: ReadonlySet<string>): string | null {
  if (!sessionId) return null
  const key = `s:${sessionId}`
  return listed.has(key) ? key : null
}

/** "<1m", "5m", "2h 15m", "2d 1h": a duration rounded down, short enough for a card corner. */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return '<1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 > 0 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  return hours % 24 > 0 ? `${days}d ${hours % 24}h` : `${days}d`
}

/** The line beside a project's name; reviewed agents are named apart, never in `completed`. */
export function projectSummary(counts: Counts, reviewed = 0): string {
  const base = t('{a} attention · {w} working · {c} completed', { a: counts.attention, w: counts.working, c: counts.completed })
  return reviewed > 0 ? `${base} · ${t('{n} reviewed', { n: reviewed })}` : base
}
