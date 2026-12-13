import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
