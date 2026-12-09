// Review marks ("Mark as reviewed"), keyed by Orca's agent session id and kept in the plugin
// storage so they survive a restart of Orca. Board-only state: nothing here touches a chat, an
// agent, a terminal or a worktree. A storage failure never breaks the worker.
import type { OrcaWorkerApi } from 'orca/worker'
import { STORAGE_KEYS, type AgentView, type ReviewMark } from '../protocol'
import { markHolds, parseMarks, reviewId } from '../review'
import { describe } from './util'

/** Most marks kept; the oldest are dropped first. */
export const MAX_MARKS = 2000
/** Marks older than this are forgotten when loaded (ms). */
export const MARK_TTL_MS = 90 * 24 * 60 * 60_000
/** Writes are at most this often (ms). */
const WRITE_INTERVAL_MS = 2_000

export class ReviewStore {
  private marks = new Map<string, ReviewMark>()
  private lastWrite = 0
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly storage: OrcaWorkerApi['storage'],
    private readonly log: (message: string) => void,
    private readonly options: { now?: () => number; intervalMs?: number } = {}
  ) {}

  get size(): number {
    return this.marks.size
  }

  async load(): Promise<void> {
    try {
      const stored = parseMarks(await this.storage.get(STORAGE_KEYS.reviewed))
      const cutoff = this.now() - MARK_TTL_MS
      for (const [id, mark] of [...stored].sort((a, b) => a[1].at - b[1].at)) {
        // A mark made in this run (before load finished) is newer than the stored one.
        if (mark.at >= cutoff && !this.marks.has(id)) this.marks.set(id, mark)
      }
      if (stored.size !== this.marks.size) this.dirty = true
      this.trim()
    } catch (error) {
      this.log(`Could not read the saved review marks (${describe(error)}).`)
    }
  }

  /** Whether the agent's current turn is marked reviewed. */
  isReviewed(agent: Pick<AgentView, 'sessionId' | 'key' | 'state' | 'since'>): boolean {
    return markHolds(agent, this.marks.get(reviewId(agent)))
  }

  /** Marks the agent's current turn reviewed. Only a done agent can be marked; returns whether it changed. */
  mark(agent: Pick<AgentView, 'sessionId' | 'key' | 'state' | 'since'>): boolean {
    if (agent.state !== 'done' || this.isReviewed(agent)) return false
    const id = reviewId(agent)
    this.marks.delete(id) // re-inserting moves it to the newest position
    this.marks.set(id, { turn: agent.since, at: Math.max(this.now(), agent.since) })
    this.trim()
    this.changed()
    return true
  }

  /** Takes the mark away; returns whether there was one that held. */
  unmark(agent: Pick<AgentView, 'sessionId' | 'key' | 'state' | 'since'>): boolean {
    const held = this.isReviewed(agent)
    if (this.marks.delete(reviewId(agent))) this.changed()
    return held
  }

  /**
   * Called with fresh rows: an agent seen working or waiting again has started a new turn, so its
   * mark goes. Its next result then comes back unreviewed even if the clocks of a remote host
   * and this machine disagree. Returns whether a mark went.
   */
  observe(rows: readonly Pick<AgentView, 'sessionId' | 'key' | 'state'>[]): boolean {
    let dropped = false
    for (const row of rows) {
      if (row.state === 'done') continue
      if (this.marks.delete(reviewId(row))) dropped = true
    }
    if (dropped) this.changed()
    return dropped
  }

  /** Writes now when something changed; used on shutdown. */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.write()
  }

  private changed(): void {
    this.dirty = true
    this.schedule()
  }

  private trim(): void {
    while (this.marks.size > MAX_MARKS) this.marks.delete(this.marks.keys().next().value as string)
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** The first change writes at once; later ones collapse into one write per interval. */
  private schedule(): void {
    if (this.timer) return
    const wait = Math.max(0, this.lastWrite + (this.options.intervalMs ?? WRITE_INTERVAL_MS) - this.now())
    this.timer = setTimeout(() => {
      this.timer = null
      void this.write()
    }, wait)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  private async write(): Promise<void> {
    if (!this.dirty) return
    this.dirty = false
    this.lastWrite = this.now()
    try {
      const value: Record<string, { turn: number; at: number }> = Object.fromEntries(this.marks)
      await this.storage.set(STORAGE_KEYS.reviewed, value as unknown as Parameters<typeof this.storage.set>[1])
    } catch (error) {
      this.dirty = true
      this.log(`Could not save the review marks (${describe(error)}).`)
    }
  }
}
