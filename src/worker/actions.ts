// What a person can ask the panel to do with an agent: show it, close its finished terminal,
// or create a worktree. Every action answers with an ActionResult and never throws.
import type { OrcaWorkerApi } from 'orca/worker'
import type { ProjectInfo } from '../domain'
import {
  MAX_NAME_CHARS,
  MAX_PROMPT_CHARS,
  projectPathProblem,
  type ActionResult,
  type AddProjectInput,
  type AddProjectResult,
  type AgentView,
  type CreateWorktreeInput,
  type LaunchableAgent
} from '../protocol'
import { normalizePath } from '../workspace-extras'
import { cliDeps } from './cli-data'
import { describe } from './util'

/** What the actions need from the supervisor's model. */
export interface ActionModel {
  isDisposed(): boolean
  find(key: string): AgentView | null
  /** The host of a Git project `project.list` named (null host when unknown), else null. */
  gitProject(projectId: string): { hostId: string | null } | null
  launchable(): readonly LaunchableAgent[]
  /** Re-reads one workspace; true only when Orca answered. */
  readWorkspace(workspaceId: string): Promise<boolean>
  /** The workspace's agents as last read, without asking Orca. */
  rows(workspaceId: string): readonly AgentView[] | undefined
  /** The agent with this key exactly as Orca last answered it (not merged with events). */
  raw(workspaceId: string, key: string): { state: AgentView['state']; stateStartedAt: number; terminalId: string | null } | null
  requestSync(): void
  /** The Orca CLI's path, or null when none was found (see findOrcaCli). */
  cli(): string | null
  /** Re-reads projects and workspaces now; resolves once that read has finished. */
  syncNow(): Promise<void>
  /** The projects `project.list` gave in the last read. */
  projects(): readonly ProjectInfo[]
}

/** The project id `orca repo add --json` names, whichever of its likely shapes it uses. */
function addedRepoId(answer: unknown): string | null {
  const result = (answer as { result?: unknown })?.result as Record<string, unknown> | undefined
  if (!result || typeof result !== 'object') return null
  for (const candidate of [result.repo, result.project, result]) {
    const id = (candidate as { id?: unknown } | undefined)?.id
    if (typeof id === 'string' && id) return id
  }
  return null
}

/** A trimmed string, '' for undefined, null for any other type. */
function cleanText(value: unknown): string | null {
  if (value === undefined) return ''
  return typeof value === 'string' ? value.trim() : null
}

function closeRefusal(state: AgentView | 'gone' | 'unverified', terminalId: string): ActionResult | null {
  if (state === 'unverified') return { ok: false, reason: 'Could not confirm the agent is done, so it was not closed.' }
  if (state === 'gone' || state.terminalId !== terminalId) return { ok: false, reason: 'This agent is no longer listed.' }
  if (state.state !== 'done') return { ok: false, reason: `Not closed: the agent is ${state.state}.` }
  return null
}

export class Actions {
  /** Keys whose close is running, so a double click cannot start a second one. */
  private readonly closing = new Set<string>()
  /** Projects with a worktree being created, so a double click cannot create two. */
  private readonly creating = new Set<string>()
  /** A project is being added, so a double click cannot run `repo add` twice. */
  private adding = false

  constructor(
    private readonly orca: OrcaWorkerApi,
    private readonly model: ActionModel
  ) {}

  /**
   * Asks Orca again for this agent's current state: 'gone' when Orca no longer lists it, or
   * 'unverified' when Orca did not answer. Uses Orca's own answer, never the displayed row, which
   * may carry a newer-looking state from an event.
   */
  private async freshState(row: AgentView): Promise<AgentView | 'gone' | 'unverified'> {
    if (!(await this.model.readWorkspace(row.workspaceId))) return 'unverified'
    const raw = this.model.raw(row.workspaceId, row.key)
    if (!raw) return 'gone'
    return { ...row, state: raw.state, since: raw.stateStartedAt, terminalId: raw.terminalId }
  }

  async open(key: string): Promise<ActionResult> {
    if (this.model.isDisposed()) return { ok: false, reason: 'Agent Supervisor is stopping.' }
    const row = this.model.find(key)
    if (!row) return { ok: false, reason: 'This agent is no longer listed. The list was refreshed.' }
    try {
      if (row.terminalId) {
        const { focused } = await this.orca.host.call('terminal.focus', { terminalId: row.terminalId })
        return focused ? { ok: true } : { ok: false, reason: 'Orca did not move to that terminal.' }
      }
      await this.orca.host.call('workspace.open', { workspaceId: row.workspaceId })
      return { ok: true }
    } catch (error) {
      this.model.requestSync()
      return { ok: false, reason: `Could not open it (${describe(error)}).` }
    }
  }

  /**
   * Closes a finished agent's terminal. Orca only lets a plugin close terminals of the focused
   * workspace, so this focuses the terminal first, as a person would. The agent's state is read
   * again from Orca before focusing and right before closing; anything but `done` stops it.
   */
  async close(key: string): Promise<ActionResult> {
    if (this.model.isDisposed()) return { ok: false, reason: 'Agent Supervisor is stopping.' }
    if (this.closing.has(key)) return { ok: false, reason: 'This terminal is already being closed.' }
    const row = this.model.find(key)
    if (!row) return { ok: false, reason: 'This agent is no longer listed.' }
    const terminalId = row.terminalId
    if (!terminalId) return { ok: false, reason: 'This agent has no Orca terminal to close.' }
    this.closing.add(key)
    try {
      const before = await this.freshState(row)
      const refusal = closeRefusal(before, terminalId)
      if (refusal) return refusal
      const turn = (before as AgentView).since

      const { focused } = await this.orca.host.call('terminal.focus', { terminalId })
      if (!focused) return { ok: false, reason: 'Orca did not focus the terminal, so it was not closed.' }

      const now = await this.freshState(row)
      const late = closeRefusal(now, terminalId)
      if (late) return late
      // A turn that started and finished while focusing is not the turn the person saw.
      if ((now as AgentView).since !== turn) return { ok: false, reason: 'Not closed: the agent ran again meanwhile.' }

      // Nothing awaits between the last check and the close. Orca has no compare-and-close, so a
      // prompt sent in this instant could still race it.
      await this.orca.host.call('terminal.close', { terminalId })
      await this.model.readWorkspace(row.workspaceId)
      return { ok: true }
    } catch (error) {
      this.model.requestSync()
      return { ok: false, reason: `Not closed (${describe(error)}).` }
    } finally {
      this.closing.delete(key)
    }
  }

