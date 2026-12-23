import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';

afterEach(() => {
  cleanup();
  delete window.google;
  vi.unstubAllGlobals();
});

it('loads the Google client ID from /api/auth/google-config when omitted at build time', async () => {
  const initialize = vi.fn();
  const renderButton = vi.fn();
  window.google = { accounts: { id: { initialize, renderButton } } };

  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/auth/google-config') {
      return Response.json({ client_id: 'runtime-client-id.apps.googleusercontent.com' });
    }
    throw new Error(`Unexpected request to ${url}`);
  }));

  render(
    <MemoryRouter>
      <HitamLoginModal isOpen onClose={vi.fn()} />
    </MemoryRouter>,
  );

  await waitFor(() =>
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'runtime-client-id.apps.googleusercontent.com',
        hosted_domain: 'hitam.org',
      }),
    ),
  );
  expect(renderButton).toHaveBeenCalled();
  expect(screen.queryByText(/client ID is missing/i)).not.toBeInTheDocument();
});

it('accepts a username and password on the admin sign-in card', async () => {
  const fetchAuth = vi.fn(async (url: string) => url === '/api/auth/admin-login'
    ? Response.json({ detail: 'Invalid admin credentials.' }, { status: 401 })
    : Response.json({}));
  vi.stubGlobal('fetch', fetchAuth);
  render(<MemoryRouter><HitamLoginModal isOpen adminOnly onClose={vi.fn()} /></MemoryRouter>);

  fireEvent.change(screen.getByPlaceholderText('Enter your username or college email'), { target: { value: 'admin-example' } });
  const password = screen.getByPlaceholderText('Enter password');
  fireEvent.change(password, { target: { value: 'wrong-example' } });
  fireEvent.submit(password.closest('form')!);

  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid admin credentials.');
  expect(fetchAuth).toHaveBeenCalledWith('/api/auth/admin-login', expect.objectContaining({
    body: JSON.stringify({ username: 'admin-example', password: 'wrong-example' }),
  }));
});
