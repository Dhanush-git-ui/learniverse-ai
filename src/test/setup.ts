import '@testing-library/jest-dom';
import { afterEach } from 'vitest';
import { resetAuthStateForTests } from '@/utils/apiAuth';

// The access token lives in module memory, so reset it between tests like a fresh page load.
afterEach(() => resetAuthStateForTests());

// jsdom has no matchMedia; components that adapt to phone screens need it.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
}
