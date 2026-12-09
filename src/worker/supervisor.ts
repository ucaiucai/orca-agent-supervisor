// The supervisor's model: one picture of every project, workspace and agent, updated from events,
// re-read on a slow timer to catch what no event reports (an agent that went away), and pushed
// to open panels and the status bar item as snapshots.
import type { OrcaWorkerApi } from 'orca/worker'
import {
  agentKey,
  applyEvent,
  buildSnapshot,
  FALLBACK_LAUNCHABLE,
  statusBarSummary,
  toAgentViews,
  type AgentEvent,
  type ProjectInfo,
  type RawAgent,
  type WorkspaceInfo
} from '../domain'
import { ClaudeSubagents } from '../claude-subagents'
import {
  MAX_REVIEW_KEYS,
  STORAGE_KEYS,
  type ActionResult,
  type AddProjectInput,
  type AddProjectResult,
  type AgentView,
  type CreateWorktreeInput,
  type LaunchableAgent,
  type ReviewResult,
  type Snapshot
} from '../protocol'
import { matchLastMessages, normalizePath, resolveOrcaSession } from '../workspace-extras'
import { Actions } from './actions'
import { CliData, cliDeps } from './cli-data'
import { Notifier } from './notifier'
import { PaneStore } from './pane-store'
import { ReviewStore } from './review-store'
import { readUiLocale, type Lang } from '../i18n'
import { describe, mapLimit } from './util'

/** The Orca CLI reads cost ~0.8 s of CPU, so they run at most this often unless forced. */
const CLI_READ_MS = 60_000
/** A panel that reported itself visible counts as visible this long without another heartbeat. */
export const VISIBLE_TTL_MS = 150_000

/** Safety net for changes no event reports, such as a closed agent chat or a new project. */
export const RECONCILE_MS = 30_000
/** Bursts of events (an agent launch, a workspace switch) collapse into one read. */
const DEBOUNCE_MS = 300
/** At most this many `agents.list` calls in flight at once. */
const CONCURRENCY = 4
const STATUS_BAR_ID = 'summary'

const EMPTY_TOTALS = () => ({ attention: 0, working: 0, completed: 0 })
/** Waits before each retry of a read Orca refused for a transient reason; then it gives up. */
export const TRANSIENT_BACKOFF_MS: readonly number[] = [2_000, 4_000, 8_000, 16_000, 30_000]
/** Session titles kept for sessions no listed agent uses (mailbox labels need a few more). */
const MAX_SESSIONS = 500

/**
 * One warning per unreadable workspace while there are few; past two, one line with the count
 * and the first reason, so a shared cause does not flood the panel.
 */
export function summarizeWorkspaceWarnings(failures: readonly { name: string; reason: string }[]): string[] {
  if (failures.length <= 2) {
    return failures.map((f) => `Could not read agents in "${f.name}" (${f.reason}); showing what was last known.`)
  }
  return [`Could not read agents in ${failures.length} workspaces (${failures[0].reason}); showing what was last known.`]
}

