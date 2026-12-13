import { useState, useEffect, type ReactNode } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import WorkspaceHeader from './WorkspaceHeader';
import ProblemDescriptionPanel from './ProblemDescriptionPanel';
import CodeEditorPanel from './CodeEditorPanel';
import OutputConsolePanel from './OutputConsolePanel';
import AiAssistantPanel from './AiAssistantPanel';

interface CodingWorkspaceProps {
  challenge: any;
  selectedLang: string;
  setSelectedLang: (lang: string) => void;
  userCode: string;
  setUserCode: (code: string) => void;
  compilationResult: any;
  submittingCode: boolean;
  runningCode?: boolean;
  handleRunCode: () => void;
  handleSubmitCode: () => void;
  codingHintMode: 'teacher' | 'peer';
  setCodingHintMode: (mode: 'teacher' | 'peer') => void;
  revealCodingHint1: boolean;
  setRevealCodingHint1: (reveal: boolean) => void;
  revealCodingHint2: boolean;
  setRevealCodingHint2: (reveal: boolean) => void;
  algorithmText?: string;
  setAlgorithmText?: (text: string) => void;
  timeComplexity?: string;
  setTimeComplexity?: (tc: string) => void;
  spaceComplexity?: string;
  setSpaceComplexity?: (sc: string) => void;
}

