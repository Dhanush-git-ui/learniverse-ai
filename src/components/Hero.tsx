import { useState, useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Code2, Play, ChevronRight, CheckCircle2, Clock } from "lucide-react";
import { HOME_TOPIC_TILES } from "@/components/home/topicTiles";

// ── Code sample highlighting ──────────────────────────────
// One pass over the line, so a later rule can never match text inside
// markup an earlier rule produced (the old chained .replace() calls
// turned "text-violet-400" into "400\">" on screen).
const PY_TOKEN = /\b(def|return|while|if|elif|else)\b|\b(binary_search|len)\b|\b(list|int)\b|\b(\d+)\b/g;
const PY_TOKEN_CLASS = ["text-violet-400", "text-blue-400", "text-emerald-400", "text-amber-400"];

function highlightPython(line: string) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(PY_TOKEN)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(line.slice(last, start));
    const group = match.slice(1).findIndex((g) => g !== undefined);
    parts.push(<span key={start} className={PY_TOKEN_CLASS[group]}>{match[0]}</span>);
    last = start + match[0].length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}

// ── Binary Search Visualizer State ────────────────────────
const ARRAY = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
const TARGET = 13;

function getBinarySearchSteps() {
  const steps: { left: number; right: number; mid: number; found: boolean }[] = [];
  let l = 0, r = ARRAY.length - 1;
  while (l <= r) {
    const mid = Math.floor((l + r) / 2);
    steps.push({ left: l, right: r, mid, found: ARRAY[mid] === TARGET });
    if (ARRAY[mid] === TARGET) break;
    else if (ARRAY[mid] < TARGET) l = mid + 1;
    else r = mid - 1;
  }
  return steps;
}



const STEPS = getBinarySearchSteps();
const COMPLEXITY_CODE = `def binary_search(arr: list, target: int) -> int:
    left, right = 0, len(arr) - 1
    while left <= right:
        mid = (left + right) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            left = mid + 1
        else:
            right = mid - 1
    return -1`;

