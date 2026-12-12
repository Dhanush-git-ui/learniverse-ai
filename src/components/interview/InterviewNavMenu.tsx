/** The "AI Interview" section of the site navbar: a dropdown on desktop, a labelled group in the phone menu. */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Briefcase, CalendarClock, ChevronDown, Code2, FileText, History, MessageSquare, Mic } from 'lucide-react';

type Item = { to: string; label: string; hint: string; icon: typeof Mic };

function interviewMenuItems(isAdmin: boolean): Item[] {
  const practice: Item[] = [
    { to: '/interview?type=technical', label: 'Technical round', hint: 'DSA, CS basics and live coding', icon: Code2 },
    { to: '/interview?type=hr', label: 'HR and behavioural', hint: 'Tell me about yourself, STAR answers', icon: MessageSquare },
    { to: '/interview?type=resume', label: 'Resume based', hint: 'Questions on your own projects', icon: FileText },
    { to: '/interview?type=company', label: 'Company specific', hint: 'TCS, Infosys, Amazon and more', icon: Briefcase },
  ];
  return isAdmin
    ? [{ to: '/admin/interviews', label: 'Schedule rounds', hint: 'Create a round, share the link, see results', icon: CalendarClock }, ...practice]
    : [...practice, { to: '/interview#past', label: 'My interview reports', hint: 'Scores and feedback from past interviews', icon: History }];
}

function useInterviewActive() {
  const { pathname } = useLocation();
  return pathname.startsWith('/interview') || pathname.startsWith('/admin/interviews');
}

export function InterviewNavMenu({ isAdmin }: { isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const active = useInterviewActive();
  const location = useLocation();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className={`px-3 py-2 rounded-xl text-xs lg:text-sm font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
          active || open ? 'text-ink-950 [background:linear-gradient(transparent_58%,#FCE57A_58%,#FCE57A_86%,transparent_86%)]' : 'text-ink-600 hover:text-ink-950 hover:[background:linear-gradient(transparent_58%,#FFF2B3_58%,#FFF2B3_86%,transparent_86%)]'
        }`}
      >
        <Mic className="hidden lg:block w-4 h-4 text-blue-600" />
        <span>AI Interview</span>
        <ChevronDown className={`w-3.5 h-3.5 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="nav-pop absolute left-0 top-full mt-2 w-80 rounded-lg border border-ink-900 bg-paper-card p-1.5 shadow-press z-50 origin-top-left">
          <p className="px-3 pt-1 pb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            {isAdmin ? 'Interview rounds and practice' : 'Practise with an AI interviewer'}
          </p>
          <ul>
            {interviewMenuItems(isAdmin).map(item => (
              <li key={item.to}>
                <Link to={item.to} className="flex items-start gap-3 rounded-md px-3 py-2 hover:bg-mark-100 transition-colors duration-150">
                  <item.icon className="mt-0.5 w-4 h-4 flex-none text-slate-500" />
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{item.label}</span>
                    <span className="block text-xs text-slate-500">{item.hint}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <style>{`
        .nav-pop { animation: nav-pop 160ms cubic-bezier(0.23,1,0.32,1); }
        @keyframes nav-pop { from { opacity: 0; transform: scale(0.96) translateY(-2px); } }
      `}</style>
    </div>
  );
}

export function InterviewMobileSection({ isAdmin, onNavigate }: { isAdmin: boolean; onNavigate: () => void }) {
  const active = useInterviewActive();
  return (
    <div role="group" aria-labelledby="mobile-interview-title" className="pt-2 mt-2 border-t border-slate-100">
      <p id="mobile-interview-title" className={`flex items-center gap-2 px-3.5 pb-1 text-xs font-semibold uppercase tracking-wide ${active ? 'text-blue-700' : 'text-slate-500'}`}>
        <Mic className="w-4 h-4" />AI Interview
      </p>
      {interviewMenuItems(isAdmin).map(item => (
        <Link key={item.to} to={item.to} onClick={onNavigate}
              className="flex items-center gap-3 px-3.5 py-2 rounded-xl text-base font-medium text-slate-700 hover:bg-slate-50">
          <item.icon className="w-5 h-5 text-slate-500" />
          <span>{item.label}</span>
        </Link>
      ))}
      <div className="mt-2 border-b border-slate-100" />
    </div>
  );
}
