import React, { useEffect, useRef, useState } from 'react';
import { Glyph } from '@/components/brand/Wordmark';
import {
  HelpCircle,
  ChevronDown,
  LogOut,
  Home as HomeIcon,
  BookOpen,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';

interface AdminNavbarProps {
  userName?: string;
  onNavigateHome?: () => void;
  activeNav?: 'home' | 'company' | 'questions' | 'students' | 'readiness';
  onNavChange?: (tab: 'home' | 'company' | 'questions') => void;
}

export const AdminNavbar: React.FC<AdminNavbarProps> = ({
  userName = 'Admin',
  onNavigateHome,
  activeNav = 'home',
  onNavChange,
}) => {
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isProfileMenuOpen && !isHelpModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsProfileMenuOpen(false);
        setIsHelpModalOpen(false);
      }
    };
    const onClickOutside = (event: MouseEvent) => {
      if (isProfileMenuOpen && !profileRef.current?.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [isProfileMenuOpen, isHelpModalOpen]);

  return (
    <>
      <header className="w-full bg-white/95 backdrop-blur-md border-b border-ink-200 sticky top-0 z-40 px-4 sm:px-8 flex flex-wrap items-center justify-between gap-3 min-h-[64px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-8 min-w-0">
          <button
            type="button"
            onClick={() => {
              onNavChange?.('home');
              onNavigateHome?.();
            }}
            className="flex items-center gap-2.5 select-none rounded-md py-1 text-left transition-opacity hover:opacity-85"
          >
            <Glyph className="w-7 h-7 flex-none" />
            <span className="flex items-center gap-2">
              <span className="font-display text-[22px] font-semibold tracking-[-0.025em] leading-none text-ink-950">
                Learniverse
              </span>
              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-sans text-xs font-semibold text-blue-800">
                Admin
              </span>
            </span>
          </button>

          <nav aria-label="Admin navigation" className="flex items-center gap-2 sm:gap-4 text-sm font-medium">
            <button
              type="button"
              onClick={() => onNavChange?.('home')}
              className={`min-h-[40px] px-3 rounded-md transition-colors ${
                activeNav === 'home'
                  ? 'bg-blue-50 font-semibold text-blue-800'
                  : 'text-ink-600 hover:bg-blue-50/70 hover:text-blue-800'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavChange?.('company')}
              className={`min-h-[40px] px-3 rounded-md transition-colors ${
                activeNav === 'company'
                  ? 'bg-blue-50 font-semibold text-blue-800'
                  : 'text-ink-600 hover:bg-blue-50/70 hover:text-blue-800'
              }`}
            >
              Company-Based
            </button>
            <button
              type="button"
              onClick={() => onNavChange?.('questions')}
              className={`min-h-[40px] px-3 rounded-md transition-colors ${
                activeNav === 'questions'
                  ? 'bg-blue-50 font-semibold text-blue-800'
                  : 'text-ink-600 hover:bg-blue-50/70 hover:text-blue-800'
              }`}
            >
              My Questions
            </button>
            <Link
              to="/admin/students"
              aria-current={activeNav === 'students' ? 'page' : undefined}
              className={`inline-flex items-center min-h-[40px] px-3 rounded-md transition-colors ${
                activeNav === 'students'
                  ? 'bg-blue-50 font-semibold text-blue-800'
                  : 'text-ink-600 hover:bg-blue-50/70 hover:text-blue-800'
              }`}
            >
              Students
            </Link>
            <Link
              to="/admin/readiness"
              aria-current={activeNav === 'readiness' ? 'page' : undefined}
              className={`inline-flex items-center min-h-[40px] px-3 rounded-md transition-colors ${
                activeNav === 'readiness'
                  ? 'bg-blue-50 font-semibold text-blue-800'
                  : 'text-ink-600 hover:bg-blue-50/70 hover:text-blue-800'
              }`}
            >
              Readiness
            </Link>
            <Link
              to="/admin/interviews"
              className="inline-flex items-center min-h-[40px] px-3 rounded-md text-ink-600 hover:bg-blue-50/70 hover:text-blue-800 transition-colors"
            >
              AI Interviews
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setIsHelpModalOpen(true)}
            aria-label="Open assessment suite help"
            title="Help & Guides"
            className="inline-flex items-center justify-center w-10 h-10 text-blue-700 hover:text-blue-800 rounded-md hover:bg-blue-50 transition-colors"
          >
            <HelpCircle className="w-5 h-5" aria-hidden="true" />
          </button>

          <div ref={profileRef} className="relative pl-3 border-l border-ink-200">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={isProfileMenuOpen}
              onClick={() => setIsProfileMenuOpen(v => !v)}
              className="flex items-center gap-2 min-h-[40px] px-2 rounded-md text-sm font-medium text-ink-800 hover:bg-blue-50/60 transition-colors"
            >
              <div className="w-7 h-7 rounded-full bg-blue-700 text-white flex items-center justify-center font-sans font-bold text-xs">
                {(userName.charAt(0) || 'A').toUpperCase()}
              </div>
              <span className="hidden sm:inline font-semibold text-xs sm:text-sm text-ink-900">{userName}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-ink-500 transition-transform duration-150 ${isProfileMenuOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {isProfileMenuOpen && (
              <div className="absolute right-0 top-full mt-2 w-56 bg-white border border-ink-200 rounded-xl shadow-lg py-1.5 z-50 text-xs font-medium text-ink-700 origin-top-right animate-scale-in">
                <div className="px-4 py-2.5 border-b border-ink-200 mb-1">
                  <div className="font-semibold text-ink-950 text-sm">{userName}</div>
                  <div className="text-xs text-ink-500">admin@learniverse.ai</div>
                </div>

                <Link
                  to="/"
                  onClick={() => setIsProfileMenuOpen(false)}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-blue-50 hover:text-blue-800 text-ink-700"
                >
                  <HomeIcon className="w-4 h-4 text-ink-500" aria-hidden="true" />
                  <span>Learniverse Main App</span>
                </Link>

                <Link
                  to="/assessment"
                  onClick={() => setIsProfileMenuOpen(false)}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-blue-50 hover:text-blue-800 text-ink-700"
                >
                  <BookOpen className="w-4 h-4 text-ink-500" aria-hidden="true" />
                  <span>Candidate Portal</span>
                </Link>

                <div className="border-t border-ink-200 my-1" />

                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem('learniverse_admin_authed');
                    window.location.href = '/';
                  }}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 hover:bg-redpen-50 text-redpen-700 text-left"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>Exit Admin Hub</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {isHelpModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-help-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-950/45 animate-fade-in"
        >
          <div className="bg-white max-w-md w-full rounded-xl p-6 shadow-xl border border-ink-200">
            <div className="flex items-center justify-between mb-4">
              <h3 id="admin-help-title" className="font-heading text-lg font-semibold text-ink-950 flex items-center gap-2">
                <Glyph className="w-5 h-5" />
                <span>Learniverse Assessment Suite Help</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsHelpModalOpen(false)}
                aria-label="Close help dialog"
                className="inline-flex items-center justify-center w-8 h-8 rounded-md text-ink-500 hover:bg-blue-50 hover:text-ink-950 transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-sm text-ink-600 leading-relaxed">
              <p>
                <strong className="text-ink-950">Role-Based Assessments:</strong> Select from pre-configured technology roles with curated sections and question banks.
              </p>
              <p>
                <strong className="text-ink-950">Job description templates:</strong> Match the role to a starting template and choose approved questions.
              </p>
              <p>
                <strong className="text-ink-950">Section Details:</strong> Drill into any section to adjust topic pools, difficulties, question counts, or add proprietary questions from "My Questions".
              </p>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setIsHelpModalOpen(false)}
                className="btn-primary !min-h-[40px] !px-4 !text-sm"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
