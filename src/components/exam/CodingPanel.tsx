/** The coding workspace: language picker, Monaco editor, run/submit buttons and the console. */
import type { Dispatch, SetStateAction } from 'react';
import Editor from '@monaco-editor/react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Play, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getDefaultCodeTemplate } from '@/utils/codeTemplates';
import type { CodingSubmissions, Question } from '@/types/assessmentExam';

export interface CodingPanelProps {
  currentQuestion: Question;
  answers: Record<string, string>;
  codingReceipt: { code: string; language: string } | undefined;
  compilationResult: any;
  runningCode: boolean;
  submittingCode: boolean;
  selectedLang: string;
  setSelectedLang: (lang: string) => void;
  setAnswers: Dispatch<SetStateAction<Record<string, string>>>;
  setCodingSubmissions: Dispatch<SetStateAction<CodingSubmissions>>;
  handleRunCode: () => void | Promise<void>;
  handleSubmitCode: () => void | Promise<void>;
}

export function CodingPanel(props: CodingPanelProps) {
  const { currentQuestion, answers, codingReceipt, compilationResult, runningCode, submittingCode, selectedLang, setSelectedLang, setAnswers, setCodingSubmissions, handleRunCode, handleSubmitCode } = props;
  return (
    <Panel id="exam-code-column" order={2} defaultSize={62} minSize={40}>
      <PanelGroup direction="vertical">
        {/* Editor Panel */}
        <Panel id="exam-editor-panel" order={1} defaultSize={65} minSize={40}>
          <div className="h-full flex flex-col border border-slate-200 rounded-2xl overflow-hidden bg-slate-900">
            <div className="flex justify-between items-center px-4 py-2 bg-slate-800 border-b border-slate-700 flex-none">
              <select
                value={selectedLang}
                onChange={(e) => {
                  const language = e.target.value;
                  setSelectedLang(language);
                  setCodingSubmissions(prev => ({
                    ...prev, [currentQuestion.id]: { ...prev[currentQuestion.id], language },
                  }));
                }}
                className="border border-slate-700 bg-slate-900 text-slate-200 rounded-lg px-2.5 py-1 text-xs outline-none cursor-pointer"
              >
                <option value="python">Python 3</option>
                <option value="javascript">JavaScript</option>
                <option value="cpp">C++ (GCC)</option>
                <option value="java">Java</option>
              </select>
              <div className="flex items-center gap-2">
                <Button onClick={handleRunCode} disabled={runningCode || submittingCode} size="sm" className="bg-slate-700 hover:bg-slate-600 text-white text-xs py-1 h-8 rounded-lg transition-all active:scale-[0.98] flex items-center gap-1">
                  <Play className="w-3 h-3" />
                  {runningCode ? 'Running...' : 'Run Sample'}
                </Button>
                {currentQuestion.server_graded && (
                  <Button onClick={handleSubmitCode} disabled={runningCode || submittingCode} size="sm" className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs py-1 h-8 rounded-lg transition-all active:scale-[0.98] flex items-center gap-1">
                    <Upload className="w-3 h-3" />
                    {submittingCode ? 'Grading…' : 'Submit Code'}
                  </Button>
                )}
              </div>
            </div>
            <div className="flex-1 min-h-0">
              <Editor
                height="100%"
                language={selectedLang === 'cpp' ? 'cpp' : selectedLang === 'java' ? 'java' : selectedLang === 'python' ? 'python' : 'javascript'}
                theme="vs-dark"
                value={answers[currentQuestion.id] ?? getDefaultCodeTemplate(currentQuestion, selectedLang)}
                onChange={(val) => {
                  const code = val || '';
                  setAnswers(prev => ({ ...prev, [currentQuestion.id]: code }));
                  setCodingSubmissions(prev => ({
                    ...prev,
                    [currentQuestion.id]: { code, language: selectedLang },
                  }));
                }}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  tabSize: 4,
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  padding: { top: 8, bottom: 8 }
                }}
              />
            </div>
          </div>
        </Panel>

        <PanelResizeHandle className="h-1.5 bg-slate-200 hover:bg-blue-500 transition-all cursor-row-resize my-2 rounded" />

        {/* Console Output Panel */}
        <Panel id="exam-console-panel" order={2} defaultSize={35} minSize={20}>
          <div className="h-full bg-slate-900 border border-slate-700 p-4 rounded-2xl overflow-y-auto font-mono text-xs flex flex-col text-slate-200">
            <div className="flex items-center justify-between mb-2 flex-none">
              <span className="font-bold text-slate-400 uppercase tracking-widest text-[9px]">Execution Output</span>
            </div>
            <p role="status" className="mb-2 text-slate-300">
              {currentQuestion.server_graded
                ? codingReceipt
                  ? codingReceipt.code === answers[currentQuestion.id] && codingReceipt.language === selectedLang
                    ? 'This version is graded.'
                    : 'The last graded version counts. Submit again to grade your edits.'
                  : 'Submit Code to earn marks. You can submit up to five versions.'
                : 'Your saved code goes to the placement team for review.'}
            </p>
            <div className="flex-1 overflow-y-auto min-h-0 space-y-2 text-[11px] leading-relaxed">
              {compilationResult ? (
                compilationResult.results && compilationResult.results.length > 0 ? (
                  compilationResult.results.map((r: any, idx: number) => (
                    <div key={idx} className={`p-2.5 rounded-xl border ${r.passed ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-rose-500/30 bg-rose-500/5'}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[9px] font-bold uppercase ${r.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {r.passed ? '✓ Passed' : '✗ Failed'} — Case {idx + 1}
                        </span>
                      </div>
                      {r.input && <p className="text-slate-400 whitespace-pre-wrap"><span className="text-slate-500">Input:</span> {r.input}</p>}
                      <p className="text-slate-300"><span className="text-slate-500">Expected:</span> <span className="text-emerald-400">{r.expected}</span></p>
                      <p className="text-slate-300"><span className="text-slate-500">Actual:</span> <span className={r.passed ? 'text-emerald-400' : 'text-rose-400'}>{r.actual}</span></p>
                    </div>
                  ))
                ) : (
                  <pre className="text-slate-300 whitespace-pre-wrap font-mono">{compilationResult.raw_output || 'Completed successfully.'}</pre>
                )
              ) : (
                <span className="text-slate-500">Run Sample to check your output against the public example.</span>
              )}
            </div>
          </div>
        </Panel>
      </PanelGroup>
    </Panel>
  );
}
