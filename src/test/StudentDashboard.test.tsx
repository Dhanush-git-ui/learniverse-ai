import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import StudentDashboard from '@/pages/StudentDashboard';

it('offers distinct destinations for learning, practice, the topic catalog, and CDC Explorer', () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/dashboard']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <StudentDashboard />
    </MemoryRouter>,
  );
  const sidebar = within(screen.getByRole('navigation'));

  expect(sidebar.getByRole('link', { name: 'Learn' })).toHaveAttribute('href', '#learning-roadmap');
  expect(container.querySelector('#learning-roadmap')).toHaveTextContent('Tailored Learning Roadmap');
  expect(sidebar.getByRole('link', { name: 'Practice' })).toHaveAttribute('href', '/top-100-codes');
  expect(sidebar.getByRole('link', { name: 'Topics' })).toHaveAttribute('href', '/topics');

  const explorer = sidebar.getByRole('link', { name: 'CDC Explorer' });
  expect(explorer).toHaveAttribute('href', 'https://cdc-hitam.onrender.com/');
  expect(explorer).toHaveAttribute('target', '_blank');
});
