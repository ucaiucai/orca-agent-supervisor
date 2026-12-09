import { assert, test } from 'orca/testing'
import { busySnapshot, emptySnapshot } from '../fixtures'
import { DEFAULT_PREFS, type Prefs } from '../view/prefs'
import { ANY_PROJECT } from '../view/guards'
import { Header } from './header'
import { IconButton, Segmented, Switch } from './parts'

interface Node {
  type: unknown
  props: Record<string, unknown> & { children?: unknown }
}
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (!value || typeof value !== 'object' || !('props' in value)) return []
  const vnode = value as Node
  return [vnode, ...nodes(vnode.props.children)]
}

test('Header shows the snapshot Queue count alongside all existing views', () => {
  for (const [snapshot, queue] of [[busySnapshot, 'Queue (2)'], [emptySnapshot, 'Queue (0)']] as const) {
    const header = Header({ totals: snapshot.totals, prefs: DEFAULT_PREFS, refreshing: false, setPref: () => {}, refresh: () => {} })
    const segmented = nodes(header).find((node) => node.type === Segmented)!
    assert.deepEqual(segmented.props.options, [
      { value: 'board', label: 'Board' },
      { value: 'queue', label: queue },
      { value: 'graph', label: 'Graph' },
      { value: 'feed', label: 'Feed' }
    ])
  }
})

test('Header groups secondary preferences under Settings without changing the controls’ effects', () => {
  const changes: [keyof Prefs, Prefs[keyof Prefs]][] = []
  const header = Header({
    totals: busySnapshot.totals,
    prefs: DEFAULT_PREFS,
    refreshing: false,
    setPref: (key, value) => { changes.push([key, value]) },
    refresh: () => {}
  })
  const tree = nodes(header)
  const settings = tree.find((node) => node.type === 'details')
  assert.equal(nodes(settings).find((node) => node.type === 'summary')?.props.children, 'Settings')
  const switches = nodes(settings).filter((node) => node.type === Switch)
  assert.deepEqual(switches.map((node) => node.props.label), ['Compact', 'Notify', 'Hide empty projects', 'Hide reviewed', 'Hide completed'])
  const attention = tree.find((node) => node.type === Switch && node.props.label === 'Attention first')!
  assert.equal(nodes(settings).includes(attention), false)
  for (const node of [...switches, attention]) (node.props.onChange as (value: boolean) => void)(!node.props.checked)
  assert.deepEqual(changes, [
    ['density', 'comfortable'],
    ['notifyOnAttention', true],
    ['hideEmpty', false],
    ['hideReviewed', false],
    ['hideCompleted', true],
    ['attentionFirst', true]
  ])
})

test('Header keeps the any-project create action outside Settings and disabled until ready', () => {
  let creates = 0
  const props = {
    totals: busySnapshot.totals,
    prefs: DEFAULT_PREFS,
    refreshing: false,
    setPref: () => {},
    refresh: () => {}
  }
  const unavailable = nodes(Header(props)).find((node) => node.type === IconButton && node.props.label === 'Create worktree in any project')!
  assert.equal(unavailable.props.dataAdd, ANY_PROJECT)
  assert.equal(unavailable.props.disabled, true)
  assert.equal(nodes(nodes(Header(props)).find((node) => node.type === 'details')).includes(unavailable), false)

  const ready = nodes(Header({ ...props, create: () => { creates += 1 } }))
  const create = ready.find((node) => node.type === IconButton && node.props.label === 'Create worktree in any project')!
  const settings = ready.find((node) => node.type === 'details')!
  assert.equal(create.props.dataAdd, ANY_PROJECT)
  assert.equal(create.props.disabled, false)
  assert.equal(nodes(settings).some((node) => node === create), false)
  ;(create.props.onClick as () => void)()
  assert.equal(creates, 1)

  const segmented = ready.find((node) => node.type === Segmented)!
  assert.equal(segmented.props.options && (segmented.props.options as { label: string }[]).some((option) => option.label === 'Queue (2)'), true)
  assert.equal(ready.some((node) => node.type === Switch && node.props.label === 'Attention first'), true)
  assert.equal(ready.some((node) => node.type === IconButton && node.props.label === 'Refresh: read every project, workspace and agent again'), true)
})

test('Header offers Mark all as reviewed only while some Completed agent is not reviewed', () => {
  const base = { totals: busySnapshot.totals, prefs: DEFAULT_PREFS, refreshing: false, setPref: () => {}, refresh: () => {} }
  const label = 'Mark all as reviewed'
  const find = (tree: Node[]) => tree.find((node) => node.type === 'button' && node.props.children === label)
  let marks = 0
  assert.equal(find(nodes(Header({ ...base, unreviewed: 0, markAllReviewed: () => { marks += 1 } }))), undefined)
  const button = find(nodes(Header({ ...base, unreviewed: 3, markAllReviewed: () => { marks += 1 } })))!
  ;(button.props.onClick as () => void)()
  assert.equal(marks, 1)
})
