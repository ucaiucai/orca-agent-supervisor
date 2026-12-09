// Pure rules for the card extras: hover relations, tooltip text and the context menu items.
// No DOM, no host calls: the renderer in ../html only draws what these return.
import { agentLabel } from '../domain'
import type { AgentView } from '../protocol'
import { cardFacts } from './layout'
import { t } from '../i18n'

/** The marks that relate a card to others: its worktree (chat cards only) and its link groups. */
function relationMarks(card: readonly AgentView[]): string[] {
  const first = card[0]
  const marks = first.terminalId === null ? [`worktree:${first.workspaceId}`] : []
  for (const agent of card) if (agent.linkGroup !== null) marks.push(`link:${agent.linkGroup}`)
  return marks
}

/** Keys of the other cards related to this one: same-worktree chats (`+N`) and shared link groups. */
export function relatedKeys(card: readonly AgentView[], all: readonly (readonly AgentView[])[]): Set<string> {
  const mine = new Set(relationMarks(card))
  const keys = new Set<string>()
  for (const other of all) {
    if (other[0].key === card[0].key) continue
    if (relationMarks(other).some((mark) => mine.has(mark))) keys.add(other[0].key)
  }
  return keys
}

/** The pressed-highlight mark for a card: its worktree when it has siblings elsewhere, else its first link group. */
export function highlightMark(card: readonly AgentView[], elsewhere: number): string | null {
  const facts = cardFacts(card)
  if (elsewhere > 0) return facts.worktreeMark
  return facts.groups.length > 0 ? `link:${facts.groups[0]}` : null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local "14:32", prefixed with "dd/mm" when it is not the same day as `now`. */
export function clockText(at: number, now: number): string {
  const d = new Date(at)
  const n = new Date(now)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  return sameDay ? time : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${time}`
}

export interface TipLine {
  kind: 'title' | 'meta' | 'reply' | 'text'
  text: string
}

/** The tooltip text of a card: per agent its full title, state since when and last reply; then the shared facts. */
export function tooltipLines(card: readonly AgentView[], now: number): TipLine[] {
  const facts = cardFacts(card)
  const lines: TipLine[] = []
  for (const agent of card) {
    lines.push({ kind: 'title', text: agent.title ?? agent.workspaceName })
    const state = t(agent.state)
    const reviewed = agent.reviewed === true ? ` · ${t('reviewed')}` : ''
    lines.push({ kind: 'meta', text: `${agentLabel(agent.agent)} · ${t('{state} since {time}', { state, time: clockText(agent.since, now) })}${reviewed}` })
    if (agent.lastMessage) lines.push({ kind: 'reply', text: agent.lastMessage })
  }
  const first = card[0]
  lines.push({
    kind: 'text',
    text: `${t('Workspace: {name}', { name: first.workspaceName })}${first.branch ? ` · ${t('Branch: {name}', { name: first.branch })}` : ''}`
  })
  if (facts.subagents.length > 0 || facts.messages.length > 0) {
    lines.push({ kind: 'text', text: t('Subagents: {s} · Messages: {m}', { s: facts.subagents.length, m: facts.messages.length }) })
  }
  if (facts.refs.length > 0) lines.push({ kind: 'text', text: t('Linked: {items}', { items: facts.refs.map((r) => `${r.label} ${r.title}`).join(', ') }) })
  return lines
}

export type MenuId = 'open' | 'review' | 'unreview' | 'close' | 'copy-branch' | 'copy-session' | 'copy-workspace' | 'highlight'

export interface MenuItem {
  id: MenuId
  label: string
  /** What the Copy items put on the clipboard. */
  value?: string
  /** What a Copy item copies, for its confirmation ("branch", "session id"). */
  what?: string
  /** Agent keys Mark as reviewed (or its undo) acts on. */
  keys?: string[]
}

/** The context menu of a card. Close follows the card's own close rule; copies need a value. */
export function menuItems(card: readonly AgentView[], elsewhere: number): MenuItem[] {
  const facts = cardFacts(card)
  const first = card[0]
  const items: MenuItem[] = [{ id: 'open', label: t('Open') }]
  if (facts.canReview) items.push({ id: 'review', label: t('Mark as reviewed'), keys: facts.reviewKeys })
  else if (facts.reviewed) items.push({ id: 'unreview', label: t('Mark as not reviewed'), keys: card.map((a) => a.key) })
  if (facts.canClose) items.push({ id: 'close', label: t('Close terminal') })
  if (first.branch) items.push({ id: 'copy-branch', label: t('Copy branch'), value: first.branch, what: t('branch') })
  const session = card.find((a) => a.sessionId)?.sessionId
  if (session) items.push({ id: 'copy-session', label: t('Copy session id'), value: session, what: t('session id') })
  items.push({ id: 'copy-workspace', label: t('Copy workspace name'), value: first.workspaceName, what: t('workspace name') })
  if (highlightMark(card, elsewhere) !== null) items.push({ id: 'highlight', label: t('Highlight related') })
  return items
}

export interface Size {
  w: number
  h: number
}
export interface Rect extends Size {
  x: number
  y: number
}

const MARGIN = 8

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))

/** A menu opened at a point: shifted left and flipped above the point so it stays inside the viewport. */
export function placeAtPoint(at: { x: number; y: number }, box: Size, viewport: Size): { left: number; top: number } {
  const left = clamp(at.x, MARGIN, viewport.w - box.w - MARGIN)
  const fitsBelow = at.y + box.h <= viewport.h - MARGIN
  return { left, top: fitsBelow ? at.y : clamp(at.y - box.h, MARGIN, viewport.h - box.h - MARGIN) }
}

/** A tooltip beside a card: below it, or above when below does not fit and above has more room; clamped to the viewport. */
export function placeBesideRect(anchor: Rect, box: Size, viewport: Size, gap = 6): { left: number; top: number } {
  const left = clamp(anchor.x, MARGIN, viewport.w - box.w - MARGIN)
  const below = anchor.y + anchor.h + gap
  const above = anchor.y - gap - box.h
  const fitsBelow = below + box.h <= viewport.h - MARGIN
  const top = fitsBelow || above < MARGIN ? below : above
  return { left, top: clamp(top, MARGIN, viewport.h - box.h - MARGIN) }
}
