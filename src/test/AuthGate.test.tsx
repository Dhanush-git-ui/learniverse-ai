import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthGate } from '@/components/app/AuthGate';
import { resetAuthStateForTests } from '@/utils/apiAuth';
import { openGuestTest, rememberGuestTest } from '@/utils/linkCandidate';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetAuthStateForTests();
  // No session cookie: the refresh call fails, so the visitor is signed out.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const app = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <AuthGate>
      <Routes>
        <Route path="/join/:testId" element={<p>Registration form</p>} />
        <Route path="/assessment" element={<p>Assessment page</p>} />
        <Route path="/admin" element={<p>Admin page</p>} />
        <Route path="/" element={<p>Home page</p>} />
        <Route path="/dashboard" element={<p>Dashboard</p>} />
      </Routes>
    </AuthGate>
  </MemoryRouter>,
);

it('opens a test registration link without the college sign-in', async () => {
  app('/join/scheduled-abc');
  expect(screen.getByText('Registration form')).toBeInTheDocument();
  expect(screen.queryByText('HITAM Portal Login')).not.toBeInTheDocument();
});

it('sends a signed-out visiting student back to their link while the test is open', async () => {
  rememberGuestTest('scheduled-abc', new Date(Date.now() + 3600_000).toISOString());
  app('/assessment?trainerTestId=scheduled-abc');
  expect(await screen.findByText('Registration form')).toBeInTheDocument();
});

it('shows the college sign-in once the visiting student\'s test has closed', async () => {
  rememberGuestTest('scheduled-abc', new Date(Date.now() - 1000).toISOString());
  app('/assessment');
  expect(await screen.findByText('HITAM Portal Login')).toBeInTheDocument();
  expect(openGuestTest()).toBeNull();
});

it('shows the home page to signed-out visitors and asks for sign-in only on private pages', async () => {
  app('/');
  expect(screen.getByText('Home page')).toBeInTheDocument();
  cleanup();
  app('/dashboard');
  expect(await screen.findByText('HITAM Portal Login')).toBeInTheDocument();
  expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Home page' })).toHaveAttribute('href', '/');
});
