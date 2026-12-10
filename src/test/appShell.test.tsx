import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/app/ErrorBoundary';
import { AdminRoute } from '@/components/app/AdminRoute';

vi.mock('@/components/auth/HitamLoginModal', () => ({ HitamLoginModal: () => null }));

const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
const token = (role: string) => `${b64({ alg: 'HS256' })}.${b64({ sub: 'U1', role, exp: 4102444800, student_identity_version: 2 })}.sig`;

function Broken(): JSX.Element {
  throw new Error('render failure');
}

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('shows a recovery message instead of a blank page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ErrorBoundary area="assessment"><Broken /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('Your saved answers are safe');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});

describe('AdminRoute', () => {
  const renderGuard = () => render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AdminRoute><p>Admin tools</p></AdminRoute>
    </MemoryRouter>,
  );

  it('shows admin pages to an administrator', () => {
    sessionStorage.setItem('learniverse_token', token('admin'));
    renderGuard();
    expect(screen.getByText('Admin tools')).toBeInTheDocument();
  });

  it('asks a signed-out visitor to sign in and hides the admin pages', async () => {
    renderGuard();
    expect(await screen.findByText('Administrator sign-in required')).toBeInTheDocument();
    expect(screen.queryByText('Admin tools')).not.toBeInTheDocument();
  });

  it('does not show admin pages to a student', async () => {
    sessionStorage.setItem('learniverse_token', token('student'));
    renderGuard();
    expect(await screen.findByText('Administrator sign-in required')).toBeInTheDocument();
  });
});
