// Create worktree form rules: defaults, project and agent choice and the request it builds. No DOM.
import { MAX_NAME_CHARS, MAX_PATH_CHARS, MAX_PROMPT_CHARS, type CreateWorktreeInput, type LaunchableAgent, type ProjectView } from '../protocol'
import { t } from '../i18n'

export { MAX_NAME_CHARS, MAX_PATH_CHARS, MAX_PROMPT_CHARS }

/** Select options cannot have an empty value, so "No agent" uses this one. */
export const NO_AGENT = '__none__'

export interface WorktreeForm {
  name: string
  /** An agent id, or '' for none. */
  agent: string
  prompt: string
  skipSetup: boolean
  open: boolean
  /** Keep the form open after a worktree is created. */
  createMore: boolean
}

/** Codex when it can be launched, else the first launchable agent, else none. */
export function defaultAgent(launchable: readonly LaunchableAgent[]): string {
  if (launchable.some((a) => a.id === 'codex')) return 'codex'
  return launchable[0]?.id ?? ''
}

export function emptyForm(launchable: readonly LaunchableAgent[]): WorktreeForm {
  return { name: '', agent: defaultAgent(launchable), prompt: '', skipSetup: false, open: true, createMore: false }
}

export function agentOptions(launchable: readonly LaunchableAgent[]): { value: string; label: string }[] {
  return [{ value: NO_AGENT, label: t('No agent') }, ...launchable.map((a) => ({ value: a.id, label: a.label }))]
}

/** The chosen agent if it is still launchable, else none. */
export function resolveAgent(chosen: string, launchable: readonly LaunchableAgent[]): string {
  return launchable.some((a) => a.id === chosen) ? chosen : ''
}

/** What the worker's `supervisor.createWorktree` takes. There is no base branch field. */
export function buildCreateInput(projectId: string, form: WorktreeForm): CreateWorktreeInput {
  const name = form.name.trim()
  const prompt = form.prompt.trim()
  return {
    projectId,
    ...(name ? { name } : {}),
    ...(form.agent ? { agent: form.agent } : {}),
    ...(form.agent && prompt ? { prompt } : {}),
    skipSetup: form.skipSetup,
    open: form.open
  }
}

/** After a successful create: Create more keeps the form and clears only the name. */
export function afterCreate(form: WorktreeForm): { keepOpen: boolean; form: WorktreeForm } {
  return form.createMore ? { keepOpen: true, form: { ...form, name: '' } } : { keepOpen: false, form }
}

/** The Project select's last option, which opens the Add project field instead of choosing one. */
export const ADD_PROJECT = '__add_project__'

/** Projects that can get worktrees (Git), in snapshot order; other hosts are named in the label. */
export function projectChoices(projects: readonly ProjectView[]): { value: string; label: string }[] {
  return projects
    .filter((p) => p.canCreateWorktree)
    .map((p) => ({ value: p.id, label: hostLabel(p.hostId) === 'Local' ? p.name : `${p.name} (${hostLabel(p.hostId)})` }))
}

/** The preferred project when it can get worktrees, else the first one that can, else ''. */
export function pickProject(preferred: string | null, projects: readonly ProjectView[]): string {
  const choices = projectChoices(projects)
  return choices.find((c) => c.value === preferred)?.value ?? choices[0]?.value ?? ''
}

/** "Local" for this machine, else the host id Orca gives (`ssh:…`, `runtime:…`). */
export function hostLabel(hostId: string | null): string {
  return hostId === null || hostId === 'local' ? 'Local' : hostId
}
