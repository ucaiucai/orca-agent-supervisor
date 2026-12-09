// Pure domain logic: no host calls, no timers. The worker feeds it what Orca reported and
// publishes what it returns, so every rule here is unit-tested without Orca.
import {
  NO_PROJECT_ID,
  type AgentView,
  type Column,
  type Counts,
  type LaunchableAgent,
  type LaunchTarget,
  type MailView,
  type NativeState,
  type Outcome,
  type ProjectView,
  type RefView,
  type Snapshot,
  type SubagentView
} from './protocol'
import type { OrchestrationView } from './orchestration'
import { t, type Lang } from './i18n'
import type { WorktreeLineage } from './workspace-extras'

/** blocked and waiting both mean the agent needs a person; done is a finished turn. */
export const COLUMN_OF: Readonly<Record<NativeState, Column>> = {
  blocked: 'attention',
  waiting: 'attention',
  working: 'working',
  done: 'completed'
}

export const COLUMNS: readonly Column[] = ['attention', 'working', 'completed']

export function emptyCounts(): Counts {
  return { attention: 0, working: 0, completed: 0 }
}

export interface ProjectInfo {
  id: string
  name: string
  hidden: boolean
  /** `git` projects can get new worktrees; unknown (omitted) counts as not creatable. */
  kind?: 'git' | 'folder'
  /** `local`, `ssh:…` or `runtime:…`, as `project.list` gives it. */
  hostId?: string | null
  /** The project's folder, as `project.list` gives it. */
  path?: string
}

export interface WorkspaceInfo {
  id: string
  name: string
  branch: string | null
  projectId: string | null
  /** The project name `workspace.list` gives, used when `project.list` does not know the id. */
  projectName: string | null
  /** Filesystem path of the worktree or folder, when known. */
  path?: string | null
}

/** One row of `agents.list`. */
export interface RawAgent {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: NativeState
  stateStartedAt: number
  sessionId?: string | null
  task?: { title: string } | null
}

/** The fields of `agent.status.changed` the domain uses. */
export interface AgentEvent {
  terminalId?: string
  sessionId?: string
  title?: string
  state: NativeState
  receivedAt: number
  mainAgent?: { state: NativeState; outcome?: Outcome; stateStartedAt: number }
}

export function agentKey(workspaceId: string, raw: RawAgent, index: number): string {
  if (raw.sessionId) return `s:${raw.sessionId}`
  if (raw.terminalId) return `t:${raw.terminalId}`
  return `w:${workspaceId}#${index}`
}

/**
 * Turns one workspace's `agents.list` answer into rows. `previous` is what the worker held for
 * this workspace: an event that arrived while the read was in flight carries a newer state, and
 * an outcome learned from an event survives a read of the same turn.
 *
 * @param eventDuringRead tells, per row key, whether an event reached that row while this read
 *   was in flight. When given, only such a row keeps its event state; otherwise Orca's list wins.
 *   Comparing start times alone is not enough: Orca can report a resumed turn (an agent that
 *   asked a question mid-turn and got an answer) with the turn's original start, which is older
 *   than the question's event, and the row would stay "waiting" or "done" for good.
 *   Without it, the newer `since` wins (the rule before 0.3.1).
 */
export function toAgentViews(
  workspace: WorkspaceInfo,
  raw: readonly RawAgent[],
  previous: readonly AgentView[] = [],
  eventDuringRead?: (key: string) => boolean
): AgentView[] {
  const before = new Map(previous.map((row) => [row.key, row]))
  const rows = new Map<string, AgentView>()
  raw.forEach((agent, index) => {
    const key = agentKey(workspace.id, agent, index)
    if (rows.has(key)) return
    const old = before.get(key)
    const keepEvent = eventDuringRead ? eventDuringRead(key) : true
    if (old && keepEvent && old.since > agent.stateStartedAt) {
      rows.set(key, { ...old, workspaceName: workspace.name, branch: workspace.branch })
      return
    }
    const sameTurn = old && old.state === agent.state && old.since === agent.stateStartedAt
    rows.set(key, {
      key,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      branch: workspace.branch,
      terminalId: agent.terminalId,
      sessionId: agent.sessionId ?? null,
      agent: agent.agent,
      title: agent.title ?? agent.task?.title ?? old?.title ?? null,
      state: agent.state,
      column: COLUMN_OF[agent.state],
      since: agent.stateStartedAt,
      outcome: agent.state === 'done' && sameTurn ? old.outcome : null,
      subagents: [],
      messages: [],
      linkGroup: null,
      lastMessage: null,
      refs: []
    })
  })
  return [...rows.values()]
}

