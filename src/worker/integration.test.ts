// Worker tests over the real CLI data path: the Orca CLI is replaced by synthetic answers
// through `cliDeps`; nothing here is copied from a real machine.
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import type { RawAgent } from '../domain'
import type { ReadOnlyCommand } from '../orca-cli'
import type { Snapshot } from '../protocol'
import * as main from '../worker'
import { cliDeps } from './cli-data'

type Answers = Partial<Record<ReadOnlyCommand, unknown>>

/** Runs `fn` with the CLI answering from `answers`; a function answer is called and may throw. */
async function withCli<T>(answers: Answers, fn: (ran: ReadOnlyCommand[]) => Promise<T>): Promise<T> {
  const saved = { ...cliDeps }
  const ran: ReadOnlyCommand[] = []
  cliDeps.find = () => 'orca-test'
  cliDeps.run = async (_cli, command) => {
    ran.push(command)
    const answer = answers[command]
    if (answer === undefined) throw new Error('not_found')
    return typeof answer === 'function' ? (answer as () => unknown)() : answer
  }
  try {
    return await fn(ran)
  } finally {
    Object.assign(cliDeps, saved)
  }
}

/** A refresh answers after the host-API sync; this also waits for the CLI read it started. */
async function refresh(worker: Awaited<ReturnType<typeof mountWorker>>) {
  await worker.request('supervisor.refresh')
  await main.cliSettled()
  return worker.request('supervisor.snapshot')
}

const fail = (message: string) => () => {
  throw new Error(message)
}

const agent = (over: Partial<RawAgent>): RawAgent => ({
  terminalId: null,
  title: null,
  agent: 'claude',
  state: 'working',
  stateStartedAt: 100,
  sessionId: 'a',
  task: null,
  ...over
})

const WS = 'identity:app/main'

function orcaLike(
  agents: RawAgent[],
  extra: Record<string, unknown> = {},
  storage: Record<string, never> = {},
  capabilities?: string[]
) {
  return mockHost({
    storage,
    ...(capabilities ? { capabilities } : {}),
    results: {
      'project.list': { projects: [{ id: 'p1', name: 'App', kind: 'git', hostId: 'local', path: 'C:/app' }], truncated: false },
      'workspace.list': {
        workspaces: [
          { id: WS, kind: 'worktree', name: 'main', project: 'App', projectId: 'p1', path: 'C:/app', branch: 'main', hostId: 'local' },
          { id: 'w-empty', kind: 'worktree', name: 'spare', project: 'App', projectId: 'p1', path: 'C:/spare', branch: 'spare', hostId: 'local' }
        ],
        truncated: false
      },
      'agents.list': ({ workspaceId }: { workspaceId: string }) => ({ agents: workspaceId === WS ? agents : [] }),
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true },
      'workspace.create': { workspaceId: 'w-new', terminalId: 't-new' },
      'agent.listSessions': () => ({
        sessions: [{ sessionId: 'a', agent: 'claude', title: 'Real session title', workspaceId: WS, hostId: 'local', branch: 'main', createdAt: 1, updatedAt: 2, messageCount: 1, totalTokens: 1, running: true }],
        truncated: false
      }),
      ...extra
    }
  })
}

