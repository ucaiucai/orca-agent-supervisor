// The panel <-> worker contract, declared once: src/html/ (the panel) and src/worker.ts both read it.
// Plain data only: everything here crosses the panel/worker bridge as JSON.

/** Orca's own agent states, as `agents.list` and `agent.status.changed` report them. */
export type NativeState = 'working' | 'blocked' | 'waiting' | 'done'

/** The three columns of every project table. */
export type Column = 'attention' | 'working' | 'completed'

/** How a finished agent turn ended, when Orca knows it. `done` alone never means success. */
export type Outcome =
  | 'success'
  | 'failure'
  | 'cancellation'
  | 'superseded'
  | 'interruption'
  | 'unconfirmed'

export type Counts = Record<Column, number>

/** Work a session started: an Orca-orchestrated worker, or a Claude subagent (Agent/Task tool). */
export interface SubagentView {
  id: string
  kind: 'worker' | 'claude-subagent'
  label: string
  /** Agent kind of a worker (`claude`, `codex`, ...), when known. */
  agent: string | null
  status: 'running' | 'waiting' | 'done' | 'failed' | 'stopped'
  /** Last known activity (ms since epoch), or null when Orca reports none. */
  since: number | null
  /** The worker's own session, so the panel can jump to its card. */
  sessionId: string | null
}

/** One orchestration mailbox message to or from a session. */
export interface MessageView {
  id: string
  direction: 'in' | 'out'
  /** Orca's message type: dispatch, status, question, worker_done, escalation, ... */
  type: string
  subject: string
  peerSessionId: string | null
  peerLabel: string
  at: number
  /** A question to this session nobody has read yet. */
  needsReply: boolean
}

/** A pull request, issue or other item linked to the agent's worktree. */
export interface RefView {
  kind: 'pr' | 'issue' | 'other'
  /** Short text such as `#3016`. */
  label: string
  title: string
  url: string
}

export interface AgentView {
  /** Stable row id: Orca's session id, else its terminal id, else workspace + position. */
  key: string
  /** The `workspace.list` id of the workspace that runs it. */
  workspaceId: string
  workspaceName: string
  branch: string | null
  /** Null for agents that run without an Orca terminal, such as Orca's own agent chats. */
  terminalId: string | null
  sessionId: string | null
  /** Agent kind as Orca names it (`claude`, `codex`, ...), or null when unknown. */
  agent: string | null
  /** The agent's own title, else its dispatched task, else null. */
  title: string | null
  state: NativeState
  column: Column
  /** When the current state started (ms since epoch). */
  since: number
  outcome: Outcome | null
  subagents: SubagentView[]
  messages: MessageView[]
  /** Sessions that talked or work together share a number; null when not linked. */
  linkGroup: number | null
  /** The agent's last reply, on one line, when Orca has one. */
  lastMessage: string | null
  /** PRs and issues linked to its worktree. */
  refs: RefView[]
  /**
   * True when the person marked this finished turn as reviewed. Only a Completed agent can be
   * reviewed; a new turn (the agent works again) clears it. Absent counts as false.
   */
  reviewed?: boolean
}

/** A workspace an agent can be launched in. */
export interface LaunchTarget {
  /** The `workspace.list` id. */
  id: string
  name: string
  branch: string | null
}

export interface ProjectView {
  /** Orca's project id, or `NO_PROJECT_ID` for workspaces that belong to no project. */
  id: string
  name: string
  agents: AgentView[]
  counts: Counts
  /** Every workspace of the project (with agents or not). */
  workspaces: LaunchTarget[]
  /** Git projects can get new worktrees; folder projects and "No project" cannot. */
  canCreateWorktree: boolean
  /** Where the project lives: `local`, `ssh:…` or `runtime:…`; null when unknown. */
  hostId: string | null
  /** Completed agents the person marked reviewed: listed, but not in `counts.completed`. */
  reviewed?: number
}

/** An agent kind the create-worktree form offers. */
export interface LaunchableAgent {
  /** The id `agent.launch` takes (`claude`, `codex`, ...). */
  id: string
  label: string
}

export interface Snapshot {
  status: 'loading' | 'ready' | 'error'
  projects: ProjectView[]
  /** `completed` leaves out reviewed agents, like every project's counts. */
  totals: Counts
  /** Completed agents marked reviewed, over every project. */
  reviewedTotal?: number
  /** Things that were only partly read (a workspace that failed, a truncated list). */
  warnings: string[]
  error: string | null
  /** When the last full read from Orca finished (ms since epoch), or null before the first. */
  syncedAt: number | null
  /**
   * The whole orchestration mailbox of the last 48 h, newest first (at most MAX_MAIL), including
   * mail between sessions that are not listed anymore. Absent until the CLI was read.
   */
  mail?: MailView[]
  /** Agents the create-worktree form offers, installed ones first; never empty once ready. */
  launchableAgents: LaunchableAgent[]
}

/** Storage keys shared by the panel (persisted atoms) and the worker. */
export const STORAGE_KEYS = {
  /** boolean, default false: desktop notification when an agent starts needing attention. */
  notifyOnAttention: 'notifyOnAttention',
  /** Record<paneKey, sessionId>: lets last replies match exactly after a worker restart. */
  paneToSession: 'paneToSession',
  /** Record<reviewId, ReviewMark>: completed turns the person marked reviewed (worker-owned). */
  reviewed: 'reviewed',
  /** 'en' | 'zh-CN': the language the panel resolved, so the status bar speaks it too. */
  uiLocale: 'uiLocale'
} as const

