import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import ConversationBox from '../components/ConversationBox';
import { Topic, Question } from '../models/Topic';

// Mock scrollTo and scrollIntoView which are not implemented in JSDOM
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.scrollTo = vi.fn();

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ConversationBox Component', () => {
  const mockTopic: Topic = {
    id: '1',
    title: 'AVL Trees',
    slug: 'avl-trees',
    description: 'Self-balancing binary search trees.',
    icon: 'Tree',
    category: 'DSA',
    questions: []
  };

  const mockQuestion: Question = {
    id: 'q1',
    prompt: 'Explain AVL Tree balance factor.',
    difficulty: 'medium',
    solution: 'A balance factor of a node is the difference between heights of left and right subtrees.',
    hints: ['Height of left minus height of right.']
  };

  it('renders session header and initial messages correctly', () => {
    const initialMessages = [
      { id: '1', type: 'user' as const, content: 'Hello Teacher!' },
      { id: '2', type: 'teacher' as const, content: 'Hello Student! Let us learn AVL Trees.' }
    ];

    render(
      <ConversationBox
        initialMessages={initialMessages}
        sessionTitle="Testing Session"
        topic={mockTopic}
        currentQuestion={mockQuestion}
      />
    );

    // Verify session title is in the document
    expect(screen.getByText('Testing Session')).toBeInTheDocument();

    // Verify user message is rendered
    expect(screen.getByText('Hello Teacher!')).toBeInTheDocument();

    // Verify teacher message is rendered
    expect(screen.getByText('Hello Student! Let us learn AVL Trees.')).toBeInTheDocument();
  });

  it('asks an unsigned-in student to sign in before sending a message', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      render(<ConversationBox topic={mockTopic} />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Ask Teacher tutor' }), {
        target: { value: 'How do AVL rotations work?' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Sign in with your college account');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('routes each selected mode once and keeps their conversations separate', async () => {
    localStorage.setItem('learniverse_token', 'synthetic-session');
    const requests: Array<{ mode: string; message: string; history: Array<{ role: string; content: string }> }> = [];
    const responses = [
      'Which part of the input could you keep track of?',
      'Think of a drawer with a name on each slot.',
      'First, define the invariant. Then trace a small example.',
      'What changes after you process the next value?',
    ];
    const fetchChat = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('/api/chat');
      requests.push(JSON.parse(String(init.body)));
      return Response.json({ answer: responses[requests.length - 1], sources: [] });
    });
    vi.stubGlobal('fetch', fetchChat);
    render(<ConversationBox topic={mockTopic} chatMode="socratic" />);
    const modes = within(screen.getByRole('group', { name: 'Tutor mode' }));
    const conversation = within(screen.getByRole('log'));
    const send = (mode: string, text: string) => {
      fireEvent.change(screen.getByRole('textbox', { name: `Ask ${mode} tutor` }), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    };

    expect(modes.getByRole('button', { name: 'Socratic', pressed: true })).toBeInTheDocument();
    send('Socratic', 'I tried tracking the root.');
    await conversation.findByText(responses[0]);
    fireEvent.click(modes.getByRole('button', { name: 'Peer' }));
    expect(conversation.queryByText(responses[0])).not.toBeInTheDocument();
    send('Peer', 'Can you use an analogy?');
    await conversation.findByText(responses[1]);
    fireEvent.click(modes.getByRole('button', { name: 'Teacher' }));
    send('Teacher', 'Can you teach the invariant?');
    await conversation.findByText(responses[2]);
    fireEvent.click(modes.getByRole('button', { name: 'Socratic' }));
    expect(conversation.getByText(responses[0])).toBeInTheDocument();
    send('Socratic', 'I can keep a running total.');
    await conversation.findByText(responses[3]);

    expect(fetchChat).toHaveBeenCalledTimes(4);
    expect(requests.map(request => request.mode)).toEqual(['socratic', 'peer', 'teacher', 'socratic']);
    expect(requests[0].message).toBe('I tried tracking the root.');
    expect(requests.slice(0, 3).every(request => request.history.length === 0)).toBe(true);
    expect(requests[3].history).toEqual([
      { role: 'user', content: 'I tried tracking the root.' },
      { role: 'socratic', content: responses[0] },
    ]);
  });

  it('keeps the draft available after a provider failure and allows retry', async () => {
    localStorage.setItem('learniverse_token', 'synthetic-session');
    const fetchChat = vi.fn()
      .mockResolvedValueOnce(Response.json({ detail: 'Synthetic failure' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ peer_answer: 'Try picturing a labelled drawer.', sources: [] }));
    vi.stubGlobal('fetch', fetchChat);
    render(<ConversationBox topic={mockTopic} chatMode="peer" />);
    const draft = screen.getByRole('textbox', { name: 'Ask Peer tutor' });
    fireEvent.change(draft, { target: { value: 'Explain this with an analogy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
    expect(draft).toHaveValue('Explain this with an analogy');
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByText('Try picturing a labelled drawer.');
    await waitFor(() => expect(draft).toHaveValue(''));
    expect(fetchChat).toHaveBeenCalledTimes(2);
  });
});
