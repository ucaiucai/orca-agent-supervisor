// The "Needs me" queue: pure ordering and filtering. No DOM.
import { LONG_WAIT_MS, type NativeState, type RefView, type Snapshot } from '../protocol'

export interface QueueQuestion {
  peer: string
  subject: string
}

export interface QueueItem {
  /** The agent key: what open, hover and the menu take. */
  key: string
  projectName: string
  /** Branch, else the workspace name. */
  where: string
  agent: string | null
  title: string | null
  state: NativeState
  /** How long it has been waiting (ms), never negative. */
  waitMs: number
  long: boolean
  lastMessage: string | null
  questions: QueueQuestion[]
  refs: RefView[]
}

export interface QueueSummary {
  working: number
  completed: number
}

/** Every agent in Needs attention across projects, longest wait first, ties by key. */
export function queueItems(snapshot: Snapshot, now: number): QueueItem[] {
  const items: (QueueItem & { since: number })[] = []
  for (const project of snapshot.projects) {
    for (const agent of project.agents) {
      if (agent.column !== 'attention') continue
      const waitMs = Math.max(0, now - agent.since)
      items.push({
        key: agent.key,
        projectName: project.name,
        where: agent.branch ?? agent.workspaceName,
        agent: agent.agent,
        title: agent.title,
        state: agent.state,
        waitMs,
        long: waitMs >= LONG_WAIT_MS,
        lastMessage: agent.lastMessage,
        questions: agent.messages.filter((m) => m.needsReply).map((m) => ({ peer: m.peerLabel, subject: m.subject })),
        refs: agent.refs,
        since: agent.since
      })
    }
  }
  items.sort((a, b) => a.since - b.since || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return items.map(({ since: _since, ...item }) => item)
}

/** What the empty state reports: who is busy, who is done (reviewed agents are not counted). */
export function queueSummary(snapshot: Snapshot): QueueSummary {
  const summary: QueueSummary = { working: 0, completed: 0 }
  for (const project of snapshot.projects) {
    for (const agent of project.agents) {
      if (agent.column === 'working') summary.working++
      else if (agent.column === 'completed' && agent.reviewed !== true) summary.completed++
    }
  }
  return summary
}
