import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Top100Codes from '@/pages/Top100Codes';
import { Toaster } from '@/components/ui/toaster';

vi.mock('@/components/layout/Navbar', () => ({ default: () => null }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Source code" value={value} onChange={event => onChange(event.target.value)} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('displays non-blocking availability notice when code execution feature is degraded', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/readiness/features') {
        return Response.json({
          status: 'ready',
          critical_ready: true,
          features: {
            code_execution: {
              status: 'unavailable',
              available: false,
              message: 'Code execution is temporarily unavailable. You can continue using learning modules and MCQs.',
            },
          },
        });
      }
      return Response.json({});
    }),
  );

  render(
    <MemoryRouter initialEntries={['/top-100-codes?problem=2']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Top100Codes />
      <Toaster />
    </MemoryRouter>,
  );

  expect(
    await screen.findByText('Code execution is temporarily unavailable. You can continue using learning modules and MCQs.'),
  ).toBeVisible();
});