/** True when the event is about this row (same session, else same terminal). */
export function eventMatches(row: AgentView, event: AgentEvent): boolean {
  if (event.sessionId && row.sessionId) return event.sessionId === row.sessionId
  return Boolean(event.terminalId && row.terminalId === event.terminalId)
}

/**
 * Applies a status event to the row it names. Returns null when no row matches, so the caller
 * re-reads that workspace. An event received before the row's current state began is stale and
 * ignored. The event's own `stateStartedAt` is not used for that check: a turn that resumes after
 * a question keeps its original start, which is older than the question it follows.
 */
export function applyEvent(rows: readonly AgentView[], event: AgentEvent): AgentView[] | null {
  const index = rows.findIndex((row) => eventMatches(row, event))
  if (index < 0) return null
  const row = rows[index]
  const main = event.mainAgent
  if (event.receivedAt < row.since) return [...rows]
  const since = main && main.state === event.state ? main.stateStartedAt : event.receivedAt
  const next: AgentView = {
    ...row,
    terminalId: row.terminalId ?? event.terminalId ?? null,
    title: event.title ?? row.title,
    state: event.state,
    column: COLUMN_OF[event.state],
    since,
    outcome: event.state === 'done' ? (main?.outcome ?? null) : null
  }
  return rows.map((r, i) => (i === index ? next : r))
}

const COLUMN_ORDER: Record<Column, number> = { attention: 0, working: 1, completed: 2 }

/** Needs attention and Working: longest-waiting first. Completed: most recent first. */
export function compareAgents(a: AgentView, b: AgentView): number {
  const byColumn = COLUMN_ORDER[a.column] - COLUMN_ORDER[b.column]
  if (byColumn !== 0) return byColumn
  const byTime = a.column === 'completed' ? b.since - a.since : a.since - b.since
  return byTime !== 0 ? byTime : a.key.localeCompare(b.key)
}

/** Agents per column. A reviewed Completed agent is listed but no longer counted. */
export function countAgents(agents: readonly AgentView[]): Counts {
  const counts = emptyCounts()
  for (const agent of agents) {
    if (agent.column === 'completed' && agent.reviewed === true) continue
    counts[agent.column] += 1
  }
  return counts
}

/** Completed agents marked reviewed. */
export function countReviewed(agents: readonly AgentView[]): number {
  return agents.filter((a) => a.column === 'completed' && a.reviewed === true).length
}

export interface SnapshotInput {
  projects: readonly ProjectInfo[]
  workspaces: readonly WorkspaceInfo[]
  agentsByWorkspace: ReadonlyMap<string, readonly AgentView[]>
  warnings: readonly string[]
  syncedAt: number | null
  extras?: SnapshotExtras
  /** The whole 48 h mailbox once the CLI was read; omitted before. */
  mail?: readonly MailView[] | null
  /** What the create-worktree form offers; Claude and Codex when omitted or empty. */
  launchableAgents?: readonly LaunchableAgent[]
  /** Whether the agent's current (done) turn is marked reviewed; nothing is when omitted. */
  isReviewed?: (agent: AgentView) => boolean
}

/** Offered when Orca's CLI cannot say which agents are installed. */
export const FALLBACK_LAUNCHABLE: readonly LaunchableAgent[] = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' }
]

/** What other sources add to agent rows: real titles, subagents, messages and links. */
export interface SnapshotExtras {
  /** sessionId → title, from `agent.listSessions`. */
  titles: ReadonlyMap<string, string>
  orchestration: OrchestrationView | null
  /** Claude subagents of the agent running in this terminal. */
  claudeSubagents: (terminalId: string | null) => SubagentView[]
  /** Row key → the agent's last reply. */
  lastMessages?: ReadonlyMap<string, string>
  /** Workspace id → linked PRs and issues. */
  refs?: ReadonlyMap<string, RefView[]>
  /** Child workspace id → the worktree it was created from. */
  lineage?: ReadonlyMap<string, WorktreeLineage>
  /** Orca session id → provider session id, when known. */
  resolveOrcaSession?: (orcaSessionId: string) => string | null
}

const WORKER_STATUS: Record<Column, SubagentView['status']> = {
  attention: 'waiting',
  working: 'running',
  completed: 'done'
}

