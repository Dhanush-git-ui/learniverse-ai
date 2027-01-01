/** The coding workspace: language picker, Monaco editor, run/submit buttons and the console. */
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import Editor from '@monaco-editor/react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Play, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getDefaultCodeTemplate } from '@/utils/codeTemplates';
import type { CodingSubmissions, Question } from '@/types/assessmentExam';

/** Monaco is downloaded from a CDN. If a slow or blocked network keeps it away this long, show the simple editor. */
const EDITOR_LOAD_LIMIT_MS = 10_000;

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
  /** The student changed the code in the editor. */
  onCodeEdited: () => void;
  handleRunCode: () => void | Promise<void>;
  handleSubmitCode: () => void | Promise<void>;
}

export function CodingPanel(props: CodingPanelProps) {
  const { currentQuestion, answers, codingReceipt, compilationResult, runningCode, submittingCode, selectedLang, setSelectedLang, setAnswers, setCodingSubmissions, onCodeEdited, handleRunCode, handleSubmitCode } = props;
  const [editorReady, setEditorReady] = useState(false);
  const [simpleEditor, setSimpleEditor] = useState(false);

  useEffect(() => {
    if (editorReady || simpleEditor) return;
    const timer = window.setTimeout(() => setSimpleEditor(true), EDITOR_LOAD_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [editorReady, simpleEditor]);

  const code = answers[currentQuestion.id] ?? getDefaultCodeTemplate(currentQuestion, selectedLang);
  const editCode = (next: string) => {
    onCodeEdited();
    setAnswers(prev => ({ ...prev, [currentQuestion.id]: next }));
    setCodingSubmissions(prev => ({
      ...prev,
      [currentQuestion.id]: { code: next, language: selectedLang },
    }));
  };

  return (
    <Panel id="exam-code-column" order={2} defaultSize={62} minSize={40}>
      <PanelGroup direction="vertical">
        {/* Editor Panel */}
        <Panel id="exam-editor-panel" order={1} defaultSize={65} minSize={40}>
          <div className="h-full flex flex-col border border-blue-900 rounded-lg overflow-hidden bg-[#0B1736]">
            <div className="flex justify-between items-center px-4 py-2 bg-blue-950 border-b border-blue-900 flex-none">
              <select
                aria-label="Programming language"
                value={selectedLang}
                onChange={(e) => {
                  const language = e.target.value;
                  setSelectedLang(language);
                  setCodingSubmissions(prev => ({
                    ...prev, [currentQuestion.id]: { ...prev[currentQuestion.id], language },
                  }));
                }}
                className="border border-blue-800 bg-[#0B1736] text-blue-50 rounded-md px-2.5 py-1 text-xs outline-none cursor-pointer"
              >
                <option value="python">Python 3</option>
                <option value="javascript">JavaScript</option>
                <option value="cpp">C++ (GCC)</option>
                <option value="java">Java</option>
              </select>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => { setEditorReady(false); setSimpleEditor(prev => !prev); }}
                  className="text-xs text-blue-200 underline hover:text-white">
                  {simpleEditor ? 'Use full editor' : "Can't type? Use simple editor"}
                </button>
                <Button onClick={handleRunCode} disabled={runningCode || submittingCode} size="sm" variant="outline" className="bg-blue-950 border-blue-700 text-white hover:bg-blue-900 text-xs h-8">
                  <Play className="w-3 h-3 mr-1" />
                  {runningCode ? 'Running...' : 'Run Sample'}
                </Button>
                {currentQuestion.server_graded && (
                  <Button onClick={handleSubmitCode} disabled={runningCode || submittingCode} size="sm" className="text-xs h-8">
                    <Upload className="w-3 h-3 mr-1" />
                    {submittingCode ? 'Grading…' : 'Submit Code'}
                  </Button>
                )}
              </div>
            </div>
            <div className="flex-1 min-h-0">
              {simpleEditor ? (
                <textarea
                  aria-label="Code"
                  value={code}
                  onChange={(e) => editCode(e.target.value)}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className="h-full w-full resize-none bg-[#1e1e1e] p-3 font-mono text-[13px] leading-5 text-blue-50 outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500 select-text"
                />
              ) : (
                <Editor
                  height="100%"
                  language={selectedLang === 'cpp' ? 'cpp' : selectedLang === 'java' ? 'java' : selectedLang === 'python' ? 'python' : 'javascript'}
                  theme="vs-dark"
                  value={code}
                  onChange={(val) => editCode(val || '')}
                  onMount={() => setEditorReady(true)}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 13,
                    tabSize: 4,
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    padding: { top: 8, bottom: 8 }
                  }}
                />
              )}
            </div>
          </div>
        </Panel>

        <PanelResizeHandle className="h-1.5 bg-paper-card hover:bg-blue-200 transition-colors cursor-row-resize my-2 rounded" />

        {/* Console Output Panel */}
        <Panel id="exam-console-panel" order={2} defaultSize={35} minSize={20}>
          <div className="h-full bg-[#0B1736] border border-blue-900 p-4 rounded-lg overflow-y-auto font-mono text-xs flex flex-col text-blue-50">
            <div className="flex items-center justify-between mb-2 flex-none">
              <span className="font-semibold text-blue-200 text-xs">Execution Output</span>
            </div>
            <p role="status" className="mb-2 text-blue-100">
              {currentQuestion.server_graded
                ? codingReceipt
                  ? codingReceipt.code === answers[currentQuestion.id] && codingReceipt.language === selectedLang
                    ? 'This version is graded.'
                    : 'The last graded version counts. Submit again to grade your edits.'
                  : 'Submit Code to earn marks. You can submit up to five versions.'
                : 'Your saved code goes to the placement team for review.'}
            </p>
            <div className="flex-1 overflow-y-auto min-h-0 space-y-2 text-xs leading-relaxed">
              {compilationResult ? (
                compilationResult.results && compilationResult.results.length > 0 ? (
                  compilationResult.results.map((r: any, idx: number) => (
                    <div key={idx} className={`p-2.5 rounded-md border ${r.passed ? 'border-emerald-500/40 bg-emerald-950/30' : 'border-rose-500/40 bg-rose-950/30'}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-xs font-semibold ${r.passed ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {r.passed ? 'Passed' : 'Failed'} · Case {idx + 1}
                        </span>
                      </div>
                      {r.input && <p className="text-blue-200 whitespace-pre-wrap"><span className="text-blue-300">Input:</span> {r.input}</p>}
                      <p className="text-blue-100"><span className="text-blue-300">Expected:</span> <span className="text-emerald-300">{r.expected}</span></p>
                      <p className="text-blue-100"><span className="text-blue-300">Actual:</span> <span className={r.passed ? 'text-emerald-300' : 'text-rose-300'}>{r.actual}</span></p>
                    </div>
                  ))
                ) : (
                  <pre className="text-blue-100 whitespace-pre-wrap font-mono">{compilationResult.raw_output || 'Completed successfully.'}</pre>
                )
              ) : (
                <span className="text-blue-300">Run Sample to check your output against the public example.</span>
              )}
            </div>
          </div>
        </Panel>
      </PanelGroup>
    </Panel>
  );
}
