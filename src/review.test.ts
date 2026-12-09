import { assert, test } from 'orca/testing'
import { buildSnapshot, countAgents, statusBarSummary, toAgentViews, type RawAgent } from './domain'
import { markHolds, parseMarks, reviewId } from './review'
import type { AgentView } from './protocol'

const raw = (over: Partial<RawAgent>): RawAgent => ({
  terminalId: null, title: null, agent: 'claude', state: 'done', stateStartedAt: 100, sessionId: 'a', task: null, ...over
})
const ws = { id: 'w1', name: 'main', branch: 'main', projectId: 'p1', projectName: 'App' }

test('a review mark is stored under the stable session id, else the row key', () => {
  assert.equal(reviewId({ sessionId: 'abc', key: 't:term' }), 's:abc')
  assert.equal(reviewId({ sessionId: null, key: 't:term' }), 'k:t:term')
})

test('a mark covers only the finished turn it was made on', () => {
  const mark = { turn: 100, at: 150 }
  assert.equal(markHolds({ state: 'done', since: 100 }, mark), true)
  assert.equal(markHolds({ state: 'done', since: 140 }, mark), true, 'a later report of the same turn (within the mark time)')
  assert.equal(markHolds({ state: 'done', since: 200 }, mark), false, 'a new result after the mark is unreviewed')
  assert.equal(markHolds({ state: 'working', since: 50 }, mark), false, 'working again is never reviewed')
  assert.equal(markHolds({ state: 'done', since: 100 }, undefined), false)
})

test('stored marks: malformed entries are dropped', () => {
  const marks = parseMarks({ 's:a': { turn: 1, at: 2 }, 's:b': { turn: 'x', at: 2 }, 's:c': null, 's:d': { turn: 1 } })
  assert.deepEqual([...marks.keys()], ['s:a'])
  assert.equal(parseMarks([1, 2]).size, 0)
  assert.equal(parseMarks(null).size, 0)
})

test('reviewed Completed agents are listed but leave every Completed count and the status bar', () => {
  const rows = toAgentViews(ws, [raw({ sessionId: 'a' }), raw({ sessionId: 'b' }), raw({ sessionId: 'c', state: 'working' })])
  const snap = buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false, kind: 'git' }],
    workspaces: [ws],
    agentsByWorkspace: new Map([['w1', rows]]),
    warnings: [],
    syncedAt: 1,
    isReviewed: (agent) => agent.sessionId === 'a'
  })
  const project = snap.projects[0]
  assert.equal(project.agents.length, 3)
  assert.equal(project.agents.find((a) => a.sessionId === 'a')?.reviewed, true)
  assert.equal(project.agents.find((a) => a.sessionId === 'b')?.reviewed, false)
  assert.deepEqual(project.counts, { attention: 0, working: 1, completed: 1 })
  assert.equal(project.reviewed, 1)
  assert.deepEqual(snap.totals, { attention: 0, working: 1, completed: 1 })
  assert.equal(snap.reviewedTotal, 1)
  assert.equal(statusBarSummary(snap).text, '0 attention · 1 working · 1 done')
  assert.equal(statusBarSummary(snap, 'zh-CN').text, '0 需处理 · 1 工作中 · 1 已完成')
})

test('only a done agent can carry the reviewed flag', () => {
  const rows = toAgentViews(ws, [raw({ sessionId: 'a', state: 'working' })])
  const snap = buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false }],
    workspaces: [ws],
    agentsByWorkspace: new Map([['w1', rows]]),
    warnings: [],
    syncedAt: 1,
    isReviewed: () => true
  })
  assert.notEqual(snap.projects[0].agents[0].reviewed, true)
  assert.deepEqual(countAgents([{ ...snap.projects[0].agents[0], column: 'completed', reviewed: true } as AgentView]), {
    attention: 0,
    working: 0,
    completed: 0
  })
})
