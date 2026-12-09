// The plugin worker, the manifest `main`: the only code that talks to Orca's host API. It wires
// Orca's events and the panel's requests to the Supervisor (src/worker/supervisor.ts), which keeps
// the model and pushes each new snapshot to open panels and the status bar item. The status bar
// item keeps this worker running while the plugin is enabled.
import type { OrcaWorkerApi } from 'orca/worker'
import { RECONCILE_MS, Supervisor } from './worker/supervisor'

export { RECONCILE_MS }

let active: { supervisor: Supervisor; timer: ReturnType<typeof setInterval> } | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const supervisor = new Supervisor(orca)
  const timer = setInterval(() => void supervisor.sync(), RECONCILE_MS)
  // The status bar item keeps the worker alive; the timer alone must never do it.
  ;(timer as { unref?: () => void }).unref?.()
  active = { supervisor, timer }

  orca.events.on('agent.status.changed', (event) => supervisor.onAgentEvent(event))
  orca.events.on('workspace.created', () => supervisor.requestSync())
  orca.events.on('workspace.removed', () => supervisor.requestSync())
  orca.events.on('workspace.changed', ({ context }) => supervisor.onFocusedWorkspaceChanged(context?.workspaceId))

  orca.panels.handle('supervisor.snapshot', async () => {
    await supervisor.settled()
    return supervisor.snapshot()
  })
  orca.panels.handle('supervisor.refresh', async () => {
    supervisor.forceCli = true
    await supervisor.sync()
    await supervisor.settled()
    return supervisor.snapshot()
  })
  orca.panels.handle('supervisor.visible', (payload) => {
    supervisor.setVisible(payload?.visible === true)
    return { ok: true as const }
  })
  // Observe only: the handlers return nothing, so Orca carries on at once.
  orca.hooks.on('agent.tool.before', (event) => {
    supervisor.onToolHook('before', event)
  })
  orca.hooks.on('agent.tool.after', (event) => {
    supervisor.onToolHook('after', event)
  })

  // The panel is not trusted: a null or malformed payload gets a refusal, never a throw.
  const keyOf = (payload: { key?: unknown } | null | undefined) => (typeof payload?.key === 'string' ? payload.key : '')
  orca.panels.handle('supervisor.open', (payload) => supervisor.open(keyOf(payload)))
  orca.panels.handle('supervisor.close', (payload) => supervisor.close(keyOf(payload)))
  orca.panels.handle('supervisor.createWorktree', (input) => supervisor.createWorktree(input))
  orca.panels.handle('supervisor.addProject', (input) => supervisor.addProject(input))
  orca.panels.handle('supervisor.review', (input) => supervisor.review(input))

  await supervisor.init()
  void supervisor.sync()
}

export async function deactivate(): Promise<void> {
  if (!active) return
  clearInterval(active.timer)
  const { supervisor } = active
  active = null
  await supervisor.dispose()
}

/** Resolves when the CLI read in flight, if any, has published. Lets tests await it. */
export async function cliSettled(): Promise<void> {
  await active?.supervisor.cliSettled()
}
