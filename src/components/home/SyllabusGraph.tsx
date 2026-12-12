/**
 * Fig. 01 on the home page: the DSA syllabus drawn as a dependency graph.
 * Point at (or tab to) a topic and the topics it builds on light up, with the
 * edges flowing toward it. Every path ends at the placement test.
 * Desktop lays out left to right; phones get a top-to-bottom layout, where the
 * first tap selects a topic and the second opens it.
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

const NODE_H = 46;
const width = (id: string) => Math.round(NODES[id].label.length * 6.5 + 20);

function depth(id: string): number {
  return Math.max(0, ...(parents[id] ?? []).map(parent => depth(parent) + 1));
}

const layers = Array.from({ length: depth('test') + 1 }, (_, index) => IDS.filter(id => depth(id) === index));
const longEdges = EDGES.filter(([from, to]) => depth(to) - depth(from) > 1);

function createLayout(flow: 'x' | 'y') {
  const wide = flow === 'x';
  const gap = wide ? 30 : 10;
  const across = (id: string) => wide ? NODE_H : width(id);
  const span = (layer: string[]) => layer.reduce((sum, id) => sum + across(id), 0) + gap * (layer.length - 1);
  const crossSize = Math.max(wide ? 310 : 350, ...layers.map(layer => span(layer) + 16));
  const at: Record<string, { x: number; y: number }> = {};
  const layerBounds: Record<string, { start: number; end: number }> = {};
  let along = 8;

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
    along += layerSize + (wide ? 30 : 42);
  }
  const mainSize = along - (wide ? 30 : 42) + 8;
  const totalCrossSize = crossSize + longEdges.length * 8 + 8;
  return {
    at, flow, layerBounds, edgeLane: crossSize,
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
      const lane = layout.edgeLane + laneIndex * 8;
      const start = wide ? a.x + width(from) / 2 : a.y + NODE_H / 2;
      const end = wide ? b.x - width(to) / 2 : b.y - NODE_H / 2;
      const out = layout.layerBounds[from].end + 12;
      const into = layout.layerBounds[to].start - 12;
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
      <div className="paper-grid rounded-xl border border-ink-300 p-3 sm:p-5 relative overflow-hidden">
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2">
          <span className="label-mono">Fig. 01: the syllabus</span>
          <span className="label-mono text-ink-500 hidden sm:inline">{SYLLABUS_ORDER.length} topics → 1 test</span>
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
              <g key={`${from}-${to}`} className={on ? 'text-pen-600' : 'text-ink-500'} style={{ opacity: dim ? 0.25 : 1, transition: 'opacity 200ms ease' }}>
                <path
                  d={edgePath(from, to)}
                  pathLength={1}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={on ? 2.25 : 1.25}
                  markerEnd="url(#arrow)"
                  className="syllabus-edge"
                  style={{ animationDelay: `${150 + (layout.flow === 'x' ? layout.at[from].x : layout.at[from].y) * 1.6 + i * 12}ms` }}
                />
                {on && (
                  <path d={edgePath(from, to)} fill="none" stroke="#FCE57A" strokeWidth={2.25} strokeDasharray="3 10" className="syllabus-flow" />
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
            const fill = isGoal ? '#1B1A17' : isActive ? '#F6D447' : isLit ? '#FFF2B3' : '#FFFDF8';
            return (
              <g
                key={id}
                role="link"
                tabIndex={0}
                aria-label={`${NODES[id].label}${isGoal ? '' : ', open topic'}`}
                className="syllabus-node outline-none"
                style={{ animationDelay: `${60 + i * 55}ms` }}
                onMouseEnter={() => canHover && setActive(id)}
                onFocus={() => setActive(id)}
                onBlur={() => setActive(null)}
                onClick={() => open(id)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(NODES[id].to); } }}
              >
                <g transform={`translate(${p.x - w / 2} ${p.y - NODE_H / 2})`} style={{ opacity: dim ? 0.4 : 1, transition: 'opacity 200ms ease' }}>
                  <rect x={3} y={3} width={w} height={NODE_H} rx={5} fill={isGoal ? '#2F3CB4' : '#1B1A17'} opacity={isGoal || isActive ? 1 : 0} style={{ transition: 'opacity 160ms ease' }} />
                  <rect
                    width={w} height={NODE_H} rx={5} fill={fill} stroke="#1B1A17" strokeWidth={1.5}
                    style={{ transition: 'fill 180ms ease' }}
                    className="syllabus-box"
                  />
                  <text
                    x={w / 2} y={NODE_H / 2 + 5} textAnchor="middle"
                    fontFamily='"IBM Plex Sans Condensed", sans-serif' fontWeight={600} fontSize={14.5}
                    fill={isGoal ? '#FFFDF8' : '#1B1A17'}
                  >
                    {NODES[id].label}
                  </text>
                </g>
              </g>
            );
          })}

        </svg>
      </div>

      <figcaption className="mt-3 min-h-[3rem] px-1 text-sm text-ink-600" aria-live="polite">
        {active === null && (canHover ? 'Point at a topic to see what it builds on. Click to open it.' : 'Tap a topic to see what it builds on.')}
        {active && active !== 'test' && (
          <span>
            <strong className="text-ink-900">{NODES[active].label}</strong>{' '}
            {prerequisites.length ? <>builds on {prerequisites.join(' and ')}.</> : <>is a good place to start.</>}{' '}
            {!canHover && <button type="button" className="ink-link font-semibold" onClick={() => navigate(NODES[active].to)}>Open topic</button>}
          </span>
        )}
        {active === 'test' && (
          <span>
            <strong className="text-ink-900">The placement test</strong> covers aptitude, CS fundamentals and coding.{' '}
            {!canHover && <button type="button" className="ink-link font-semibold" onClick={() => navigate('/assessment')}>Go to the test</button>}
          </span>
        )}
      </figcaption>

      <style>{`
        .syllabus-edge { stroke-dasharray: 1; stroke-dashoffset: 1; animation: syllabus-draw 650ms cubic-bezier(0.23,1,0.32,1) forwards; }
        .syllabus-node { opacity: 0; animation: syllabus-in 380ms cubic-bezier(0.23,1,0.32,1) forwards; cursor: pointer; }
        .syllabus-node:focus-visible .syllabus-box { stroke: #2F3CB4; stroke-width: 3; }
        .syllabus-flow { animation: syllabus-flow 900ms linear infinite; }
        @keyframes syllabus-draw { to { stroke-dashoffset: 0; } }
        @keyframes syllabus-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes syllabus-flow { to { stroke-dashoffset: -13; } }
        @media (prefers-reduced-motion: reduce) { .syllabus-flow { animation: none; } }
      `}</style>
    </figure>
  );
}
