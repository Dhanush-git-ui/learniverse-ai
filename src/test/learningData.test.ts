import { describe, expect, it } from 'vitest';
import { TOP_100_DIFFICULTY_COUNTS, TOP_100_QUESTIONS, TOP_100_QUESTION_COUNT } from '@/data/top100Data';

describe('Top 100 practice catalog', () => {
  it('reports totals from the published catalog', () => {
    expect(TOP_100_QUESTION_COUNT).toBe(TOP_100_QUESTIONS.length);
    expect(TOP_100_DIFFICULTY_COUNTS.Easy + TOP_100_DIFFICULTY_COUNTS.Medium + TOP_100_DIFFICULTY_COUNTS.Hard)
      .toBe(TOP_100_QUESTION_COUNT);
  });

  it('provides complete C++ and Java templates for character frequency', () => {
    const question = TOP_100_QUESTIONS.find((item) => item.title === 'Calculate Frequency of Characters in a String');
    expect(question?.boilerplate.cpp).toContain('vector<pair<string, int>> solve(string s)');
    expect(question?.boilerplate.java).toContain('List<List<Object>> solve(String s)');
  });
});
