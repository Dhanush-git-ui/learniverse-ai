import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { renderCodingProblemStatement } from '@/components/exam/QuestionContent';

it('shows an uploaded coding question as separate labelled parts', () => {
  render(<>{renderCodingProblemStatement(
    'Sum of Two\n\nAdd two integers.\n\nInput Format\nFirst line: A.\nSecond line: B.\n\nOutput Format\nPrint the sum.\n\nConstraints\n1 <= A, B <= 100',
  )}</>);
  expect(screen.getAllByRole('heading').map(heading => heading.textContent))
    .toEqual(['Input Format', 'Output Format', 'Constraints']);
  expect(screen.getByText('Sum of Two')).toBeInTheDocument();
  const input = screen.getByText(/First line: A\./);
  expect(input.textContent).toBe('First line: A.\nSecond line: B.');
  expect(input).toHaveClass('whitespace-pre-line');
});
