import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { runPythonProgram } from '@/services/codeExecutionService';

type InputLine = { text: string; outputBeforeInput: string };

function formatTranscript(stdout: string, inputs: InputLine[]) {
  let transcript = '';
  let offset = 0;
  for (const { text, outputBeforeInput } of inputs) {
    const end = outputBeforeInput.length;
    if (end < offset || !stdout.startsWith(outputBeforeInput)) continue;
    transcript += `${stdout.slice(offset, end)}${text}\n`;
    offset = end;
  }
  return transcript + stdout.slice(offset);
}

/** canRun is asked before each new run; returning false (for example, signed out) leaves the terminal as it was. */
export default function PythonTerminal({ code, canRun }: { code: string; canRun: () => boolean }) {
  const [program, setProgram] = useState('');
  const [inputs, setInputs] = useState<InputLine[]>([]);
  const [input, setInput] = useState('');
  const [stdout, setStdout] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'idle' | 'running' | 'waiting' | 'finished'>('idle');

  async function run(source: string, lines: InputLine[]) {
    setProgram(source);
    setInputs(lines);
    setInput('');
    setError('');
    setStatus('running');
    if (lines.length === 0) setStdout('');

    try {
      // The compiler accepts stdin in batches. Replay the same code with all lines entered so far.
      const result = await runPythonProgram(source, lines.map(line => `${line.text}\n`).join(''));
      setStdout(result.stdout);
      setError(result.error);
      setStatus(result.waitingForInput ? 'waiting' : 'finished');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not run the program.');
      setStatus('finished');
    }
  }

  function submitInput(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'waiting') {
      void run(program, [...inputs, { text: input, outputBeforeInput: stdout }]);
    }
  }

  return (
    <section aria-label="Python terminal" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => { if (canRun()) void run(code, []); }} disabled={status === 'running' || !code.trim()}>
          Run Program
        </Button>
        <span role="status" className="text-xs text-ink-600">
          {status === 'running' && 'Running…'}
          {status === 'waiting' && 'Waiting for input'}
          {status === 'finished' && 'Program finished'}
        </span>
      </div>
      {status === 'idle' ? (
        <p className="text-xs text-ink-600">Run your Python script here and press Enter after each input.</p>
      ) : (
        <div className="space-y-2 rounded-md bg-[#0B1736] border border-blue-900 p-3.5 text-xs text-blue-50 select-text">
          {stdout && <pre className="whitespace-pre-wrap break-words">{formatTranscript(stdout, inputs)}</pre>}
          {error && <pre role="alert" className="whitespace-pre-wrap break-words text-rose-300">{error}</pre>}
          {status === 'waiting' && (
            <form onSubmit={submitInput} className="flex flex-wrap gap-2">
              <input
                aria-label="Program input"
                autoFocus
                value={input}
                onChange={event => setInput(event.target.value)}
                placeholder="Type input and press Enter"
                className="min-w-0 flex-1 rounded-md border border-blue-700 bg-blue-950 px-2.5 py-1 text-white placeholder:text-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              />
              <Button type="submit" size="sm">Send</Button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