// Synthetic answers in the shapes Orca's CLI prints; values are made up.
const synthetic = {
  'worker-list': {
    ok: true,
    result: {
      workers: [
        { dispatchId: 'ctx_w1', taskId: 'task_1', runId: 'run_a', workerState: 'running', agentTerminalHandle: 'structworker_aaa', resource: { endpointIncarnation: 'structured:sess-worker' } }
      ]
    }
  },
  inbox: {
    ok: true,
    result: {
      messages: [
        { id: 'm1', run_id: 'run_a', from_handle: 'orca_session_id:a', to_handle: 'dispatch:ctx_w1', subject: 'Do the thing', type: 'dispatch', read: 1, created_at: new Date().toISOString(), payload: null }
      ]
    }
  },
  'agent-list': {
    ok: true,
    result: { agents: [{ paneKey: 'pane-1', worktreeId: 'x::C:/app', agent: 'claude', title: 'Real session title', lastAssistantMessage: 'All tests pass.' }] }
  },
  'worktree-list': {
    ok: true,
    result: { worktrees: [{ identity: { key: 'app/main' }, linkedItems: [{ type: 'pr', number: 12, title: 'Fix it', url: 'https://example.test/pr/12' }] }] }
  },
  'agent-installed': {
    ok: true,
    result: { agents: [{ id: 'claude', name: 'Claude', default: false }, { id: 'codex', name: 'Codex', default: true }] }
  }
} satisfies Answers

test('orchestration, last replies and linked refs reach the snapshot through the CLI', async () => {
  await withCli(synthetic, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await refresh(worker)
    const row = snap.projects[0].agents[0]
    assert.equal(row.lastMessage, 'All tests pass.')
    assert.deepEqual(row.refs.map((r) => [r.kind, r.label]), [['pr', '#12']])
    assert.deepEqual(row.subagents.map((s) => [s.kind, s.status]), [['worker', 'running']])
    assert.equal(row.messages.length, 1)
    assert.equal(row.messages[0].subject, 'Do the thing')
    assert.deepEqual(snap.mail?.map((m) => [m.id, m.subject]), [['m1', 'Do the thing']])
    assert.deepEqual(snap.warnings, [])
    await worker.deactivate()
  })
})

test('one failing CLI source keeps the others and adds a warning', async () => {
  await withCli({ ...synthetic, 'agent-list': fail('timeout') }, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await refresh(worker)
    const row = snap.projects[0].agents[0]
    assert.equal(row.lastMessage, null)
    assert.equal(row.refs.length, 1)
    assert.equal(row.subagents.length, 1)
    assert.ok(snap.warnings.some((w) => /Could not read last replies \(timeout\)/.test(w)))
    await worker.deactivate()
  })
})

test('valid JSON in an unexpected shape warns with the command and the hidden feature', async () => {
  const answers = {
    ...synthetic,
    'agent-list': { ok: true, result: { items: [] } },
    inbox: { ok: true, result: { messages: 'nope' } }
  }
  await withCli(answers, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await refresh(worker)
    assert.ok(snap.warnings.includes('Orca CLI output for `orca agent list` changed shape; last replies are hidden.'))
    assert.ok(
      snap.warnings.includes('Orca CLI output for `orca orchestration inbox` changed shape; orchestration messages are hidden.')
    )
    assert.equal(snap.projects[0].agents[0].lastMessage, null)
    assert.equal(snap.projects[0].agents[0].refs.length, 1, 'other sources are unaffected')
    await worker.deactivate()
  })
})

test('an empty but well-formed answer is not a shape warning', async () => {
  await withCli({ ...synthetic, 'agent-list': { ok: true, result: { agents: [] } } }, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await refresh(worker)
    assert.deepEqual(snap.warnings, [])
    await worker.deactivate()
  })
})

test('CLI reads run only while a panel is visible; a refresh still forces them', async () => {
  await withCli(synthetic, async (ran) => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    assert.deepEqual(ran, [], 'no panel visible: the host API only')

    await worker.request('supervisor.visible', { visible: true })
    await refresh(worker)
    const afterVisible = ran.length
    assert.ok(afterVisible >= 5)

    await worker.request('supervisor.visible', { visible: false })
    await refresh(worker)
    assert.equal(ran.length, afterVisible * 2, 'refresh forces a read even when hidden')
    await worker.deactivate()
  })
})

test('a panel becoming visible forces a CLI read on its own', async () => {
  await withCli(synthetic, async (ran) => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    await worker.request('supervisor.visible', { visible: true })
    await new Promise((resolve) => setTimeout(resolve, 450)) // the 300 ms debounce
    await worker.request('supervisor.snapshot') // waits for the sync in flight
    await main.cliSettled()
    assert.ok(ran.includes('agent-list'))
    await worker.deactivate()
  })
})

