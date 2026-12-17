import { expect, it } from 'vitest';
import { isViewportShrunk } from '@/utils/assessmentProctoring';

it('spots a docked side panel on regular and ultrawide screens but ignores small changes', () => {
  expect(isViewportShrunk({ width: 1920, height: 1080 }, { width: 1520, height: 1080 })).toBe(true);
  expect(isViewportShrunk({ width: 3440, height: 1440 }, { width: 3080, height: 1440 })).toBe(true);
  expect(isViewportShrunk({ width: 1920, height: 1080 }, { width: 1903, height: 1080 })).toBe(false);
  expect(isViewportShrunk(null, { width: 800, height: 600 })).toBe(false);
});