/**
 * Agents in a child worktree are workers of the agent in the parent worktree that created it:
 * the creator when it resolves to a listed session, else every listed agent of the parent.
 * Returns the workers per coordinator row key and the session pairs to link.
 */
function lineageWorkers(
  agents: readonly AgentView[],
  extras: SnapshotExtras | undefined
): { workers: Map<string, SubagentView[]>; links: [string, string][] } {
  const workers = new Map<string, SubagentView[]>()
  const links: [string, string][] = []
  const lineage = extras?.lineage
  if (!extras || !lineage || lineage.size === 0) return { workers, links }
  const byWorkspace = new Map<string, AgentView[]>()
  for (const a of agents) byWorkspace.set(a.workspaceId, [...(byWorkspace.get(a.workspaceId) ?? []), a])
  for (const child of agents) {
    const entry = lineage.get(child.workspaceId)
    const parents = entry ? byWorkspace.get(entry.parentWorkspaceId) : undefined
    if (!entry || !parents || entry.parentWorkspaceId === child.workspaceId) continue
    const creator = entry.creatorOrcaSessionId ? extras.resolveOrcaSession?.(entry.creatorOrcaSessionId) : null
    const exact = creator ? parents.filter((p) => p.sessionId === creator) : []
    for (const coordinator of exact.length > 0 ? exact : parents) {
      if (coordinator.key === child.key) continue
      if (coordinator.sessionId && child.sessionId) links.push([coordinator.sessionId, child.sessionId])
      const known = [
        ...(coordinator.sessionId ? (extras.orchestration?.workersBySession.get(coordinator.sessionId) ?? []) : []),
        ...(workers.get(coordinator.key) ?? [])
      ]
      const id = `l:${child.key}`
      if (known.some((w) => w.id === id || (child.sessionId !== null && w.sessionId === child.sessionId))) continue
      workers.set(coordinator.key, [
        ...(workers.get(coordinator.key) ?? []),
        {
          id,
          kind: 'worker',
          label: child.title ?? child.workspaceName,
          agent: child.agent,
          status: child.column === 'completed' && child.outcome === 'failure' ? 'failed' : WORKER_STATUS[child.column],
          since: child.since,
          sessionId: child.sessionId
        }
      ])
    }
  }
  return { workers, links }
}

function decorate(
  agent: AgentView,
  extras: SnapshotExtras | undefined,
  lineage: ReadonlyMap<string, SubagentView[]>
): AgentView {
  if (!extras) return agent
  const sid = agent.sessionId
  const workers = sid ? (extras.orchestration?.workersBySession.get(sid) ?? []) : []
  return {
    ...agent,
    title: (sid ? extras.titles.get(sid) : undefined) ?? agent.title,
    subagents: [...workers, ...(lineage.get(agent.key) ?? []), ...extras.claudeSubagents(agent.terminalId)],
    messages: sid ? (extras.orchestration?.messagesBySession.get(sid) ?? []) : [],
    lastMessage: extras.lastMessages?.get(agent.key) ?? null,
    refs: extras.refs?.get(agent.workspaceId) ?? []
  }
}

/**
 * Numbers groups of listed sessions that talked or work together (at least two listed
 * members), in the order their first member appears.
 */