test('launchable agents come from the CLI, default first, and fall back to Claude and Codex', async () => {
  await withCli(synthetic, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const before = await worker.request('supervisor.snapshot')
    assert.deepEqual(before.launchableAgents.map((a) => a.id), ['claude', 'codex'])
    const snap = await refresh(worker)
    assert.deepEqual(snap.launchableAgents, [{ id: 'codex', label: 'Codex' }, { id: 'claude', label: 'Claude' }])
    await worker.deactivate()
  })
  await withCli({ ...synthetic, 'agent-installed': fail('unknown command') }, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await refresh(worker)
    assert.deepEqual(snap.launchableAgents.map((a) => a.id), ['claude', 'codex'])
    await worker.deactivate()
  })
})

test('the snapshot lists every workspace of a project as a launch target', async () => {
  await withCli({}, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    const snap = await worker.request('supervisor.snapshot')
    assert.deepEqual(snap.projects[0].workspaces.map((w) => w.id), [WS, 'w-empty'])
    await worker.deactivate()
  })
})

test('createWorktree refuses bad input without calling workspace.create', async () => {
  await withCli(synthetic, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await refresh(worker)
    const refused = async (input: Record<string, unknown>) =>
      (await worker.request('supervisor.createWorktree', { projectId: 'p1', ...input })).ok
    assert.equal(await refused({ projectId: 'nope' }), false)
    assert.equal(await refused({ name: 'x'.repeat(121) }), false)
    assert.equal(await refused({ name: 'bad\nname' }), false)
    assert.equal(await refused({ baseBranch: 'has space' }), false)
    assert.equal(await refused({ baseBranch: 'y'.repeat(121) }), false)
    assert.equal(await refused({ agent: 'rm -rf' }), false)
    assert.equal(await refused({ agent: 'claude', prompt: 'x'.repeat(4001) }), false)
    assert.equal(worker.host.callsOf('workspace.create').length, 0)
    await worker.deactivate()
  })
})

test('createWorktree refuses folder projects', async () => {
  await withCli({}, async () => {
    const host = orcaLike([agent({})], {
      'project.list': { projects: [{ id: 'f1', name: 'Docs', kind: 'folder', hostId: 'local', path: 'C:/docs' }], truncated: false }
    })
    const worker = await mountWorker(main, { host })
    await refresh(worker)
    const result = await worker.request('supervisor.createWorktree', { projectId: 'f1' })
    assert.equal(result.ok, false)
    assert.equal(worker.host.callsOf('workspace.create').length, 0)
    await worker.deactivate()
  })
})

test('createWorktree sends exactly the mapped params and re-reads so the new worktree appears', async () => {
  await withCli(synthetic, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await refresh(worker)
    const reads = worker.host.callsOf('workspace.list').length
    assert.deepEqual(
      await worker.request('supervisor.createWorktree', {
        projectId: 'p1',
        name: '  fix login ',
        baseBranch: ' main ',
        prompt: 'ignored without an agent',
        skipSetup: true,
        open: false
      }),
      { ok: true }
    )
    assert.deepEqual(await worker.request('supervisor.createWorktree', { projectId: 'p1', open: true }), { ok: true })
    assert.deepEqual(worker.host.callsOf('workspace.create'), [
      { projectId: 'p1', hostId: 'local', name: 'fix login', baseBranch: 'main', setup: 'skip', open: false },
      { projectId: 'p1', hostId: 'local', open: true }
    ])
    for (let i = 0; i < 50 && worker.host.callsOf('workspace.list').length === reads; i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(worker.host.callsOf('workspace.list').length > reads)
    await worker.deactivate()
  })
})

