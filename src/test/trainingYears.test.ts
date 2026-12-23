import { expect, it } from 'vitest';
import { domainOf } from '@/utils/trainingDomains';
import { DEFAULT_TRAINING_YEAR, trainingYearOf } from '@/utils/trainingYears';

it('treats a group or batch with no year as Year 2', () => {
  expect(DEFAULT_TRAINING_YEAR).toBe(2);
  expect([{}, { year: null }, { year: 3 }].map(trainingYearOf)).toEqual([2, 2, 3]);
});

it('ignores the CST- prefix when working out the domain', () => {
  expect(['CST-SW 1', 'CST-SW 10', 'CST-ES', 'CST-M', 'CST-VLSI'].map(domainOf))
    .toEqual(['Software', 'Software', 'Core', 'Core', 'Core']);
  expect(['AIML 1', 'CDS 2', 'SW 1', 'FSD', 'DES', 'ES', 'EV', 'VLSI'].map(domainOf))
    .toEqual(['AIML', 'CDS', 'Software', 'Software', 'Core', 'Core', 'Core', 'Core']);
});
