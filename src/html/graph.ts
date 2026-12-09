// The graph view: an SVG force-directed graph of the snapshot (model in ../view/graph). The d3-force
// simulation lives in refs and stops by itself once settled; every tick only redraws. Positions
// survive snapshot updates because nodes are merged by id.
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from '../../vendor/d3/d3-force.js'
import { agentLabel } from '../domain'
import type { Snapshot } from '../protocol'
import { buildGraph, type Graph, type GraphNode } from '../view/graph'
import { agentStateLabel, projectGraph, projectOptions, projectPositions, validProjectFocus } from '../view/graph-focus'
import { agentIconSrc } from '../view/icons'
import { fitTransform, toWorld, zoomAround, type Bounds, type Transform } from '../view/viewport'
import { html, useEffect, useMemo, useRef, useState, type Out } from './h'
import { openExternal } from './host'
import { t } from '../i18n'
import { TIP_ID } from './popups'

interface SimNode extends SimulationNodeDatum {
  id: string
  /** Collision radius in world units. */
  r: number
}

interface SimLink {
  source: string
  target: string
  distance: number
  strength: number
}

export interface GraphContext {
  scheme: 'light' | 'dark'
  /** Key of the agent the tooltip describes, if any. */
  tipKey: string | null
  open(key: string): void
  /** Opens the context menu of an agent at a viewport point. */
  menu(key: string, at: { x: number; y: number }): void
  /** The pointer or keyboard focus entered (el set) or left (null) an agent. */
  hover(key: string | null, el?: HTMLElement): void
}

const MIN_ZOOM = 0.15
const MAX_ZOOM = 4
/** Pointer travel (px) below which a press on a node is a click, not a drag. */
const DRAG_SLOP = 4
const LABEL_CHARS = 24
const NO_IDS: ReadonlySet<string> = new Set()
const GRAPH_LOCAL_STYLE = `.graph-wrap .graph-controls{position:absolute;z-index:1;inset:8px 58px auto 8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;pointer-events:none}.graph-wrap .graph-controls>*{pointer-events:auto}.graph-wrap .graph-legend{display:flex;gap:10px;align-items:center;padding:4px 8px;border:1px solid var(--orca-input);border-radius:var(--orca-radius);background:var(--orca-background);color:var(--orca-foreground)}.graph-wrap .graph-legend span{display:inline-flex;align-items:center;gap:5px}.graph-wrap .graph-legend i{display:inline-block;width:18px;border-top:2px solid currentColor}.graph-wrap .graph-legend .relation-key{border-top-style:dashed}.graph-wrap .graph-focus{max-width:220px}.graph-wrap .graph-focus-status{padding:3px 7px;border:1px solid var(--orca-input);border-radius:var(--orca-radius);background:var(--orca-card);color:var(--orca-foreground);font-weight:600}.graph-wrap .g-state{font-size:9px;font-weight:600;fill:var(--orca-muted-foreground);pointer-events:none}`

const refWidth = (label: string) => 12 + label.length * 5.5

function radiusOf(node: GraphNode): number {
  if (node.kind === 'project') return 15
  if (node.kind === 'ref') return refWidth(node.label) / 2
  return 10
}

/** Placement order: parents before their children. */
const DEPTH: Record<GraphNode['kind'], number> = { project: 0, worktree: 1, agent: 2, ref: 3 }

const CHARGE: Record<GraphNode['kind'], number> = { project: -480, worktree: -300, agent: -260, ref: -80 }

const ellipsize = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

function linkFor(source: string, target: string, kind: 'structure' | 'relation', targetNode: GraphNode | undefined, parentKind: GraphNode['kind'] | undefined): SimLink {
  if (kind === 'relation') return { source, target, distance: 120, strength: 0.03 }
  if (targetNode?.kind === 'ref') return { source, target, distance: 40, strength: 0.9 }
  if (targetNode?.kind === 'worktree') return { source, target, distance: 95, strength: 0.7 }
  return { source, target, distance: parentKind === 'worktree' ? 70 : 85, strength: 0.7 }
}

function boundsOf(nodes: Iterable<SimNode>): Bounds | null {
  let box: Bounds | null = null
  for (const n of nodes) {
    if (n.x === undefined || n.y === undefined) continue
    // Room for the label under the node.
    const b = { minX: n.x - Math.max(n.r, 44), maxX: n.x + Math.max(n.r, 44), minY: n.y - n.r - 4, maxY: n.y + n.r + 18 }
    box = box
      ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) }
      : b
  }
  return box
}