test('createWorktree starts the chosen agent with a trimmed prompt (the host also needs agent:launch for that)', async () => {
  await withCli(synthetic, async () => {
    const caps = ['workspace:read', 'agent:read', 'workspace:write', 'terminal:send', 'history:read', 'storage:own', 'notifications:show', 'workspace:create', 'agent:launch']
    const worker = await mountWorker(main, { host: orcaLike([agent({})], {}, {}, caps) })
    await refresh(worker)
    assert.deepEqual(
      await worker.request('supervisor.createWorktree', { projectId: 'p1', agent: 'codex', prompt: '  fix the bug  ' }),
      { ok: true }
    )
    assert.deepEqual(worker.host.callsOf('workspace.create'), [
      { projectId: 'p1', hostId: 'local', agent: 'codex', prompt: 'fix the bug' }
    ])
    await worker.deactivate()
  })
})

/** Runs `fn` with `orca repo add` answering through `answer`; records the paths it was given. */
async function withRepoAdd<T>(answer: (path: string) => unknown, fn: (added: string[]) => Promise<T>): Promise<T> {
  const saved = cliDeps.addRepo
  const added: string[] = []
  cliDeps.addRepo = async (_cli, path) => {
    added.push(path)
    return answer(path)
  }
  try {
    return await fn(added)
  } finally {
    cliDeps.addRepo = saved
  }
}

const NEW_REPO = { id: 'p-new', name: 'New', kind: 'git', hostId: 'local', path: 'C:/code/new' }

/** A host whose `project.list` also lists NEW_REPO once `isAdded()` says so. */
function hostWithNewRepo(isAdded: () => boolean) {
  return orcaLike([agent({})], {
    'project.list': () => ({
      projects: [{ id: 'p1', name: 'App', kind: 'git', hostId: 'local', path: 'C:/app' }, ...(isAdded() ? [NEW_REPO] : [])],
      truncated: false
    })
  })
}

test('addProject refuses relative, option-like or dirty paths without running repo add', async () => {
  await withCli(synthetic, () =>
    withRepoAdd(() => ({ ok: true }), async (added) => {
      const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
      await refresh(worker)
      for (const path of ['', 'code/new', '--kind folder', 'C:\\a\nb', 42]) {
        const result = await worker.request('supervisor.addProject', { path } as never)
        assert.equal(result.ok, false)
        assert.ok(result.reason)
      }
      assert.deepEqual(added, [])
      await worker.deactivate()
    })
  )
})

test('addProject runs repo add with the trimmed path, re-reads, and answers with the new Git project', async () => {
  let isAdded = false
  await withCli(synthetic, () =>
    withRepoAdd(
      () => {
        isAdded = true
        return { ok: true, result: { repo: { id: 'p-new' } } }
      },
      async (added) => {
        const worker = await mountWorker(main, { host: hostWithNewRepo(() => isAdded) })
        await refresh(worker)
        const result = await worker.request('supervisor.addProject', { path: '  C:\\code\\new  ' })
        assert.deepEqual(result, { ok: true, projectId: 'p-new' })
        assert.deepEqual(added, ['C:\\code\\new'])
        const snap = await worker.request('supervisor.snapshot')
        assert.ok(snap.projects.some((p) => p.id === 'p-new' && p.canCreateWorktree))
        await worker.deactivate()
      }
    )
  )
})

test('addProject finds the project by its path when repo add names no id (already registered)', async () => {
  await withCli(synthetic, () =>
    withRepoAdd(
      () => ({ ok: true, result: {} }),
      async () => {
        const worker = await mountWorker(main, { host: hostWithNewRepo(() => true) })
        await refresh(worker)
        assert.deepEqual(await worker.request('supervisor.addProject', { path: 'c:\\code\\NEW\\' }), { ok: true, projectId: 'p-new' })
        await worker.deactivate()
      }
    )
  )
})

