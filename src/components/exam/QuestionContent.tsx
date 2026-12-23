/** Question rendering for the student exam: stems, coding statements, charts, images and company badges. */
import { PieChart, Pie, Cell, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { ShieldAlert } from 'lucide-react';
import type { Question } from '@/types/assessmentExam';

// ─── Chart auto-generation helpers ────────────────────────────────────────────

export type ChartType = 'pie' | 'bar' | 'line' | null;

export const PIE_COLORS = ['#4553C8', '#36794D', '#E7B923', '#D2432B', '#4553C8', '#8b5cf6', '#D2432B'];

/** Detect if a question text describes a chart, and what kind */
export const detectChartType = (text: string): ChartType => {
  const lower = text.toLowerCase();
  if (/pie\s*chart|donut\s*chart|pie\s*graph/.test(lower)) return 'pie';
  if (/bar\s*(chart|graph)|histogram|column\s*chart/.test(lower)) return 'bar';
  if (/line\s*(chart|graph)|trend\s*(chart|graph)|time\s*series/.test(lower)) return 'line';
  return null;
};

export interface ChartDataPoint { name: string; value: number; }

/** Attempt to extract { name, value } data points from a question string.
 *  Looks for patterns like "Category: 30%", "Category - 45", "Category = 12", etc.
 */
export const extractChartData = (text: string): ChartDataPoint[] => {
  const results: ChartDataPoint[] = [];
  // Pattern 1: "Label: 35%" or "Label: 35"
  const pattern1 = /([A-Za-z][A-Za-z\s]{0,25}?)[\s:–\-=]+(\d+(?:\.\d+)?)\s*%?/g;
  let m: RegExpExecArray | null;
  while ((m = pattern1.exec(text)) !== null) {
    const name = m[1].trim();
    const value = parseFloat(m[2]);
    if (name.length > 1 && value > 0 && !results.find(r => r.name === name)) {
      results.push({ name, value });
    }
  }
  // Deduplicate and cap at 8 entries
  return results.slice(0, 8);
};

export interface AutoChartProps { questionText: string; }

export const AutoChart = ({ questionText }: AutoChartProps) => {
  const chartType = detectChartType(questionText);
  const data = extractChartData(questionText);
  if (!chartType || data.length < 2) return null;

  return (
    <div className="my-4 bg-white border border-ink-200 rounded-lg p-4">
      <p className="text-xs font-medium text-ink-600 font-mono mb-3">Chart</p>
      <ResponsiveContainer width="100%" height={220}>
        {chartType === 'pie' ? (
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, value }) => `${name}: ${value}`}>
              {data.map((_, idx) => <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />)}
            </Pie>
            <Tooltip />
          </PieChart>
        ) : chartType === 'bar' ? (
          <BarChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
            <XAxis dataKey="name" tick={{ fill: '#475569', fontSize: 11 }} />
            <YAxis tick={{ fill: '#475569', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 8 }} />
            <Bar dataKey="value" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
          </BarChart>
        ) : (
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
            <XAxis dataKey="name" tick={{ fill: '#475569', fontSize: 11 }} />
            <YAxis tick={{ fill: '#475569', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: 8 }} />
            <Line type="monotone" dataKey="value" stroke="#1D4ED8" strokeWidth={2} dot={{ fill: '#1D4ED8' }} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
};

// ─── Pictorial / case-based question image renderer ───────────────────────────

export interface QuestionImageProps {
  question: Question & { case_image?: string; diagram_url?: string; image_url?: string; question_type?: string; };
}
export const QuestionImage = ({ question }: QuestionImageProps) => {
  const imgUrl = question.case_image || question.diagram_url || question.image_url;
  const isCaseBased = question.question_type === 'case_based' ||
    /\bcase\b.*\bfollowing\b|\brefer.*\bfigure\b|\bdiagram\b|\bshown.*\bbelow\b/i.test(question.question);

  if (imgUrl) {
    return (
      <div className="my-3 rounded-lg overflow-hidden border border-ink-200 bg-paper-card text-center">
        <img src={imgUrl} alt="Question diagram" className="max-h-64 mx-auto object-contain p-2" />
      </div>
    );
  }
  if (isCaseBased) {
    return (
      <div className="my-3 rounded-lg border border-dashed border-ink-300 bg-paper-card p-4 text-center text-ink-600 text-xs font-mono">
        Refer to the diagram / case data described in the question text above.
      </div>
    );
  }
  return null;
};

// Extract company badges from question metadata
export const getQuestionCompanyTags = (q?: Question): string[] => {
  if (!q) return ["TCS", "Infosys", "Wipro"];
  const list: string[] = [];
  const knownCompanies = ["TCS", "Infosys", "Wipro", "Accenture", "Capgemini", "Cognizant", "HCL", "Deloitte", "IBM", "Tech Mahindra", "Genpact", "Amazon"];

  const addIfValid = (val: any) => {
    if (!val) return;
    if (Array.isArray(val)) {
      val.forEach((item: any) => {
        if (typeof item === 'string' && knownCompanies.includes(item) && !list.includes(item)) {
          list.push(item);
        }
      });
    } else if (typeof val === 'string') {
      if (knownCompanies.includes(val) && !list.includes(val)) {
        list.push(val);
      } else {
        try {
          addIfValid(JSON.parse(val));
        } catch (_) {
          // Ignore malformed legacy company tags and continue with other values.
        }
      }
    }
  };

  addIfValid(q.company_tags);
  addIfValid(q.companyTags);
  addIfValid(q.tags);

  if (list.length === 0) {
    const defaults = ["TCS", "Infosys", "Wipro"];
    const hash = q.id ? (q.id.charCodeAt(0) + (q.id.charCodeAt(q.id.length - 1) || 0)) % defaults.length : 0;
    return [defaults[hash], defaults[(hash + 1) % defaults.length]];
  }
  return list;
};

// Helper to render inline code backticks `code` nicely
export const renderFormattedInline = (text: string) => {
  if (!text) return null;
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="bg-blue-50 text-blue-800 font-mono text-xs px-1.5 py-0.5 rounded border border-blue-200 font-semibold mx-0.5">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
};

// Render structured sections for coding problem statements (Problem Statement, Constraints, Input/Output Format)
export const renderCodingProblemStatement = (rawText: string) => {
  if (!rawText) return null;

  if (rawText.includes('###')) {
    const sections: { title: string; content: string }[] = [];
    const parts = rawText.split(/(###\s*[^\n#]+)/g);
    
    let currentTitle = "Problem Statement";
    let currentContent = "";

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim();
      if (!p) continue;
      if (p.startsWith('###')) {
        if (currentContent.trim()) {
          sections.push({ title: currentTitle, content: currentContent.trim() });
        }
        currentTitle = p.replace(/^###\s*/, '').trim();
        currentContent = "";
      } else {
        currentContent += (currentContent ? "\n" : "") + p;
      }
    }
    if (currentContent.trim()) {
      sections.push({ title: currentTitle, content: currentContent.trim() });
    }

    return (
      <div className="space-y-4">
        {sections.map((sec, idx) => {
          const lowerTitle = sec.title.toLowerCase();

          if (lowerTitle.includes("constraint")) {
            const lines = sec.content.split('\n').map(l => l.trim()).filter(Boolean);
            return (
              <div key={idx} className="bg-mark-50 border border-mark-300 rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2 text-ink-900 font-mono font-semibold text-xs">
                  <ShieldAlert className="w-4 h-4 text-blue-700" />
                  <span>Constraints</span>
                </div>
                <ul className="space-y-1.5 font-mono text-xs text-ink-800 pl-1">
                  {lines.map((line, lIdx) => (
                    <li key={lIdx} className="flex items-start gap-2">
                      <span className="text-blue-700 select-none">•</span>
                      <span>{renderFormattedInline(line.replace(/^-\s*/, ''))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          }

          if (lowerTitle.includes("input format")) {
            return (
              <div key={idx} className="bg-paper-card border border-ink-200 rounded-lg p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-blue-700 font-mono font-semibold text-xs">
                  <span>Input Format</span>
                </div>
                <div className="text-ink-800 text-xs leading-relaxed font-sans">
                  {renderFormattedInline(sec.content)}
                </div>
              </div>
            );
          }

          if (lowerTitle.includes("output format")) {
            return (
              <div key={idx} className="bg-paper-card border border-ink-200 rounded-lg p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-tick-700 font-mono font-semibold text-xs">
                  <span>Output Format</span>
                </div>
                <div className="text-ink-800 text-xs leading-relaxed font-sans">
                  {renderFormattedInline(sec.content)}
                </div>
              </div>
            );
          }

          return (
            <div key={idx} className="bg-white border border-ink-200 rounded-lg p-5 space-y-3">
              <h3 className="font-heading font-semibold text-base md:text-lg text-ink-950 flex items-center gap-2">
                {sec.title}
              </h3>
              <div className="text-ink-800 text-sm md:text-base leading-relaxed space-y-2 font-sans select-text">
                {sec.content.split('\n\n').map((para, pIdx) => (
                  <p key={pIdx}>{renderFormattedInline(para)}</p>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="bg-white border border-ink-200 rounded-lg p-5 space-y-3">
      <div className="text-ink-900 text-sm md:text-base leading-relaxed font-sans select-text space-y-3">
        {rawText.trim().split(/\n\s*\n/).map((block, index) => {
          // Uploaded questions put each of these labels on its own line above its text.
          const labelled = block.match(/^(Input Format|Output Format|Constraints)\n([\s\S]+)$/);
          return (
            <div key={index}>
              {labelled && <h4 className="font-semibold text-ink-950">{labelled[1]}</h4>}
              <p className="whitespace-pre-line">{renderFormattedInline(labelled ? labelled[2] : block)}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Render formatted code blocks inside question stems (e.g. CS Fundamentals output prediction)
export const renderQuestionStem = (stemText: string) => {
  if (!stemText) return null;
  
  let formattedText = stemText;
  
  // Auto-convert inline code snippets or code blocks enclosed in single backticks
  if (!formattedText.includes('```')) {
    const codePatterns = [
      /`+(void\s+[\s\S]+?)`+/i,
      /`+(int\s+[\s\S]+?)`+/i,
      /`+(def\s+[\s\S]+?)`+/i,
      /`+(class\s+[\s\S]+?)`+/i,
      /`+([\s\S]*?(?:computeLPS|printf|cout|System\.out|struct|#include)[\s\S]*?)`+/i
    ];
    for (const pat of codePatterns) {
      if (pat.test(formattedText)) {
        formattedText = formattedText.replace(pat, (_match, codeContent) => {
          const prettyCode = codeContent
            .replace(/;\s*/g, ';\n')
            .replace(/\{\s*/g, '{\n  ')
            .replace(/\}\s*/g, '\n}\n');
          return `\n\`\`\`cpp\n${prettyCode.trim()}\n\`\`\`\n`;
        });
        break;
      }
    }
  }

  if (formattedText.includes('```')) {
    const parts = formattedText.split(/(```[\s\S]*?```)/g);
    return (
      <div className="space-y-3">
        {parts.map((part, idx) => {
          if (part.startsWith('```')) {
            const lines = part.replace(/^```[a-zA-Z]*\n?/, '').replace(/```$/, '').trim();
            return (
              <div key={idx} className="my-3">
                <div className="flex items-center justify-between bg-blue-950 border-t border-x border-blue-900 px-4 py-1.5 rounded-t-md text-xs font-mono font-semibold text-blue-200">
                  <span>Code snippet</span>
                  <span className="text-emerald-300 font-mono">C / C++</span>
                </div>
                <pre className="bg-[#0B1736] border border-blue-900 p-4 rounded-b-md font-mono text-sm text-blue-50 overflow-x-auto leading-relaxed">
                  <code>{lines}</code>
                </pre>
              </div>
            );
          }
          return part.trim() ? <p key={idx} className="font-heading font-semibold text-lg md:text-xl text-ink-950 whitespace-pre-wrap leading-relaxed">{part.trim()}</p> : null;
        })}
      </div>
    );
  }
  return <p className="font-heading font-semibold text-lg md:text-xl text-ink-950 whitespace-pre-wrap leading-relaxed">{stemText}</p>;
};
