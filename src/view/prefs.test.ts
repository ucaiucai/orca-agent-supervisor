import { assert, test } from 'orca/testing'
import { STORAGE_KEYS } from '../protocol'
import { DEFAULT_PREFS, PREF_KEYS, parsePrefs } from './prefs'
import { agentIconSrc } from './icons'
import { nextFocusIndex } from './focus'

test('Notify is stored under the key the worker reads', () => {
  assert.equal(PREF_KEYS.notifyOnAttention, STORAGE_KEYS.notifyOnAttention)
  assert.equal(PREF_KEYS.hideEmpty, 'hideEmpty')
  assert.equal(PREF_KEYS.attentionFirst, 'attentionFirst')
  assert.equal(PREF_KEYS.collapsed, 'collapsed')
  assert.equal(PREF_KEYS.density, 'density')
})

test('defaults: hide empty and hide reviewed on, attention first, notify and hide completed off, nothing collapsed', () => {
  assert.deepEqual(DEFAULT_PREFS, { hideEmpty: true, attentionFirst: false, notifyOnAttention: false, collapsed: {}, density: 'compact', view: 'board', hideReviewed: true, hideCompleted: false, language: 'auto' })
  assert.deepEqual(parsePrefs({}), DEFAULT_PREFS)
})

test('stored values win; malformed ones fall back to the defaults', () => {
  assert.deepEqual(
    parsePrefs({ hideEmpty: false, attentionFirst: true, notifyOnAttention: true, collapsed: { p1: true, p2: false }, density: 'comfortable' }),
    { hideEmpty: false, attentionFirst: true, notifyOnAttention: true, collapsed: { p1: true }, density: 'comfortable', view: 'board', hideReviewed: true, hideCompleted: false, language: 'auto' }
  )
  assert.deepEqual(parsePrefs({ hideEmpty: 'no', attentionFirst: 1, notifyOnAttention: null, collapsed: [1], density: 'huge' }), DEFAULT_PREFS)
})

test('agent icons: bundled PNGs, Codex by color scheme, none for unknown agents', () => {
  assert.equal(agentIconSrc('claude', 'dark'), 'assets/agents/claude.png')
  assert.equal(agentIconSrc('Claude', 'light'), 'assets/agents/claude.png')
  assert.equal(agentIconSrc('codex', 'dark'), 'assets/agents/codex-dark.png')
  assert.equal(agentIconSrc('codex', 'light'), 'assets/agents/codex-light.png')
  assert.equal(agentIconSrc('aider', 'dark'), null)
  assert.equal(agentIconSrc(null, 'dark'), null)
})

test('Tab wraps inside the dialog in both directions', () => {
  assert.equal(nextFocusIndex(4, 1, false), 2)
  assert.equal(nextFocusIndex(4, 3, false), 0)
  assert.equal(nextFocusIndex(4, 0, true), 3)
  assert.equal(nextFocusIndex(4, 2, true), 1)
  assert.equal(nextFocusIndex(4, -1, false), 0, 'focus outside the dialog enters at the start')
  assert.equal(nextFocusIndex(4, -1, true), 3, 'and Shift+Tab enters at the end')
  assert.equal(nextFocusIndex(0, -1, false), -1, 'nothing focusable')
})

test('view: board by default; only "graph" or "board" are accepted', () => {
  assert.equal(PREF_KEYS.view, 'view')
  assert.equal(DEFAULT_PREFS.view, 'board')
  assert.equal(parsePrefs({ view: 'graph' }).view, 'graph')
  assert.equal(parsePrefs({ view: 'board' }).view, 'board')
  assert.equal(parsePrefs({ view: 'tree' }).view, 'board')
  assert.equal(parsePrefs({ view: 3 }).view, 'board')
})

test('review and language settings: stored values win, anything else falls back', () => {
  assert.equal(PREF_KEYS.hideReviewed, 'hideReviewed')
  assert.equal(PREF_KEYS.hideCompleted, 'hideCompleted')
  assert.equal(PREF_KEYS.language, 'language')
  assert.deepEqual(
    parsePrefs({ hideReviewed: false, hideCompleted: true, language: 'zh-CN' }),
    { ...DEFAULT_PREFS, hideReviewed: false, hideCompleted: true, language: 'zh-CN' }
  )
  assert.deepEqual(parsePrefs({ hideReviewed: 'no', hideCompleted: 1, language: 'fr' }), DEFAULT_PREFS)
})
