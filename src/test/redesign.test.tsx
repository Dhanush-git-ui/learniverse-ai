import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SyllabusGraph } from '@/components/home/SyllabusGraph';
import { BinarySearchFigure } from '@/components/home/BinarySearchFigure';
import TopicsPage from '@/pages/TopicsPage';
import NotFound from '@/pages/NotFound';
import { getAllTopics, getDSATopics } from '@/services/TopicService';
import { BUILDS_ON, PLACEMENT_ORDER, SYLLABUS_ORDER, TRACKS } from '@/data/syllabus';

vi.mock('@/components/layout/Navbar', () => ({ default: () => null }));
vi.mock('@/components/layout/Footer', () => ({ default: () => null }));

const withRouter = (ui: React.ReactNode, path = '/') => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);

describe('syllabus graph', () => {
  it.each([false, true])('shows the full graph when narrow is %s', narrow => {
    vi.stubGlobal('matchMedia', vi.fn(query => ({
      matches: narrow && query === '(max-width: 639px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    try {
      withRouter(<SyllabusGraph />);
      const links = screen.getAllByRole('link', { name: /open topic/i });
      expect(links).toHaveLength(SYLLABUS_ORDER.length);
      const graph = screen.getByRole('group', { name: /topic map/i });
      const [, , width, height] = graph.getAttribute('viewBox')!.split(' ').map(Number);
      expect(height > width).toBe(narrow);
      expect(graph.querySelectorAll('.syllabus-edge')).toHaveLength(
        Object.values(BUILDS_ON).flat().length
          + SYLLABUS_ORDER.filter(slug => !Object.values(BUILDS_ON).flat().includes(slug)).length,
      );
      expect(screen.getByRole('link', { name: 'Placement test' })).toBeInTheDocument();

      fireEvent.focus(screen.getByRole('link', { name: /graphs, open topic/i }));
      expect(screen.getByText(/builds on Stacks & Queues and Trees/i)).toBeInTheDocument();
      fireEvent.focus(screen.getByRole('link', { name: /^searching, open topic/i }));
      expect(screen.getByText(/builds on Complexity Analysis/i)).toBeInTheDocument();
      fireEvent.focus(screen.getByRole('link', { name: /complexity analysis, open topic/i }));
      expect(screen.getByText(/is a good place to start/i)).toBeInTheDocument();
      fireEvent.focus(screen.getByRole('link', { name: /greedy, open topic/i }));
      expect(screen.getByText(/builds on Sorting/i)).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('binary search figure', () => {
  it('steps to the target and explains each comparison', () => {
    withRouter(<BinarySearchFigure />);
    expect(screen.getByText(/Step 1 \/ 4/)).toBeInTheDocument();
    expect(screen.getByText(/arr\[4\] = 9 is less than 13/)).toBeInTheDocument();
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: /^step$/i }));
    expect(screen.getByText(/Found in 4 comparisons, not 7/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^step$/i })).toBeDisabled();
  });
});

describe('topics contents page', () => {
  it('lists every topic of both tracks in teaching order with what it builds on', () => {
    withRouter(<TopicsPage />);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(TRACKS.map(t => t.title));
    const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
    const bySlug = Object.fromEntries(getAllTopics().map(t => [t.slug, t.title]));
    expect(headings).toEqual([...SYLLABUS_ORDER, ...PLACEMENT_ORDER].map(slug => bySlug[slug]));
    const graphs = screen.getByRole('heading', { name: 'Graph Algorithms' }).closest('a')!;
    expect(within(graphs).getByText(/Stack & Queue, Binary Trees/)).toBeInTheDocument();
    const dbms = screen.getByRole('heading', { name: 'DBMS Fundamentals' }).closest('a')!;
    expect(within(dbms).getByText('SQL Queries')).toBeInTheDocument();
  });

  it('has a topic for every slug in each track', () => {
    const slugs = new Set(getAllTopics().map(t => t.slug));
    for (const track of TRACKS) for (const slug of track.order) expect(slugs.has(slug)).toBe(true);
    expect(getAllTopics()).toHaveLength(getDSATopics().length + PLACEMENT_ORDER.length);
  });

  it('filters by search and recovers from no matches', () => {
    withRouter(<TopicsPage />);
    const search = screen.getByRole('searchbox', { name: 'Search topics' });
    fireEvent.change(search, { target: { value: 'hash' } });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'subnet' } });
    expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Computer Networks']);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Aptitude and CS fundamentals']);
    fireEvent.change(search, { target: { value: 'zzzz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show all topics' }));
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(SYLLABUS_ORDER.length + PLACEMENT_ORDER.length);
  });

  it('only references topics that exist', () => {
    const slugs = new Set(getDSATopics().map(t => t.slug));
    for (const slug of [...SYLLABUS_ORDER, ...Object.keys(BUILDS_ON), ...Object.values(BUILDS_ON).flat()]) {
      expect(slugs.has(slug), slug).toBe(true);
    }
  });
});

describe('404 page', () => {
  it('shows the missing path and a way back', () => {
    withRouter(<NotFound />, '/no-such-page');
    expect(screen.getByRole('heading', { name: /isn't in the syllabus/i })).toBeInTheDocument();
    expect(screen.getByText('/no-such-page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to topics' })).toHaveAttribute('href', '/topics');
  });
});
