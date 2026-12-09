// The panel header: totals, switches and the refresh button.
import type { Snapshot } from '../protocol'
import { t, type LangPref } from '../i18n'
import { ANY_PROJECT } from '../view/guards'
import type { Prefs } from '../view/prefs'
import { html, type Out } from './h'
import { Badge, IconButton, Segmented, Switch } from './parts'

export const HEADER_CSS = `
.header-settings { position: relative; }
.header-settings > summary { cursor: pointer; color: var(--orca-muted-foreground); }
.header-settings[open] { display: flex; align-items: center; gap: 8px; }
.header-settings-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.header-settings select {
  padding: 2px 4px; background: var(--orca-popover); color: var(--orca-popover-foreground);
  border: 1px solid var(--orca-input); border-radius: calc(var(--orca-radius) - 2px);
}
.lang-field { display: inline-flex; align-items: center; gap: 4px; }
.btn.small { padding: 1px 6px; font-size: 11px; }
`

const LANGUAGE_OPTIONS: { value: LangPref; label: () => string }[] = [
  { value: 'auto', label: () => t('Follow Orca') },
  { value: 'en', label: () => 'English' },
  { value: 'zh-CN', label: () => '简体中文' }
]

export function Header(props: {
  totals: Snapshot['totals']
  /** Completed agents marked reviewed (not in `totals.completed`). */
  reviewedTotal?: number
  /** Completed agents not reviewed yet: Mark all as reviewed shows while there are some. */
  unreviewed?: number
  markAllReviewed?: () => void
  prefs: Prefs
  refreshing: boolean
  setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void
  refresh(): void
  /** Opens the Create worktree form for any project; absent while the snapshot is not ready. */
  create?: () => void
}): Out {
  const { attention, working, completed } = props.totals
  const { prefs, setPref } = props
  const reviewed = props.reviewedTotal ?? 0
  const unreviewed = props.unreviewed ?? 0
  return html`<header class="header">
    <div class="row wrap">
      <${Badge} tone=${attention > 0 ? 'warning' : 'neutral'}>${t('{n} Needs attention', { n: attention })}<//>
      <${Badge} tone=${working > 0 ? 'accent' : 'neutral'}>${t('{n} Working', { n: working })}<//>
      <${Badge} tone=${completed > 0 ? 'success' : 'neutral'}>${t('{n} Completed', { n: completed })}<//>
      ${reviewed > 0 ? html`<span class="muted small">${t('{n} reviewed', { n: reviewed })}</span>` : null}
      ${unreviewed > 0 && props.markAllReviewed
        ? html`<button
            type="button"
            class="btn small"
            title=${t('Mark every Completed agent as reviewed. Only the board changes: chats, agents and worktrees stay as they are.')}
            onClick=${() => props.markAllReviewed?.()}
          >${t('Mark all as reviewed')}</button>`
        : null}
    </div>
    <div class="row wrap">
      <${Segmented}
        label=${t('View')}
        value=${prefs.view}
        options=${[
          { value: 'board', label: t('Board') },
          { value: 'queue', label: t('Queue ({n})', { n: attention }) },
          { value: 'graph', label: t('Graph') },
          { value: 'feed', label: t('Feed') }
        ]}
        onChange=${(v: Prefs['view']) => setPref('view', v)}
      />
      <${Switch} label=${t('Attention first')} checked=${prefs.attentionFirst} onChange=${(v: boolean) => setPref('attentionFirst', v)} />
      <details class="header-settings">
        <summary>${t('Settings')}</summary>
        <div class="header-settings-controls">
          <${Switch} label=${t('Compact')} checked=${prefs.density === 'compact'} onChange=${(v: boolean) => setPref('density', v ? 'compact' : 'comfortable')} />
          <${Switch} label=${t('Notify')} checked=${prefs.notifyOnAttention} onChange=${(v: boolean) => setPref('notifyOnAttention', v)} />
          <${Switch} label=${t('Hide empty projects')} checked=${prefs.hideEmpty} onChange=${(v: boolean) => setPref('hideEmpty', v)} />
          <${Switch} label=${t('Hide reviewed')} checked=${prefs.hideReviewed} onChange=${(v: boolean) => setPref('hideReviewed', v)} />
          <${Switch} label=${t('Hide completed')} checked=${prefs.hideCompleted} onChange=${(v: boolean) => setPref('hideCompleted', v)} />
          <label class="lang-field">
            <span>${t('Language')}</span>
            <select
              aria-label=${t('Language')}
              value=${prefs.language}
              onChange=${(e: Event) => setPref('language', (e.currentTarget as HTMLSelectElement).value as LangPref)}
            >
              ${LANGUAGE_OPTIONS.map((o) => html`<option key=${o.value} value=${o.value}>${o.label()}</option>`)}
            </select>
          </label>
        </div>
      </details>
      <${IconButton}
        icon="plus"
        label=${t('Create worktree in any project')}
        dataAdd=${ANY_PROJECT}
        disabled=${!props.create}
        onClick=${() => props.create?.()}
      />
      <${IconButton} icon="refresh" label=${t('Refresh: read every project, workspace and agent again')} disabled=${props.refreshing} onClick=${props.refresh} />
    </div>
  </header>`
}
