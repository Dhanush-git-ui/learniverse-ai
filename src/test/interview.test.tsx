import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('hands-free answers', () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  /** Maya stops speaking, the microphone opens, and the student says `words`. */
  function talk(words: string, extra: Partial<InterviewSession> = {}) {
    const onAnswer = vi.fn().mockResolvedValue(true);
    let hear: (text: string) => void = () => {};
    const startListening = vi.fn((onText: (text: string) => void) => { hear = onText; });
    const room = (overrides: Partial<SpeechControls>) => (
      <InterviewRoom session={session(extra)} busy={false} error="" onAnswer={onAnswer} onEnd={vi.fn()}
                     speech={speech({ canSpeak: true, canListen: true, startListening, ...overrides })} />
    );
    const view = render(room({ speaking: true }));
    view.rerender(room({ speaking: false }));
    const opened = startListening.mock.calls.length > 0;
    if (opened) {
      view.rerender(room({ listening: true, interim: words }));
      act(() => { vi.advanceTimersByTime(4000); });
      act(() => hear(words));
      view.rerender(room({ listening: true }));
    }
    return { onAnswer, opened, say: (more: string) => act(() => hear(more)) };
  }
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('opens the microphone after the question and sends after a silence', async () => {
    const { onAnswer, opened } = talk('It maps keys to values');
    expect(opened).toBe(true);
    wait(5000);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByText(/sending in 1/i)).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer.mock.calls[0][0].text).toBe('It maps keys to values');
    expect(onAnswer.mock.calls[0][0].speaking_seconds).toBeGreaterThanOrEqual(4);
  });

  it('keeps waiting while the student talks, thinks or types', async () => {
    const { onAnswer, say } = talk('It maps keys to values');
    wait(5000);
    say('using a hash function');
    wait(5000);
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /let me think/i }));
    wait(30000);
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /i am ready/i }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'My typed answer is here' } });
    wait(30000);
    expect(onAnswer).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /send answer/i })); });
    expect(onAnswer).toHaveBeenCalledWith({ text: 'My typed answer is here' });
  });

  it('opens the microphone straight away when Maya is muted', () => {
    const startListening = vi.fn();
    const room = (turn: number, busy: boolean, voiceOn = false) => (
      <InterviewRoom session={session({ turn })} busy={busy} error="" onAnswer={vi.fn()} onEnd={vi.fn()}
                     speech={speech({ canSpeak: true, canListen: true, voiceOn, startListening })} />
    );
    const view = render(room(1, false));
    expect(startListening).toHaveBeenCalledTimes(1);
    view.rerender(room(1, true));
    view.rerender(room(1, false)); // a failed send does not reopen it
    expect(startListening).toHaveBeenCalledTimes(1);
    view.rerender(room(3, false));
    expect(startListening).toHaveBeenCalledTimes(2);
    view.rerender(room(5, false, true)); // with the voice on, it waits for Maya to finish
    expect(startListening).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when it is turned off or during a coding task', () => {
    expect(talk('anything', { awaiting_code: true, coding_problem: 'Reverse a string' }).opened).toBe(false);
    localStorage.setItem('interview_hands_free', 'off');
    expect(talk('anything').opened).toBe(false);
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

describe('practice report extras', () => {
  it('shows progress and speaking feedback, and marks a second try', async () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    const base = { answer_summary: '', score: 4, feedback: '', model_answer: '' };
    render(<InterviewReport onRetry={onRetry} session={session({ status: 'reported', report: {
      overall_score: 40, verdict: 'Not yet', summary: '', dimensions: [], strengths: [], improvements: [], next_steps: [],
      progress: [{ name: 'SQL joins', before: 4, now: 7 }],
      speaking: { answers: 3, words_per_minute: 182, fillers: [{ word: 'basically', count: 5 }], short_answers: 1, long_answers: 0, tips: ['You spoke fast.'] },
      questions: [
        { ...base, question: 'What is a join?', retry: { tries: 1, answer: 'x', score: 8, marks: [], feedback: 'Better.' } },
        { ...base, question: 'Reverse a string', category: 'coding' },
      ],
    } })} />);
    expect(screen.getByText('7/10')).toBeInTheDocument();
    expect(screen.getByText('182 words a minute')).toBeInTheDocument();
    expect(screen.getByText('basically (5)')).toBeInTheDocument();
    expect(screen.getByText('8/10')).toBeInTheDocument();
    const again = screen.getAllByText(/try this question again/i);
    expect(again).toHaveLength(1); // not offered for coding
    fireEvent.click(again[0]);
    fireEvent.change(screen.getByLabelText('Your new answer'), { target: { value: 'It matches rows' } });
    fireEvent.click(screen.getByText('Mark my answer'));
    await waitFor(() => expect(onRetry).toHaveBeenCalledWith(0, 'It matches rows'));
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
