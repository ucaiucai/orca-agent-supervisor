// The "Needs me" queue: every agent waiting on you, longest wait first.
import type { AgentView, Snapshot } from '../protocol'
import { agentLabel } from '../domain'
import { badgeOf, formatDuration } from '../view/layout'
import { queueItems, queueSummary, type QueueItem } from '../view/queue'
import type { CardContext } from './card'
import { html, type Out } from './h'
import { AgentMark, Badge, RefLink } from './parts'
import { TIP_ID } from './popups'
import { t } from '../i18n'

export const QUEUE_CSS = `
.queue { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.queue-head { margin: 0; font-size: 12px; font-weight: 600; }
.queue-list { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
.q-row {
  display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 3px;
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius);
  background: var(--orca-card); color: var(--orca-card-foreground);
}
.q-row:hover { background: var(--orca-accent); color: var(--orca-accent-foreground); border-color: var(--orca-muted-foreground); }
.q-row.long { border-left: 3px solid var(--orca-destructive); }
.q-main .row { justify-content: flex-start; }
.q-reply {
  white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical;
  -webkit-line-clamp: 3; overflow: hidden; font-size: 11px;
}
.q-question { font-size: 11px; color: var(--sup-warning); overflow-wrap: anywhere; }
.q-row .footer { justify-content: flex-start; }
.q-row .summary { gap: 3px; }
.q-reason { min-width: 0; overflow-wrap: anywhere; font-weight: 600; }
.q-agent { padding-top: 1px; }
.q-detail { display: flex; flex-direction: column; gap: 3px; padding: 0 3px; }
.q-open { align-self: flex-start; margin: 0 3px; }
.comfortable .q-row { padding: 6px; gap: 6px; }
.comfortable .queue-list { gap: 8px; }
`

function Refs({ item }: { item: QueueItem }): Out {
  if (item.refs.length === 0) return null
  return html`<div class="footer">
    <span class="refs">
      ${item.refs.map(
        (ref) => html`<${RefLink} key=${ref.url} item=${ref} />`
      )}
    </span>
  </div>`
}

function Row({ item, agent, ctx }: { item: QueueItem; agent: AgentView; ctx: CardContext }): Out {
  const badge = badgeOf(agent)
  const name = item.title ?? item.where
  const detailId = `queue-detail-${encodeURIComponent(item.key)}`
  const expanded = ctx.openSections[`queue:${item.key}:detail`] === true
  const reason = item.questions[0]?.subject ?? (item.state === 'blocked' ? t('Blocked') : t('Waiting'))
  return html`<li
    class=${`q-row${item.long ? ' long' : ''}`}
    data-card-key=${item.key}
    onPointerEnter=${(e: Event) => ctx.hover(item.key, e.currentTarget as HTMLElement)}
    onPointerLeave=${() => ctx.hover(null)}
    onFocusCapture=${(e: Event) => {
      // Only keyboard focus: a click also focuses the button and must not pop a tooltip.
      if ((e.target as HTMLElement).matches(':focus-visible')) ctx.hover(item.key, e.currentTarget as HTMLElement)
    }}
    onBlurCapture=${(e: FocusEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) ctx.hover(null)
    }}
    onContextMenu=${(event: MouseEvent) => {
      event.preventDefault()
      ctx.menu(item.key, { x: event.clientX, y: event.clientY })
    }}
    onKeyDown=${(event: KeyboardEvent) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
      ctx.menu(item.key, { x: rect.left + 8, y: rect.top + Math.min(rect.height, 24) })
    }}
  >
    <button
      type="button"
      class="summary q-main"
      aria-expanded=${expanded}
      aria-controls=${detailId}
      aria-describedby=${ctx.tipKey === item.key ? TIP_ID : undefined}
      aria-label=${t(expanded ? 'Hide details for {agent} — {reason}: {name}' : 'Show details for {agent} — {reason}: {name}', { agent: agentLabel(item.agent), reason, name })}
      onClick=${() => ctx.toggleSection(`queue:${item.key}:detail`)}
    >
      <span class="row">
        <span class="q-reason">${reason}</span>
        ${badge ? html`<${Badge} tone=${badge.tone}>${badge.label}<//>` : null}
        <span class=${`time${item.long ? ' danger' : ''}`}>${formatDuration(item.waitMs)}</span>
      </span>
      <span class="row q-agent">
        <${AgentMark} agent=${item.agent} scheme=${ctx.scheme} />
        <span class="title trunc">${name}</span>
      </span>
      <span class="muted trunc small">${`${item.projectName} · ${item.where}`}</span>
    </button>
    ${expanded ? html`<div class="q-detail" id=${detailId}>
      ${item.lastMessage ? html`<span class="q-reply">${item.lastMessage}</span>` : null}
      ${item.questions.map((q, i) => html`<span key=${i} class="q-question">${t('Question from {peer}: {subject}', { peer: q.peer, subject: q.subject })}</span>`)}
    </div>` : null}
    <button
      type="button"
      class="btn q-open"
      aria-label=${t('Open session for {agent} — {name} in {project} ({where})', { agent: agentLabel(item.agent), name, project: item.projectName, where: item.where })}
      disabled=${ctx.busyKey === item.key}
      onClick=${() => ctx.open(item.key)}
    >${t('Open session')}</button>
    <${Refs} item=${item} />
  </li>`
}

export function QueueView({ snapshot, ctx }: { snapshot: Snapshot; ctx: CardContext }): Out {
  const items = queueItems(snapshot, ctx.now)
  if (items.length === 0) {
    const { working, completed } = queueSummary(snapshot)
    return html`<div class="empty">
      <strong>${t('Nobody needs you right now')}</strong>
      <span class="muted">${t('{w} working · {c} completed', { w: working, c: completed })}</span>
    </div>`
  }
  const agents = new Map(snapshot.projects.flatMap((p) => p.agents).map((a) => [a.key, a]))
  // Arrow keys, Home and End move between rows' main buttons; Enter and Space are the button's own.
  const onKeyDown = (event: KeyboardEvent) => {
    const mains = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.q-main'))
    const at = mains.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    const to =
      event.key === 'ArrowDown' ? Math.min(at + 1, mains.length - 1)
      : event.key === 'ArrowUp' ? Math.max(at - 1, 0)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? mains.length - 1
      : -1
    if (to < 0) return
    event.preventDefault()
    mains[to]?.focus()
  }
  return html`<section class="queue" aria-label=${t('Agents that need you')}>
    <h2 class="queue-head">${items.length === 1 ? t('1 agent needs you') : t('{n} agents need you', { n: items.length })}</h2>
    <ul class="queue-list" onKeyDown=${onKeyDown}>
      ${items.map((item) => {
        const agent = agents.get(item.key)
        return agent ? html`<${Row} key=${item.key} item=${item} agent=${agent} ctx=${ctx} />` : null
      })}
    </ul>
  </section>`
}
