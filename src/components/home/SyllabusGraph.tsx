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
    return { fill: '#ECFDF5', stroke: '#6EE7B7', text: '#065F46' };
  }
  if (id === 'greedy-algorithms' || id === 'dynamic-programming' || id === 'graph-algorithms') {
    return { fill: '#EEF2FF', stroke: '#A5B4FC', text: '#312E81' };
  }
  return { fill: '#EFF6FF', stroke: '#93C5FD', text: '#0A1628' };
}

function depth(id: string): number {
  return Math.max(0, ...(parents[id] ?? []).map(parent => depth(parent) + 1));
}

const layers = Array.from({ length: depth('test') + 1 }, (_, index) => IDS.filter(id => depth(id) === index));
const longEdges = EDGES.filter(([from, to]) => depth(to) - depth(from) > 1);

function createLayout(flow: 'x' | 'y') {
  const wide = flow === 'x';
  const gap = wide ? 38 : 14;
  const across = (id: string) => wide ? NODE_H : width(id);
  const span = (layer: string[]) => layer.reduce((sum, id) => sum + across(id), 0) + gap * (layer.length - 1);
  const crossSize = Math.max(wide ? 350 : 370, ...layers.map(layer => span(layer) + 24));
  const at: Record<string, { x: number; y: number }> = {};
  const layerBounds: Record<string, { start: number; end: number }> = {};
  let along = 12;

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
    along += layerSize + (wide ? 46 : 48);
  }
  const mainSize = along - (wide ? 46 : 48) + 12;
  const totalCrossSize = crossSize + longEdges.length * 16 + 14;
  return {
    at, flow, layerBounds, edgeLane: crossSize + 6,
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

  const edgePath = (from: string, to: string) => {
    const a = layout.at[from], b = layout.at[to];
    const wide = layout.flow === 'x';
    const laneIndex = longEdges.findIndex(([start, end]) => start === from && end === to);
    if (laneIndex >= 0) {
      // Route edges that skip a layer around its nodes, so they cannot look like prerequisites.
      const lane = layout.edgeLane + laneIndex * 16;
      const start = wide ? a.x + width(from) / 2 : a.y + NODE_H / 2;
      const end = wide ? b.x - width(to) / 2 : b.y - NODE_H / 2;
      const out = layout.layerBounds[from].end + 16;
      const into = layout.layerBounds[to].start - 16;
      const origin = wide ? a.y : a.x;
      const target = wide ? b.y : b.x;
      const point = (along: number, cross: number) => wide ? `${along} ${cross}` : `${cross} ${along}`;
      return `M${point(start, origin)} L${point(out - 5, origin)} Q${point(out, origin)} ${point(out, origin + 5)}
              L${point(out, lane - 5)} Q${point(out, lane)} ${point(out + 5, lane)}
              L${point(into - 5, lane)} Q${point(into, lane)} ${point(into, lane - 5)}
              L${point(into, target + 5)} Q${point(into, target)} ${point(into + 5, target)} L${point(end, target)}`;
    }
    if (wide) {
      const x1 = a.x + width(from) / 2, x2 = b.x - width(to) / 2, dx = (x2 - x1) * 0.5;
      return `M${x1} ${a.y} C${x1 + dx} ${a.y}, ${x2 - dx} ${b.y}, ${x2} ${b.y}`;
    }
    const y1 = a.y + NODE_H / 2, y2 = b.y - NODE_H / 2, dy = (y2 - y1) * 0.5;
    return `M${a.x} ${y1} C${a.x} ${y1 + dy}, ${b.x} ${y2 - dy}, ${b.x} ${y2}`;
  };

  const open = (id: string) => {
    if (canHover || active === id) navigate(NODES[id].to);
    else setActive(id);
  };

  const prerequisites = active ? EDGES.filter(([, to]) => to === active).map(([from]) => NODES[from].label) : [];

  return (
    <figure className="relative">
      <div className="paper-grid rounded-xl border border-blue-200 p-4 sm:p-6 relative overflow-hidden shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-2 py-2.5 rounded-lg bg-white/90 border border-blue-100 mb-3">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-700" aria-hidden="true" />
            <span className="font-heading text-sm font-semibold text-ink-950">Syllabus progression</span>
          </div>
          <span className="font-mono text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-md hidden sm:inline tabular">{SYLLABUS_ORDER.length} topics -&gt; 1 test</span>
        </div>
        <svg
          viewBox={layout.viewBox}
          className="w-full h-auto select-none"
          role="group"
          aria-label="Topic map. Each topic links to its lesson; the placement test is at the end."
          onMouseLeave={() => canHover && setActive(null)}
        >
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
            </marker>
          </defs>

          {EDGES.map(([from, to], i) => {
            const on = active && (to === active || lit.has(to)) && lit.has(from);
            const dim = active && !on;
            return (
              <g key={`${from}-${to}`} className={on ? 'text-blue-700' : 'text-slate-400'} style={{ opacity: dim ? 0.25 : 1, transition: 'opacity 180ms ease' }}>
                <path
                  d={edgePath(from, to)}
                  pathLength={1}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={on ? 2.4 : 1.5}
                  markerEnd="url(#arrow)"
                  className="syllabus-edge"
                  style={{ animationDelay: `${120 + (layout.flow === 'x' ? layout.at[from].x : layout.at[from].y) * 1.3 + i * 10}ms` }}
                />
                {on && (
                  <path d={edgePath(from, to)} fill="none" stroke="#93C5FD" strokeWidth={2.4} strokeDasharray="3 10" className="syllabus-flow" />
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
