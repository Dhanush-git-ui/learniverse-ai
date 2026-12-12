/**
 * Fig. 01 on the home page: the DSA syllabus drawn as a dependency graph.
 * Point at (or tab to) a topic and the topics it builds on light up, with the
 * edges flowing toward it. Every path ends at the placement test.
 * Desktop lays out left to right; phones get a top-to-bottom layout, where the
 * first tap selects a topic and the second opens it.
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

// "a builds on b" is drawn as an edge b -> a.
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
      <div className="paper-grid rounded-xl border border-ink-300 p-3 sm:p-5 relative overflow-hidden">
        <div className="flex items-baseline justify-between gap-3 px-1 pb-2">
          <span className="label-mono">Fig. 01: the syllabus</span>
          <span className="label-mono text-ink-500 hidden sm:inline">{ids.length - 1} topics → 1 test</span>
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

          {ids.map((id, i) => {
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

          {/* Margin note, in "handwriting". */}
          {layout.flow === 'x' ? (
            <g className="text-redpen-600 syllabus-note" aria-hidden="true">
              <text x={470} y={300} fontFamily="Caveat, cursive" fontSize={21} fontWeight={700} fill="currentColor">every path</text>
              <text x={478} y={320} fontFamily="Caveat, cursive" fontSize={21} fontWeight={700} fill="currentColor">ends here</text>
              <path d="M548 282 C 556 268, 552 258, 547 246" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" markerEnd="url(#arrow)" />
            </g>
          ) : (
            <g className="text-redpen-600 syllabus-note" aria-hidden="true">
              <text x={238} y={508} fontFamily="Caveat, cursive" fontSize={19} fontWeight={700} fill="currentColor">every path</text>
              <text x={244} y={526} fontFamily="Caveat, cursive" fontSize={19} fontWeight={700} fill="currentColor">ends here</text>
            </g>
          )}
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
        .syllabus-note { opacity: 0; animation: syllabus-in 500ms ease 1300ms forwards; }
        @keyframes syllabus-draw { to { stroke-dashoffset: 0; } }
        @keyframes syllabus-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes syllabus-flow { to { stroke-dashoffset: -13; } }
        @media (prefers-reduced-motion: reduce) { .syllabus-flow { animation: none; } }
      `}</style>
    </figure>
  );
}