test('addProject answers with a reason when repo add fails, and the project list is unchanged', async () => {
  await withCli(synthetic, () =>
    withRepoAdd(
      () => {
        throw new Error('not_a_git_repo')
      },
      async () => {
        const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
        await refresh(worker)
        const result = await worker.request('supervisor.addProject', { path: '/home/me/notes' })
        assert.equal(result.ok, false)
        assert.match(result.reason ?? '', /not_a_git_repo/)
        await worker.deactivate()
      }
    )
  )
})

test('a failed workspace.create answers with a reason instead of throwing', async () => {
  await withCli({}, async () => {
    const host = orcaLike([agent({})], {
      'workspace.create': () => {
        throw hostError('action_failed', 'branch exists')
      }
    })
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    const result = await worker.request('supervisor.createWorktree', { projectId: 'p1', name: 'a' })
    assert.equal(result.ok, false)
    assert.match(result.reason ?? '', /action_failed/)
    await worker.deactivate()
  })
})


const waiting = {
  workspaceId: 'internal',
  workspaceListId: WS,
  paneKey: 'pane-1',
  sessionId: 'a',
  state: 'waiting',
  receivedAt: 500
} as const

test('notifications are off by default', async () => {
  await withCli({}, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    await worker.emit('agent.status.changed', waiting)
    assert.equal(worker.host.callsOf('notifications.show').length, 0)
    await worker.deactivate()
  })
})

test('a new wait notifies once when enabled; agents already waiting at startup do not', async () => {
  await withCli({}, async () => {
    const host = orcaLike(
      [agent({}), agent({ sessionId: 'b', state: 'blocked', stateStartedAt: 50 })],
      {},
      { notifyOnAttention: true } as never
    )
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    assert.equal(host.callsOf('notifications.show').length, 0, 'baseline: b was already waiting')
    await worker.emit('agent.status.changed', waiting)
    await worker.emit('agent.status.changed', waiting)
    assert.deepEqual(host.callsOf('notifications.show'), [
      { title: 'Claude needs you', body: 'Real session title \u00b7 App' }
    ])
    await worker.deactivate()
  })
})

test('the pane to session map survives a restart and gives exact last replies', async () => {
  await withCli(synthetic, async () => {
    // Two claude agents share a worktree, so only the saved pane key can pair the reply.
    const agents = [agent({ sessionId: 'a' }), agent({ sessionId: 'b', title: 'Other' })]
    const first = await mountWorker(main, { host: orcaLike(agents) })
    await first.request('supervisor.snapshot')
    await first.emit('agent.status.changed', { ...waiting, sessionId: 'b', state: 'working' })
    await first.deactivate() // flushes the pending write
    const saved = first.host.data().storage
    assert.deepEqual(saved.paneToSession, { 'pane-1': 'b' })

    const second = await mountWorker(main, { host: orcaLike(agents, {}, saved as never) })
    const snap = await refresh(second)
    const rows = Object.fromEntries(snap.projects[0].agents.map((r) => [r.sessionId, r.lastMessage]))
    assert.deepEqual(rows, { a: null, b: 'All tests pass.' })
    await second.deactivate()
  })
})

test('a storage failure never breaks the worker', async () => {
  await withCli({}, async () => {
    const host = orcaLike([agent({})])
    host.respond('storage.set', () => {
      throw hostError('unavailable', 'disk')
    })
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    await worker.emit('agent.status.changed', waiting)
    await worker.deactivate()
    assert.ok(worker.logs.some((l) => /Could not save the pane map/.test(l)))
  })
})

