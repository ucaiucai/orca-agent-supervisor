// Pure logic of the communication feed: merge every agent's mailbox into one deduplicated list,
// filter it, and group it by day. No Orca or DOM access.
import type { MailSide, MailView, MessageView, Snapshot } from '../protocol'
import { getLang, t } from '../i18n'

/** One end of a message. */
export interface FeedSide {
  sessionId: string | null
  /** The listed agent's title when the session is listed, else the label Orca gave. */
  label: string
  /** Project of the listed session; null when the session is not listed. */
  projectId: string | null
  projectName: string | null
  listed: boolean
}

export interface FeedEntry {
  id: string
  from: FeedSide
  to: FeedSide
  type: string
  subject: string
  at: number
  /** An unanswered question: the recipient side marked it. */
  needsReply: boolean
}

export interface FeedFilter {
  projectId: string | null
  type: string | null
  questionsOnly: boolean
  unresolvedOnly?: boolean
}

export interface FeedFacets {
  projects: { id: string; name: string }[]
  types: string[]
}

export interface FeedDay {
  label: string
  entries: FeedEntry[]
}

interface Known {
  label: string
  projectId: string
  projectName: string
}

/** Builds the feed from the snapshot: one entry per message id, newest first. */
export function feedEntries(snapshot: Snapshot): FeedEntry[] {
  return snapshot.mail ? mailEntries(snapshot, snapshot.mail) : agentEntries(snapshot)
}

/** The whole mailbox: a side is listed (and openable) only when its session is a listed agent. */
function mailEntries(snapshot: Snapshot, mail: readonly MailView[]): FeedEntry[] {
  const known = new Map<string, Known>()
  for (const project of snapshot.projects) {
    for (const agent of project.agents) {
      if (agent.sessionId) {
        known.set(agent.sessionId, { label: agent.title ?? agent.workspaceName, projectId: project.id, projectName: project.name })
      }
    }
  }
  const side = (s: MailSide): FeedSide => {
    const hit = s.sessionId ? known.get(s.sessionId) : undefined
    return hit
      ? { sessionId: s.sessionId, label: hit.label, projectId: hit.projectId, projectName: hit.projectName, listed: true }
      : { sessionId: s.sessionId, label: s.label, projectId: null, projectName: null, listed: false }
  }
  const byId = new Map<string, FeedEntry>()
  for (const m of mail) {
    if (byId.has(m.id)) continue
    byId.set(m.id, { id: m.id, from: side(m.from), to: side(m.to), type: m.type, subject: m.subject, at: m.at, needsReply: m.needsReply })
  }
  return [...byId.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
}

/** Fallback before the CLI was read: the per-agent messages the panel already has. */
function agentEntries(snapshot: Snapshot): FeedEntry[] {
  const known = new Map<string, Known>()
  for (const project of snapshot.projects) {
    for (const agent of project.agents) {
      if (agent.sessionId) {
        known.set(agent.sessionId, { label: agent.title ?? agent.workspaceName, projectId: project.id, projectName: project.name })
      }
    }
  }
  const side = (sessionId: string | null, fallback: string): FeedSide => {
    const hit = sessionId ? known.get(sessionId) : undefined
    return hit
      ? { sessionId, label: hit.label, projectId: hit.projectId, projectName: hit.projectName, listed: true }
      : { sessionId, label: fallback, projectId: null, projectName: null, listed: false }
  }

  const byId = new Map<string, FeedEntry>()
  for (const project of snapshot.projects) {
    for (const agent of project.agents) {
      for (const m of agent.messages) {
        const own = side(agent.sessionId, agent.title ?? agent.workspaceName)
        const peer = side(m.peerSessionId, m.peerLabel)
        const [from, to] = m.direction === 'out' ? [own, peer] : [peer, own]
        const needsReply = m.direction === 'in' && m.needsReply
        const prior = byId.get(m.id)
        if (!prior) {
          byId.set(m.id, entry(m, from, to, needsReply))
        } else {
          // The same message seen from the other end: keep the listed side, OR the reply flag.
          prior.needsReply = prior.needsReply || needsReply
          if (!prior.from.listed && from.listed) prior.from = from
          if (!prior.to.listed && to.listed) prior.to = to
        }
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
}

function entry(m: MessageView, from: FeedSide, to: FeedSide, needsReply: boolean): FeedEntry {
  return { id: m.id, from, to, type: m.type, subject: m.subject, at: m.at, needsReply }
}

/** A project filter matches when either side belongs to that project. */
export function filterFeed(entries: readonly FeedEntry[], filter: FeedFilter): FeedEntry[] {
  return entries.filter(
    (e) =>
      (filter.projectId === null || e.from.projectId === filter.projectId || e.to.projectId === filter.projectId) &&
      (filter.type === null || e.type === filter.type) &&
      (!filter.questionsOnly || e.type === 'question') &&
      (!filter.unresolvedOnly || (e.type === 'question' && e.needsReply))
  )
}

/** The projects and message types present, for the filter controls. */
export function feedFacets(entries: readonly FeedEntry[]): FeedFacets {
  const projects = new Map<string, string>()
  const types = new Set<string>()
  for (const e of entries) {
    types.add(e.type)
    for (const s of [e.from, e.to]) if (s.projectId && s.projectName) projects.set(s.projectId, s.projectName)
  }
  return {
    projects: [...projects].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    types: [...types].sort()
  }
}

const startOfDay = (ms: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Groups entries (already newest first) by local day: "Today", "Yesterday", else the locale date. */
export function groupByDay(entries: readonly FeedEntry[], now: number): FeedDay[] {
  const today = startOfDay(now)
  const yesterday = startOfDay(today - 12 * 3_600_000)
  const days: FeedDay[] = []
  const starts: number[] = []
  for (const e of entries) {
    const day = startOfDay(e.at)
    let i = starts.indexOf(day)
    if (i < 0) {
      const label = day === today ? t('Today') : day === yesterday ? t('Yesterday') : new Date(day).toLocaleDateString(getLang())
      days.push({ label, entries: [] })
      starts.push(day)
      i = days.length - 1
    }
    days[i].entries.push(e)
  }
  return days
}