export class Supervisor {
  private projects: ProjectInfo[] = []
  private workspaces = new Map<string, WorkspaceInfo>()
  private agents = new Map<string, AgentView[]>()
  /** What Orca answered in the last successful `agents.list` per workspace, unmerged. */
  private rawAgents = new Map<string, RawAgent[]>()
  private listWarnings: string[] = []
  /** Workspace id -> why its agents could not be read (name and reason). */
  private workspaceWarnings = new Map<string, { name: string; reason: string }>()
  /** A retry scheduled after a transient refusal (consent re-applied, service starting). */
  private retry: ReturnType<typeof setTimeout> | null = null
  /** Retries scheduled since the last successful read. */
  private retryAttempts = 0
  private extraWarnings: string[] = []
  private syncedAt: number | null = null
  private fatal: string | null = null
  /** sessionId -> title and agent kind, from `agent.listSessions`. */
  private sessions = new Map<string, { title: string; agent: string | null }>()
  private cliReadAt = 0
  /** The CLI read in flight, outside the sync loop so a slow CLI never delays a snapshot. */
  private cliTask: Promise<void> | null = null
  private cliAgain = false
  /** Until when a panel counts as visible (ms since epoch); 0 when none does. */
  private visibleUntil = 0
  /** Set by an explicit refresh or a panel becoming visible so the next read includes CLI data. */
  forceCli = false
  private readonly cliData: CliData
  private readonly panes: PaneStore
  private readonly reviews: ReviewStore
  /** Row key -> the event sequence number that last changed that row. */
  private eventAt = new Map<string, number>()
  /** Counts applied events; a read compares it with its own start, exactly, unlike a clock. */
  private eventSeq = 0
  /** The language the panel resolved; the status bar follows it. */
  private lang: Lang = 'en'
  private localeWatch: { dispose(): void } | null = null
  private readonly notifier: Notifier
  private readonly actions: Actions
  readonly claude = new ClaudeSubagents()

  private syncing: Promise<void> | null = null
  private syncAgain = false
  private debounce: ReturnType<typeof setTimeout> | null = null
  private lastPosted = ''
  private lastStatusBar = ''
  private disposed = false

  constructor(
    private readonly orca: OrcaWorkerApi,
    cli: string | null = cliDeps.find()
  ) {
    this.cliData = new CliData(cli, (m) => orca.log(m))
    this.panes = new PaneStore(orca.storage, (m) => orca.log(m))
    this.reviews = new ReviewStore(orca.storage, (m) => orca.log(m))
    this.notifier = new Notifier(orca)
    this.actions = new Actions(orca, {
      isDisposed: () => this.disposed,
      find: (key) => this.find(key),
      gitProject: (id) => {
        const p = this.projects.find((x) => x.id === id)
        return p?.kind === 'git' ? { hostId: p.hostId ?? null } : null
      },
      launchable: () => this.launchable(),
      readWorkspace: (id) => this.readWorkspace(id),
      rows: (id) => this.agents.get(id),
      raw: (workspaceId, key) => {
        const list = this.rawAgents.get(workspaceId) ?? []
        return list.find((agent, index) => agentKey(workspaceId, agent, index) === key) ?? null
      },
      requestSync: () => this.requestSync(),
      cli: () => cli,
      syncNow: () => this.sync(),
      projects: () => this.projects
    })
  }

  /** Loads what survived a restart (pane map, review marks, settings). Never throws. */
  async init(): Promise<void> {
    await Promise.all([this.panes.load(), this.reviews.load(), this.notifier.start(), this.watchLocale()])
  }

  private async watchLocale(): Promise<void> {
    const reload = async () => {
      try {
        const next = readUiLocale(await this.orca.storage.get(STORAGE_KEYS.uiLocale))
        if (next !== this.lang) {
          this.lang = next
          this.publish()
        }
      } catch (error) {
        this.orca.log(`Could not read the panel language (${describe(error)}).`)
      }
    }
    await reload()
    try {
      this.localeWatch = this.orca.storage.onDidChange(({ key }) => {
        if (key === STORAGE_KEYS.uiLocale) void reload()
      })
    } catch (error) {
      this.orca.log(`Could not watch the panel language (${describe(error)}).`)
    }
  }

  launchable(): readonly LaunchableAgent[] {
    return this.cliData.installed?.length ? this.cliData.installed : FALLBACK_LAUNCHABLE
  }

