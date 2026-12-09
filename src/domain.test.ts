import { assert, test } from 'orca/testing'
import {
  applyEvent,
  buildSnapshot,
  COLUMN_OF,
  statusBarSummary,
  toAgentViews,
  type RawAgent,
  type WorkspaceInfo
} from './domain'
import { NO_PROJECT_ID, type AgentView } from './protocol'
import type { OrchestrationView } from './orchestration'

const ws = (id: string, projectId: string | null, extra: Partial<WorkspaceInfo> = {}): WorkspaceInfo => ({
  id,
  name: `ws-${id}`,
  branch: `branch-${id}`,
  projectId,
  projectName: null,
  ...extra
})

const raw = (over: Partial<RawAgent> = {}): RawAgent => ({
  terminalId: null,
  title: null,
  agent: 'claude',
  state: 'working',
  stateStartedAt: 100,
  sessionId: 's1',
  task: null,
  ...over
})

test('maps native states to the three columns', () => {
  assert.deepEqual(COLUMN_OF, {
    blocked: 'attention',
    waiting: 'attention',
    working: 'working',
    done: 'completed'
  })
})

test('builds rows keyed by session, terminal, then position, without duplicates', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [
    raw({ sessionId: 's1' }),
    raw({ sessionId: 's1' }),
    raw({ sessionId: null, terminalId: 't9' }),
    raw({ sessionId: null, terminalId: null })
  ])
  assert.deepEqual(
    rows.map((r) => r.key),
    ['s:s1', 't:t9', 'w:w1#3']
  )
  assert.equal(rows[0].column, 'working')
  assert.equal(rows[0].branch, 'branch-w1')
})

test('uses the task title when the agent has no title', () => {
  const [row] = toAgentViews(ws('w1', 'p1'), [raw({ title: null, task: { title: 'Fix login' } })])
  assert.equal(row.title, 'Fix login')
})

test('an event newer than an in-flight read is kept', () => {
  const [row] = toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })])
  const afterEvent = applyEvent([row], { sessionId: 's1', state: 'waiting', receivedAt: 200 })!
  const reread = toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })], afterEvent)
  assert.equal(reread[0].state, 'waiting')
  assert.equal(reread[0].column, 'attention')
})

test('an event moves the agent and records the outcome of a finished turn', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [raw()])
  const next = applyEvent(rows, {
    sessionId: 's1',
    state: 'done',
    receivedAt: 500,
    mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 450 }
  })!
  assert.equal(next[0].column, 'completed')
  assert.equal(next[0].since, 450)
  assert.equal(next[0].outcome, 'failure')
  // A later read of the same turn keeps the outcome Orca only sent with the event.
  const reread = toAgentViews(ws('w1', 'p1'), [raw({ state: 'done', stateStartedAt: 450 })], next)
  assert.equal(reread[0].outcome, 'failure')
})

test('an event that names no known row asks for a re-read', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [raw()])
  assert.equal(applyEvent(rows, { sessionId: 'other', state: 'done', receivedAt: 1 }), null)
})

test('an older event never rolls a row back', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [raw({ state: 'done', stateStartedAt: 900 })])
  const next = applyEvent(rows, { sessionId: 's1', state: 'working', receivedAt: 100 })!
  assert.equal(next[0].state, 'done')
})

test('groups agents by project across worktrees, hides empty hidden projects, puts "No project" last', () => {
  const a = toAgentViews(ws('w1', 'p1'), [raw({ sessionId: 'a', state: 'blocked' })])
  const b = toAgentViews(ws('w2', 'p1'), [raw({ sessionId: 'b', state: 'done' })])
  const c = toAgentViews(ws('w3', null), [raw({ sessionId: 'c' })])
  const snap = buildSnapshot({
    projects: [
      { id: 'p0', name: 'Old', hidden: true },
      { id: 'p1', name: 'App', hidden: false },
      { id: 'p2', name: 'Empty', hidden: false }
    ],
    workspaces: [ws('w3', null), ws('w1', 'p1'), ws('w2', 'p1')],
    agentsByWorkspace: new Map<string, AgentView[]>([
      ['w1', a],
      ['w2', b],
      ['w3', c]
    ]),
    warnings: [],
    syncedAt: 1
  })
  assert.deepEqual(
    snap.projects.map((p) => p.name),
    ['App', 'Empty', 'No project']
  )
  assert.equal(snap.projects[2].id, NO_PROJECT_ID)
  assert.deepEqual(snap.projects[0].counts, { attention: 1, working: 0, completed: 1 })
  assert.deepEqual(snap.totals, { attention: 1, working: 1, completed: 1 })
})