const Hero = () => {
  const [step, setStep] = useState(0);
  const [autoRun, setAutoRun] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!autoRun) return;
    if (step >= STEPS.length - 1) { setAutoRun(false); return; }
    const t = setTimeout(() => setStep((s) => s + 1), 900);
    return () => clearTimeout(t);
  }, [autoRun, step]);

  const handleRun = () => {
    setStep(0);
    setRunning(true);
    setTimeout(() => { setRunning(false); setAutoRun(true); }, 400);
  };

  const cur = STEPS[Math.min(step, STEPS.length - 1)];
  const comparisons = step + 1;

  return (
    <section className="relative overflow-hidden bg-white pt-24 pb-0 sm:pt-28 lg:pt-32">
      <div className="container relative mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl">
        {/* ═══════ HERO GRID ════════════════════════════════ */}
        <div className="grid grid-cols-1 lg:grid-cols-11 gap-10 lg:gap-14 items-center">

          <div className="lg:col-span-5 space-y-6">
            <p className="text-sm font-semibold text-blue-700">
              For HITAM students preparing for placements
            </p>

            <div className="space-y-4">
              <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 leading-[1.1] tracking-tight">
                Learn DSA one topic at a time, then take the placement test.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-lg">
                Each topic has a short explanation, a step-by-step visualiser like the one here,
                and a tutor you can ask when something doesn&apos;t make sense. When you&apos;re ready,
                take the timed placement test.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link to="/topics" className="btn-primary inline-flex items-center gap-2 group">
                Browse topics
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link to="/assessment" className="btn-ghost inline-flex items-center gap-2">
                Take the placement test
              </Link>
            </div>
          </div>

          {/* ── RIGHT: Binary Search Visualizer ──────────── */}
          <div className="lg:col-span-6 flex items-center justify-center lg:justify-end pb-8 lg:pb-0">
            <div className="w-full max-w-[520px] card-surface-elevated rounded-[20px] overflow-hidden">

              {/* Editor top bar */}
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 bg-slate-50/80">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
                  <Code2 className="w-3.5 h-3.5" />
                  binary_search.py
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
                    Python 3.12
                  </span>
                </div>
              </div>

              <div className="p-4 sm:p-5 space-y-4">

                {/* ── Code snippet ── */}
                <div className="code-editor rounded-2xl overflow-hidden">
                  <div className="px-4 pt-3 pb-1 flex items-center justify-between border-b border-white/5">
                    <span className="text-[10px] font-mono text-slate-400 tracking-wider">ALGORITHM</span>
                    <button
                      onClick={handleRun}
                      disabled={running || autoRun}
                      className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-[11px] font-bold px-3 py-1.5 rounded-lg transition-all active:scale-95 cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      {autoRun ? "Running…" : running ? "Starting…" : "Run Visualizer"}
                    </button>
                  </div>
                  <pre tabIndex={0} aria-label="Binary search code" className="font-mono text-[11.5px] leading-[1.8] px-4 py-3 overflow-x-auto custom-scrollbar">
                    {COMPLEXITY_CODE.split("\n").map((line, i) => (
                      <div key={i} className="flex gap-3">
                        <span className="select-none text-slate-400 w-4 text-right flex-shrink-0">{i + 1}</span>
                        <span className="text-slate-300 whitespace-pre">
                          {highlightPython(line)}
                        </span>
                      </div>
                    ))}
                  </pre>
                </div>

                {/* ── Array Visualizer ── */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-widest">Live Visualization</span>
                    <div className="flex items-center gap-3 text-[10.5px] font-mono">
                      <span className="flex items-center gap-1 text-slate-500">
                        <Clock className="w-3 h-3" />
                        <span>O(log n)</span>
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-blue-600 font-bold">
                        Step {Math.min(step + 1, STEPS.length)} / {STEPS.length}
                      </span>
                    </div>
                  </div>

                  {/* Target indicator */}
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold">Searching for</span>
                    <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-md">target = {TARGET}</span>
                    {cur.found && (
                      <span className="flex items-center gap-1 text-emerald-600 font-bold animate-fade-in">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Found at index {cur.mid}!
                      </span>
                    )}
                  </div>

                  {/* Array boxes */}
                  <div className="relative">
                    {/* Pointer labels */}
                    <div className="flex gap-1 mb-1">
                      {ARRAY.map((_, i) => (
                        <div key={i} className="flex-1 flex flex-col items-center gap-0.5 min-w-0">
                          {i === cur.left && !cur.found && (
                            <div className="text-[9px] font-bold text-blue-600 animate-fade-in leading-none">L</div>
                          )}
                          {i === cur.mid && (
                            <div className={`text-[9px] font-bold leading-none animate-fade-in ${cur.found ? "text-emerald-600" : "text-amber-500"}`}>
                              M
                            </div>
                          )}
                          {i === cur.right && !cur.found && i !== cur.left && (
                            <div className="text-[9px] font-bold text-blue-600 animate-fade-in leading-none">R</div>
                          )}
                          {i !== cur.left && i !== cur.mid && !(i === cur.right && !cur.found && i !== cur.left) && (
                            <div className="text-[9px] leading-none opacity-0">·</div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Boxes */}
                    <div className="flex gap-1">
                      {ARRAY.map((num, i) => {
                        const isActive = i >= cur.left && i <= cur.right;
                        const isMid = i === cur.mid;
                        const isFound = isMid && cur.found;
                        return (
                          <div
                            key={i}
                            className={`
                              flex-1 aspect-square flex items-center justify-center rounded-lg font-mono font-bold text-[11px] sm:text-xs
                              transition-all duration-300 border min-w-0
                              ${isFound
                                ? "bg-emerald-500 text-white border-emerald-500 shadow-lg shadow-emerald-500/30 scale-110"
                                : isMid
                                ? "bg-amber-400 text-white border-amber-400 shadow-md shadow-amber-400/30 scale-105"
                                : isActive
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : "bg-slate-50 text-slate-300 border-slate-200"
                              }
                            `}
                          >
                            {num}
                          </div>
                        );
                      })}
                    </div>

                    {/* Index labels */}
                    <div className="flex gap-1 mt-1">
                      {ARRAY.map((_, i) => (
                        <div key={i} className="flex-1 flex items-center justify-center">
                          <span className="text-[9px] font-mono text-slate-400">{i}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Legend & status */}
                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-3 text-[10px] font-semibold">
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <span className="w-2.5 h-2.5 rounded-sm bg-blue-100 border border-blue-200 inline-block" /> Active
                      </span>
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" /> Mid
                      </span>
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Found
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-600">
                      {comparisons} comparison{comparisons !== 1 ? "s" : ""}
                    </span>
                  </div>

                  {/* Step through buttons */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => { setAutoRun(false); setStep(0); }}
                      className="px-3 py-1.5 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg border border-slate-200 transition-all cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      onClick={() => setStep((s) => Math.min(s + 1, STEPS.length - 1))}
                      disabled={step >= STEPS.length - 1}
                      className="flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg border border-blue-200 disabled:opacity-40 transition-all cursor-pointer"
                    >
                      Next Step
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <div className="ml-auto flex items-center gap-1.5 text-[10px] text-slate-600 font-mono">
                      <span>Complexity:</span>
                      <span className="font-bold text-blue-600">O(log {ARRAY.length})</span>
                      <span className="text-slate-300">≈</span>
                      <span className="font-bold text-slate-600">4 max</span>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-4 text-sm text-slate-600">
                  Why is this O(log n) and not O(n)?{" "}
                  <Link to="/topics/searching-algorithms" className="font-semibold text-blue-700 hover:underline">
                    Ask the tutor on the Searching topic
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ═══════ TOPICS STRIP ══════════════════════════════ */}
        <div className="mt-14 border-t border-slate-100 pt-8 pb-12">
          <div className="flex items-center justify-between mb-5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-[0.15em]">
              Topics
            </span>
            <Link
              to="/topics"
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 group transition-colors"
            >
              View All
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {HOME_TOPIC_TILES.map((topic) => {
              const Icon = topic.icon;
              return (
                <Link
                  key={topic.title}
                  to={`/topics/${topic.slug}`}
                  className="group flex flex-col items-center gap-2 py-4 px-3 rounded-xl border border-slate-200 bg-white hover:border-blue-400 transition-colors"
                >
                  <div className="w-9 h-9 rounded-lg text-blue-700 flex items-center justify-center flex-shrink-0">
                    <Icon className="w-4 h-4 stroke-2" />
                  </div>
                  <span className="text-[11px] font-bold text-slate-600 group-hover:text-slate-900 transition-colors text-center leading-tight">
                    {topic.title}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};

export default Hero;
