// A project: its header (collapse, counters, "+") and its three-column table.
import type { Column, ProjectView, Snapshot } from '../protocol'
import { t } from '../i18n'
import { cardsOf, COLUMN_LABEL, COLUMNS, elsewhereCount, projectSummary, type Tone } from '../view/layout'
import { AgentCard, type CardContext } from './card'
import { html, type Out } from './h'
import { Badge, IconButton } from './parts'

const COLUMN_TONE: Record<Column, Tone> = { attention: 'warning', working: 'accent', completed: 'success' }

export interface ProjectActions {
  toggleCollapsed(id: string): void
  toggleCompleted(id: string): void
  openCreate(id: string): void
  /** Marks these Completed agents reviewed (board-only). */
  reviewAll?(keys: string[]): void
}

export function ProjectTable(props: {
  project: ProjectView
  collapsed: boolean
  modalOpen: boolean
  ctx: CardContext
  actions: ProjectActions
  launchable: Snapshot['launchableAgents']
  narrow: boolean
  completedExpanded: boolean
}): Out {
  const { project, collapsed, ctx, actions, narrow, completedExpanded } = props
  return html`<section class="project" aria-label=${project.name}>
    <div class="project-head">
      <span class="row">
        <${IconButton}
          icon=${collapsed ? 'right' : 'down'}
          label=${collapsed ? t('Expand {name}', { name: project.name }) : t('Collapse {name}', { name: project.name })}
          expanded=${!collapsed}
          onClick=${() => actions.toggleCollapsed(project.id)}
        />
        <h2 class="project-name">${project.name}</h2>
        <span class="muted">${projectSummary(project.counts, project.reviewed ?? 0)}</span>
      </span>
      ${project.canCreateWorktree
        ? html`<${IconButton}
            icon="plus"
            label=${t('Create worktree')}
            dataAdd=${project.id}
            onClick=${() => actions.openCreate(project.id)}
          />`
        : null}
    </div>
    ${collapsed
      ? null
      : html`<div class="cols">
          ${COLUMNS.map((column) => {
            const columnAgents = project.agents.filter((a) => a.column === column)
            // Reviewed agents may be listed (Hide reviewed off) but never counted.
            const count = column === 'completed' ? columnAgents.filter((a) => a.reviewed !== true).length : columnAgents.length
            const failed = columnAgents.filter((agent) => agent.outcome === 'failure').length
            const isFolded = column === 'completed' && columnAgents.length > 0 && narrow && !completedExpanded
            const toReview = column === 'completed' ? columnAgents.filter((a) => a.reviewed !== true).map((a) => a.key) : []
            const markAll =
              toReview.length > 0 && actions.reviewAll
                ? html`<${IconButton}
                    icon="check"
                    label=${t('Mark all Completed in {name} as reviewed', { name: project.name })}
                    onClick=${() => actions.reviewAll?.(toReview)}
                  />`
                : null
            return html`<div class="col" key=${column}>
              ${column === 'completed' && columnAgents.length > 0 && narrow
                ? html`<div class="col-head-row">
                    <button type="button" class="col-head completed-toggle" aria-expanded=${!isFolded}
                      aria-label=${failed
                        ? t('Completed: {n} agents, {f} failed', { n: columnAgents.length, f: failed })
                        : t('Completed: {n} agents', { n: columnAgents.length })}
                      onClick=${() => actions.toggleCompleted(project.id)}>
                      <span>${COLUMN_LABEL[column]}</span>
                      <${Badge} tone=${count > 0 ? COLUMN_TONE[column] : 'neutral'}>${String(count)}<//>
                      ${failed ? html`<${Badge} tone="danger">${t('{n} failed', { n: failed })}<//>` : null}
                    </button>
                    ${markAll}
                  </div>`
                : html`<h3 class="col-head">
                <span class="muted">${COLUMN_LABEL[column]}</span>
                <${Badge} tone=${count > 0 ? COLUMN_TONE[column] : 'neutral'}>${String(count)}<//>
                ${markAll}
              </h3>`}
              ${isFolded ? null : columnAgents.length === 0
                ? html`<span class="muted">—</span>`
                : cardsOf(columnAgents).map(
                    (card) => html`<${AgentCard} key=${card[0].key} agents=${card} elsewhere=${elsewhereCount(project, card)} ctx=${ctx} />`
                  )}
            </div>`
          })}
        </div>`}
  </section>`
}