  snapshot(): Snapshot {
    const launchableAgents = [...this.launchable()]
    if (this.fatal && this.syncedAt === null) {
      return { status: 'error', projects: [], totals: EMPTY_TOTALS(), warnings: [], error: this.fatal, syncedAt: null, launchableAgents }
    }
    if (this.syncedAt === null) {
      return { status: 'loading', projects: [], totals: EMPTY_TOTALS(), warnings: [], error: null, syncedAt: null, launchableAgents }
    }
    const warnings = [...this.listWarnings, ...this.extraWarnings, ...this.cliData.warnings]
    if (this.fatal) {
      // The per-workspace failures share the cause already named here.
      warnings.unshift(`Last refresh failed (${this.fatal}); showing the previous data.`)
    } else {
      warnings.push(...summarizeWorkspaceWarnings([...this.workspaceWarnings.values()]))
    }
    return buildSnapshot({
      projects: this.projects,
      workspaces: [...this.workspaces.values()],
      agentsByWorkspace: this.agents,
      warnings,
      syncedAt: this.syncedAt,
      launchableAgents,
      mail: this.cliData.mail,
      isReviewed: (agent) => this.reviews.isReviewed(agent),
      extras: {
        titles: new Map([...this.sessions].map(([id, s]) => [id, s.title])),
        orchestration: this.cliData.orchestration,
        claudeSubagents: (terminalId) => this.claude.forTerminal(terminalId, Date.now()),
        lastMessages: this.lastMessages(),
        refs: this.cliData.refs,
        lineage: this.cliData.lineage,
        resolveOrcaSession: (id) => resolveOrcaSession(id, this.panes.entries)
      }
    })
  }

  /** Full read, coalesced: a call while one runs schedules exactly one more afterwards. */
  sync(): Promise<void> {
    if (this.syncing) {
      this.syncAgain = true
      return this.syncing
    }
    this.syncing = (async () => {
      try {
        do {
          this.syncAgain = false
          await this.readEverything()
        } while (this.syncAgain && !this.disposed)
      } finally {
        this.syncing = null
      }
    })()
    return this.syncing
  }

  /** Waits for the read in flight, if any, so answers reflect the newest state. */
  async settled(): Promise<void> {
    while (this.syncing) await this.syncing
  }

  /** Waits for the CLI read in flight, if any. Answers never wait for it; tests do. */
  async cliSettled(): Promise<void> {
    while (this.cliTask) await this.cliTask
  }

  /**
   * Orca CLI reads in their own coalesced task: a request while one runs schedules exactly one
   * more afterwards. Each finished read publishes its own snapshot.
   */
  private requestCliRead(): void {
    if (this.disposed) return
    if (this.cliTask) {
      this.cliAgain = true
      return
    }
    this.cliTask = (async () => {
      try {
        do {
          this.cliAgain = false
          this.cliReadAt = Date.now()
          await this.cliData.read(this.sessions, (id) => resolveOrcaSession(id, this.panes.entries))
          this.publish()
        } while (this.cliAgain && !this.disposed)
      } catch (error) {
        this.orca.log(`CLI read failed: ${describe(error)}`)
      } finally {
        this.cliTask = null
      }
    })()
  }