test('two worktree creations in one project at the same time call workspace.create once', async () => {
  await withCli(synthetic, async () => {
    const pending: (() => void)[] = []
    const host = orcaLike([agent({})], {
      'workspace.create': () => new Promise((resolve) => pending.push(() => resolve({ workspaceId: 'w-new' })))
    })
    const worker = await mountWorker(main, { host })
    await refresh(worker)
    const first = worker.request('supervisor.createWorktree', { projectId: 'p1' })
    const second = worker.request('supervisor.createWorktree', { projectId: 'p1' })
    // Let both requests reach the worker, then let every workspace.create answer.
    for (let i = 0; i < 50 && pending.length === 0; i++) await new Promise((r) => setTimeout(r, 10))
    await new Promise((r) => setTimeout(r, 20))
    for (const release of pending.splice(0)) release()
    const results = await Promise.race([
      Promise.all([first, second]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('create never answered')), 3000))
    ])
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.match(results.find((r) => !r.ok)?.reason ?? '', /already being created/)
    assert.equal(worker.host.callsOf('workspace.create').length, 1)
    await worker.deactivate()
  })
})

test('createWorktree refuses option-like or path-like names and option-like base branches', async () => {
  await withCli({}, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    const refused = async (input: Record<string, unknown>) =>
      (await worker.request('supervisor.createWorktree', { projectId: 'p1', ...input })).ok
    assert.equal(await refused({ name: '-rf' }), false)
    assert.equal(await refused({ name: 'a..b' }), false)
    assert.equal(await refused({ name: 'a/b' }), false)
    assert.equal(await refused({ name: 'a\\b' }), false)
    assert.equal(await refused({ baseBranch: '--upload-pack=x' }), false)
    assert.equal(worker.host.callsOf('workspace.create').length, 0)
    assert.equal(await refused({ name: 'fix login', baseBranch: 'release/1.2' }), true)
    await worker.deactivate()
  })
})

test('a refused refresh backs off 2, 4, 8, 16 and 30 s, gives up after 5 retries, and resets after a read', async () => {
  const delays: number[] = []
  const realSetTimeout = globalThis.setTimeout
  const BACKOFF = new Set([2_000, 4_000, 8_000, 16_000, 30_000])
  // Divert only the backoff waits to a short one so the test runs fast; record what was asked.
  ;(globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== undefined && BACKOFF.has(ms)) {
      delays.push(ms)
      return realSetTimeout(fn, 5, ...rest)
    }
    return realSetTimeout(fn, ms, ...rest)
  }) as typeof setTimeout
  try {
    let refusing = true
    const host = orcaLike([agent({})], {
      'project.list': () => {
        if (refusing) throw hostError('unavailable', 'starting')
        return { projects: [{ id: 'p1', name: 'App', kind: 'git', hostId: 'local', path: 'C:/app' }], truncated: false }
      }
    })
    const worker = await mountWorker(main, { host, events: [] })
    await new Promise((r) => realSetTimeout(r, 400))
    assert.deepEqual(delays, [2_000, 4_000, 8_000, 16_000, 30_000])
    const calls = host.callsOf('project.list').length
    await new Promise((r) => realSetTimeout(r, 100))
    assert.equal(host.callsOf('project.list').length, calls, 'no sixth retry')

    refusing = false
    await worker.request('supervisor.refresh')
    refusing = true
    delays.length = 0
    await worker.request('supervisor.refresh')
    await new Promise((r) => realSetTimeout(r, 100))
    assert.equal(delays[0], 2_000, 'a successful read restarts the backoff')
    await worker.deactivate()
  } finally {
    ;(globalThis as { setTimeout: unknown }).setTimeout = realSetTimeout
  }
})

test('a slow CLI never delays the snapshot; its data is published when it arrives', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const slow = {
    ...synthetic,
    'agent-list': async () => {
      await gate
      return synthetic['agent-list']
    }
  }
  await withCli(slow, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    // Start both before awaiting either: the refresh must not wait for the stuck CLI.
    const refreshing = worker.request('supervisor.refresh')
    const snapshot = worker.request('supervisor.snapshot')
    const early = await Promise.race([
      Promise.all([refreshing, snapshot]).then(() => 'answered'),
      new Promise((r) => setTimeout(() => r('stuck'), 1500))
    ])
    assert.equal(early, 'answered')
    assert.equal((await snapshot).projects[0].agents[0].lastMessage, null)
    release()
    await main.cliSettled()
    const last = worker.posts.at(-1) as { payload: Snapshot }
    assert.equal(last.payload.projects[0].agents[0].lastMessage, 'All tests pass.')
    await worker.deactivate()
  })
})

