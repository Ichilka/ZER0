import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Brain } from './api'

// Drawing space from the mockup. Everything is laid out in 1000 x 700 and scaled to fit.
const WIDE = { W: 1000, H: 700 }
const SIX = [[270, 240], [520, 170], [760, 260], [300, 480], [540, 450], [770, 490]]

type Dot = { i: number; x: number; y: number; r: number; g: number; hub: boolean; fx?: number; fy?: number }

function anchors(n: number): number[][] {
  if (n === 1) return [[500, 330]]
  if (n === 6) return SIX
  if (n <= 9) return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i / n) * 2 * Math.PI
    return [500 + Math.cos(a) * 290, 325 + Math.sin(a) * 180]
  })
  return Array.from({ length: n }, (_, i) => { // many groups: even spiral
    const a = i * 2.39996, d = Math.sqrt((i + 0.5) / n)
    return [500 + Math.cos(a) * d * 380, 325 + Math.sin(a) * d * 235]
  })
}

/** Upright screens: two or three columns, each second one a little lower. */
function upright(n: number) {
  const cols = n === 1 ? 1 : n > 10 ? 3 : 2, rows = Math.ceil(n / cols), w = 205, h = n > 10 ? 150 : 185
  const at = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols), last = row === rows - 1 ? n - row * cols : cols
    return [(cols - last) * w / 2 + (i % cols + 0.5) * w, (row + 0.5) * h + (last > 1 && i % 2 ? 22 : -8)]
  })
  return { at, W: Math.max(cols * w, 300), H: Math.max(rows * h + 30, 300) }
}

/** Same notes give the same picture; notes already placed stay near where they were. */
function place(brain: Brain, old: Map<string, [number, number]>, at: number[][], tall: boolean): Dot[] {
  const gi = new Map(brain.groups.map((g, i) => [g.id, i]))
  const hubs = brain.groups.map(g => {
    let best = -1
    brain.notes.forEach((n, i) => {
      if (n.group !== g.id) return
      const score = (k: number) => brain.notes[k].links + (brain.notes[k].title.toLowerCase() === g.name.toLowerCase() ? 1e6 : 0)
      if (best < 0 || score(i) > score(best)) best = i
    })
    return best
  })
  const dots: Dot[] = brain.notes.map((n, i) => {
    const g = gi.get(n.group)!, hub = hubs[g] === i, seen = old.get(n.path), a = i * 2.39996, d = 20 + (i % 17) * 5
    return {
      i, g, hub, r: hub ? 9 : Math.min(6, 2.4 + Math.sqrt(n.links) * 1.1 + (i % 5) * 0.3),
      x: seen?.[0] ?? at[g][0] + Math.cos(a) * d, y: seen?.[1] ?? at[g][1] + Math.sin(a) * d,
      ...(hub ? { fx: at[g][0], fy: at[g][1] } : {}),
    }
  })
  const links = brain.links.map(([source, target]) => ({ source, target }))
  const same = (l: { source: unknown; target: unknown }) => (l.source as Dot).g === (l.target as Dot).g
  const big = dots.length > 1500
  forceSimulation(dots)
    .force('link', forceLink<Dot, { source: number | Dot; target: number | Dot }>(links).distance(l => (tall ? 0.8 : 1) * (34 + ((l.source as Dot).i * 37 + (l.target as Dot).i * 11) % 62)).strength(l => same(l) ? 0.35 : 0.004))
    .force('push', forceManyBody().strength(big ? -6 : -16).distanceMax(110))
    .force('x', forceX<Dot>(d => at[d.g][0]).strength(0.05))
    .force('y', forceY<Dot>(d => at[d.g][1]).strength(0.1))
    .force('gap', forceCollide<Dot>(d => d.r + 1.5))
    .stop().tick(big ? 60 : 220)
  return dots
}

type Props = { brain: Brain; hidden: Set<string>; matches: Set<string> | null; selected: string | null; open: (path: string) => void; look?: { size: number; line: number; names: boolean }; still?: boolean; tall?: boolean }