  requestSync(): void {
    if (this.disposed) return
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      this.debounce = null
      void this.sync()
    }, DEBOUNCE_MS)
    ;(this.debounce as { unref?: () => void }).unref?.()
  }

  /**
   * A panel is shown (heartbeat) or hidden. The Orca CLI reads run only while one is visible;
   * becoming visible from not-visible forces a fresh read.
   */
  setVisible(visible: boolean): void {
    if (this.disposed) return
    if (!visible) {
      this.visibleUntil = 0
      return
    }
    const wasVisible = this.cliWanted()
    this.visibleUntil = Date.now() + VISIBLE_TTL_MS
    if (!wasVisible) {
      this.forceCli = true
      this.requestSync()
    }
  }

  private cliWanted(): boolean {
    return Date.now() < this.visibleUntil
  }

  /**
   * Right after a reload or an approval, Orca refuses calls for a moment (`consent_required`) or
   * is still starting (`unavailable`). Nothing else would read again for 30 s, so retry soon.
   */
  private retryIfTransient(error: unknown): void {
    const code = (error as { code?: string })?.code
    if (this.disposed || this.retry || (code !== 'consent_required' && code !== 'unavailable')) return
    const delay = TRANSIENT_BACKOFF_MS[this.retryAttempts]
    if (delay === undefined) return // gave up; the 30 s reconciliation and panel requests still read
    this.retryAttempts += 1
    this.retry = setTimeout(() => {
      this.retry = null
      void this.sync()
    }, delay)
    ;(this.retry as { unref?: () => void }).unref?.()
  }

  private async readEverything(): Promise<void> {
    if (this.disposed) return
    const host = this.orca.host
    let lists
    try {
      lists = await Promise.all([host.call('project.list'), host.call('workspace.list')])
    } catch (error) {
      this.fatal = `Could not read projects and workspaces (${describe(error)})`
      this.orca.log(this.fatal)
      this.publish()
      this.retryIfTransient(error)
      return
    }
    const [projectRows, workspaceRows] = lists
    this.retryAttempts = 0
    this.fatal = null
    this.listWarnings = []
    if (projectRows.truncated) this.listWarnings.push('Orca listed only part of your projects.')
    if (workspaceRows.truncated) this.listWarnings.push('Orca listed only part of your workspaces.')

    this.projects = projectRows.projects.map((p) => ({
      id: p.id,
      name: p.name,
      hidden: p.hidden === true,
      kind: p.kind,
      hostId: p.hostId,
      path: p.path
    }))
    const workspaces = new Map<string, WorkspaceInfo>()
    for (const w of workspaceRows.workspaces) {
      workspaces.set(w.id, {
        id: w.id,
        name: w.name,
        branch: w.branch,
        projectId: w.projectId ?? null,
        projectName: w.project ?? null,
        path: w.path
      })
    }
    this.workspaces = workspaces
    for (const id of [...this.agents.keys()]) if (!workspaces.has(id)) this.agents.delete(id)
    if (this.eventAt.size > MAX_SESSIONS) this.eventAt.clear()
    for (const id of [...this.workspaceWarnings.keys()]) if (!workspaces.has(id)) this.workspaceWarnings.delete(id)

    // Agents without a terminal (Orca's agent chats) are listed even where terminalCount is 0,
    // so every workspace is read.
    await mapLimit([...workspaces.keys()], CONCURRENCY, (id) => this.readWorkspace(id, false))
    this.extraWarnings = []
    await this.readSessionTitles()
    // CLI data costs CPU: only while a panel shows it, unless a refresh or a newly shown panel forces it.
    if (this.forceCli || (this.cliWanted() && Date.now() - this.cliReadAt >= CLI_READ_MS)) {
      this.forceCli = false
      this.requestCliRead()
    }
    const terminals = new Set<string>()
    for (const rows of this.agents.values()) for (const r of rows) if (r.terminalId) terminals.add(r.terminalId)
    this.claude.retain(terminals)
    this.syncedAt = Date.now()
    this.publish()
  }

  /**
   * Real session titles come from Orca's agent session history (`history:read`). One newest-first
   * read covers most sessions; a workspace whose sessions are still unnamed gets its own read.
   */
  private async readSessionTitles(): Promise<void> {
    // Orca lists newest first; inserting oldest first keeps the newest at the end of the map.
    const remember = (rows: { sessionId: string; title: string; agent: string }[]) => {
      for (const s of [...rows].reverse()) {
        if (!s.title) continue
        this.sessions.delete(s.sessionId)
        this.sessions.set(s.sessionId, { title: s.title, agent: s.agent || null })
      }
    }
    try {
      remember((await this.orca.host.call('agent.listSessions', { limit: 200 })).sessions)
      const unnamed = new Set<string>()
      for (const [workspaceId, rows] of this.agents) {
        if (rows.some((r) => r.sessionId && !this.sessions.has(r.sessionId))) unnamed.add(workspaceId)
      }
      await mapLimit([...unnamed], CONCURRENCY, async (workspaceId) => {
        remember((await this.orca.host.call('agent.listSessions', { workspaceId, limit: 50 })).sessions)
      })
      this.pruneSessions()
    } catch (error) {
      this.extraWarnings.push(`Could not read session titles (${describe(error)}); showing workspace names.`)
    }
  }

  /** Over the cap, forgets the oldest sessions that no listed agent uses. */
  private pruneSessions(): void {
    if (this.sessions.size <= MAX_SESSIONS) return
    const used = new Set<string>()
    for (const rows of this.agents.values()) for (const r of rows) if (r.sessionId) used.add(r.sessionId)
    for (const id of this.sessions.keys()) {
      if (this.sessions.size <= MAX_SESSIONS) break
      if (!used.has(id)) this.sessions.delete(id)
    }
  }

  private lastMessages(): Map<string, string> {
    const targets = []
    for (const [workspaceId, rows] of this.agents) {
      const path = this.workspaces.get(workspaceId)?.path
      for (const r of rows) {
        targets.push({
          key: r.key,
          sessionId: r.sessionId,
          agent: r.agent,
          title: (r.sessionId ? this.sessions.get(r.sessionId)?.title : undefined) ?? r.title,
          path: path ? normalizePath(path) : null
        })
      }
    }
    return matchLastMessages(targets, this.cliData.listedAgents, this.panes.entries)
  }

  /** A Claude tool call seen by a hook. Returns at once: it must never slow the agent down. */
  onToolHook(kind: 'before' | 'after', event: Parameters<ClaudeSubagents['before']>[0]): void {
    if (this.disposed) return
    try {
      const changed = kind === 'before' ? this.claude.before(event, Date.now()) : this.claude.after(event, Date.now())
      // Publish after the hook returns: the agent's tool call never waits on a snapshot.
      if (changed) queueMicrotask(() => {
        try {
          this.publish()
        } catch (error) {
          this.orca.log(`publish after a tool hook failed: ${describe(error)}`)
        }
      })
    } catch (error) {
      this.orca.log(`tool hook failed: ${describe(error)}`)
    }
  }

  /**
   * Re-reads one workspace's agents. A failure keeps its last rows for display and records a
   * warning. Returns true only when Orca answered, so callers that must act on fresh state
   * (close) can tell a real answer from cached rows.
   */
  async readWorkspace(workspaceId: string, publish = true): Promise<boolean> {
    const workspace = this.workspaces.get(workspaceId)
    if (!workspace || this.disposed) return false
    let fresh = false
    const startedAt = this.eventSeq
    try {
      const { agents } = await this.orca.host.call('agents.list', { workspaceId })
      const current = this.workspaces.get(workspaceId)
      if (!current) return false // removed while the read was in flight
      this.rawAgents.set(workspaceId, agents as RawAgent[])
      // Orca's list wins, except for a row an event changed while this read was in flight.
      const rows = toAgentViews(current, agents as RawAgent[], this.agents.get(workspaceId), (key) => (this.eventAt.get(key) ?? 0) > startedAt)
      this.agents.set(workspaceId, rows)
      // An agent working or waiting again started a new turn: its review mark goes.
      this.reviews.observe(rows)
      this.workspaceWarnings.delete(workspaceId)
      fresh = true
    } catch (error) {
      this.workspaceWarnings.set(workspaceId, { name: workspace.name, reason: describe(error) })
    }
    if (publish) this.publish()
    return fresh
  }

  onAgentEvent(
    event: AgentEvent & { workspaceId: string | null; workspaceListId?: string; paneKey?: string }
  ): void {
    if (this.disposed) return
    if (event.paneKey && event.sessionId) this.panes.set(event.paneKey, event.sessionId)
    const workspaceId =
      event.workspaceListId ?? (event.workspaceId && this.workspaces.has(event.workspaceId) ? event.workspaceId : null)
    const candidates = workspaceId ? [workspaceId] : [...this.agents.keys()]
    for (const id of candidates) {
      const rows = this.agents.get(id)
      if (!rows) continue
      const updated = applyEvent(rows, event)
      if (updated) {
        const seq = ++this.eventSeq
        updated.forEach((row, i) => {
          if (row !== rows[i]) this.eventAt.set(row.key, seq)
        })
        this.agents.set(id, updated)
        this.reviews.observe(updated)
        this.publish()
        return
      }
    }
    // A new agent, or one in a workspace this model has not read yet.
    if (workspaceId && this.workspaces.has(workspaceId)) void this.readWorkspace(workspaceId)
    else this.requestSync()
  }

  onFocusedWorkspaceChanged(workspaceId: string | undefined): void {
    if (this.disposed) return
    if (workspaceId && this.workspaces.has(workspaceId)) void this.readWorkspace(workspaceId)
    else this.requestSync()
  }

  private find(key: string): AgentView | null {
    for (const rows of this.agents.values()) {
      const row = rows.find((r) => r.key === key)
      if (row) return row
    }
    return null
  }

  open(key: string): Promise<ActionResult> {
    return this.actions.open(key)
  }

  close(key: string): Promise<ActionResult> {
    return this.actions.close(key)
  }

  createWorktree(input: CreateWorktreeInput): Promise<ActionResult> {
    return this.actions.createWorktree(input)
  }

  addProject(input: AddProjectInput): Promise<AddProjectResult> {
    return this.actions.addProject(input)
  }

  /**
   * Marks Completed agents reviewed (or takes the mark away). Only the board changes: no chat,
   * agent, terminal or worktree is touched. Keys that name no listed Completed agent are skipped.
   */
  review(input: unknown): ReviewResult {
    const payload = input as { keys?: unknown; reviewed?: unknown } | null | undefined
    const keys = Array.isArray(payload?.keys) ? payload.keys.filter((k): k is string => typeof k === 'string') : []
    if (keys.length === 0) return { ok: false, reason: 'No agents to mark.', changed: 0 }
    if (keys.length > MAX_REVIEW_KEYS) return { ok: false, reason: `At most ${MAX_REVIEW_KEYS} agents at once.`, changed: 0 }
    const reviewed = payload?.reviewed !== false
    let changed = 0
    for (const key of new Set(keys)) {
      const row = this.find(key)
      if (!row || row.state !== 'done') continue
      if (reviewed ? this.reviews.mark(row) : this.reviews.unmark(row)) changed += 1
    }
    if (changed > 0) this.publish()
    return { ok: true, changed }
  }

  private publish(): void {
    if (this.disposed) return
    const snapshot = this.snapshot()
    this.notifier.observe(snapshot)
    const serialized = JSON.stringify(snapshot)
    if (serialized !== this.lastPosted) {
      this.lastPosted = serialized
      this.orca.panels.post('supervisor.changed', snapshot)
    }
    if (snapshot.status === 'loading') return
    const summary = statusBarSummary(snapshot, this.lang)
    const key = JSON.stringify(summary)
    if (key === this.lastStatusBar) return
    this.lastStatusBar = key
    this.orca.host
      .call('statusBar.update', { id: STATUS_BAR_ID, ...summary, visible: true })
      .catch((error: unknown) => {
        // Forget it so the next publish (at the latest the next reconciliation) tries again.
        if (this.lastStatusBar === key) this.lastStatusBar = ''
        this.orca.log(`statusBar.update failed: ${describe(error)}`)
      })
  }

  /** Stops everything and saves what must survive a restart. */
  async dispose(): Promise<void> {
    this.disposed = true
    if (this.debounce) clearTimeout(this.debounce)
    if (this.retry) clearTimeout(this.retry)
    this.notifier.dispose()
    this.localeWatch?.dispose()
    await Promise.all([this.panes.flush(), this.reviews.flush()])
  }
}