export function assignLinkGroups(projects: ProjectView[], links: readonly [string, string][]): void {
  const listed = new Set<string>()
  for (const p of projects) for (const a of p.agents) if (a.sessionId) listed.add(a.sessionId)
  const parent = new Map<string, string>()
  const root = (x: string): string => {
    let r = x
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  for (const [a, b] of links) {
    if (!listed.has(a) || !listed.has(b)) continue
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    const ra = root(a)
    const rb = root(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  const numbers = new Map<string, number>()
  for (const p of projects) {
    for (const a of p.agents) {
      if (!a.sessionId || !parent.has(a.sessionId)) continue
      const r = root(a.sessionId)
      if (!numbers.has(r)) numbers.set(r, numbers.size + 1)
      a.linkGroup = numbers.get(r)!
    }
  }
}

/**
 * Groups every agent under its project, in Orca's project order. Hidden projects appear only
 * while they have agents; workspaces without a project go to a "No project" group at the end.
 * An agent listed by two workspaces appears once.
 */
export function buildSnapshot(input: SnapshotInput): Snapshot {
  const groups = new Map<
    string,
    { name: string; hidden: boolean; agents: AgentView[]; canCreateWorktree: boolean; hostId: string | null }
  >()
  for (const project of input.projects) {
    groups.set(project.id, {
      name: project.name,
      hidden: project.hidden,
      agents: [],
      canCreateWorktree: project.kind === 'git',
      hostId: project.hostId ?? null
    })
  }
  const seen = new Set<string>()
  for (const workspace of input.workspaces) {
    const agents = input.agentsByWorkspace.get(workspace.id) ?? []
    if (agents.length === 0) continue
    const groupId = workspace.projectId ?? NO_PROJECT_ID
    let group = groups.get(groupId)
    if (!group) {
      const name = groupId === NO_PROJECT_ID ? 'No project' : (workspace.projectName ?? 'Unknown project')
      group = { name, hidden: false, agents: [], canCreateWorktree: false, hostId: null }
      groups.set(groupId, group)
    }
    for (const agent of agents) {
      if (seen.has(agent.key)) continue
      seen.add(agent.key)
      const reviewed = agent.state === 'done' && input.isReviewed?.(agent) === true
      group.agents.push(agent.reviewed === reviewed ? agent : { ...agent, reviewed })
    }
  }

  // Every workspace of a listed project is a launch target, agents or not.
  const targets = new Map<string, LaunchTarget[]>()
  for (const workspace of input.workspaces) {
    const groupId = workspace.projectId ?? NO_PROJECT_ID
    if (!groups.has(groupId)) continue
    const list = targets.get(groupId) ?? []
    list.push({ id: workspace.id, name: workspace.name, branch: workspace.branch })
    targets.set(groupId, list)
  }

  const projects: ProjectView[] = []
  const lineage = lineageWorkers(
    [...groups.values()].flatMap((g) => g.agents.map((a) => decorate(a, input.extras, new Map()))),
    input.extras
  )
  const totals = emptyCounts()
  let reviewedTotal = 0
  for (const [id, group] of groups) {
    if (group.hidden && group.agents.length === 0) continue
    const agents = group.agents.map((a) => decorate(a, input.extras, lineage.workers)).sort(compareAgents)
    const counts = countAgents(agents)
    const reviewed = countReviewed(agents)
    for (const column of COLUMNS) totals[column] += counts[column]
    reviewedTotal += reviewed
    projects.push({
      id,
      name: group.name,
      agents,
      counts,
      workspaces: targets.get(id) ?? [],
      canCreateWorktree: group.canCreateWorktree,
      hostId: group.hostId,
      reviewed
    })
  }
  const noProject = projects.findIndex((p) => p.id === NO_PROJECT_ID)
  if (noProject >= 0) projects.push(...projects.splice(noProject, 1))
  assignLinkGroups(projects, [...(input.extras?.orchestration?.links ?? []), ...lineage.links])

  return {
    status: 'ready',
    projects,
    totals,
    reviewedTotal,
    warnings: [...input.warnings],
    error: null,
    syncedAt: input.syncedAt,
    ...(input.mail ? { mail: [...input.mail] } : {}),
    launchableAgents: [...(input.launchableAgents?.length ? input.launchableAgents : FALLBACK_LAUNCHABLE)]
  }
}

export interface StatusBarSummary {
  text: string
  tone: 'neutral' | 'warning'
  tooltip: string
}

/** The status bar item; `completed` there never includes reviewed agents. */
export function statusBarSummary(snapshot: Snapshot, lang: Lang = 'en'): StatusBarSummary {
  if (snapshot.status === 'error') {
    return { text: t('Agents: error', undefined, lang), tone: 'warning', tooltip: `Agent Supervisor: ${snapshot.error ?? 'error'}` }
  }
  const { attention, working, completed } = snapshot.totals
  const params = { a: attention, w: working, c: completed }
  return {
    text: t('{a} attention · {w} working · {c} done', params, lang),
    tone: attention > 0 ? 'warning' : 'neutral',
    tooltip: t('Agent Supervisor: {a} need attention, {w} working, {c} completed. Click to toggle the right sidebar.', params, lang)
  }
}

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  copilot: 'Copilot',
  aider: 'Aider',
  amp: 'Amp',
  pi: 'Pi'
}

export function agentLabel(agent: string | null): string {
  if (!agent) return 'Agent'
  return AGENT_NAMES[agent.toLowerCase()] ?? agent.charAt(0).toUpperCase() + agent.slice(1)
}
