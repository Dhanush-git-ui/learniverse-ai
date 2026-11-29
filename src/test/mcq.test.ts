import { describe, expect, it } from 'vitest';
import { getStableQuestionId, resolveCorrectOption } from '@/utils/mcq';

describe('MCQ data normalization', () => {
  it('resolves letter and option-label answer keys', () => {
    const options = ['Option A: first', 'Option B: second', 'Option C: third'];
    expect(resolveCorrectOption(options, 'B')).toBe(options[1]);
    expect(resolveCorrectOption(options, 'Option C')).toBe(options[2]);
  });

  it('preserves exact text answers and leaves unknown keys unresolved', () => {
    const options = ['First answer', 'Second answer'];
    expect(resolveCorrectOption(options, 'Second answer')).toBe(options[1]);
    expect(resolveCorrectOption(options, 'Z')).toBeUndefined();
  });

  it('namespaces question IDs by topic and uses an index fallback', () => {
    expect(getStableQuestionId('trees', 'mcq_1', 0)).toBe('trees:mcq_1');
    expect(getStableQuestionId('graphs', undefined, 2)).toBe('graphs:question-3');
  });
});