test('an agent listed by two workspaces appears once', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [raw({ sessionId: 'dup' })])
  const snap = buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false }],
    workspaces: [ws('w1', 'p1'), ws('w2', 'p1')],
    agentsByWorkspace: new Map([
      ['w1', rows],
      ['w2', toAgentViews(ws('w2', 'p1'), [raw({ sessionId: 'dup' })])]
    ]),
    warnings: [],
    syncedAt: 1
  })
  assert.equal(snap.projects[0].agents.length, 1)
})

test('a project id unknown to project.list falls back to the workspace project name', () => {
  const snap = buildSnapshot({
    projects: [],
    workspaces: [ws('w1', 'px', { projectName: 'Remote repo' })],
    agentsByWorkspace: new Map([['w1', toAgentViews(ws('w1', 'px'), [raw()])]]),
    warnings: [],
    syncedAt: 1
  })
  assert.equal(snap.projects[0].name, 'Remote repo')
})

test('status bar summary warns only while something needs attention', () => {
  const base = buildSnapshot({ projects: [], workspaces: [], agentsByWorkspace: new Map(), warnings: [], syncedAt: 1 })
  assert.equal(statusBarSummary(base).tone, 'neutral')
  const busy = { ...base, totals: { attention: 2, working: 1, completed: 0 } }
  assert.equal(statusBarSummary(busy).tone, 'warning')
  assert.equal(statusBarSummary(busy).text, '2 attention · 1 working · 0 done')
})

test('session titles, subagents and messages decorate rows; linked sessions share a group', () => {
  const rows = toAgentViews(ws('w1', 'p1'), [
    raw({ sessionId: 'coord', terminalId: 't1' }),
    raw({ sessionId: 'worker' }),
    raw({ sessionId: 'alone' })
  ])
  const orchestration: OrchestrationView = {
    workersBySession: new Map([
      ['coord', [{ id: 'w:1', kind: 'worker', label: 'Fix', agent: 'codex', status: 'running', since: 1, sessionId: 'worker' }]]
    ]),
    messagesBySession: new Map([
      ['coord', [{ id: 'm', direction: 'out', type: 'dispatch', subject: 's', peerSessionId: 'worker', peerLabel: 'Fix', at: 1, needsReply: false }]]
    ]),
    links: [
      ['coord', 'worker'],
      ['coord', 'not-listed']
    ]
  }
  const snap = buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false }],
    workspaces: [ws('w1', 'p1')],
    agentsByWorkspace: new Map([['w1', rows]]),
    warnings: [],
    syncedAt: 1,
    extras: {
      titles: new Map([['coord', 'Coordinate the release']]),
      orchestration,
      claudeSubagents: (t) =>
        t === 't1' ? [{ id: 'c:1', kind: 'claude-subagent', label: 'Explore', agent: 'claude', status: 'done', since: 1, sessionId: null }] : []
    }
  })
  const byKey = new Map(snap.projects[0].agents.map((a) => [a.key, a]))
  const coord = byKey.get('s:coord')!
  assert.equal(coord.title, 'Coordinate the release')
  assert.deepEqual(
    coord.subagents.map((s) => s.kind),
    ['worker', 'claude-subagent']
  )
  assert.equal(coord.messages.length, 1)
  assert.equal(coord.linkGroup, 1)
  assert.equal(byKey.get('s:worker')!.linkGroup, 1)
  assert.equal(byKey.get('s:alone')!.linkGroup, null)
})

test('every workspace of a project is a launch target, with or without agents; hidden empty projects stay hidden', () => {
  const a = toAgentViews(ws('w1', 'p1'), [raw({ sessionId: 'a' })])
  const snap = buildSnapshot({
    projects: [
      { id: 'p1', name: 'App', hidden: false },
      { id: 'p2', name: 'Docs', hidden: false },
      { id: 'p0', name: 'Old', hidden: true }
    ],
    workspaces: [ws('w1', 'p1'), ws('w2', 'p1'), ws('w3', 'p2'), ws('w4', 'p0')],
    agentsByWorkspace: new Map<string, AgentView[]>([['w1', a]]),
    warnings: [],
    syncedAt: 1
  })
  assert.deepEqual(snap.projects.map((p) => [p.name, p.workspaces.map((w) => w.id)]), [
    ['App', ['w1', 'w2']],
    ['Docs', ['w3']]
  ])
  assert.deepEqual(snap.projects[0].workspaces[0], { id: 'w1', name: 'ws-w1', branch: 'branch-w1' })
})

test('launchable agents come from the input, falling back to Claude and Codex', () => {
  const base = { projects: [], workspaces: [], agentsByWorkspace: new Map(), warnings: [], syncedAt: 1 }
  assert.deepEqual(buildSnapshot(base).launchableAgents, [
    { id: 'claude', label: 'Claude' },
    { id: 'codex', label: 'Codex' }
  ])
  assert.deepEqual(buildSnapshot({ ...base, launchableAgents: [{ id: 'pi', label: 'Pi' }] }).launchableAgents, [
    { id: 'pi', label: 'Pi' }
  ])
})

