import { assert, test } from 'orca/testing'
import type { AgentView } from '../protocol'
import { cardsOf } from './layout'
import { clockText, highlightMark, menuItems, placeAtPoint, placeBesideRect, relatedKeys, tooltipLines } from './extras'

const at = new Date(2026, 11, 2, 14, 32).getTime()
const now = new Date(2026, 11, 2, 16, 0).getTime()

function agent(over: Partial<AgentView> & Pick<AgentView, 'key'>): AgentView {
  return {
    workspaceId: 'w1', workspaceName: 'main', branch: 'main', terminalId: null, sessionId: null, agent: 'claude',
    title: null, state: 'working', column: 'working', since: at, outcome: null, subagents: [], messages: [],
    linkGroup: null, lastMessage: null, refs: [], ...over
  }
}

const chatA = agent({ key: 'a', column: 'attention', state: 'waiting' })
const chatB = agent({ key: 'b' })
const chatC = agent({ key: 'c', column: 'completed', state: 'done' })
const otherWt = agent({ key: 'd', workspaceId: 'w2' })
const termSame = agent({ key: 'e', terminalId: 't1' })
const linked1 = agent({ key: 'f', workspaceId: 'w3', linkGroup: 7, terminalId: 't2' })
const linked2 = agent({ key: 'g', workspaceId: 'w4', linkGroup: 7, terminalId: 't3' })
const all = cardsOf([chatA, chatB, chatC, otherWt, termSame, linked1, linked2])
const cardOf = (key: string) => all.find((c) => c[0].key === key) as AgentView[]

test('hover lights the chat agents of the same worktree on other cards, never itself', () => {
  assert.deepEqual([...relatedKeys(cardOf('a'), all)].sort(), [])
  const cols = [[chatA], [chatB], [chatC], [otherWt]]
  assert.deepEqual([...relatedKeys(cols[0], cols)].sort(), ['b', 'c'])
  assert.deepEqual([...relatedKeys(cols[3], cols)], [])
})

test('hover lights cards of the same link group, and terminal cards ignore the worktree rule', () => {
  assert.deepEqual([...relatedKeys(cardOf('f'), all)], ['g'])
  const cols = [[chatA], [termSame]]
  assert.deepEqual([...relatedKeys(cols[0], cols)], [])
  assert.deepEqual([...relatedKeys(cols[1], cols)], [])
})

test('the highlight mark prefers the worktree when there are siblings, else the first link group', () => {
  assert.equal(highlightMark([chatA], 2), 'worktree:w1')
  assert.equal(highlightMark([linked1], 0), 'link:7')
  assert.equal(highlightMark([chatA], 0), null)
})

test('clock text is local time, with the date when it is not today', () => {
  assert.equal(clockText(at, now), '14:32')
  assert.equal(clockText(new Date(2026, 11, 1, 9, 5).getTime(), now), '01/12 09:05')
})

test('tooltip lines carry the full title, reply, state since, workspace, counts and refs', () => {
  const long = 'x'.repeat(200)
  const a = agent({
    key: 'z', title: 'A very long title', lastMessage: long, state: 'waiting', workspaceName: 'login fix', branch: 'fix/login',
    subagents: [{ id: 's', kind: 'worker', label: 'w', agent: 'codex', status: 'running', since: null, sessionId: null }],
    messages: [{ id: 'm', direction: 'in', type: 'question', subject: '', peerSessionId: null, peerLabel: 'p', at, needsReply: true }],
    refs: [{ kind: 'pr', label: '#12', title: 'Fix it', url: 'u' }]
  })
  const lines = tooltipLines([a], now)
  assert.deepEqual(lines[0], { kind: 'title', text: 'A very long title' })
  assert.deepEqual(lines[1], { kind: 'meta', text: 'Claude · waiting since 14:32' })
  assert.deepEqual(lines[2], { kind: 'reply', text: long })
  const rest = lines.slice(3).map((l) => l.text)
  assert.deepEqual(rest, ['Workspace: login fix · Branch: fix/login', 'Subagents: 1 · Messages: 1', 'Linked: #12 Fix it'])
})

test('tooltip lists every agent of a shared card and skips what is missing', () => {
  const lines = tooltipLines([agent({ key: 'p', title: 'One', branch: null }), agent({ key: 'q', workspaceName: 'main', branch: null })], now)
  assert.deepEqual(lines.map((l) => l.text), ['One', 'Claude · working since 14:32', 'main', 'Claude · working since 14:32', 'Workspace: main'])
})

test('menu: Open always; Close only for a single finished terminal card; copies only with a value', () => {
  const done = agent({ key: 'k', state: 'done', terminalId: 't', sessionId: 'sess', branch: 'feat/x', workspaceName: 'wt' })
  assert.deepEqual(menuItems([done], 0).map((i) => i.id), ['open', 'review', 'close', 'copy-branch', 'copy-session', 'copy-workspace'])
  assert.deepEqual(menuItems([{ ...done, reviewed: true }], 0).map((i) => i.id), ['open', 'unreview', 'close', 'copy-branch', 'copy-session', 'copy-workspace'])
  assert.deepEqual(menuItems([done], 0).find((i) => i.id === 'review')?.keys, ['k'])
  const items = menuItems([done], 0)
  assert.equal(items.find((i) => i.id === 'copy-branch')?.value, 'feat/x')
  assert.equal(items.find((i) => i.id === 'copy-session')?.value, 'sess')
  assert.equal(items.find((i) => i.id === 'copy-workspace')?.value, 'wt')
  const chat = agent({ key: 'm' })
  assert.deepEqual(menuItems([chat], 1).map((i) => i.id), ['open', 'copy-branch', 'copy-workspace', 'highlight'])
  assert.deepEqual(menuItems([agent({ key: 'n', branch: null })], 0).map((i) => i.id), ['open', 'copy-workspace'])
  assert.deepEqual(menuItems([chat, chatC], 0).map((i) => i.id), ['open', 'copy-branch', 'copy-workspace'])
})

test('popups stay inside the viewport: shifted, and flipped above when below does not fit', () => {
  const vp = { w: 300, h: 400 }
  assert.deepEqual(placeAtPoint({ x: 100, y: 100 }, { w: 120, h: 80 }, vp), { left: 100, top: 100 })
  assert.deepEqual(placeAtPoint({ x: 290, y: 390 }, { w: 120, h: 80 }, vp), { left: 172, top: 310 })
  assert.deepEqual(placeBesideRect({ x: 10, y: 50, w: 100, h: 40 }, { w: 200, h: 100 }, vp), { left: 10, top: 96 })
  assert.deepEqual(placeBesideRect({ x: 200, y: 300, w: 90, h: 50 }, { w: 200, h: 100 }, vp), { left: 92, top: 194 })
  assert.deepEqual(placeBesideRect({ x: 10, y: 10, w: 100, h: 380 }, { w: 200, h: 100 }, vp), { left: 10, top: 292 })
})
