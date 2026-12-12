import React from 'react';
import { Terminal, CheckCircle2, XCircle, Loader2 } from 'lucide-react';

interface OutputConsolePanelProps {
  result: any;
  activeTab: 'testcases' | 'output' | 'aiFeedback';
  setActiveTab: (tab: 'testcases' | 'output' | 'aiFeedback') => void;
  challenge: any;
  isRunning?: boolean;
}

export default function OutputConsolePanel({ result, activeTab, setActiveTab, challenge, isRunning }: OutputConsolePanelProps) {
  const isAccepted = result?.passed_cases !== undefined && result.passed_cases === result.total_cases;

  return (
    <div className="flex flex-col h-full font-mono text-xs text-blue-50">

      {/* Console Tab Selector */}
      <div className="flex border-b border-blue-900 pb-2 mb-3.5 space-x-4 flex-none">
        <button
          type="button"
          onClick={() => setActiveTab('testcases')}
          className={`pb-1.5 border-b-2 font-semibold transition-colors ${
            activeTab === 'testcases'
              ? 'border-blue-400 text-white'
              : 'border-transparent text-blue-300 hover:text-white'
          }`}
        >
          Test Cases
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('output')}
          className={`pb-1.5 border-b-2 font-semibold transition-colors ${
            activeTab === 'output'
              ? 'border-blue-400 text-white'
              : 'border-transparent text-blue-300 hover:text-white'
          }`}
        >
          {result?.resultKind === 'grading' ? 'Grading Result' : 'Example Run'}
        </button>
        {result?.approach_review && (
          <button
            type="button"
            onClick={() => setActiveTab('aiFeedback')}
            className={`pb-1.5 border-b-2 font-semibold transition-colors ${
              activeTab === 'aiFeedback'
                ? 'border-blue-400 text-white'
                : 'border-transparent text-blue-300 hover:text-white'
            }`}
          >
            AI Review
          </button>
        )}
      </div>

      {/* Tab Panels */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {activeTab === 'testcases' && (
          <div className="space-y-4 font-mono">
            {challenge.examples?.map((ex: any, idx: number) => (
              <div key={idx} className="pb-3 border-b border-blue-900/70 last:border-0 last:pb-0 space-y-1.5">
                <span className="text-blue-300 font-semibold">Case {idx + 1}:</span>
                <p><span className="text-blue-200">Input:    </span> <span className="text-white">{ex.input}</span></p>
                <p><span className="text-blue-200">Expected: </span> <span className="text-emerald-300">{ex.output}</span></p>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'output' && (
          <div className="space-y-4">
            {isRunning ? (
              <div className="flex flex-col items-center justify-center py-10 space-y-3">
                <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
                <span className="text-blue-200 font-sans text-xs">Executing code against test cases...</span>
              </div>
            ) : !result ? (
              <div className="text-blue-200 flex items-center gap-2 py-4">
                <Terminal className="w-4 h-4" />
                <span>Console empty. Click Run to evaluate code.</span>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Result header */}
                <div className="flex items-center gap-2">
                  {result.providerError ? (
                    <div role="alert" className="flex items-center text-amber-200 font-semibold gap-1.5 text-sm bg-amber-900/30 px-3 py-1 rounded-full border border-amber-500/40">
                      <span>Compiler unavailable</span>
                    </div>
                  ) : isAccepted ? (
                    <div className="flex items-center text-emerald-300 font-semibold gap-1.5 text-sm bg-emerald-900/30 px-3 py-1 rounded-full border border-emerald-500/40">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Accepted</span>
                    </div>
                  ) : (
                    <div className="flex items-center text-rose-300 font-semibold gap-1.5 text-sm bg-rose-900/30 px-3 py-1 rounded-full border border-rose-500/40">
                      <XCircle className="w-4 h-4" />
                      <span>{result.results ? 'Wrong Answer / Error' : 'Rejected'}</span>
                    </div>
                  )}
                  {result.runtime && (
                    <span className="text-xs text-blue-200 font-sans ml-auto tabular">{result.runtime}</span>
                  )}
                </div>

                {result.providerError && (
                  <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-950/40 p-3 text-amber-200 whitespace-pre-wrap">
                    {result.error || 'The compiler did not complete this run. Your code draft is saved; retry when the service is available.'}
                  </div>
                )}

                {result.resultKind === 'example_run' && !result.providerError && (
                  <p className="text-amber-200 font-sans">Example checks are practice feedback and do not count as a graded submission.</p>
                )}

                {/* Metrics row (submit mode) */}
                {result.passed_cases !== undefined && (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-blue-950/60 p-3 rounded-md border border-blue-900 text-center">
                      <p className="text-xs text-blue-200 font-sans">Time Taken</p>
                      <p className="text-sm font-semibold text-white mt-0.5 tabular">{result.runtime}</p>
                      <p className="text-[11px] text-emerald-300 font-sans mt-0.5">via Piston</p>
                    </div>
                    <div className="bg-blue-950/60 p-3 rounded-md border border-blue-900 text-center">
                      <p className="text-xs text-blue-200 font-sans">Memory Usage</p>
                      <p className="text-sm font-semibold text-white mt-0.5">{result.memory ?? 'N/A'}</p>
                      <p className="text-[11px] text-blue-300 font-sans mt-0.5">Not tracked</p>
                    </div>
                    <div className="bg-blue-950/60 p-3 rounded-md border border-blue-900 text-center">
                      <p className="text-xs text-blue-200 font-sans">Passed cases</p>
                      <p className="text-sm font-semibold text-white mt-0.5 tabular">{result.passed_cases} / {result.total_cases}</p>
                      <p className="text-[11px] text-blue-200 font-sans mt-0.5">Test verification</p>
                    </div>
                  </div>
                )}

                {/* Per-test-case diff */}
                {result.results && Array.isArray(result.results) && (
                  <div className="space-y-3 mt-1 font-mono text-xs">
                    {result.results.map((r: any, i: number) => {
                      const isErr = !!r.error;
                      const isPass = !!r.passed;
                      return (
                        <div
                          key={i}
                          className={`p-3 rounded-md border space-y-1.5 ${
                            isPass
                              ? 'border-emerald-600/40 bg-emerald-950/25 text-emerald-200'
                              : isErr
                              ? 'border-amber-600/40 bg-amber-950/25 text-amber-200'
                              : 'border-rose-600/40 bg-rose-950/25 text-rose-200'
                          }`}
                        >
                          <div className="flex items-center justify-between font-semibold text-xs mb-1">
                            <span>Case {i + 1}</span>
                            <span className={`px-2 py-0.5 rounded ${
                              isPass ? 'bg-emerald-500/20 text-emerald-300' : isErr ? 'bg-amber-500/20 text-amber-300' : 'bg-rose-500/20 text-rose-300'
                            }`}>
                              {isPass ? 'Passed' : isErr ? 'Runtime Error' : 'Wrong Answer'}
                            </span>
                          </div>
                          <p><span className="text-blue-200">Input:    </span><span className="text-white">{r.input || r.stdin || '(none)'}</span></p>
                          <p><span className="text-blue-200">Expected: </span><span className="text-emerald-300">{r.expected || '(none)'}</span></p>
                          {!isErr && (
                            <p><span className="text-blue-200">Output:   </span><span className={isPass ? 'text-emerald-300' : 'text-rose-300'}>{r.actual || '(no output)'}</span></p>
                          )}
                          {isErr && (
                            <div className="mt-1 p-2 bg-rose-950/50 border border-rose-700/60 rounded text-rose-200 whitespace-pre-wrap text-xs">
                              <strong className="block text-rose-300 font-semibold mb-0.5">Error Details:</strong>
                              {r.error}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Raw stdout (run mode, no test cases) */}
                {result.raw_output !== undefined && result.passed_cases === undefined && (
                  <div className="p-3.5 bg-blue-950/70 border border-blue-900 rounded-md text-white font-mono whitespace-pre-wrap text-xs leading-relaxed">
                    <strong className="block mb-1 text-blue-200 text-xs">Output:</strong>
                    {result.raw_output || <span className="text-blue-300">(no output)</span>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'aiFeedback' && result?.approach_review && (
          <div className="p-3.5 bg-blue-950/70 border-l-2 border-blue-400 text-blue-50 rounded-md leading-relaxed font-sans text-xs">
            <strong className="block mb-1.5 text-blue-300">AI Code Review:</strong>
            {result.approach_review}
          </div>
        )}
      </div>
    </div>
  );
}
