import type { Graph, GraphNode } from './graph'
import type { Column, Outcome } from '../protocol'
import { COLUMN_LABEL } from './layout'
import { t } from '../i18n'

export interface ProjectOption {
  id: string | null
  label: string
}

export interface GraphPosition {
  id: string
  x?: number
  y?: number
  r: number
}

export function agentStateLabel(column: Column, outcome: Outcome | null): string {
  return column === 'completed' && outcome === 'failure' ? t('Completed · Failed') : COLUMN_LABEL[column]
}

/** Project-level view projection; the graph model remains the source of hierarchy and relations. */
export function projectGraph(graph: Graph, projectId: string | null): Graph {
  if (projectId === null) return graph
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const belongsToProject = (node: GraphNode): boolean => {
    let current: GraphNode | undefined = node
    const seen = new Set<string>()
    while (current && !seen.has(current.id)) {
      if (current.id === projectId) return true
      seen.add(current.id)
      current = current.parentId ? nodes.get(current.parentId) : undefined
    }
    return false
  }
  const visible = graph.nodes.filter(belongsToProject)
  const ids = new Set(visible.map((node) => node.id))
  return { nodes: visible, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) }
}

export function validProjectFocus(graph: Graph, projectId: string | null): string | null {
  return projectId !== null && graph.nodes.some((node) => node.id === projectId && node.kind === 'project') ? projectId : null
}

export function projectPositions<T extends GraphPosition>(graph: Graph, positions: Iterable<T>): T[] {
  const ids = new Set(graph.nodes.map((node) => node.id))
  return [...positions].filter((position) => ids.has(position.id))
}

export function projectOptions(graph: Graph): ProjectOption[] {
  return [
    { id: null, label: t('All projects') },
    ...graph.nodes.filter((node) => node.kind === 'project').map((node) => ({ id: node.id, label: node.label }))
  ]
}