test('a snapshot with unreadable workspaces is not the notification baseline', async () => {
  await withCli({}, async () => {
    let healthy = false
    const host = orcaLike(
      [agent({})],
      {
        'agents.list': ({ workspaceId }: { workspaceId: string }) => {
          if (workspaceId === 'w-empty') {
            if (!healthy) throw hostError('action_failed', 'boom')
            return { agents: [agent({ sessionId: 'b', state: 'blocked', stateStartedAt: 50 })] }
          }
          return { agents: [agent({})] }
        }
      },
      { notifyOnAttention: true } as never
    )
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    healthy = true
    await worker.request('supervisor.refresh')
    assert.equal(host.callsOf('notifications.show').length, 0, 'b was already waiting; the partial read is no baseline')
    await worker.deactivate()
  })
})

test('a wait that turns from blocked to waiting does not notify again', async () => {
  await withCli({}, async () => {
    const host = orcaLike([agent({})], {}, { notifyOnAttention: true } as never)
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    await worker.emit('agent.status.changed', { ...waiting, state: 'blocked', receivedAt: 500 })
    await worker.emit('agent.status.changed', { ...waiting, state: 'waiting', receivedAt: 600 })
    assert.equal(host.callsOf('notifications.show').length, 1)
    await worker.deactivate()
  })
})

test('sessions beyond the cap are forgotten unless a listed agent uses them', async () => {
  await withCli(synthetic, async () => {
    const make = (sessionId: string, title: string) => ({
      sessionId, agent: 'claude', title, workspaceId: WS, hostId: 'local', branch: 'main',
      createdAt: 1, updatedAt: 2, messageCount: 1, totalTokens: 1, running: false
    })
    // Orca answers at most 200 per call, newest first. Read 1 ends with the worker's session (named
    // in the mailbox); reads 2 and 3 bring 400 newer ones, past the cap of 500.
    let read = 0
    const batch = (n: number) =>
      n === 0
        ? [make('a', 'Real session title'), ...Array.from({ length: 198 }, (_, i) => make(`x${i}`, `T${i}`)), make('sess-worker', 'Old worker title')]
        : Array.from({ length: 200 }, (_, i) => make(`y${n}-${i}`, `T${n}-${i}`))
    const host = orcaLike([agent({})], {
      'agent.listSessions': (params?: { workspaceId?: string }) =>
        params?.workspaceId ? { sessions: [], truncated: false } : { sessions: batch(read++), truncated: false }
    })
    const worker = await mountWorker(main, { host })
    const first = await refresh(worker) // the activation read took batch 0
    assert.deepEqual(first.projects[0].agents[0].subagents.map((s) => s.label), ['Old worker title'])
    await refresh(worker)
    const snap = await refresh(worker)
    const row = snap.projects[0].agents[0]
    assert.equal(row.title, 'Real session title', 'the listed agent keeps its title')
    assert.deepEqual(row.subagents.map((s) => s.label), ['Worker task_1'], 'the oldest unlisted session is forgotten')
    await worker.deactivate()
  })
})

test('requests with a null or invalid payload are refused, not thrown', async () => {
  await withCli({}, async () => {
    const worker = await mountWorker(main, { host: orcaLike([agent({})]) })
    await worker.request('supervisor.snapshot')
    for (const method of ['supervisor.open', 'supervisor.close'] as const) {
      assert.equal((await worker.request(method, null as never)).ok, false)
      assert.equal((await worker.request(method, { key: 5 } as never)).ok, false)
    }
    assert.deepEqual(await worker.request('supervisor.visible', null as never), { ok: true })
    assert.equal((await worker.request('supervisor.createWorktree', null as never)).ok, false)
    await worker.deactivate()
  })
})

