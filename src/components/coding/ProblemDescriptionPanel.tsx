import AlgorithmStepPanel from './AlgorithmStepPanel';

interface Example {
  input: string;
  output: string;
  explanation?: string;
}

interface Challenge {
  title: string;
  difficulty: string;
  statement: string;
  examples: Example[];
  constraints?: string[];
}

interface ProblemDescriptionPanelProps {
  challenge: Challenge;
  algorithmText?: string;
  setAlgorithmText?: (text: string) => void;
  timeComplexity?: string;
  setTimeComplexity?: (tc: string) => void;
  spaceComplexity?: string;
  setSpaceComplexity?: (sc: string) => void;
}

export default function ProblemDescriptionPanel({ 
  challenge,
  algorithmText = '',
  setAlgorithmText,
  timeComplexity = '',
  setTimeComplexity,
  spaceComplexity = '',
  setSpaceComplexity
}: ProblemDescriptionPanelProps) {
  if (!challenge) return null;

  return (
    <div className="space-y-6 text-ink-800 select-text">
      {/* Step 1: Algorithm Section */}
      {setAlgorithmText && (
        <AlgorithmStepPanel
          algorithmText={algorithmText}
          setAlgorithmText={setAlgorithmText}
          timeComplexity={timeComplexity}
          setTimeComplexity={setTimeComplexity}
          spaceComplexity={spaceComplexity}
          setSpaceComplexity={setSpaceComplexity}
        />
      )}

      {/* Description statement */}
      <div className="text-sm leading-relaxed whitespace-pre-wrap font-sans text-ink-900 bg-white border border-ink-200 rounded-md p-4">
        {challenge.statement}
      </div>

      {/* Examples */}
      <div className="space-y-3">
        <h4 className="font-heading font-semibold text-sm text-ink-900">Examples</h4>
        {challenge.examples?.map((ex, idx) => (
          <div
            key={idx}
            className="bg-white border border-ink-200 rounded-md p-4 font-mono text-xs space-y-2"
          >
            <p className="text-blue-700 font-semibold">Example {idx + 1}</p>
            <div className="space-y-1.5 pl-3 border-l-2 border-blue-200">
              <p>
                <strong className="text-ink-600">Input:</strong>{' '}
                <span className="text-ink-900">{ex.input}</span>
              </p>
              <p>
                <strong className="text-ink-600">Output:</strong>{' '}
                <span className="text-tick-700 font-semibold">{ex.output}</span>
              </p>
              {ex.explanation && (
                <p className="text-ink-600 font-sans leading-relaxed mt-1">
                  <strong className="text-ink-700">Explanation:</strong> {ex.explanation}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Constraints */}
      {challenge.constraints && challenge.constraints.length > 0 && (
        <div className="space-y-2.5 pt-2">
          <h4 className="font-heading font-semibold text-sm text-ink-900">Constraints</h4>
          <ul className="space-y-2 pl-4 list-disc text-xs text-ink-700">
            {challenge.constraints.map((c, idx) => (
              <li key={idx} className="leading-relaxed">
                <code className="bg-white text-blue-800 px-1.5 py-0.5 rounded border border-ink-200 font-mono text-xs">
                  {c}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
