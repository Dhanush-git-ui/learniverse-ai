/**
 * The DSA syllabus drawn as a prerequisite dependency graph.
 * Focus or hover a node to trace its prerequisites toward the placement test.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

type NodeId = 'searching' | 'linked' | 'sorting' | 'hashing' | 'stack' | 'trees' | 'dp' | 'graphs' | 'test';
type Point = { x: number; y: number };

const NODES: Record<NodeId, { label: string; to: string }> = {
  searching: { label: 'Searching', to: '/topics/searching-algorithms' },
  linked: { label: 'Linked Lists', to: '/topics/linked-lists' },
  sorting: { label: 'Sorting', to: '/topics/sorting-algorithms' },
  hashing: { label: 'Hashing', to: '/topics/hash-tables' },
  stack: { label: 'Stacks & Queues', to: '/topics/stack-queue' },
  trees: { label: 'Trees', to: '/topics/binary-trees' },
  dp: { label: 'Dynamic Prog.', to: '/topics/dynamic-programming' },
  graphs: { label: 'Graphs', to: '/topics/graph-algorithms' },
  test: { label: 'Placement test', to: '/assessment' },
};

const EDGES: [NodeId, NodeId][] = [
  ['searching', 'sorting'], ['searching', 'hashing'], ['linked', 'stack'], ['linked', 'trees'],
  ['sorting', 'dp'], ['hashing', 'dp'], ['trees', 'dp'], ['stack', 'graphs'], ['trees', 'graphs'],
  ['dp', 'test'], ['graphs', 'test'],
];

const LAYOUTS = {
  wide: {
    viewBox: '0 0 620 430', flow: 'x' as const,
    at: {
      searching: { x: 80, y: 120 }, linked: { x: 80, y: 305 },
      sorting: { x: 245, y: 52 }, hashing: { x: 245, y: 168 }, stack: { x: 245, y: 282 }, trees: { x: 245, y: 388 },
      dp: { x: 415, y: 126 }, graphs: { x: 415, y: 318 }, test: { x: 548, y: 222 },
    } satisfies Record<NodeId, Point>,
  },
  narrow: {
    viewBox: '0 0 360 540', flow: 'y' as const,
    at: {
      searching: { x: 95, y: 36 }, linked: { x: 262, y: 36 },
      sorting: { x: 52, y: 146 }, hashing: { x: 150, y: 146 }, trees: { x: 300, y: 146 }, stack: { x: 262, y: 246 },
      dp: { x: 110, y: 350 }, graphs: { x: 262, y: 350 }, test: { x: 180, y: 470 },
    } satisfies Record<NodeId, Point>,
  },
};

const NODE_H = 36;
const width = (id: NodeId) => Math.round(NODES[id].label.length * 7.3 + 28);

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

function ancestors(id: NodeId) {
  const found = new Set<NodeId>();
  const walk = (n: NodeId) => EDGES.forEach(([from, to]) => { if (to === n && !found.has(from)) { found.add(from); walk(from); } });
  walk(id);
  return found;
}

export function SyllabusGraph() {
  const navigate = useNavigate();
  const narrow = useMedia('(max-width: 639px)');
  const canHover = useMedia('(hover: hover) and (pointer: fine)');
  const layout = narrow ? LAYOUTS.narrow : LAYOUTS.wide;
  const [active, setActive] = useState<NodeId | null>(null);

  const lit = useMemo(() => (active ? ancestors(active) : new Set<NodeId>()), [active]);

  const edgePath = (from: NodeId, to: NodeId) => {
    const a = layout.at[from], b = layout.at[to];
    if (layout.flow === 'x') {
      const x1 = a.x + width(from) / 2, x2 = b.x - width(to) / 2, dx = (x2 - x1) * 0.5;
      return `M${x1} ${a.y} C${x1 + dx} ${a.y}, ${x2 - dx} ${b.y}, ${x2} ${b.y}`;
    }
    const y1 = a.y + NODE_H / 2, y2 = b.y - NODE_H / 2, dy = (y2 - y1) * 0.5;
    return `M${a.x} ${y1} C${a.x} ${y1 + dy}, ${b.x} ${y2 - dy}, ${b.x} ${y2}`;
  };

  const open = (id: NodeId) => {
    if (canHover || active === id) navigate(NODES[id].to);
    else setActive(id);
  };

  const prerequisites = active ? EDGES.filter(([, to]) => to === active).map(([from]) => NODES[from].label) : [];
  const ids = Object.keys(NODES) as NodeId[];

  return (
    <figure className="relative">
      <div className="paper-grid rounded-xl border border-ink-200 p-4 sm:p-5 relative overflow-hidden shadow-sm">
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2 border-b border-ink-200/70 mb-2">
          <span className="font-heading text-sm font-semibold text-ink-950">Syllabus progression</span>
          <span className="font-mono text-xs text-ink-500 hidden sm:inline tabular">{ids.length - 1} topics -&gt; 1 test</span>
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
              <g key={`${from}-${to}`} className={on ? 'text-blue-700' : 'text-ink-400'} style={{ opacity: dim ? 0.25 : 1, transition: 'opacity 180ms ease' }}>
                <path
                  d={edgePath(from, to)}
                  pathLength={1}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={on ? 2.2 : 1.3}
                  markerEnd="url(#arrow)"
                  className="syllabus-edge"
                  style={{ animationDelay: `${120 + (layout.flow === 'x' ? layout.at[from].x : layout.at[from].y) * 1.3 + i * 10}ms` }}
                />
                {on && (
                  <path d={edgePath(from, to)} fill="none" stroke="#60A5FA" strokeWidth={2.2} strokeDasharray="3 10" className="syllabus-flow" />
                )}
              </g>
            );
          })}

          {ids.map((id, i) => {
            const p = layout.at[id];
            const w = width(id);
            const isGoal = id === 'test';
            const isActive = active === id;
            const isLit = lit.has(id);
            const dim = active && !isActive && !isLit;
            const fill = isGoal ? '#0B1736' : isActive ? '#1D4ED8' : isLit ? '#DBEAFE' : '#FFFFFF';
            const stroke = isGoal ? '#0B1736' : isActive ? '#1D4ED8' : isLit ? '#2563EB' : '#CBD5E1';
            const textColor = isGoal || isActive ? '#FFFFFF' : isLit ? '#16387A' : '#0A1628';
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
                    width={w} height={NODE_H} rx={6} fill={fill} stroke={stroke} strokeWidth={1.5}
                    style={{ transition: 'fill 160ms ease, stroke 160ms ease' }}
                    className="syllabus-box"
                  />
                  <text
                    x={w / 2} y={NODE_H / 2 + 5} textAnchor="middle"
                    fontFamily="Figtree, system-ui, sans-serif" fontWeight={600} fontSize={13.5}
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