test('only known git projects can get a worktree, and the host comes from project.list', () => {
  const orphan = toAgentViews(ws('w9', null), [raw({ sessionId: 'z' })])
  const unlisted = toAgentViews(ws('w8', 'pX'), [raw({ sessionId: 'y' })])
  const snap = buildSnapshot({
    projects: [
      { id: 'p1', name: 'App', hidden: false, kind: 'git', hostId: 'local' },
      { id: 'p2', name: 'Docs', hidden: false, kind: 'folder', hostId: 'ssh:box' },
      { id: 'p3', name: 'Bare', hidden: false }
    ],
    workspaces: [ws('w1', 'p1'), ws('w9', null), ws('w8', 'pX')],
    agentsByWorkspace: new Map<string, AgentView[]>([['w9', orphan], ['w8', unlisted]]),
    warnings: [],
    syncedAt: 1
  })
  const by = new Map(snap.projects.map((p) => [p.id, p]))
  assert.deepEqual([by.get('p1')!.canCreateWorktree, by.get('p1')!.hostId], [true, 'local'])
  assert.deepEqual([by.get('p2')!.canCreateWorktree, by.get('p2')!.hostId], [false, 'ssh:box'])
  assert.deepEqual([by.get('p3')!.canCreateWorktree, by.get('p3')!.hostId], [false, null])
  assert.deepEqual([by.get('pX')!.canCreateWorktree, by.get('pX')!.hostId], [false, null])
  assert.deepEqual([by.get(NO_PROJECT_ID)!.canCreateWorktree, by.get(NO_PROJECT_ID)!.hostId], [false, null])
})

// Worktree lineage: agents in a child worktree are workers of the parent worktree's coordinator.
type LineageEntry = { parentWorkspaceId: string; origin: string | null; creatorOrcaSessionId: string | null }

function lineageSnapshot(opts: {
  parent: RawAgent[]
  child: RawAgent[]
  creator?: string | null
  resolve?: (id: string) => string | null
  listParent?: boolean
  orchestration?: OrchestrationView | null
  childTitle?: string | null
  outcome?: AgentView['outcome']
}) {
  const parentRows = toAgentViews(ws('wp', 'p1'), opts.parent)
  const childRows = toAgentViews(ws('wc', 'p1', { name: 'child-ws' }), opts.child).map((r) => ({
    ...r,
    outcome: opts.outcome ?? r.outcome
  }))
  const byWs = new Map<string, AgentView[]>([['wc', childRows]])
  if (opts.listParent !== false) byWs.set('wp', parentRows)
  const entry: LineageEntry = {
    parentWorkspaceId: 'wp',
    origin: 'orchestration',
    creatorOrcaSessionId: opts.creator ?? null
  }
  return buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false }],
    workspaces: [ws('wp', 'p1'), ws('wc', 'p1', { name: 'child-ws' })],
    agentsByWorkspace: byWs,
    warnings: [],
    syncedAt: 1,
    extras: {
      titles: new Map(opts.childTitle ? [['kid', opts.childTitle]] : []),
      orchestration: opts.orchestration ?? null,
      claudeSubagents: () => [],
      lineage: new Map([['wc', entry]]),
      resolveOrcaSession: opts.resolve ?? (() => null)
    }
  })
}
const agentsOf = (snap: ReturnType<typeof buildSnapshot>) =>
  new Map(snap.projects.flatMap((p) => p.agents).map((a) => [a.sessionId, a]))

test('lineage: the creator agent of the parent worktree lists the child agent as a worker and shares its link group', () => {
  const snap = lineageSnapshot({
    parent: [raw({ sessionId: 'boss', stateStartedAt: 1 }), raw({ sessionId: 'other', stateStartedAt: 2 })],
    child: [raw({ sessionId: 'kid', state: 'working', stateStartedAt: 7, agent: 'codex' })],
    creator: 'o-boss',
    resolve: (id) => (id === 'o-boss' ? 'boss' : null),
    childTitle: 'Fix the bot'
  })
  const a = agentsOf(snap)
  assert.deepEqual(a.get('boss')!.subagents, [
    { id: 'l:s:kid', kind: 'worker', label: 'Fix the bot', agent: 'codex', status: 'running', since: 7, sessionId: 'kid' }
  ])
  assert.deepEqual(a.get('other')!.subagents, [])
  assert.equal(a.get('boss')!.linkGroup, 1)
  assert.equal(a.get('kid')!.linkGroup, 1)
  assert.equal(a.get('other')!.linkGroup, null)
})