export default function Graph({ brain, hidden, matches, selected, open, look = { size: 100, line: 22, names: true }, still = false, tall = false }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const placed = useRef(new Map<string, [number, number]>())
  const view = useRef({ k: 1, x: 0, y: 0 })
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<number | null>(null)
  const [, redraw] = useState(0)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const fingers = useRef(new Map<number, [number, number]>())

  const { at, W, H } = useMemo(() => tall ? upright(brain.groups.length) : { at: anchors(brain.groups.length), ...WIDE }, [brain, tall])
  const dots = useMemo(() => {
    const d = place(brain, placed.current, at, tall)
    placed.current = new Map(d.map(p => [brain.notes[p.i].path, [p.x, p.y]]))
    return d
  }, [brain, at, tall])

  useEffect(() => {
    const el = canvas.current!
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    if (still) return () => watch.disconnect() // a preview must not catch the page's scrolling
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoom.current(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => { watch.disconnect(); el.removeEventListener('wheel', wheel) }
  }, [still])

  // Pointer positions are in screen pixels; the drawing is in the page's own, which differ when the interface is resized.
  const unit = () => { const c = canvas.current!; return c.clientWidth / c.getBoundingClientRect().width || 1 }

  const zoom = useRef((by: number, x: number, y: number) => {
    const v = view.current, k = Math.min(8, Math.max(0.5, v.k * by)), b = canvas.current!.getBoundingClientRect(), u = unit()
    const px = (x - b.left - b.width / 2) * u, py = (y - b.top - b.height / 2) * u
    v.x = px - (px - v.x) * (k / v.k); v.y = py - (py - v.y) * (k / v.k); v.k = k
    redraw(n => n + 1)
  })

  const base = Math.min(size.w / W, size.h / H) || 1
  const toScreen = (x: number, y: number) => {
    const v = view.current
    return [size.w / 2 + v.x + (x - W / 2) * base * v.k, size.h / 2 + v.y + (y - H / 2) * base * v.k]
  }
  const big = look.size / 100
  const shown = (d: Dot) => !hidden.has(brain.notes[d.i].group)

  useEffect(() => {
    const el = canvas.current!, c = el.getContext('2d')!, dpr = window.devicePixelRatio || 1
    el.width = size.w * dpr; el.height = size.h * dpr
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, size.w, size.h)
    const s = base * Math.sqrt(view.current.k), sel = selected ? brain.notes.findIndex(n => n.path === selected) : -1
    const near = new Set<number>([sel])
    if (sel >= 0) for (const [a, b] of brain.links) { if (a === sel) near.add(b); if (b === sel) near.add(a) }
    const colour = (d: Dot) => brain.groups[d.g].color
    const hit = (d: Dot) => !matches || matches.has(brain.notes[d.i].path)

    c.lineWidth = 0.8 * s
    for (const [a, b] of brain.links) {
      const p = dots[a], q = dots[b]
      if (!p || !q || !shown(p) || !shown(q)) continue
      const hot = sel >= 0 && (a === sel || b === sel), [x1, y1] = toScreen(p.x, p.y), [x2, y2] = toScreen(q.x, q.y)
      c.globalAlpha = sel >= 0 ? (hot ? 0.8 : 0.04) : matches ? (hit(p) && hit(q) ? 0.3 : 0.05) : 0.18 * look.line / 22
      c.strokeStyle = hot ? colour(p) : '#8fa0c4'
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke()
    }
    for (const d of dots) {
      if (!shown(d)) continue
      const [x, y] = toScreen(d.x, d.y)
      c.globalAlpha = matches ? (hit(d) ? 1 : 0.1) : sel >= 0 && !near.has(d.i) ? 0.15 : 0.92
      c.fillStyle = colour(d)
      c.beginPath(); c.arc(x, y, d.r * big * s, 0, 7); c.fill()
      if (brain.notes[d.i].local) {
        c.strokeStyle = '#c9cfdc'; c.lineWidth = 1; c.setLineDash([2, 2])
        c.beginPath(); c.arc(x, y, (d.r * big + 3.5) * s, 0, 7); c.stroke(); c.setLineDash([])
      }
      if (d.i === sel || d.i === hover) {
        c.globalAlpha = 1; c.strokeStyle = '#ffffff'; c.lineWidth = 1.5
        c.beginPath(); c.arc(x, y, (d.r * big + 4) * s, 0, 7); c.stroke()
      }
    }
    const zoomed = view.current.k > 2.4
    const labels = dots.filter(d => shown(d) && (d.i === hover || d.i === sel || (matches && !still ? hit(d) : (d.hub && look.names) || zoomed)))
    labels.sort((a, b) => Number(b.hub) - Number(a.hub))
    c.globalAlpha = 1; c.font = `${Math.max(11, 11 * base)}px "Inter Variable", sans-serif`; c.textAlign = 'center'
    c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = '#0b0d12'; c.fillStyle = '#dfe3ec'
    const draw = (d: Dot) => {
      const [x, y] = toScreen(d.x, d.y), t = brain.notes[d.i].title, ty = y + d.r * big * s + 14 * Math.max(1, base)
      c.strokeText(t, x, ty); c.fillText(t, x, ty)
    }
    labels.slice(0, zoomed ? 300 : 24).forEach(draw)
    if (hover !== null && dots[hover] && shown(dots[hover])) draw(dots[hover])
  })

  const find = (e: React.PointerEvent) => {
    const b = canvas.current!.getBoundingClientRect(), mx = (e.clientX - b.left) * unit(), my = (e.clientY - b.top) * unit(), s = base * Math.sqrt(view.current.k)
    let best: number | null = null, near = Infinity
    for (const d of dots) {
      if (!shown(d)) continue
      const [x, y] = toScreen(d.x, d.y), far = Math.hypot(x - mx, y - my) - d.r * big * s
      if (far < (e.pointerType === 'touch' ? 14 : 6) && far < near) { near = far; best = d.i }
    }
    return best
  }

  return (
    <canvas ref={canvas} className="graph" role="img" aria-label={`Graph of ${brain.notes.length} notes. Use the List view to browse them by keyboard.`}
      tabIndex={-1} style={still ? { pointerEvents: 'none' } : { cursor: hover !== null ? 'pointer' : 'grab' }}
      onPointerDown={e => { fingers.current.set(e.pointerId, [e.clientX, e.clientY]); drag.current = { x: e.clientX, y: e.clientY, moved: fingers.current.size > 1 }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => {
        const f = fingers.current, was = f.get(e.pointerId), other = [...f].find(([id]) => id !== e.pointerId)?.[1]
        if (was && other) { // two fingers: zoom around the middle, and move with it
          const now: [number, number] = [e.clientX, e.clientY], far = (p: number[]) => Math.max(20, Math.hypot(p[0] - other[0], p[1] - other[1]))
          f.set(e.pointerId, now)
          view.current.x += (now[0] - was[0]) / 2 * unit(); view.current.y += (now[1] - was[1]) / 2 * unit()
          return zoom.current(far(now) / far(was), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2)
        }
        if (was) f.set(e.pointerId, [e.clientX, e.clientY])
        const d = drag.current
        if (!d) return setHover(find(e))
        const dx = e.clientX - d.x, dy = e.clientY - d.y
        if (!d.moved && Math.hypot(dx, dy) < 4) return
        view.current.x += dx * unit(); view.current.y += dy * unit()
        drag.current = { x: e.clientX, y: e.clientY, moved: true }
        redraw(n => n + 1)
      }}
      onPointerUp={e => { const click = drag.current && !drag.current.moved; fingers.current.delete(e.pointerId); const rest = [...fingers.current.values()][0]; drag.current = rest ? { x: rest[0], y: rest[1], moved: true } : null; const i = click ? find(e) : null; if (i !== null) open(brain.notes[i].path) }}
      onPointerCancel={e => { fingers.current.delete(e.pointerId); drag.current = null }}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={() => { view.current = { k: 1, x: 0, y: 0 }; redraw(n => n + 1) }} />
  )
}
