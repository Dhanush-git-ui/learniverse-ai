/** The "AI Interview" navigation menu: anchored dropdown on desktop, grouped links on mobile. */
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
        className={`px-3 py-2 rounded-md font-sans text-sm font-medium whitespace-nowrap transition-[color,background-color] duration-150 ease-out flex items-center gap-1.5 ${
          active || open
            ? 'bg-blue-50 text-blue-800 font-semibold'
            : 'text-ink-700 hover:bg-blue-50/70 hover:text-blue-800'
        }`}
      >
        <Mic className="hidden lg:block w-4 h-4 text-blue-700" aria-hidden="true" />
        <span>AI Interview</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ease-out ${open ? 'rotate-180 text-blue-700' : 'text-ink-500'}`} aria-hidden="true" />
      </button>
      {open && (
        <div className="nav-pop absolute left-0 top-full mt-2 w-80 rounded-xl border border-ink-200 bg-white p-2 shadow-lg z-50 origin-top-left">
          <p className="px-3 pt-1 pb-2 font-sans text-xs font-semibold text-blue-700">
            {isAdmin ? 'Interview rounds and practice' : 'Practise with an AI interviewer'}
          </p>
          <ul className="space-y-0.5">
            {interviewMenuItems(isAdmin).map(item => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  className="flex items-start gap-3 rounded-md px-3 py-2.5 transition-colors duration-150 hover:bg-blue-50 group"
                >
                  <item.icon className="mt-0.5 w-4 h-4 flex-none text-blue-700" aria-hidden="true" />
                  <span>
                    <span className="block font-sans text-sm font-semibold text-ink-950 group-hover:text-blue-800">{item.label}</span>
                    <span className="block font-sans text-xs text-ink-600">{item.hint}</span>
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
    <div role="group" aria-labelledby="mobile-interview-title" className="pt-3 mt-2 border-t border-ink-200">
      <p id="mobile-interview-title" className={`flex items-center gap-2 px-3 pb-1.5 font-sans text-sm font-semibold ${active ? 'text-blue-700' : 'text-ink-600'}`}>
        <Mic className="w-4 h-4 text-blue-700" aria-hidden="true" />
        <span>AI Interview</span>
      </p>
      <div className="space-y-0.5">
        {interviewMenuItems(isAdmin).map(item => (
          <Link
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className="flex items-center gap-3 min-h-[44px] px-3 py-2 rounded-md font-sans text-base font-medium text-ink-800 hover:bg-blue-50 hover:text-blue-800 transition-colors"
          >
            <item.icon className="w-5 h-5 text-blue-700 flex-none" aria-hidden="true" />
            <span>{item.label}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