test('lineage: an unresolved creator falls back to every listed agent of the parent worktree', () => {
  const snap = lineageSnapshot({
    parent: [raw({ sessionId: 'p1' }), raw({ sessionId: 'p2' })],
    child: [raw({ sessionId: 'kid' })],
    creator: 'o-unknown'
  })
  const a = agentsOf(snap)
  assert.equal(a.get('p1')!.subagents.length, 1)
  assert.equal(a.get('p2')!.subagents.length, 1)
  assert.equal(a.get('p1')!.linkGroup, a.get('kid')!.linkGroup)
  assert.equal(a.get('p2')!.linkGroup, a.get('kid')!.linkGroup)
  assert.notEqual(a.get('kid')!.linkGroup, null)
})

test('lineage: the worker status follows the child column and the label falls back to the workspace name', () => {
  const first = (state: RawAgent['state'], outcome?: AgentView['outcome']) => {
    const snap = lineageSnapshot({
      parent: [raw({ sessionId: 'boss' })],
      child: [raw({ sessionId: 'kid', state })],
      outcome
    })
    return agentsOf(snap).get('boss')!.subagents[0]
  }
  assert.equal(first('blocked').status, 'waiting')
  assert.equal(first('waiting').status, 'waiting')
  assert.equal(first('working').status, 'running')
  assert.equal(first('done').status, 'done')
  assert.equal(first('done', 'failure').status, 'failed')
  assert.equal(first('done').label, 'child-ws')
})

test('lineage: no duplicate when an orchestration worker already covers that session; the link stays', () => {
  const orchestration: OrchestrationView = {
    workersBySession: new Map([
      ['boss', [{ id: 'w:1', kind: 'worker', label: 'W', agent: 'codex', status: 'running', since: 1, sessionId: 'kid' }]]
    ]),
    messagesBySession: new Map(),
    links: [['boss', 'kid']]
  }
  const snap = lineageSnapshot({
    parent: [raw({ sessionId: 'boss' })],
    child: [raw({ sessionId: 'kid' })],
    orchestration
  })
  const boss = agentsOf(snap).get('boss')!
  assert.deepEqual(boss.subagents.map((s) => s.id), ['w:1'])
  assert.equal(boss.linkGroup, 1)
})

test('lineage: a child without listed parent agents, or listed in its own parent workspace, adds nothing', () => {
  const none = lineageSnapshot({ parent: [raw({ sessionId: 'boss' })], child: [raw({ sessionId: 'kid' })], listParent: false })
  assert.deepEqual(agentsOf(none).get('kid')!.subagents, [])
  assert.equal(agentsOf(none).get('kid')!.linkGroup, null)

  const rows = toAgentViews(ws('wc', 'p1'), [raw({ sessionId: 'solo' })])
  const self = buildSnapshot({
    projects: [{ id: 'p1', name: 'App', hidden: false }],
    workspaces: [ws('wc', 'p1')],
    agentsByWorkspace: new Map([['wc', rows]]),
    warnings: [],
    syncedAt: 1,
    extras: {
      titles: new Map(),
      orchestration: null,
      claudeSubagents: () => [],
      lineage: new Map([['wc', { parentWorkspaceId: 'wc', origin: null, creatorOrcaSessionId: null }]]),
      resolveOrcaSession: () => null
    }
  })
  assert.deepEqual(agentsOf(self).get('solo')!.subagents, [])
  assert.equal(agentsOf(self).get('solo')!.linkGroup, null)
})

test('a turn that resumes after a question is not held back by the question event', () => {
  // The agent works from 100, asks a question (event at 200), gets an answer and works on. Orca
  // reports the resumed state with the turn's original start (100), older than the question.
  const [row] = toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })])
  const asked = applyEvent([row], { sessionId: 's1', state: 'waiting', receivedAt: 200 })!
  assert.equal(asked[0].column, 'attention')
  const resumed = applyEvent(asked, {
    sessionId: 's1',
    state: 'working',
    receivedAt: 300,
    mainAgent: { state: 'working', stateStartedAt: 100 }
  })!
  assert.equal(resumed[0].state, 'working', 'the resume event applies')
  // Even with the resume event missed, the next read corrects the row (no event during that read).
  const reread = toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })], asked, () => false)
  assert.equal(reread[0].state, 'working')
  assert.equal(reread[0].column, 'working')
  // A finished turn shown as done is corrected the same way when the agent works again.
  const done = applyEvent([row], { sessionId: 's1', state: 'done', receivedAt: 400 })!
  assert.equal(toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })], done, () => false)[0].column, 'working')
  // An event that arrived while the read was in flight still wins over that read.
  assert.equal(toAgentViews(ws('w1', 'p1'), [raw({ state: 'working', stateStartedAt: 100 })], done, () => true)[0].column, 'completed')
})