  /**
   * Creates a worktree (a new branch) in a Git project Orca lists, optionally starting an agent
   * there. The panel is not trusted: the project must be a known Git project, the agent one the
   * form offers, and the texts of sane length without control characters.
   */
  async createWorktree(input: CreateWorktreeInput): Promise<ActionResult> {
    if (this.model.isDisposed()) return { ok: false, reason: 'Agent Supervisor is stopping.' }
    const projectId = input?.projectId
    const project = typeof projectId === 'string' ? this.model.gitProject(projectId) : null
    if (typeof projectId !== 'string' || !project) {
      this.model.requestSync()
      return { ok: false, reason: 'Orca does not list that Git project. The list was refreshed.' }
    }
    const name = cleanText(input.name)
    const baseBranch = cleanText(input.baseBranch)
    const prompt = cleanText(input.prompt)
    if (name === null || name.length > MAX_NAME_CHARS || /[\u0000-\u001f\u007f]/u.test(name)) {
      return { ok: false, reason: `The name must be at most ${MAX_NAME_CHARS} characters, without control characters.` }
    }
    // The name becomes a branch and a folder: no option look-alikes, no path parts.
    if (name.startsWith('-') || name.includes('..') || /[/\\]/.test(name)) {
      return { ok: false, reason: 'The name cannot start with "-" or contain "..", "/" or "\\".' }
    }
    if (baseBranch?.startsWith('-')) {
      return { ok: false, reason: 'The base branch cannot start with "-".' }
    }
    if (baseBranch === null || baseBranch.length > MAX_NAME_CHARS || /[\u0000- \u007f]/u.test(baseBranch)) {
      return { ok: false, reason: `The base branch must be at most ${MAX_NAME_CHARS} characters, without spaces.` }
    }
    const agent = input.agent
    if (agent !== undefined && agent !== '' && (typeof agent !== 'string' || !this.model.launchable().some((a) => a.id === agent))) {
      return { ok: false, reason: 'That agent is not available to launch.' }
    }
    if (prompt === null || prompt.length > MAX_PROMPT_CHARS) {
      return { ok: false, reason: `The prompt is longer than ${MAX_PROMPT_CHARS} characters.` }
    }
    if (this.creating.has(projectId)) {
      return { ok: false, reason: 'A worktree is already being created in that project.' }
    }
    const params: Record<string, string | boolean> = { projectId }
    if (project.hostId !== null) params.hostId = project.hostId
    if (name) params.name = name
    if (baseBranch) params.baseBranch = baseBranch
    if (agent) {
      params.agent = agent
      if (prompt) params.prompt = prompt
    }
    if (input.skipSetup === true) params.setup = 'skip'
    if (typeof input.open === 'boolean') params.open = input.open
    this.creating.add(projectId)
    try {
      await this.orca.host.call('workspace.create', params as never)
    } catch (error) {
      return { ok: false, reason: `Could not create the worktree (${describe(error)}).` }
    } finally {
      this.creating.delete(projectId)
    }
    this.model.requestSync()
    return { ok: true }
  }

  /**
   * Adds a Git repository on this machine as an Orca project (`orca repo add`), re-reads, and
   * answers with the project's id once Orca lists it. The panel is not trusted: the path must be
   * absolute and clean. A repository Orca already has is found by its path, not added twice.
   */
  async addProject(input: AddProjectInput): Promise<AddProjectResult> {
    if (this.model.isDisposed()) return { ok: false, reason: 'Agent Supervisor is stopping.' }
    const path = typeof input?.path === 'string' ? input.path.trim() : ''
    const problem = projectPathProblem(path)
    if (problem) return { ok: false, reason: problem }
    const cli = this.model.cli()
    if (!cli) return { ok: false, reason: 'The Orca CLI was not found, so projects cannot be added from here. Set ORCA_CLI_PATH to it, or reinstall Orca.' }
    if (this.adding) return { ok: false, reason: 'A project is already being added.' }
    this.adding = true
    let answer: unknown
    try {
      answer = await cliDeps.addRepo(cli, path)
    } catch (error) {
      return { ok: false, reason: `Orca did not add the project: ${describe(error)}` }
    } finally {
      this.adding = false
    }
    await this.model.syncNow()
    const id = addedRepoId(answer)
    const wanted = normalizePath(path)
    const projects = this.model.projects()
    const project =
      (id ? projects.find((p) => p.id === id) : undefined) ??
      projects.find((p) => p.path !== undefined && normalizePath(p.path) === wanted)
    if (!project) return { ok: false, reason: 'Orca added the project but does not list it yet. Refresh and pick it.' }
    if (project.kind !== 'git') return { ok: false, reason: `"${project.name}" is a folder project, so it cannot get worktrees.` }
    if (project.hidden) return { ok: false, reason: `"${project.name}" is hidden in Orca. Show it again from Orca's Hidden projects.` }
    return { ok: true, projectId: project.id }
  }
}
