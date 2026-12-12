/** Fig. 02 on the home page: binary search, stepped through by hand, the way topic pages teach it. */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Pause, Play, RotateCcw, StepForward } from 'lucide-react';

const ARRAY = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
const TARGET = 13;

type Step = { left: number; right: number; mid: number; found: boolean };

function binarySearchSteps(): Step[] {
  const steps: Step[] = [];
  let left = 0, right = ARRAY.length - 1;
  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    steps.push({ left, right, mid, found: ARRAY[mid] === TARGET });
    if (ARRAY[mid] === TARGET) break;
    if (ARRAY[mid] < TARGET) left = mid + 1; else right = mid - 1;
  }
  return steps;
}

const STEPS = binarySearchSteps();

const CODE = [
  'def binary_search(arr, target):',
  '    left, right = 0, len(arr) - 1',
  '    while left <= right:',
  '        mid = (left + right) // 2',
  '        if arr[mid] == target:',
  '            return mid',
  '        if arr[mid] < target:',
  '            left = mid + 1',
  '        else:',
  '            right = mid - 1',
  '    return -1',
];

// One pass, so a later rule never matches inside markup an earlier rule produced.
const TOKEN = /\b(def|return|while|if|else)\b|\b(binary_search|len)\b|\b(\d+)\b/g;
const TOKEN_CLASS = ['text-mark-300', 'text-pen-300', 'text-tick-300'];
function highlight(line: string) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(line.slice(last, start));
    const group = match.slice(1).findIndex(g => g !== undefined);
    parts.push(<span key={start} className={TOKEN_CLASS[group]}>{match[0]}</span>);
    last = start + match[0].length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}

/** Which code lines the current step is "on". */
function activeLines(step: Step) {
  if (step.found) return [4, 5];
  return ARRAY[step.mid] < TARGET ? [3, 6, 7] : [3, 8, 9];
}

export function BinarySearchFigure() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (last) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setIndex(i => i + 1), 1100);
    return () => window.clearTimeout(timer);
  }, [playing, last, index]);

  const lines = activeLines(step);
  const note = step.found
    ? `arr[${step.mid}] is ${TARGET}. Found in ${index + 1} comparisons, not ${step.mid + 1}.`
    : ARRAY[step.mid] < TARGET
      ? `arr[${step.mid}] = ${ARRAY[step.mid]} is less than ${TARGET}, so everything up to index ${step.mid} is ruled out.`
      : `arr[${step.mid}] = ${ARRAY[step.mid]} is more than ${TARGET}, so everything from index ${step.mid} on is ruled out.`;

  return (
    <figure className="rounded-xl border border-ink-300 bg-paper-card overflow-hidden">
      <div className="flex items-baseline justify-between gap-3 border-b border-ink-200 px-4 sm:px-5 py-3">
        <span className="label-mono">Fig. 02: binary search for {TARGET}</span>
        <span className="label-mono text-ink-500">Step {index + 1} / {STEPS.length}</span>
      </div>

      <div className="grid lg:grid-cols-[1fr_1.1fr]">
        <pre
          tabIndex={0}
          aria-label="Binary search in Python"
          className="code-editor m-0 rounded-none border-0 font-mono text-[12.5px] leading-[1.85] py-4 overflow-x-auto custom-scrollbar"
        >
          {CODE.map((line, i) => (
            <div
              key={i}
              className={`flex gap-3 pl-3 pr-4 border-l-2 transition-colors duration-200 ${lines.includes(i) ? 'border-mark-300 bg-white/[0.06]' : 'border-transparent'}`}
            >
              <span className="select-none text-ink-500 w-4 text-right flex-none">{i + 1}</span>
              <span className="whitespace-pre text-ink-200">{highlight(line)}</span>
            </div>
          ))}
        </pre>

        <div className="paper-grid p-4 sm:p-6 flex flex-col gap-5">
          <div>
            {/* Pointers */}
            <div className="grid grid-cols-10 gap-1 h-5 mb-1" aria-hidden="true">
              {ARRAY.map((_, i) => (
                <div key={i} className="flex justify-center gap-0.5 font-mono text-[11px] font-semibold leading-none">
                  {i === step.left && !step.found && <span className="text-pen-700">L</span>}
                  {i === step.mid && <span className="text-ink-900">M</span>}
                  {i === step.right && !step.found && <span className="text-pen-700">R</span>}
                </div>
              ))}
            </div>
            {/* Cells */}
            <ol className="grid grid-cols-10 gap-1" aria-label={`Array, searching between index ${step.left} and ${step.right}`}>
              {ARRAY.map((value, i) => {
                const inRange = i >= step.left && i <= step.right;
                const isMid = i === step.mid;
                return (
                  <li
                    key={i}
                    className={`relative aspect-square flex items-center justify-center rounded-[4px] border font-mono text-xs sm:text-sm font-semibold transition-[background-color,color,border-color,transform] duration-300 ease-out
                      ${isMid && step.found ? 'bg-tick-600 border-tick-700 text-white -translate-y-1'
                        : isMid ? 'bg-mark-300 border-ink-900 text-ink-900 -translate-y-1'
                        : inRange ? 'bg-paper-card border-ink-900 text-ink-900'
                        : 'bg-transparent border-ink-300 text-ink-400 line-through decoration-redpen-500 decoration-2'}`}
                  >
                    {value}
                  </li>
                );
              })}
            </ol>
            <div className="grid grid-cols-10 gap-1 mt-1" aria-hidden="true">
              {ARRAY.map((_, i) => <span key={i} className="text-center font-mono text-[10px] text-ink-500">{i}</span>)}
            </div>
          </div>

          <p className="font-hand text-[22px] leading-tight text-redpen-700 min-h-[3.5rem]" aria-live="polite">{note}</p>

          <div className="mt-auto flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => { if (last) { setIndex(0); setPlaying(true); } else setPlaying(p => !p); }} className="btn-primary !min-h-[40px] !px-3.5 text-sm">
              {playing ? <Pause className="w-4 h-4" /> : last ? <RotateCcw className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {playing ? 'Pause' : last ? 'Play again' : 'Play'}
            </button>
            <button type="button" onClick={() => { setPlaying(false); setIndex(i => Math.min(i + 1, STEPS.length - 1)); }} disabled={last} className="btn-ghost !min-h-[40px] !px-3.5 text-sm disabled:opacity-50">
              <StepForward className="w-4 h-4" />Step
            </button>
            <button type="button" onClick={() => { setPlaying(false); setIndex(0); }} className="press inline-flex items-center gap-1.5 px-3 h-10 text-sm font-semibold text-ink-600 hover:text-ink-900">
              <RotateCcw className="w-4 h-4" />Reset
            </button>
          </div>
        </div>
      </div>

      <figcaption className="border-t border-ink-200 px-4 sm:px-5 py-3 text-sm text-ink-600">
        Ten numbers, at most four looks. Why is that O(log n)?{' '}
        <Link to="/topics/searching-algorithms" className="ink-link font-semibold">Ask the tutor on the Searching topic</Link>
      </figcaption>
    </figure>
  );
}