test('Mark as reviewed: board-only, survives a restart, and a new turn brings it back unreviewed', async () => {
  await withCli({}, async () => {
    const finished = [agent({ sessionId: 'a', state: 'done', stateStartedAt: 100 }), agent({ sessionId: 'b', state: 'done', stateStartedAt: 100 })]
    const first = await mountWorker(main, { host: orcaLike(finished) })
    let snap = await first.request('supervisor.snapshot')
    assert.deepEqual(snap.totals.completed, 2)

    const refused = await first.request('supervisor.review', { keys: [] })
    assert.equal(refused.ok, false)
    const result = await first.request('supervisor.review', { keys: ['s:a', 's:missing'] })
    assert.deepEqual(result, { ok: true, changed: 1 })
    snap = await first.request('supervisor.snapshot')
    assert.equal(snap.totals.completed, 1)
    assert.equal(snap.reviewedTotal, 1)
    assert.equal(snap.projects[0].agents.find((r) => r.sessionId === 'a')?.reviewed, true)
    // Nothing was closed or launched: only storage changed.
    assert.equal(first.host.callsOf('terminal.close' as never).length, 0)
    await first.deactivate()
    const saved = first.host.data().storage
    assert.ok(saved.reviewed && typeof saved.reviewed === 'object')

    // Restart Orca: the mark is read back by session id.
    const second = await mountWorker(main, { host: orcaLike(finished, {}, saved as never) })
    snap = await second.request('supervisor.snapshot')
    assert.equal(snap.projects[0].agents.find((r) => r.sessionId === 'a')?.reviewed, true)
    assert.equal(snap.totals.completed, 1)

    // The agent works again, then finishes a new turn: unreviewed.
    await second.emit('agent.status.changed', { ...waiting, sessionId: 'a', state: 'working', receivedAt: 1_000 })
    await second.emit('agent.status.changed', { ...waiting, sessionId: 'a', state: 'done', receivedAt: 2_000 })
    snap = await second.request('supervisor.snapshot')
    assert.equal(snap.projects[0].agents.find((r) => r.sessionId === 'a')?.reviewed, false)
    assert.equal(snap.totals.completed, 2)

    // Undo is available too.
    await second.request('supervisor.review', { keys: ['s:b'] })
    assert.deepEqual(await second.request('supervisor.review', { keys: ['s:b'], reviewed: false }), { ok: true, changed: 1 })
    await second.deactivate()
  })
})

test('the status bar follows the language the panel shares', async () => {
  await withCli({}, async () => {
    const host = orcaLike([agent({ state: 'done' })], {}, { uiLocale: 'zh-CN' } as never)
    const worker = await mountWorker(main, { host })
    await worker.request('supervisor.snapshot')
    const last = host.callsOf('statusBar.update').at(-1) as { text: string }
    assert.equal(last.text, '0 需处理 · 0 工作中 · 1 已完成')
    await worker.deactivate()
  })
})

test('a stale waiting or done row is corrected by the next read when Orca lists the agent working', async () => {
  await withCli({}, async () => {
    // Orca keeps the turn's start (100) for a turn that resumed after a question.
    const worker = await mountWorker(main, { host: orcaLike([agent({ state: 'working', stateStartedAt: 100 })]) })
    await worker.request('supervisor.snapshot')
    await worker.emit('agent.status.changed', { ...waiting, receivedAt: 500 })
    let snap = await worker.request('supervisor.snapshot')
    assert.equal(snap.projects[0].agents[0].column, 'attention')
    // The resume event never came (or came with the old start); the 30 s re-read must fix it.
    snap = await refresh(worker)
    assert.equal(snap.projects[0].agents[0].column, 'working')
    await worker.deactivate()
  })
})
