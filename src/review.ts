// Pure rules of "Mark as reviewed": which id a mark is stored under and when a mark still holds.
// No host calls: the worker's ReviewStore persists marks, the domain applies them to rows.
import type { AgentView, ReviewMark } from './protocol'

/**
 * The id a review mark is stored under. Orca's agent session id is stable across restarts of
 * Orca and is the same for terminal agents, native chats and agents on SSH hosts; rows without
 * one (rare) fall back to their row key, which holds until the terminal goes away.
 */
export function reviewId(agent: Pick<AgentView, 'sessionId' | 'key'>): string {
  return agent.sessionId ? `s:${agent.sessionId}` : `k:${agent.key}`
}

/**
 * Whether a mark still covers the agent's current turn. Only a finished turn can be reviewed,
 * and only the turn that was marked: a turn whose done state started after the mark (the agent
 * worked again and produced a new result) is new, so it is unreviewed. `at` absorbs the small
 * differences between the start time an event reports and the one `agents.list` reports later.
 */
export function markHolds(agent: Pick<AgentView, 'state' | 'since'>, mark: ReviewMark | undefined): boolean {
  if (!mark || agent.state !== 'done') return false
  return agent.since <= mark.turn || agent.since <= mark.at
}

/** Parses the stored marks; anything malformed is dropped. */
export function parseMarks(value: unknown): Map<string, ReviewMark> {
  const marks = new Map<string, ReviewMark>()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return marks
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    const m = raw as Partial<ReviewMark> | null
    if (!m || typeof m !== 'object') continue
    if (typeof m.turn !== 'number' || typeof m.at !== 'number' || !Number.isFinite(m.turn) || !Number.isFinite(m.at)) continue
    marks.set(id, { turn: m.turn, at: m.at })
  }
  return marks
}
