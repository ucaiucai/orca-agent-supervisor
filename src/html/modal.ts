// The Create worktree modal: a dimmed backdrop and a centered dialog over the panel. It never
// takes part in the list's layout. Escape, the backdrop, X and Cancel close it; Tab stays inside.
// The project comes preselected but can be changed, and "Add project…" registers a Git
// repository of this machine in Orca without leaving the form.
import { projectPathProblem, type LaunchableAgent, type ProjectView } from '../protocol'
import { nextFocusIndex } from '../view/focus'
import { t } from '../i18n'
import {
  ADD_PROJECT,
  afterCreate,
  agentOptions,
  buildCreateInput,
  emptyForm,
  hostLabel,
  MAX_NAME_CHARS,
  MAX_PATH_CHARS,
  MAX_PROMPT_CHARS,
  NO_AGENT,
  pickProject,
  projectChoices,
  resolveAgent,
  type WorktreeForm
} from '../view/form'
import { html, useEffect, useRef, useState, type Out } from './h'
import { messageOf } from './host'
import { IconButton } from './parts'

const FOCUSABLE = 'button, input, select, textarea, summary, [tabindex]'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0
  )
}

export function CreateWorktreeModal(props: {
  projects: ProjectView[]
  /** The project to preselect (the one whose "+" opened the form), or null for the first one. */
  initialProjectId: string | null
  launchable: LaunchableAgent[]
  onClose: () => void
}): Out {
  const [form, setForm] = useState<WorktreeForm>(() => emptyForm(props.launchable))
  const [projectId, setProjectId] = useState(() => pickProject(props.initialProjectId, props.projects))
  // With no Git project to pick, the form starts on Add project.
  const [adding, setAdding] = useState(() => projectId === '')
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialog = useRef<HTMLDivElement | null>(null)
  const nameInput = useRef<HTMLInputElement | null>(null)
  const pathInput = useRef<HTMLInputElement | null>(null)
  const mounted = useRef(true)
  // The key handler is installed once: it reads the latest values from here.
  const latest = useRef({ form, busy, props, projectId, adding, path })
  latest.current = { form, busy, props, projectId, adding, path }

  const patch = (change: Partial<WorktreeForm>) => setForm((prev) => ({ ...prev, ...change }))
  const agent = resolveAgent(form.agent, props.launchable)
  const choices = projectChoices(props.projects)
  const project = props.projects.find((p) => p.id === projectId && p.canCreateWorktree)

  const focusSoon = (target: { current: HTMLElement | null }) => setTimeout(() => target.current?.focus(), 0)

  function chooseProject(value: string): void {
    setError(null)
    if (value === ADD_PROJECT) {
      setAdding(true)
      focusSoon(pathInput)
    } else {
      setAdding(false)
      setProjectId(value)
    }
  }

  function cancelAdd(): void {
    setAdding(false)
    setPath('')
    setError(null)
    focusSoon(nameInput)
  }

  async function addProject(): Promise<void> {
    const { busy: running, path: typed } = latest.current
    if (running) return
    const problem = projectPathProblem(typed.trim())
    if (problem) {
      setError(t(problem))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await orca.plugin.request('supervisor.addProject', { path: typed.trim() })
      if (!mounted.current) return
      if (!result.ok || !result.projectId) {
        setError(result.reason ?? t('The project was not added.'))
        return
      }
      setProjectId(result.projectId)
      setAdding(false)
      setPath('')
      focusSoon(nameInput)
    } catch (e) {
      if (mounted.current) setError(messageOf(e))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  async function submit(): Promise<void> {
    const { form: current, busy: running, props: p, projectId: chosen, adding: addingNow } = latest.current
    if (running) return
    if (addingNow) return addProject()
    if (!p.projects.some((x) => x.id === chosen && x.canCreateWorktree)) {
      setError(t('Pick a Git project first.'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const input = buildCreateInput(chosen, { ...current, agent: resolveAgent(current.agent, p.launchable) })
      const result = await orca.plugin.request('supervisor.createWorktree', input)
      if (!mounted.current) return
      if (!result.ok) {
        setError(result.reason ?? t('The worktree was not created.'))
        return
      }
      const next = afterCreate(current)
      if (next.keepOpen) {
        setForm(next.form)
        setTimeout(() => nameInput.current?.focus(), 0)
      } else {
        p.onClose()
      }
    } catch (e) {
      if (mounted.current) setError(messageOf(e))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  useEffect(() => {
    mounted.current = true
    ;(latest.current.adding ? pathInput : nameInput).current?.focus()
    const onKey = (event: KeyboardEvent) => {
      const root = dialog.current
      if (!root) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!latest.current.busy) latest.current.props.onClose()
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        void submit()
      } else if (event.key === 'Tab') {
        const items = focusables(root)
        const at = items.indexOf(document.activeElement as HTMLElement)
        const next = nextFocusIndex(items.length, at, event.shiftKey)
        if (next < 0) {
          event.preventDefault()
          root.focus()
        } else if (at < 0 || (event.shiftKey ? at === 0 : at === items.length - 1)) {
          event.preventDefault()
          items[next].focus()
        }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      mounted.current = false
      document.removeEventListener('keydown', onKey, true)
    }
  }, [])

  return html`<div
    class="backdrop"
    onMouseDown=${(e: MouseEvent) => {
      if (e.target === e.currentTarget && !busy) props.onClose()
    }}
  >
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="wt-title" tabindex="-1" ref=${dialog}>
      <form
        onSubmit=${(e: Event) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div class="dialog-head">
          <h2 id="wt-title">${t('Create worktree')}</h2>
          <${IconButton} icon="close" label=${t('Close')} onClick=${props.onClose} disabled=${busy} />
        </div>
        <div class="field">
          <label for="wt-project">${t('Project')}</label>
          <select
            id="wt-project"
            value=${adding ? ADD_PROJECT : projectId}
            disabled=${busy}
            onChange=${(e: Event) => chooseProject((e.currentTarget as HTMLSelectElement).value)}
          >
            ${choices.map((o) => html`<option key=${o.value} value=${o.value} selected=${!adding && o.value === projectId}>${o.label}</option>`)}
            <option value=${ADD_PROJECT} selected=${adding}>${t('Add project…')}</option>
          </select>
          ${!adding && project ? html`<span class="muted small">${t('Runs on {host}', { host: hostLabel(project.hostId) === 'Local' ? t('Local') : hostLabel(project.hostId) })}</span>` : null}
        </div>
        ${adding
          ? html`<div class="add-project">
              <div class="field">
                <label for="wt-path">${t('Repository folder')}</label>
                <input
                  id="wt-path"
                  ref=${pathInput}
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="C:\\code\\my-app or /home/me/my-app"
                  maxLength=${MAX_PATH_CHARS}
                  value=${path}
                  disabled=${busy}
                  onInput=${(e: Event) => setPath((e.currentTarget as HTMLInputElement).value)}
                />
                <span class="muted small">${t('A Git repository on this machine. Orca adds it as a project, as its own Add project does.')}</span>
              </div>
              <div class="dialog-actions">
                ${choices.length > 0 ? html`<button type="button" class="btn" disabled=${busy} onClick=${cancelAdd}>${t('Back')}</button>` : null}
                <button type="button" class="btn primary" disabled=${busy || path.trim() === ''} onClick=${() => void addProject()}>
                  ${busy ? t('Adding…') : t('Add project')}
                </button>
              </div>
            </div>`
          : null}
        <div class="field">
          <label for="wt-name">${t('Name')}</label>
          <input
            id="wt-name"
            ref=${nameInput}
            type="text"
            autocomplete="off"
            placeholder=${t('Name or branch (blank: Orca picks one)')}
            maxLength=${MAX_NAME_CHARS}
            value=${form.name}
            disabled=${busy}
            onInput=${(e: Event) => patch({ name: (e.currentTarget as HTMLInputElement).value })}
          />
        </div>
        <div class="field">
          <label for="wt-agent">${t('Agent (optional)')}</label>
          <select
            id="wt-agent"
            value=${agent || NO_AGENT}
            disabled=${busy}
            onChange=${(e: Event) => {
              const value = (e.currentTarget as HTMLSelectElement).value
              patch({ agent: value === NO_AGENT ? '' : value })
            }}
          >
            ${agentOptions(props.launchable).map(
              (o) => html`<option key=${o.value} value=${o.value} selected=${o.value === (agent || NO_AGENT)}>${o.label}</option>`
            )}
          </select>
        </div>
        ${agent
          ? html`<div class="field">
              <label for="wt-prompt">${t('Prompt (optional)')}</label>
              <textarea
                id="wt-prompt"
                rows="3"
                maxLength=${MAX_PROMPT_CHARS}
                value=${form.prompt}
                disabled=${busy}
                onInput=${(e: Event) => patch({ prompt: (e.currentTarget as HTMLTextAreaElement).value })}
              ></textarea>
            </div>`
          : null}
        <details class="advanced">
          <summary>${t('Advanced')}</summary>
          <label class="check">
            <input type="checkbox" checked=${form.skipSetup} disabled=${busy} onChange=${(e: Event) => patch({ skipSetup: (e.currentTarget as HTMLInputElement).checked })} />
            <span>${t('Skip setup script')}</span>
          </label>
          <label class="check">
            <input type="checkbox" checked=${form.open} disabled=${busy} onChange=${(e: Event) => patch({ open: (e.currentTarget as HTMLInputElement).checked })} />
            <span>${t('Open when created')}</span>
          </label>
        </details>
        <label class="switch more">
          <input type="checkbox" role="switch" checked=${form.createMore} disabled=${busy} onChange=${(e: Event) => patch({ createMore: (e.currentTarget as HTMLInputElement).checked })} />
          <span class="track" aria-hidden="true"></span>
          <span>${t('Create more')}</span>
        </label>
        ${error ? html`<div class="callout warn" role="alert">${error}</div>` : null}
        <div class="dialog-actions">
          <button type="button" class="btn" disabled=${busy} onClick=${props.onClose}>${t('Cancel')}</button>
          <button type="submit" class="btn primary" disabled=${busy || adding || !project}>${busy && !adding ? t('Creating…') : t('Create')}</button>
        </div>
      </form>
    </div>
  </div>`
}
