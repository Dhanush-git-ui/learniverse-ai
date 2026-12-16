/** Starter code shown in the exam editor for a coding question. */
import type { Question } from '@/types/assessmentExam';

export const getParamsFromExample = (inputStr: string): string[] => {
  if (!inputStr) return ['nums'];
  const matches = Array.from(inputStr.matchAll(/(\w+)\s*=/g));
  if (matches.length > 0) {
    return matches.map(m => m[1]);
  }
  return ['nums'];
};

// Helper to generate default templates
export const getDefaultCodeTemplate = (q: Question, lang: string): string => {
  if (q.server_graded) {
    return `${lang === 'python' ? '#' : '//'} Read from standard input and print your answer.\n`;
  }
  const params = getParamsFromExample(q.examples?.[0]?.input || '');
  const paramStr = params.join(', ');
  const title = q.topic || 'Solution';

  if (lang === 'python') {
    return `# Solution for ${title}\ndef solve(${paramStr}):\n    # Write your solution here\n    pass`;
  } else if (lang === 'cpp') {
    const cppParams = params.map(param => {
      if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
      if (param.toLowerCase().includes('head')) return `ListNode* ${param}`;
      return `vector<int>& ${param}`;
    }).join(', ');
    const cppReturnType = title.toLowerCase().includes('cycle') ? 'bool' : title.toLowerCase().includes('sum') ? 'int' : 'vector<int>';
    return `// Solution for ${title}\n#include <iostream>\n#include <vector>\nusing namespace std;\n\n${cppReturnType} solve(${cppParams}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`;
  } else if (lang === 'java') {
    const javaParams = params.map(param => {
      if (param.toLowerCase().includes('target') || param === 'k' || param === 'val') return `int ${param}`;
      if (param.toLowerCase().includes('head')) return `ListNode ${param}`;
      return `int[] ${param}`;
    }).join(', ');
    const javaReturnType = title.toLowerCase().includes('cycle') ? 'boolean' : title.toLowerCase().includes('sum') ? 'int' : 'int[]';
    return `// Solution for ${title}\nimport java.util.*;\nclass Solution {\n    public ${javaReturnType} solve(${javaParams}) {\n        // Write your solution here\n        return ${params[0] || 'nums'};\n    }\n}`;
  } else {
    return `// Solution for ${title}\nfunction solve(${paramStr}) {\n    // Write your solution here\n    return ${params[0] || 'nums'};\n}`;
  }
};
