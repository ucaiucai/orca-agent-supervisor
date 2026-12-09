import { assert, test } from 'orca/testing'
import { busySnapshot } from '../fixtures'
import type { ProjectView } from '../protocol'
import { cardFacts, filteredOutCount, filterProjects, projectSummary, unreviewedCompletedKeys, visibleProjects } from './layout'
import { queueSummary } from './queue'

/** Acme Web from the fixture with its Completed agent (s:d) marked reviewed. */
function reviewedProjects(): ProjectView[] {
  return busySnapshot.projects.map((p) => ({
    ...p,
    agents: p.agents.map((a) => (a.key === 's:d' ? { ...a, reviewed: true } : a))
  }))
}

const keysOf = (projects: ProjectView[]) => projects.flatMap((p) => p.agents.map((a) => a.key))
const base = { hideEmpty: true, attentionFirst: false }

test('Hide reviewed (default) leaves reviewed Completed agents off; turning it off shows them again', () => {
  const projects = reviewedProjects()
  assert.equal(keysOf(visibleProjects(projects, { ...base, hideReviewed: true })).includes('s:d'), false)
  assert.equal(keysOf(visibleProjects(projects, { ...base, hideReviewed: false })).includes('s:d'), true)
  assert.equal(filteredOutCount(projects, { hideReviewed: true }), 1)
})

test('Hide completed leaves every Completed agent off, reviewed or not; other columns stay', () => {
  const projects = reviewedProjects()
  const shown = filterProjects(projects, { hideCompleted: true })
  assert.equal(shown.flatMap((p) => p.agents).some((a) => a.column === 'completed'), false)
  assert.equal(keysOf(shown).includes('s:a'), true)
})

test('a project left with nothing to show is hidden, whatever Hide empty projects says', () => {
  const only: ProjectView = { ...busySnapshot.projects[0], id: 'solo', name: 'Solo', agents: [{ ...busySnapshot.projects[0].agents[3], reviewed: true }] }
  const projects = [busySnapshot.projects[0], only]
  assert.deepEqual(visibleProjects(projects, { hideEmpty: false, attentionFirst: false, hideReviewed: true }).map((p) => p.name), ['Acme Web'])
  assert.deepEqual(visibleProjects(projects, { hideEmpty: false, attentionFirst: false, hideReviewed: false }).map((p) => p.name), ['Acme Web', 'Solo'])
})

test('Mark all sends only Completed agents not reviewed yet', () => {
  assert.deepEqual(unreviewedCompletedKeys(busySnapshot.projects).includes('s:d'), true)
  assert.deepEqual(unreviewedCompletedKeys(reviewedProjects()).includes('s:d'), false)
})

test('a card can be reviewed only when every agent on it is done', () => {
  const [, , working, finished] = busySnapshot.projects[0].agents
  assert.equal(cardFacts([finished]).canReview, true)
  assert.deepEqual(cardFacts([finished]).reviewKeys, [finished.key])
  assert.equal(cardFacts([working]).canReview, false)
  assert.equal(cardFacts([{ ...finished, reviewed: true }]).canReview, false)
  assert.equal(cardFacts([{ ...finished, reviewed: true }]).reviewed, true)
})

test('reviewed agents are named apart in the project line and never counted as completed in the queue', () => {
  assert.equal(projectSummary({ attention: 1, working: 0, completed: 0 }, 2), '1 attention · 0 working · 0 completed · 2 reviewed')
  const snap = { ...busySnapshot, projects: reviewedProjects() }
  assert.equal(queueSummary(snap).completed, queueSummary(busySnapshot).completed - 1)
})
