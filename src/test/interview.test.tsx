import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InterviewReport } from '@/components/interview/InterviewReport';
import { InterviewRoom } from '@/components/interview/InterviewRoom';
import { InterviewSetup } from '@/components/interview/InterviewSetup';
import type { SpeechControls } from '@/hooks/interview/useSpeech';
import type { InterviewSession } from '@/types/interview';

vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="code editor" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

const speech = (overrides: Partial<SpeechControls> = {}): SpeechControls => ({
  canSpeak: false, canListen: false, voiceOn: true, setVoiceOn: vi.fn(), speaking: false, speak: vi.fn(),
  stopSpeaking: vi.fn(), listening: false, interim: '', micError: '', startListening: vi.fn(), stopListening: vi.fn(),
  ...overrides,
});

const session = (overrides: Partial<InterviewSession> = {}): InterviewSession => ({
  session_id: 's1', type: 'technical', company: 'TCS', role: 'SDE', difficulty: 'medium', question_count: 5,
  round_id: null, status: 'active', turn: 1, report: null, overall_score: null, started_at: '2026-12-11T10:00:00Z',
  deadline_at: '2026-12-11T10:45:00Z', finished_at: null, server_time: '2026-12-11T10:00:00Z', seconds_left: 2700,
  awaiting_code: false, coding_problem: '', has_resume: false, focus_losses: 0,
  transcript: [{ role: 'interviewer', say: 'What is a hash map?', kind: 'question', ask_for_code: false,
    coding_problem: '', topic: 'Hashing', done: false, at: '' }],
  ...overrides,
});

describe('interview room', () => {
  it('sends a typed answer and reads the question aloud', async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    const voice = speech({ canSpeak: true });
    render(<InterviewRoom session={session()} speech={voice} busy={false} error="" onAnswer={onAnswer} onEnd={vi.fn()} />);
    expect(screen.getAllByText('What is a hash map?').length).toBeGreaterThan(0);
    expect(voice.speak).toHaveBeenCalledWith('What is a hash map?');
    expect(screen.queryByRole('button', { name: /speak/i })).toBeNull(); // no speech recognition in this browser
    const send = screen.getByRole('button', { name: /send answer/i });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Key to value lookups in O(1)' } });
    fireEvent.click(send);
    expect(onAnswer).toHaveBeenCalledWith({ text: 'Key to value lookups in O(1)' });
    expect(screen.getByRole('timer')).toHaveTextContent('45:00');
  });

  it('shows the editor for a coding task and sends the code', async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(<InterviewRoom session={session({ awaiting_code: true, coding_problem: 'Reverse a string' })}
                          speech={speech({ canListen: true })} busy={false} error="" onAnswer={onAnswer} onEnd={vi.fn()} />);
    expect(screen.getByText('Reverse a string')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /speak/i })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('code editor'), { target: { value: 'print(input()[::-1])' } });
    fireEvent.click(screen.getByRole('button', { name: /send code/i }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ code: 'print(input()[::-1])', language: 'python' }));
  });

  it('asks before ending the interview', () => {
    const onEnd = vi.fn();
    render(<InterviewRoom session={session()} speech={speech()} busy={false} error="" onAnswer={vi.fn()} onEnd={onEnd} />);
    fireEvent.click(screen.getByRole('button', { name: /end interview/i }));
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: /end interview/i })[0]);
    expect(onEnd).toHaveBeenCalled();
  });
});