/** What is remembered about one reviewed turn. */
export interface ReviewMark {
  /** The agent's `since` (start of its done state) when it was marked: the turn that was reviewed. */
  turn: number
  /** When it was marked (ms since epoch, this machine's clock). */
  at: number
}

/** What Mark as reviewed (and its undo) sends: card keys of the panel's snapshot. */
export interface ReviewInput {
  keys: string[]
  /** false takes the mark away again. Default true. */
  reviewed?: boolean
}

export interface ReviewResult extends ActionResult {
  /** How many agents changed. */
  changed: number
}

/** Most keys one Mark all request may carry. */
export const MAX_REVIEW_KEYS = 2000

/** A Needs attention wait at least this long (ms) is shown in danger tone. */
export const LONG_WAIT_MS = 10 * 60_000

/** Longest prompt the create-worktree form sends to the optional agent. */
export const MAX_PROMPT_CHARS = 4000
/** Most mailbox messages a snapshot carries. */
export const MAX_MAIL = 200
/** Longest worktree name and base branch the form sends. */
export const MAX_NAME_CHARS = 120

/** What the create-worktree form sends (mirrors Orca's own Create worktree dialog). */
export interface CreateWorktreeInput {
  projectId: string
  /** Worktree and branch name; blank lets Orca pick one. */
  name?: string
  /** "Create from": the base branch; blank uses the project's default base. */
  baseBranch?: string
  /** Agent to start in the new worktree once setup has run; omitted for none. */
  agent?: string
  /** First prompt for that agent. */
  prompt?: string
  /** Skip the project's setup script. */
  skipSetup?: boolean
  /** Show the new worktree in Orca when it is ready. */
  open?: boolean
}

/** Longest project path the Add project form sends. */
export const MAX_PATH_CHARS = 1024

/** What the Add project form sends: a Git repository already on this machine. */
export interface AddProjectInput {
  /** Absolute path of the repository folder. */
  path: string
}

export interface AddProjectResult extends ActionResult {
  /** The new (or already registered) project's id, once Orca lists it. */
  projectId?: string
}

/**
 * Why a project path cannot be sent, or null when it can: it must be absolute (`C:\...`, `\\server\...`
 * or `/...`), at most MAX_PATH_CHARS and without control characters, so it never looks like an option.
 */
export function projectPathProblem(path: string): string | null {
  if (path.length === 0) return 'Enter the folder of a Git repository.'
  if (path.length > MAX_PATH_CHARS) return `The path must be at most ${MAX_PATH_CHARS} characters.`
  if (/[\u0000-\u001f\u007f]/u.test(path)) return 'The path cannot contain control characters.'
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path)) return 'Use an absolute path, like C:\\code\\app or /home/me/app.'
  return null
}

/** One side of an orchestration message: a session when Orca names one, else Orca's handle label. */
export interface MailSide {
  sessionId: string | null
  /** The session's title when known, else a short label for the handle (a Run, a worker). */
  label: string
}

/** One orchestration mailbox message, whoever the sides are (listed or not). */
export interface MailView {
  id: string
  type: string
  subject: string
  at: number
  /** An unread question. */
  needsReply: boolean
  from: MailSide
  to: MailSide
}

export interface ActionResult {
  ok: boolean
  /** Why the action did not happen, in words a person can act on. */
  reason?: string
}

export const NO_PROJECT_ID = '__no_project__'

declare module 'orca' {
  interface PluginRequests {
    /** The current snapshot; answers at once and starts a sync when none ran yet. */
    'supervisor.snapshot': { output: Snapshot }
    /** Re-reads every project, workspace and agent from Orca. */
    'supervisor.refresh': { output: Snapshot }
    /** Shows the agent: focuses its terminal, or opens its workspace when it has none. */
    'supervisor.open': { input: { key: string }; output: ActionResult }
    /** Focuses the agent's terminal, re-checks it is still done, then closes that terminal. */
    'supervisor.close': { input: { key: string }; output: ActionResult }
    /**
     * The panel is shown (heartbeat about every 60 s while visible) or hidden. The worker runs
     * the Orca CLI reads only while some panel is visible; becoming visible forces a fresh read.
     */
    'supervisor.visible': { input: { visible: boolean }; output: { ok: true } }
    /** Creates a worktree (new branch) in a Git project, optionally starting an agent there. */
    'supervisor.createWorktree': { input: CreateWorktreeInput; output: ActionResult }
    /** Adds a Git repository on this machine to Orca as a project (`orca repo add`), then re-reads. */
    'supervisor.addProject': { input: AddProjectInput; output: AddProjectResult }
    /**
     * Marks Completed agents reviewed (or not). Board-only: no chat, agent, terminal or worktree
     * changes. Persisted by session id, so it survives a restart of Orca.
     */
    'supervisor.review': { input: ReviewInput; output: ReviewResult }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel whenever the snapshot changes. */
    'supervisor.changed': Snapshot
  }
}
