import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { PanelGroup } from 'react-resizable-panels';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CodingPanel } from '@/components/exam/CodingPanel';
import type { CodingSubmissions, Question } from '@/types/assessmentExam';

const monaco = vi.hoisted(() => ({ loads: true }));
vi.mock('@monaco-editor/react', async () => {
  const { useEffect } = await import('react');
  function FakeEditor({ onMount }: { onMount: () => void }) {
    useEffect(() => { if (monaco.loads) onMount(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <div>{monaco.loads ? 'Full editor' : 'Loading...'}</div>;
  }
  return { default: FakeEditor };
});

const question = { id: 'q1', category: 'Coding', server_graded: true, question: 'Add', marks: 20 } as unknown as Question;
let submissions: CodingSubmissions = {};

function Harness() {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [coding, setCoding] = useState<CodingSubmissions>({});
  submissions = coding;
  return (
    <PanelGroup direction="horizontal">
      <CodingPanel currentQuestion={question} answers={answers} codingReceipt={undefined} compilationResult={null}
        runningCode={false} submittingCode={false} selectedLang="python" setSelectedLang={() => {}}
        setAnswers={setAnswers} setCodingSubmissions={setCoding} onCodeEdited={() => {}}
        handleRunCode={() => {}} handleSubmitCode={() => {}} />
    </PanelGroup>
  );
}

beforeEach(() => { vi.useFakeTimers(); monaco.loads = true; submissions = {}; });
afterEach(() => { vi.useRealTimers(); });

it('shows a working simple editor when the full editor never loads', () => {
  monaco.loads = false;
  render(<Harness />);
  expect(screen.queryByLabelText('Code')).toBeNull();
  act(() => { vi.advanceTimersByTime(10_000); });
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'print(1)' } });
  expect(screen.getByLabelText('Code')).toHaveValue('print(1)');
  expect(submissions.q1).toEqual({ code: 'print(1)', language: 'python' });
});

it('keeps the full editor once it has loaded, and lets the student switch', () => {
  render(<Harness />);
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByText('Full editor')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Use simple editor/ }));
  expect(screen.getByLabelText('Code')).toBeInTheDocument();
});