describe('interview setup', () => {
  const base = { round: null, history: [], dailyLimit: 5, starting: false, error: '', canListen: true, onOpen: vi.fn() };

  it('needs a resume for a resume interview and a company for a company interview', () => {
    const onStart = vi.fn();
    render(<InterviewSetup {...base} onStart={onStart} />);
    const start = screen.getByRole('button', { name: /start interview/i });
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /resume based/i }));
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /paste it here/i }), { target: { value: 'Built a placement portal. '.repeat(5) } });
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /company specific/i }));
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Amazon' } });
    fireEvent.click(start);
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ type: 'company', company: 'Amazon' }));
  });

  it('blocks a second attempt at a scheduled round', () => {
    render(<InterviewSetup {...base} onStart={vi.fn()} round={{
      round_id: 'int-1', title: 'GEC HR round', type: 'hr', company: '', role: '', difficulty: 'medium', question_count: 5,
      minutes: 20, starts_at: '2026-12-11T09:00:00Z', ends_at: '2026-12-11T18:00:00Z', state: 'open', my_session_id: 's9',
    }} />);
    expect(screen.getByText(/you have taken this interview/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start my interview/i })).toBeDisabled();
  });
});

describe('interview report', () => {
  it('shows the score, verdict, skills and model answers', () => {
    render(<InterviewReport session={session({ status: 'reported', report: {
      overall_score: 74, verdict: 'Hire', summary: 'Solid fundamentals.',
      dimensions: [{ name: 'Communication', score: 8, comment: 'Clear and structured' }],
      strengths: ['Explained hashing well'], improvements: ['State complexity up front'],
      questions: [{ question: 'What is a hash map?', answer_summary: 'Key-value store', score: 8, feedback: 'Good', model_answer: 'A hash map stores...' }],
      next_steps: ['Practise two-pointer problems'],
    } })} />);
    expect(screen.getByText('74')).toBeInTheDocument();
    expect(screen.getByText('Hire')).toBeInTheDocument();
    expect(screen.getAllByText('8/10')).toHaveLength(2); // skill bar and question score
    expect(screen.getByText('A hash map stores...')).toBeInTheDocument();
    expect(screen.getByText('Practise two-pointer problems')).toBeInTheDocument();
  });
});

describe('interview report marks', () => {
  it('shows how each answer was marked and the words that support it', () => {
    render(<InterviewReport session={session({ status: 'reported', report: {
      overall_score: 48, verdict: 'Not yet', summary: '', dimensions: [], strengths: [], improvements: [], next_steps: [],
      scoring_note: 'Planned questions that were not reached count as 0: 2.',
      questions: [{ question: 'What is an index?', answer_summary: '', score: 8, feedback: '', model_answer: '',
        marks: [{ name: 'Correctness', score: 4, out_of: 5 }], quote: 'it makes lookups faster' }],
    } })} />);
    expect(screen.getByText('4/5')).toBeInTheDocument();
    expect(screen.getByText(/it makes lookups faster/)).toBeInTheDocument();
    expect(screen.getByText(/not reached count as 0: 2/)).toBeInTheDocument();
  });
});

describe('interview navbar section', () => {
  it('opens a dropdown with every interview type and past reports', async () => {
    const { MemoryRouter } = await import('react-router-dom');
    const { InterviewNavMenu } = await import('@/components/interview/InterviewNavMenu');
    render(<MemoryRouter><InterviewNavMenu isAdmin={false} /></MemoryRouter>);
    const toggle = screen.getByRole('button', { name: /ai interview/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('link', { name: /technical round/i })).toHaveAttribute('href', '/interview?type=technical');
    expect(screen.getByRole('link', { name: /company specific/i })).toHaveAttribute('href', '/interview?type=company');
    expect(screen.getByRole('link', { name: /my interview reports/i })).toHaveAttribute('href', '/interview#past');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('link', { name: /technical round/i })).toBeNull();
  });

  it('gives admins the round scheduler first', async () => {
    const { MemoryRouter } = await import('react-router-dom');
    const { InterviewNavMenu } = await import('@/components/interview/InterviewNavMenu');
    render(<MemoryRouter><InterviewNavMenu isAdmin /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /ai interview/i }));
    expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/admin/interviews');
  });

  it('starts the setup on the type chosen in the menu', () => {
    render(<InterviewSetup round={null} history={[]} dailyLimit={5} starting={false} error="" canListen
                           onStart={vi.fn()} onOpen={vi.fn()} initialType="hr" />);
    expect(screen.getByRole('radio', { name: /hr and behavioural/i })).toBeChecked();
  });
});
