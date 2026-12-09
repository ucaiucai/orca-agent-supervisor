// Data the host API does not expose, from Orca's own CLI: orchestration workers and mail, each
// agent's last reply, the PRs and issues linked to worktrees, and which agents are installed.
// Each source fails on its own, and valid JSON in an unexpected shape is reported apart from an
// empty answer, so a changed CLI output never looks like "nothing to show".
import { addRepoWithCli, findOrcaCli, runOrcaCli, type ReadOnlyCommand } from '../orca-cli'
import {
  buildMail,
  buildOrchestration,
  isInboxShape,
  isWorkerListShape,
  parseMessages,
  parseWorkers,
  type OrchestrationView
} from '../orchestration'
import { MAX_MAIL, type LaunchableAgent, type MailView, type RefView } from '../protocol'
import {
  isAgentListShape,
  isInstalledShape,
  isWorktreeListShape,
  parseAgentList,
  parseOrcaTitles,
  parseInstalledAgents,
  parseWorktreeLineage,
  parseWorktreeRefs,
  type ListedAgent,
  type WorktreeLineage
} from '../workspace-extras'
import { describe } from './util'

/**
 * How the worker finds and runs the Orca CLI. Tests replace these before `mountWorker` (and
 * restore them after) to drive the real data path without a process.
 */
export const cliDeps: {
  find: () => string | null
  run: (cli: string, command: ReadOnlyCommand) => Promise<unknown>
  addRepo: (cli: string, path: string) => Promise<unknown>
} = { find: () => findOrcaCli(), run: runOrcaCli, addRepo: addRepoWithCli }

/** Mailbox messages older than this are not shown (ms). */
const MESSAGE_WINDOW_MS = 48 * 60 * 60_000
/** Most messages and workers shown per session. */
const PER_SESSION = 8

const shapeWarning = (command: string, hidden: string) =>
  `Orca CLI output for \`orca ${command}\` changed shape; ${hidden}.`

export class CliData {
  orchestration: OrchestrationView | null = null
  /** The whole 48 h mailbox; null until the CLI was read (or when it could not be). */
  mail: MailView[] | null = null
  listedAgents: ListedAgent[] = []
  refs = new Map<string, RefView[]>()
  /** Child workspace id → the worktree it was created from. */
  lineage = new Map<string, WorktreeLineage>()
  /** Null until Orca's CLI named them; the caller falls back to Claude and Codex. */
  installed: LaunchableAgent[] | null = null
  /** Why part of this data is missing, from the latest read. */
  warnings: string[] = []

  constructor(
    private readonly cli: string | null,
    private readonly log: (message: string) => void
  ) {}

  /**
   * @param toProvider Orca session id → provider session id, when known: the mailbox and workers
   *   name Orca sessions, agents are listed by their provider session.
   */
  async read(
    sessions: ReadonlyMap<string, { title: string; agent: string | null }>,
    toProvider: (orcaSessionId: string) => string | null = () => null
  ): Promise<void> {
    const cli = this.cli
    if (!cli) {
      this.orchestration = null
      this.mail = null
      this.warnings = [
        'Orca CLI not found: orchestration, last replies and linked PRs are hidden. Set ORCA_CLI_PATH or reinstall Orca’s command line tool.'
      ]
      return
    }
    const run = (command: ReadOnlyCommand) => cliDeps.run(cli, command)
    const [workers, inbox, agents, worktrees, installed] = await Promise.allSettled([
      run('worker-list'),
      run('inbox'),
      run('agent-list'),
      run('worktree-list'),
      run('agent-installed')
    ])
    const failed: string[] = []
    const warnings: string[] = []
    // Titles by Orca session id, for sessions agents.list no longer shows.
    const orcaTitles =
      agents.status === 'fulfilled' && isAgentListShape(agents.value) ? parseOrcaTitles(agents.value) : new Map<string, string>()

    if (workers.status === 'fulfilled' && inbox.status === 'fulfilled') {
      const workersOk = isWorkerListShape(workers.value)
      const inboxOk = isInboxShape(inbox.value)
      if (!workersOk) warnings.push(shapeWarning('orchestration worker-list', 'orchestration workers are hidden'))
      if (!inboxOk) warnings.push(shapeWarning('orchestration inbox', 'orchestration messages are hidden'))
      const workerRecords = workersOk ? parseWorkers(workers.value) : []
      const messageRecords = inboxOk ? parseMessages(inbox.value) : []
      const now = Date.now()
      this.orchestration = buildOrchestration(workerRecords, messageRecords, {
        now,
        windowMs: MESSAGE_WINDOW_MS,
        perSession: PER_SESSION,
        sessions,
        toProvider,
        orcaTitles
      })
      this.mail = inboxOk
        ? buildMail(workerRecords, messageRecords, { now, windowMs: MESSAGE_WINDOW_MS, max: MAX_MAIL, sessions, toProvider, orcaTitles })
        : null
    } else {
      const reason = workers.status === 'rejected' ? workers.reason : (inbox as PromiseRejectedResult).reason
      failed.push(`orchestration (${describe(reason)})`)
    }

    if (agents.status === 'fulfilled') {
      if (isAgentListShape(agents.value)) this.listedAgents = parseAgentList(agents.value)
      else {
        this.listedAgents = []
        warnings.push(shapeWarning('agent list', 'last replies are hidden'))
      }
    } else failed.push(`last replies (${describe(agents.reason)})`)

    if (worktrees.status === 'fulfilled') {
      if (isWorktreeListShape(worktrees.value)) {
        this.refs = parseWorktreeRefs(worktrees.value)
        this.lineage = parseWorktreeLineage(worktrees.value)
      } else {
        this.refs = new Map()
        this.lineage = new Map()
        warnings.push(shapeWarning('worktree list', 'linked PRs, issues and worktree lineage are hidden'))
      }
    } else failed.push(`linked PRs and issues (${describe(worktrees.reason)})`)

    if (installed.status === 'fulfilled') {
      if (isInstalledShape(installed.value)) this.installed = parseInstalledAgents(installed.value)
      else {
        this.installed = null
        warnings.push(shapeWarning('agent installed', 'the create-worktree form offers Claude and Codex'))
      }
    } else {
      // Older Orca versions have no such command: the fallback list is a normal answer.
      this.log(`orca agent installed failed: ${describe(installed.reason)}`)
    }

    if (failed.length > 0) warnings.unshift(`Could not read ${failed.join(', ')}; showing what was last known.`)
    this.warnings = warnings
  }
}
