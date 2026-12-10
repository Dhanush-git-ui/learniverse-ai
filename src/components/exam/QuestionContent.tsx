/** Question rendering for the student exam: stems, coding statements, charts, images and company badges. */
import { PieChart, Pie, Cell, BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { ShieldAlert } from 'lucide-react';
import type { Question } from '@/types/assessmentExam';

// ─── Chart auto-generation helpers ────────────────────────────────────────────

export type ChartType = 'pie' | 'bar' | 'line' | null;

export const PIE_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6', '#ec4899'];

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
    <div className="my-4 bg-slate-950 border border-slate-800 rounded-2xl p-4">
      <p className="text-[9px] uppercase tracking-wider text-slate-500 font-mono mb-3">Auto-generated chart</p>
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
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8 }} />
            <Bar dataKey="value" fill="#6366f1" radius={[4, 4, 0, 0]} />
          </BarChart>
        ) : (
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8 }} />
            <Line type="monotone" dataKey="value" stroke="#10b981" strokeWidth={2} dot={{ fill: '#10b981' }} />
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
      <div className="my-3 rounded-2xl overflow-hidden border border-slate-700 bg-slate-950 text-center">
        <img src={imgUrl} alt="Question diagram" className="max-h-64 mx-auto object-contain p-2" />
      </div>
    );
  }
  if (isCaseBased) {
    return (
      <div className="my-3 rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 p-4 text-center text-slate-500 text-xs font-mono">
        📊 Refer to the diagram / case data described in the question text above.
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
        <code key={i} className="bg-slate-900 text-blue-300 font-mono text-xs px-1.5 py-0.5 rounded-md border border-slate-800 font-semibold mx-0.5 shadow-sm">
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
              <div key={idx} className="bg-amber-950/20 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 font-mono font-bold text-xs uppercase tracking-wider">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  <span>Constraints</span>
                </div>
                <ul className="space-y-1.5 font-mono text-xs text-amber-200/90 pl-1">
                  {lines.map((line, lIdx) => (
                    <li key={lIdx} className="flex items-start gap-2">
                      <span className="text-amber-400 select-none">•</span>
                      <span>{renderFormattedInline(line.replace(/^-\s*/, ''))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          }

          if (lowerTitle.includes("input format")) {
            return (
              <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-blue-400 font-mono font-bold text-xs uppercase tracking-wider">
                  <span>📥 Input Format</span>
                </div>
                <div className="text-slate-300 text-xs leading-relaxed font-sans">
                  {renderFormattedInline(sec.content)}
                </div>
              </div>
            );
          }

          if (lowerTitle.includes("output format")) {
            return (
              <div key={idx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-400 font-mono font-bold text-xs uppercase tracking-wider">
                  <span>📤 Output Format</span>
                </div>
                <div className="text-slate-300 text-xs leading-relaxed font-sans">
                  {renderFormattedInline(sec.content)}
                </div>
              </div>
            );
          }

          return (
            <div key={idx} className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
              <h3 className="font-extrabold text-base md:text-lg text-white flex items-center gap-2">
                📌 {sec.title}
              </h3>
              <div className="text-slate-200 text-sm md:text-base leading-relaxed space-y-2 font-sans select-text">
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
    <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
      <div className="text-slate-200 text-sm md:text-base leading-relaxed font-sans select-text">
        {renderFormattedInline(rawText)}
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
                <div className="flex items-center justify-between bg-slate-900 border-t border-x border-slate-800 px-4 py-1.5 rounded-t-xl text-[11px] font-mono font-bold text-slate-400">
                  <span>CODE SNIPPET</span>
                  <span className="text-emerald-400 font-mono">C / C++</span>
                </div>
                <pre className="bg-slate-950 border border-slate-800 p-4 rounded-b-xl font-mono text-sm text-emerald-400 overflow-x-auto leading-relaxed shadow-inner">
                  <code>{lines}</code>
                </pre>
              </div>
            );
          }
          return part.trim() ? <p key={idx} className="font-extrabold text-lg md:text-xl text-slate-900 whitespace-pre-wrap leading-relaxed">{part.trim()}</p> : null;
        })}
      </div>
    );
  }
  return <p className="font-extrabold text-lg md:text-xl text-slate-900 whitespace-pre-wrap leading-relaxed">{stemText}</p>;
};