/** The agent's icon inside its node, or its first letter when none ships (or it fails to load). */
function Glyph({ agent, scheme }: { agent: string | null | undefined; scheme: 'light' | 'dark' }): Out {
  const [failed, setFailed] = useState<string | null>(null)
  const src = agentIconSrc(agent ?? null, scheme)
  if (!src || failed === src) return html`<text class="g-initial" text-anchor="middle" dy="0.35em">${agentLabel(agent ?? null).slice(0, 1).toUpperCase()}</text>`
  const url = new URL(`../../${src}`, import.meta.url).href
  return html`<image href=${url} x="-6" y="-6" width="12" height="12" onError=${() => setFailed(src)} />`
}

function Shape({ node }: { node: GraphNode }): Out {
  if (node.kind === 'ref') {
    const w = refWidth(node.label)
    return html`<rect class="shape" x=${-w / 2} y="-7" width=${w} height="14" rx="4" />`
  }
  return html`<circle class="shape" r=${radiusOf(node)} />`
}

export function GraphView({ snapshot, hideEmpty, ctx }: { snapshot: Snapshot; hideEmpty: boolean; ctx: GraphContext }): Out {
  const graph = useMemo<Graph>(() => buildGraph(snapshot, { hideEmpty }), [snapshot, hideEmpty])
  const outcomes = useMemo(() => new Map(snapshot.projects.flatMap((project) => project.agents.map((agent) => [agent.key, agent.outcome] as const))), [snapshot])
  const [focusedProject, setFocusedProject] = useState<string | null>(null)
  const activeProject = validProjectFocus(graph, focusedProject)
  const visibleGraph = useMemo(() => projectGraph(graph, activeProject), [graph, activeProject])
  const projects = useMemo(() => projectOptions(graph), [graph])
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const simRef = useRef<Simulation<SimNode> | null>(null)
  const posRef = useRef(new Map<string, SimNode>())
  const shapeSig = useRef('')
  const sizeRef = useRef({ w: 0, h: 0 })
  const autoFit = useRef(true)
  const lastFocus = useRef<string | null>(activeProject)
  const tickCount = useRef(0)
  const gesture = useRef<{ kind: 'pan' | 'node'; id: string; sx: number; sy: number; tx: number; ty: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, k: 1 })
  const [, setFrame] = useState(0)
  const [hoverId, setHoverId] = useState<string | null>(null)

  const redraw = () => setFrame((n) => n + 1)
  const fit = () => {
    const { w, h } = sizeRef.current
    if (w > 0 && h > 0) setTransform(fitTransform(boundsOf(projectPositions(visibleGraph, posRef.current.values())), { w, h }))
  }
  const fitRef = useRef(fit)
  fitRef.current = fit

  // The simulation: created once, stopped on unmount. It runs until alpha decays below alphaMin.
  useEffect(() => {
    const sim = forceSimulation<SimNode>()
      .alphaDecay(0.045)
      .velocityDecay(0.45)
      .force('link', forceLink<SimNode, SimLink>().id((d) => d.id).distance((l) => l.distance).strength((l) => l.strength))
      .force('charge', forceManyBody<SimNode>().distanceMax(420))
      // Labels sit under the nodes: the extra radius keeps neighbouring labels apart.
      .force('collide', forceCollide<SimNode>((d) => d.r + 22).iterations(2))
      .force('x', forceX<SimNode>(0).strength(0.045))
      .force('y', forceY<SimNode>(0).strength(0.045))
    sim.on('tick', () => {
      tickCount.current += 1
      // While the person has not moved the view, follow the layout as it settles.
      if (autoFit.current && tickCount.current % 12 === 0) fitRef.current()
      redraw()
    })
    sim.on('end', () => {
      if (autoFit.current) fitRef.current()
      redraw()
    })
    simRef.current = sim
    return () => {
      sim.stop()
      simRef.current = null
    }
  }, [])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => {
      sizeRef.current = { w: el.clientWidth, h: el.clientHeight }
      if (autoFit.current) fitRef.current()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // New data: merge by id so nodes keep their positions, then reheat gently only if the shape changed.
  useEffect(() => {
    const sim = simRef.current
    if (!sim) return
    const previous = posRef.current
    const next = new Map<string, SimNode>()
    const byId = new Map(graph.nodes.map((n) => [n.id, n]))
    // Parents before children, so every new node can start beside its (already placed) parent.
    const ordered = [...graph.nodes].sort((x, y) => DEPTH[x.kind] - DEPTH[y.kind])
    const roots = ordered.filter((n) => !n.parentId)
    const ring = 60 + 45 * roots.length
    for (const node of ordered) {
      const old = previous.get(node.id)
      if (old) {
        old.r = radiusOf(node)
        next.set(node.id, old)
        continue
      }
      const fresh: SimNode = { id: node.id, r: radiusOf(node) }
      const parent = node.parentId ? (next.get(node.parentId) ?? previous.get(node.parentId)) : undefined
      if (parent?.x !== undefined && parent.y !== undefined) {
        // Beside its parent, pushed outwards so subtrees do not start on top of each other.
        const angle = Math.atan2(parent.y, parent.x) + (Math.random() - 0.5) * 1.2
        fresh.x = parent.x + Math.cos(angle) * 50
        fresh.y = parent.y + Math.sin(angle) * 50
      } else {
        // Roots (projects) start evenly on a ring instead of piling up at the centre.
        const angle = (2 * Math.PI * roots.indexOf(node)) / Math.max(roots.length, 1)
        fresh.x = Math.cos(angle) * ring
        fresh.y = Math.sin(angle) * ring
      }
      next.set(node.id, fresh)
    }
    const links = graph.edges.map((e) => linkFor(e.source, e.target, e.kind, byId.get(e.target), byId.get(e.source)?.kind))
    const sig = `${graph.nodes.map((n) => n.id).join(',')}|${graph.edges.map((e) => e.id).join(',')}`
    const changed = sig !== shapeSig.current
    shapeSig.current = sig
    posRef.current = next
    const nodes = [...next.values()]
    sim.nodes(nodes)
    sim.force('charge', forceManyBody<SimNode>().strength((d) => CHARGE[byId.get(d.id)?.kind ?? 'agent']).distanceMax(420))
    ;(sim.force('link') as ReturnType<typeof forceLink<SimNode, SimLink>>).links(links)
    if (previous.size === 0 && nodes.length > 0) {
      // First layout: settle it before showing it, so the graph appears already untangled.
      sim.alpha(1)
      for (let i = 0; i < 300 && sim.alpha() > 0.001; i++) sim.tick() // 0.001: d3's default alphaMin
      sim.stop()
      if (autoFit.current) fitRef.current()
      redraw()
    } else if (changed) sim.alpha(Math.max(sim.alpha(), 0.4)).restart()
    else redraw()
  }, [graph])

  useEffect(() => {
    if (lastFocus.current === activeProject) return
    lastFocus.current = activeProject
    autoFit.current = true
    fitRef.current()
  }, [activeProject])

  useEffect(() => {
    if (focusedProject !== null && activeProject === null) setFocusedProject(null)
  }, [focusedProject, activeProject])

  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>()
    const touch = (a: string, b: string) => {
      const set = map.get(a)
      if (set) set.add(b)
      else map.set(a, new Set([b]))
    }
    for (const e of visibleGraph.edges) {
      touch(e.source, e.target)
      touch(e.target, e.source)
    }
    return map
  }, [visibleGraph])

  const neighbors = hoverId ? (adjacency.get(hoverId) ?? NO_IDS) : NO_IDS
  const lit = (id: string) => hoverId === null || id === hoverId || neighbors.has(id)

  const pointInView = (event: { clientX: number; clientY: number }) => {
    const rect = wrapRef.current?.getBoundingClientRect()
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) }
  }

  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    autoFit.current = false
    setTransform((t) => zoomAround(t, pointInView(event), Math.exp(-event.deltaY * 0.0015), { min: MIN_ZOOM, max: MAX_ZOOM }))
  }

  const onBackgroundDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    autoFit.current = false
    ctx.hover(null)
    gesture.current = { kind: 'pan', id: '', sx: event.clientX, sy: event.clientY, tx: transform.x, ty: transform.y, moved: false }
    ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
  }
  const onBackgroundMove = (event: PointerEvent) => {
    const g = gesture.current
    if (!g || g.kind !== 'pan') return
    setTransform((t) => ({ ...t, x: g.tx + event.clientX - g.sx, y: g.ty + event.clientY - g.sy }))
  }
  const endGesture = (event: PointerEvent) => {
    const g = gesture.current
    gesture.current = null
    const el = event.currentTarget as Element
    if (el.hasPointerCapture?.(event.pointerId)) el.releasePointerCapture(event.pointerId)
    if (g?.kind === 'node') {
      const node = posRef.current.get(g.id)
      if (node) {
        node.fx = null
        node.fy = null
      }
      simRef.current?.alphaTarget(0)
      if (g.moved) suppressClick.current = true
    }
  }

  const activate = (node: GraphNode) => {
    if (node.kind === 'agent' && node.key) ctx.open(node.key)
    else if (node.kind === 'ref' && node.url) openExternal(node.url)
  }

  const nodeHandlers = (node: GraphNode) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (gesture.current) return
      setHoverId(node.id)
      if (node.kind === 'agent' && node.key) ctx.hover(node.key, event.currentTarget as HTMLElement)
    },
    onPointerLeave: () => {
      if (gesture.current) return
      setHoverId(null)
      ctx.hover(null)
    },
    onFocus: (event: FocusEvent) => {
      // Only keyboard focus: a press also focuses the node and must not pop a tooltip.
      if (!(event.currentTarget as Element).matches(':focus-visible')) return
      setHoverId(node.id)
      if (node.kind === 'agent' && node.key) ctx.hover(node.key, event.currentTarget as HTMLElement)
    },
    onBlur: () => {
      setHoverId(null)
      ctx.hover(null)
    },
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return
      event.stopPropagation()
      if (!posRef.current.has(node.id)) return
      ctx.hover(null)
      suppressClick.current = false
      gesture.current = { kind: 'node', id: node.id, sx: event.clientX, sy: event.clientY, tx: 0, ty: 0, moved: false }
      ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: PointerEvent) => {
      const g = gesture.current
      const sim = posRef.current.get(node.id)
      if (!g || g.kind !== 'node' || g.id !== node.id || !sim) return
      if (!g.moved) {
        if (Math.hypot(event.clientX - g.sx, event.clientY - g.sy) < DRAG_SLOP) return
        g.moved = true
        autoFit.current = false
        simRef.current?.alphaTarget(0.3).restart()
      }
      const world = toWorld(transform, pointInView(event))
      sim.fx = world.x
      sim.fy = world.y
    },
    onPointerUp: endGesture,
    onPointerCancel: endGesture,
    onClick: (event: MouseEvent) => {
      event.stopPropagation()
      if (suppressClick.current) {
        suppressClick.current = false
        return
      }
      activate(node)
    },
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (node.kind === 'agent' && node.key) ctx.menu(node.key, { x: event.clientX, y: event.clientY })
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        activate(node)
      } else if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && node.kind === 'agent' && node.key) {
        event.preventDefault()
        const rect = (event.currentTarget as Element).getBoundingClientRect()
        ctx.menu(node.key, { x: rect.left + rect.width / 2, y: rect.bottom })
      }
    }
  })

  const labelOf = (node: GraphNode) => ellipsize(node.label, node.kind === 'project' ? 32 : LABEL_CHARS)
  const stateOf = (node: GraphNode) => node.kind === 'agent' && node.column
    ? agentStateLabel(node.column, node.key ? outcomes.get(node.key) ?? null : null)
    : null
  const ariaOf = (node: GraphNode) => {
    if (node.kind === 'agent') return t('{label}, {agent}, {state}. Press Enter to open', { label: node.label, agent: agentLabel(node.agentKind ?? null), state: stateOf(node) ?? '' })
    if (node.kind === 'ref') return t('Linked item {label}. Press Enter to open in the browser', { label: `${node.label}${node.title ? `: ${node.title}` : ''}` })
    return node.kind === 'project' ? t('Project {name}', { name: node.label }) : t('Worktree {name}', { name: node.label })
  }

  const empty = visibleGraph.nodes.length === 0
  return html`<div class="graph-wrap" ref=${wrapRef}>
    <style>${GRAPH_LOCAL_STYLE}</style>
    ${graph.nodes.some((node) => node.kind === 'project') ? html`<div class="graph-controls">
      <label class="muted" for="graph-project-focus">${t('Project')}</label>
      <select id="graph-project-focus" class="graph-focus" aria-label=${t('Focus graph on project')} value=${activeProject ?? ''} onChange=${(event: Event) => setFocusedProject((event.currentTarget as HTMLSelectElement).value || null)}>
        ${projects.map((project) => html`<option key=${project.id ?? 'all'} value=${project.id ?? ''}>${project.label}</option>`)}
      </select>
      <div class="graph-legend" role="note" aria-label=${t('Graph legend')}>
        <span><i aria-hidden="true"></i>${t('Hierarchy')}</span>
        <span><i class="relation-key" aria-hidden="true"></i>${t('Communication')}</span>
      </div>
      <span class="graph-focus-status" role="status">${activeProject ? t('Showing {name}', { name: projects.find((project) => project.id === activeProject)?.label ?? t('selected project') }) : t('Showing all projects')}</span>
    </div>` : null}
    ${empty
      ? html`<div class="empty">
          <strong>${t('No agents running')}</strong>
          <span class="muted">${t('Agents you start in any project appear here.')}</span>
        </div>`
      : null}
    <svg
      class="graph"
      hidden=${empty}
      role="group"
      aria-label=${t('Graph of projects, worktrees, agents and linked items')}
      onWheel=${onWheel}
      onPointerDown=${onBackgroundDown}
      onPointerMove=${onBackgroundMove}
      onPointerUp=${endGesture}
      onPointerCancel=${endGesture}
      onKeyDown=${(event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        setHoverId(null)
        ctx.hover(null)
      }}
    >
      <g transform=${`translate(${transform.x} ${transform.y}) scale(${transform.k})`}>
        <g class="g-edges">
          ${visibleGraph.edges.map((edge) => {
            const a = posRef.current.get(edge.source)
            const b = posRef.current.get(edge.target)
            if (!a || !b || a.x === undefined || b.x === undefined || a.y === undefined || b.y === undefined) return null
            const touches = hoverId !== null && (edge.source === hoverId || edge.target === hoverId)
            return html`<line
              key=${edge.id}
              class=${`g-edge${edge.kind === 'relation' ? ' relation' : ''}${touches ? ' hot' : hoverId !== null ? ' dim' : ''}`}
              x1=${a.x}
              y1=${a.y}
              x2=${b.x}
              y2=${b.y}
            />`
          })}
        </g>
        <g class="g-nodes">
          ${visibleGraph.nodes.map((node) => {
            const p = posRef.current.get(node.id)
            if (!p || p.x === undefined || p.y === undefined) return null
            const dim = !lit(node.id)
            const r = radiusOf(node)
            return html`<g
              key=${node.id}
              class=${`gn ${node.kind}${node.column ? ` ${node.column}` : ''}${node.id === hoverId ? ' hover' : ''}${dim ? ' dim' : ''}`}
              transform=${`translate(${p.x} ${p.y})`}
              tabindex="0"
              role=${node.kind === 'agent' || node.kind === 'ref' ? 'button' : 'group'}
              aria-label=${ariaOf(node)}
              aria-describedby=${node.key && ctx.tipKey === node.key ? TIP_ID : undefined}
              data-card-key=${node.kind === 'agent' ? node.key : undefined}
              ...${nodeHandlers(node)}
            >
              <${Shape} node=${node} />
              ${node.kind === 'agent' ? html`<${Glyph} agent=${node.agentKind} scheme=${ctx.scheme} />` : null}
              ${node.kind === 'ref'
                ? html`<text class="g-ref" text-anchor="middle" dy="0.35em">${node.label}</text><title>${node.title ?? node.label}</title>`
                : html`<text class="g-label" text-anchor="middle" y=${r + 12}>${labelOf(node)}</text>${stateOf(node) ? html`<text class="g-state" text-anchor="middle" y=${r + 24}>${stateOf(node)}</text>` : null}`}
            </g>`
          })}
        </g>
      </g>
    </svg>
    ${empty
      ? null
      : html`<button
          type="button"
          class="btn graph-fit"
          title=${t('Zoom to show every node')}
          onClick=${() => {
            autoFit.current = false
            fit()
          }}
        >
          ${t('Fit')}
        </button>`}
  </div>`
}