export default function CodingWorkspace(props: CodingWorkspaceProps) {
  const [activeConsoleTab, setActiveConsoleTab] = useState<'testcases' | 'output' | 'aiFeedback'>('testcases');
  const [aiPanelOpen, setAiPanelOpen] = useState(true);
  const wide = useWide();
  const [pane, setPane] = useState<'problem' | 'code' | 'output' | 'hints'>('problem');

  // Automatically navigate to Run Output tab whenever code starts running or a new result arrives
  useEffect(() => {
    if (props.compilationResult || props.runningCode || props.submittingCode) {
      setActiveConsoleTab('output');
      // On narrow screens, show the result instead of leaving the student on the editor.
      setPane(current => current === 'code' ? 'output' : current);
    }
  }, [props.compilationResult, props.runningCode, props.submittingCode]);

  const onRunCode = () => {
    setActiveConsoleTab('output');
    props.handleRunCode();
  };

  const onSubmitCode = () => {
    setActiveConsoleTab('output');
    props.handleSubmitCode();
  };

  if (!wide) {
    const panes: { key: typeof pane; label: string; body: ReactNode }[] = [
      { key: 'problem', label: 'Problem', body: (
        <div className="p-4">
          <ProblemDescriptionPanel challenge={props.challenge} algorithmText={props.algorithmText} setAlgorithmText={props.setAlgorithmText}
            timeComplexity={props.timeComplexity} setTimeComplexity={props.setTimeComplexity}
            spaceComplexity={props.spaceComplexity} setSpaceComplexity={props.setSpaceComplexity} />
        </div>
      ) },
      { key: 'code', label: 'Code', body: (
        <div className="flex h-[min(70dvh,34rem)] flex-col bg-white dark:bg-slate-950">
          <CodeEditorPanel userCode={props.userCode} setUserCode={props.setUserCode} selectedLang={props.selectedLang}
            setSelectedLang={props.setSelectedLang} handleRunCode={onRunCode} handleSubmitCode={onSubmitCode}
            submittingCode={props.submittingCode} runningCode={props.runningCode} />
        </div>
      ) },
      { key: 'output', label: 'Output', body: (
        <div className="min-h-[16rem] bg-slate-950 p-4">
          <OutputConsolePanel result={props.compilationResult} activeTab={activeConsoleTab} setActiveTab={setActiveConsoleTab}
            challenge={props.challenge} isRunning={props.runningCode || props.submittingCode} />
        </div>
      ) },
      { key: 'hints', label: 'Hints', body: (
        <div className="p-4">
          <AiAssistantPanel challenge={props.challenge} userCode={props.userCode} codingHintMode={props.codingHintMode}
            setCodingHintMode={props.setCodingHintMode} revealCodingHint1={props.revealCodingHint1}
            setRevealCodingHint1={props.setRevealCodingHint1} revealCodingHint2={props.revealCodingHint2}
            setRevealCodingHint2={props.setRevealCodingHint2} />
        </div>
      ) },
    ];
    return (
      <div className="flex flex-col bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-800/80 shadow-md overflow-hidden">
        <WorkspaceHeader challenge={props.challenge} aiPanelOpen={aiPanelOpen} setAiPanelOpen={setAiPanelOpen} />
        <div role="tablist" aria-label="Workspace" className="flex border-b border-slate-200 dark:border-slate-800">
          {panes.map(item => (
            <button key={item.key} type="button" role="tab" aria-selected={pane === item.key} onClick={() => setPane(item.key)}
              className={`min-h-11 flex-1 border-b-2 text-sm font-semibold ${pane === item.key ? 'border-blue-500 text-blue-600' : 'border-transparent text-slate-500'}`}>
              {item.label}
            </button>
          ))}
        </div>
        {panes.find(item => item.key === pane)?.body}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800/80 shadow-md">
      
      {/* 1. Header Bar */}
      <WorkspaceHeader 
        challenge={props.challenge} 
        aiPanelOpen={aiPanelOpen}
        setAiPanelOpen={setAiPanelOpen}
      />
      
      {/* 2. Main Workspace Layout */}
      <div className="flex-1 min-h-0">
        <PanelGroup direction="horizontal">
          
          {/* Left Panel: Description */}
          <Panel id="coding-problem-panel" order={1} defaultSize={35} minSize={25}>
            <div className="h-full overflow-y-auto p-5 bg-slate-50/30 dark:bg-slate-900/40 border-r border-slate-200 dark:border-slate-800/80">
              <ProblemDescriptionPanel 
                challenge={props.challenge} 
                algorithmText={props.algorithmText}
                setAlgorithmText={props.setAlgorithmText}
                timeComplexity={props.timeComplexity}
                setTimeComplexity={props.setTimeComplexity}
                spaceComplexity={props.spaceComplexity}
                setSpaceComplexity={props.setSpaceComplexity}
              />
            </div>
          </Panel>
          
          <PanelResizeHandle className="w-1.5 bg-slate-100 dark:bg-slate-950 hover:bg-blue-600/30 transition-all cursor-col-resize" />
          
          {/* Middle Panel: Code Editor + Bottom Console */}
          <Panel id="coding-editor-column" order={2} defaultSize={45} minSize={30}>
            <PanelGroup direction="vertical">
              {/* Editor */}
              <Panel id="coding-editor-panel" order={1} defaultSize={60} minSize={40}>
                <div className="h-full bg-white dark:bg-slate-950 flex flex-col">
                  <CodeEditorPanel 
                    userCode={props.userCode}
                    setUserCode={props.setUserCode}
                    selectedLang={props.selectedLang}
                    setSelectedLang={props.setSelectedLang}
                    handleRunCode={onRunCode}
                    handleSubmitCode={onSubmitCode}
                    submittingCode={props.submittingCode}
                    runningCode={props.runningCode}
                  />
                </div>
              </Panel>
              
              <PanelResizeHandle className="h-1.5 bg-slate-100 dark:bg-slate-950 hover:bg-blue-600/30 transition-all cursor-row-resize" />
              
              {/* Console */}
              <Panel id="coding-output-panel" order={2} defaultSize={40} minSize={20}>
                <div className="h-full bg-slate-950 p-4 overflow-y-auto border-t border-slate-800">
                  <OutputConsolePanel 
                    result={props.compilationResult}
                    activeTab={activeConsoleTab}
                    setActiveTab={setActiveConsoleTab}
                    challenge={props.challenge}
                    isRunning={props.runningCode || props.submittingCode}
                  />
                </div>
              </Panel>
            </PanelGroup>
          </Panel>

          {/* Right Panel: AI Assistant */}
          {aiPanelOpen && (
            <>
              <PanelResizeHandle className="w-1.5 bg-slate-100 dark:bg-slate-950 hover:bg-blue-600/30 transition-all cursor-col-resize" />
              <Panel id="coding-side-panel" order={3} defaultSize={20} minSize={15}>
                <div className="h-full bg-slate-50/20 dark:bg-slate-900/20 p-5 overflow-y-auto border-l border-slate-200 dark:border-slate-800/80">
                  <AiAssistantPanel 
                    challenge={props.challenge}
                    userCode={props.userCode}
                    codingHintMode={props.codingHintMode}
                    setCodingHintMode={props.setCodingHintMode}
                    revealCodingHint1={props.revealCodingHint1}
                    setRevealCodingHint1={props.setRevealCodingHint1}
                    revealCodingHint2={props.revealCodingHint2}
                    setRevealCodingHint2={props.setRevealCodingHint2}
                  />
                </div>
              </Panel>
            </>
          )}
        </PanelGroup>
      </div>
    </div>
  );
}

/** True at 1024px and wider, where the resizable panes have room. */
function useWide(query = '(min-width: 1024px)') {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return wide;
}
