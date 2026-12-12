import React, { useState, useEffect } from 'react';
import Editor from '@monaco-editor/react';
import { Play, Send, Loader2 } from 'lucide-react';

interface CodeEditorPanelProps {
  userCode: string;
  setUserCode: (code: string) => void;
  selectedLang: string;
  setSelectedLang: (lang: string) => void;
  handleRunCode: () => void;
  handleSubmitCode: () => void;
  submittingCode: boolean;
  runningCode?: boolean;
}

function useIsDarkMode() {
  const [isDark, setIsDark] = useState(false);
  useEffect(() => {
    const checkDark = () => {
      setIsDark(document.documentElement.classList.contains('dark'));
    };
    checkDark();
    const observer = new MutationObserver(checkDark);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

export default function CodeEditorPanel(props: CodeEditorPanelProps) {
  const isDark = useIsDarkMode();
  const editorTheme = isDark ? 'vs-dark' : 'vs';

  return (
    <div className="flex-1 flex flex-col h-full bg-white">

      {/* Editor Control Toolbar */}
      <div className="flex justify-between items-center px-4 py-2 bg-paper-card border-b border-ink-200">
        <div className="flex items-center space-x-2">
          <select
            aria-label="Programming language"
            value={props.selectedLang}
            onChange={(e) => props.setSelectedLang(e.target.value)}
            className="border border-ink-300 bg-white text-ink-900 rounded-md px-2.5 py-1 text-xs font-medium focus:outline-none focus:border-blue-700 focus:ring-2 focus:ring-blue-600/20 cursor-pointer"
          >
            <option value="python">Python 3</option>
            <option value="cpp">C++ (GCC)</option>
            <option value="java">Java 17</option>
            <option value="javascript">JavaScript</option>
          </select>
          <span className="text-xs text-ink-600 font-mono">Auto-saved</span>
        </div>
      </div>

      {/* Editor Canvas */}
      <div className="flex-1 min-h-0 bg-white p-1.5">
        <Editor
          height="100%"
          language={props.selectedLang === 'cpp' ? 'cpp' : props.selectedLang === 'java' ? 'java' : props.selectedLang === 'python' ? 'python' : 'javascript'}
          theme={editorTheme}
          value={props.userCode}
          onChange={(v) => props.setUserCode(v || '')}
          onMount={(editor, monaco) => {
            editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
              if (!props.runningCode && !props.submittingCode) {
                props.handleRunCode();
              }
            });
          }}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            padding: { top: 12, bottom: 12 }
          }}
          className="rounded-md overflow-hidden bg-white border border-ink-200"
        />
      </div>

      {/* Runner Buttons */}
      <div className="flex justify-between items-center px-4 py-3 bg-paper-card border-t border-ink-200">
        <span className="text-xs font-mono text-ink-600">Ctrl + Enter to Run</span>
        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={props.handleRunCode}
            disabled={props.runningCode || props.submittingCode}
            className="flex items-center space-x-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-white hover:bg-blue-50 text-ink-900 border border-ink-300 transition-colors active:scale-[0.98] disabled:opacity-50"
          >
            {props.runningCode ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                <span>Running...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current text-blue-700" />
                <span>Run</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={props.handleSubmitCode}
            disabled={props.submittingCode || props.runningCode}
            className="flex items-center space-x-1.5 px-5 py-2 rounded-md text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white transition-colors active:scale-[0.98] disabled:opacity-50"
          >
            {props.submittingCode ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Submitting...</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                <span>Submit</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
