/**
 * The DSA syllabus drawn as a prerequisite dependency graph.
 * Focus or hover a node to trace its prerequisites toward the placement test.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { BUILDS_ON, SYLLABUS_ORDER } from '@/data/syllabus';
import { getDSATopics } from '@/services/TopicService';

const SHORT_LABELS: Record<string, string> = {
  'searching-algorithms': 'Searching',
  'sorting-algorithms': 'Sorting',
  'hash-tables': 'Hashing',
  'stack-queue': 'Stacks & Queues',
  'binary-trees': 'Trees',
  'graph-algorithms': 'Graphs',
  'greedy-algorithms': 'Greedy',
  'dynamic-programming': 'Dynamic Prog.',
};
const topics = new Map(getDSATopics().map(topic => [topic.slug, topic.title]));
const IDS = [...SYLLABUS_ORDER, 'test'];
const NODES = Object.fromEntries([
  ...SYLLABUS_ORDER.map(slug => [
    slug,
    { label: SHORT_LABELS[slug] ?? topics.get(slug) ?? slug, to: `/topics/${slug}` },
  ] as const),
  ['test', { label: 'Placement test', to: '/assessment' }] as const,
]);

// Connect the topics with no dependants to the placement test.
const prerequisites = new Set(Object.values(BUILDS_ON).flat());
const parents: Record<string, string[]> = { ...BUILDS_ON, test: SYLLABUS_ORDER.filter(slug => !prerequisites.has(slug)) };
const EDGES = IDS.flatMap(to => (parents[to] ?? []).map(from => [from, to] as const));

const NODE_H = 54;
const width = (id: string) => Math.round(NODES[id].label.length * 7.4 + 28);

function nodePalette(id: string) {
  if (id === 'complexity-analysis' || id === 'linked-lists') {
    return { fill: '#D1FAE5', stroke: '#10B981', text: '#064E3B', edge: '#059669' };
  }
  if (id === 'stack-queue' || id === 'binary-trees') {
    return { fill: '#E0F2FE', stroke: '#0284C7', text: '#0C4A6E', edge: '#0284C7' };
  }
  if (id === 'graph-algorithms') {
    return { fill: '#E0E7FF', stroke: '#4F46E5', text: '#312E81', edge: '#4F46E5' };
  }
  if (id === 'greedy-algorithms' || id === 'dynamic-programming') {
    return { fill: '#FEF3C7', stroke: '#D97706', text: '#78350F', edge: '#D97706' };
  }
  if (id === 'test') {
    return { fill: '#1D4ED8', stroke: '#1E3A8A', text: '#FFFFFF', edge: '#1D4ED8' };
  }
  return { fill: '#DBEAFE', stroke: '#2563EB', text: '#1E3A8A', edge: '#2563EB' };
}

function depth(id: string): number {
  return Math.max(0, ...(parents[id] ?? []).map(parent => depth(parent) + 1));
}

const layers = Array.from({ length: depth('test') + 1 }, (_, index) => IDS.filter(id => depth(id) === index));
const longEdges = EDGES.filter(([from, to]) => depth(to) - depth(from) > 1);

function createLayout(flow: 'x' | 'y') {
  const wide = flow === 'x';
  const gap = wide ? 44 : 16;
  const across = (id: string) => wide ? NODE_H : width(id);
  const span = (layer: string[]) => layer.reduce((sum, id) => sum + across(id), 0) + gap * (layer.length - 1);
  const crossSize = Math.max(wide ? 360 : 380, ...layers.map(layer => span(layer) + 28));
  const at: Record<string, { x: number; y: number }> = {};
  const layerBounds: Record<string, { start: number; end: number }> = {};
  let along = 14;

  for (const layer of layers) {
    const layerSize = wide ? Math.max(...layer.map(width)) : NODE_H;
    let cross = (crossSize - span(layer)) / 2;
    for (const id of layer) {
      const a = along + layerSize / 2;
      const c = cross + across(id) / 2;
      at[id] = wide ? { x: a, y: c } : { x: c, y: a };
      layerBounds[id] = { start: along, end: along + layerSize };
      cross += across(id) + gap;
    }
    along += layerSize + (wide ? 54 : 50);
  }
  const mainSize = along - (wide ? 54 : 50) + 14;
  const bottomLanes = wide ? Math.max(1, longEdges.length - 1) : longEdges.length;
  const totalCrossSize = crossSize + bottomLanes * 26 + 14;
  return {
    at, flow, layerBounds, edgeLane: crossSize + 14,
    viewBox: wide ? `0 0 ${mainSize} ${totalCrossSize}` : `0 0 ${totalCrossSize} ${mainSize}`,
  };
}

const LAYOUTS = { wide: createLayout('x'), narrow: createLayout('y') };

function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatch(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return Boolean(match);
}

function ancestors(id: string) {
  const found = new Set<string>();
  const walk = (n: string) => EDGES.forEach(([from, to]) => { if (to === n && !found.has(from)) { found.add(from); walk(from); } });
  walk(id);
  return found;
}

export function SyllabusGraph() {
  const navigate = useNavigate();
  const narrow = useMedia('(max-width: 639px)');
  const canHover = useMedia('(hover: hover) and (pointer: fine)');
  const layout = narrow ? LAYOUTS.narrow : LAYOUTS.wide;
  const [active, setActive] = useState<string | null>(null);

  const lit = useMemo(() => (active ? ancestors(active) : new Set<string>()), [active]);

  // Distribute outgoing and incoming attachment points per node so edges never overlap at box borders.
  const portOffsets = useMemo(() => {
    const wide = layout.flow === 'x';
    const crossCoord = (id: string) => wide ? layout.at[id].y : layout.at[id].x;
    const outMap = new Map<string, number>();
    const inMap = new Map<string, number>();

    for (const id of IDS) {
      const outs = EDGES.filter(([f]) => f === id).sort((a, b) => crossCoord(a[1]) - crossCoord(b[1]));
      outs.forEach(([f, t], idx) => {
        const span = outs.length > 1 ? Math.min(26, (outs.length - 1) * 14) : 0;
        const offset = outs.length > 1 ? -span / 2 + (idx * span) / (outs.length - 1) : 0;
        outMap.set(`${f}->${t}`, offset);
      });

      const ins = EDGES.filter(([, t]) => t === id).sort((a, b) => crossCoord(a[0]) - crossCoord(b[0]));
      ins.forEach(([f, t], idx) => {
        const span = ins.length > 1 ? Math.min(28, (ins.length - 1) * 13) : 0;
        const offset = ins.length > 1 ? -span / 2 + (idx * span) / (ins.length - 1) : 0;
        inMap.set(`${f}->${t}`, offset);
      });
    }
    return { outMap, inMap };
  }, [layout]);

  const edgePath = (from: string, to: string) => {
    const a = layout.at[from], b = layout.at[to];
    const wide = layout.flow === 'x';
    const outOffset = portOffsets.outMap.get(`${from}->${to}`) ?? 0;
    const inOffset = portOffsets.inMap.get(`${from}->${to}`) ?? 0;
    const laneIndex = longEdges.findIndex(([start, end]) => start === from && end === to);

    if (wide && from === 'graph-algorithms' && to === 'test') {
      // Graphs sits below Dynamic Programming; glide cleanly past it into Placement test's bottom port.
      const x1 = a.x + width(from) / 2;
      const y1 = a.y + outOffset;
      const x2 = b.x - width(to) / 2;
      const y2 = b.y + inOffset;
      const clearY = Math.max(y1, (layout.at['dynamic-programming']?.y ?? y1) + NODE_H / 2 + 24);
      const midX = (layout.layerBounds['dynamic-programming']?.end ?? (x1 + x2) / 2) + 22;
      return `M${x1} ${y1} C${x1 + 48} ${y1}, ${midX - 55} ${clearY}, ${midX} ${clearY} S${x2 - 42} ${y2}, ${x2} ${y2}`;
    }

    if (laneIndex >= 0) {
      // Route remaining skip-layer edges cleanly below intermediate nodes using smooth rounded bends.
      const bottomIdx = wide ? 0 : laneIndex;
      const lane = layout.edgeLane + bottomIdx * 16;
      const start = wide ? a.x + width(from) / 2 : a.y + NODE_H / 2;
      const end = wide ? b.x - width(to) / 2 : b.y - NODE_H / 2;
      const out = layout.layerBounds[from].end + 20;
      const into = layout.layerBounds[to].start - 20;
      const origin = (wide ? a.y : a.x) + outOffset;
      const target = (wide ? b.y : b.x) + inOffset;
      const point = (along: number, cross: number) => wide ? `${along} ${cross}` : `${cross} ${along}`;
      return `M${point(start, origin)} L${point(out - 8, origin)} Q${point(out, origin)} ${point(out, origin + 8)}
              L${point(out, lane - 8)} Q${point(out, lane)} ${point(out + 8, lane)}
              L${point(into - 8, lane)} Q${point(into, lane)} ${point(into, lane - 8)}
              L${point(into, target + 8)} Q${point(into, target)} ${point(into + 8, target)} L${point(end, target)}`;
    }
    if (wide) {
      const x1 = a.x + width(from) / 2, x2 = b.x - width(to) / 2, dx = (x2 - x1) * 0.5;
      const y1 = a.y + outOffset, y2 = b.y + inOffset;
      return `M${x1} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    }
    const y1 = a.y + NODE_H / 2, y2 = b.y - NODE_H / 2, dy = (y2 - y1) * 0.5;
    const x1 = a.x + outOffset, x2 = b.x + inOffset;
    return `M${x1} ${y1} C${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
  };

  const open = (id: string) => {
    if (canHover || active === id) navigate(NODES[id].to);
    else setActive(id);
  };

  const prerequisites = active ? EDGES.filter(([, to]) => to === active).map(([from]) => NODES[from].label) : [];

  return (
    <figure className="relative">
      <div className="paper-grid rounded-xl border border-blue-200 p-4 sm:p-6 relative overflow-hidden shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-white/95 border border-blue-200/80 mb-3">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-700" aria-hidden="true" />
            <span className="font-heading text-sm font-semibold text-ink-950">Syllabus progression</span>
          </div>
          <div className="hidden sm:flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-tick-800 bg-tick-50 border border-tick-200 px-2 py-0.5 rounded">Start</span>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">Core</span>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-mark-800 bg-mark-50 border border-mark-200 px-2 py-0.5 rounded">Advanced</span>
            <span className="font-mono text-xs font-semibold text-white bg-blue-700 px-2.5 py-0.5 rounded tabular">{SYLLABUS_ORDER.length} topics -&gt; 1 test</span>
          </div>
        </div>
        <svg
          viewBox={layout.viewBox}
          className="w-full h-auto select-none"
          role="group"
          aria-label="Topic map. Each topic links to its lesson; the placement test is at the end."
          onMouseLeave={() => canHover && setActive(null)}
        >
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
            </marker>
          </defs>

          {EDGES.map(([from, to], i) => {
            const on = active && (to === active || lit.has(to)) && lit.has(from);
            const dim = active && !on;
            const palette = nodePalette(from);
            return (
              <g
                key={`${from}-${to}`}
                style={{
                  color: on ? '#1D4ED8' : palette.edge,
                  opacity: dim ? 0.2 : on ? 1 : 0.72,
                  transition: 'opacity 180ms ease, color 180ms ease',
                }}
              >
                <path
                  d={edgePath(from, to)}
                  pathLength={1}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={on ? 2.5 : 1.7}
                  markerEnd="url(#arrow)"
                  className="syllabus-edge"
                  style={{ animationDelay: `${120 + (layout.flow === 'x' ? layout.at[from].x : layout.at[from].y) * 1.3 + i * 10}ms` }}
                />
                {on && (
                  <path d={edgePath(from, to)} fill="none" stroke="#93C5FD" strokeWidth={2.5} strokeDasharray="3 10" className="syllabus-flow" />
                )}
              </g>
            );
          })}

          {IDS.map((id, i) => {
            const p = layout.at[id];
            const w = width(id);
            const isGoal = id === 'test';
            const isActive = active === id;
            const isLit = lit.has(id);
            const dim = active && !isActive && !isLit;
            const palette = nodePalette(id);
            const fill = isGoal ? '#1D4ED8' : isActive ? '#1D4ED8' : isLit ? '#DBEAFE' : palette.fill;
            const stroke = isGoal ? '#16387A' : isActive ? '#1D4ED8' : isLit ? '#2563EB' : palette.stroke;
            const textColor = isGoal || isActive ? '#FFFFFF' : isLit ? '#16387A' : palette.text;
            return (
              <g
                key={id}
                role="link"
                tabIndex={0}
                aria-label={`${NODES[id].label}${isGoal ? '' : ', open topic'}`}
                className="syllabus-node outline-none"
                style={{ animationDelay: `${50 + i * 45}ms` }}
                onMouseEnter={() => canHover && setActive(id)}
                onFocus={() => setActive(id)}
                onBlur={() => setActive(null)}
                onClick={() => open(id)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(NODES[id].to); } }}
              >
                <g transform={`translate(${p.x - w / 2} ${p.y - NODE_H / 2})`} style={{ opacity: dim ? 0.38 : 1, transition: 'opacity 180ms ease' }}>
                  <rect
                    width={w} height={NODE_H} rx={8} fill={fill} stroke={stroke} strokeWidth={1.6}
                    style={{ transition: 'fill 160ms ease, stroke 160ms ease' }}
                    className="syllabus-box"
                  />
                  <text
                    x={w / 2} y={NODE_H / 2 + 5} textAnchor="middle"
                    fontFamily="Figtree, system-ui, sans-serif" fontWeight={600} fontSize={14.5}
                    fill={textColor}
                  >
                    {NODES[id].label}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      <figcaption className="mt-3 min-h-[2.75rem] px-1 font-sans text-sm text-ink-600" aria-live="polite">
        {active === null && (canHover ? 'Point at a topic to see what it builds on. Click to open it.' : 'Tap a topic to see what it builds on.')}
        {active && active !== 'test' && (
          <span>
            <strong className="text-ink-950">{NODES[active].label}</strong>{' '}
            {prerequisites.length ? <>builds on {prerequisites.join(' and ')}.</> : <>is a good place to start.</>}{' '}
            {!canHover && <button type="button" className="ink-link font-semibold" onClick={() => navigate(NODES[active].to)}>Open topic</button>}
          </span>
        )}
        {active === 'test' && (
          <span>
            <strong className="text-ink-950">The placement test</strong> covers aptitude, CS fundamentals and coding.{' '}
            {!canHover && <button type="button" className="ink-link font-semibold" onClick={() => navigate('/assessment')}>Go to the test</button>}
          </span>
        )}
      </figcaption>

      <style>{`
        .syllabus-edge { stroke-dasharray: 1; stroke-dashoffset: 1; animation: syllabus-draw 550ms cubic-bezier(0.23,1,0.32,1) forwards; }
        .syllabus-node { opacity: 0; animation: syllabus-in 320ms cubic-bezier(0.23,1,0.32,1) forwards; cursor: pointer; }
        .syllabus-node:focus-visible .syllabus-box { stroke: #1D4ED8; stroke-width: 2.5; }
        .syllabus-flow { animation: syllabus-flow 900ms linear infinite; }
        @keyframes syllabus-draw { to { stroke-dashoffset: 0; } }
        @keyframes syllabus-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes syllabus-flow { to { stroke-dashoffset: -13; } }
        @media (prefers-reduced-motion: reduce) { .syllabus-flow { animation: none; } }
      `}</style>
    </figure>
  );
}
