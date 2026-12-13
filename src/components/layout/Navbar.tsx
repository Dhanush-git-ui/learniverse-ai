import { useState, useEffect } from 'react';
import { Wordmark } from '@/components/brand/Wordmark';
import { InterviewMobileSection, InterviewNavMenu } from '@/components/interview/InterviewNavMenu';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ExternalLink,
  Menu,
  X,
  GraduationCap,
  LogOut,
  Flame,
  LayoutDashboard,
  Home,
  Info,
  HelpCircle,
  BookOpen,
  Code2,
  Award,
  Building2,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HitamLoginModal } from '@/components/auth/HitamLoginModal';
import { logoutAuthSession } from '@/utils/apiAuth';
import { HitamStudentDemographics } from '@/utils/hitamParser';
import { displayStudentId } from '@/utils/studentIdentity';

const Navbar = () => {
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [student, setStudent] = useState<HitamStudentDemographics | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [streakCount, setStreakCount] = useState<number | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const syncStudentState = () => {
    let currentAdmin = false;

    try {
      const savedUser = localStorage.getItem('learniverse_user');
      if (savedUser) {
        const u = JSON.parse(savedUser);
        if (u.role === 'admin' || u.is_admin) currentAdmin = true;
      }
    } catch {
      // Invalid persisted user payload is treated as signed out.
    }

    try {
      const saved = localStorage.getItem('learniverse_student');
      if (saved) {
        const parsed = JSON.parse(saved);
        setStudent(parsed);
        if (parsed.is_admin || parsed.role === 'admin') currentAdmin = true;
      } else {
        setStudent(null);
      }
    } catch {
      setStudent(null);
    }

    setIsAdmin(currentAdmin);

    try {
      const rawStreak = localStorage.getItem('learniverse_streak');
      if (rawStreak) {
        const parsed = JSON.parse(rawStreak);
        setStreakCount(parsed.current_streak || 1);
      } else {
        setStreakCount(1);
      }
    } catch {
      setStreakCount(1);
    }
  };

  useEffect(() => {
    syncStudentState();

    const handleAuthChange = () => syncStudentState();
    window.addEventListener('storage', handleAuthChange);
    window.addEventListener('learniverse_auth_change', handleAuthChange);

    return () => {
      window.removeEventListener('storage', handleAuthChange);
      window.removeEventListener('learniverse_auth_change', handleAuthChange);
    };
  }, [location.pathname]);

  const handleLogout = () => {
    logoutAuthSession();
    setStudent(null);
    setIsAdmin(false);
    navigate('/');
  };

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const isActive = (path: string) => location.pathname === path;

  const getStudentInfo = () => {
    if (!student && !isAdmin) return null;
    const s = (student || {}) as Record<string, any>;

    if (isAdmin || s.is_admin || s.role === 'admin') {
      return {
        roll: 'ADMIN',
        name: 'Admin',
        branch: 'Super Admin',
        fullBranch: 'Placement cell administrator',
        year: 'Admin Console',
        initial: 'A',
        isAdmin: true,
      };
    }

    const roll = displayStudentId(s) || 'Student';
    const name = s.name || s.student_name || s.fullName || roll;
    const branchName = s.branchName || s.branch_name || '';
    const branchCode = s.branchCode || s.branch_code || '';
    const currentYear = s.currentStudyYear || s.current_study_year || '';

    let displayBranch = branchCode;
    if (branchCode === '66') displayBranch = 'CSM';
    else if (branchCode === '67') displayBranch = 'CSD';
    else if (branchCode === '05') displayBranch = 'CSE';
    else if (branchCode === '04') displayBranch = 'ECE';
    else if (branchCode === '03') displayBranch = 'MECH';
    else if (branchCode === '02') displayBranch = 'EEE';
    else if (branchName) {
      if (branchName.includes('AI')) displayBranch = 'CSM';
      else if (branchName.includes('Data')) displayBranch = 'CSD';
      else if (branchName.includes('Computer')) displayBranch = 'CSE';
      else displayBranch = branchName.split(' ')[0];
    }

    return {
      roll,
      name,
      branch: displayBranch || 'HITAM',
      fullBranch: branchName || 'HITAM Student',
      year: currentYear,
      initial: (name.charAt(0) || 'S').toUpperCase(),
      isAdmin: false,
    };
  };

  const studentInfo = getStudentInfo();

  const navLinkClass = (active: boolean) =>
    `px-3 py-2 rounded-md whitespace-nowrap font-sans text-sm font-medium transition-[color,background-color] duration-150 ease-out ${
      active
        ? 'bg-blue-50 text-blue-800 font-semibold'
        : 'text-ink-700 hover:bg-blue-50/70 hover:text-blue-800'
    }`;

  const mobileLinkClass = (active: boolean) =>
    `flex items-center gap-3 min-h-[44px] px-3 py-2 rounded-md font-sans text-base font-medium transition-colors ${
      active
        ? 'bg-blue-50 text-blue-800 font-semibold'
        : 'text-ink-800 hover:bg-blue-50/70 hover:text-blue-800'
    }`;

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-50 transition-[background-color,border-color,box-shadow] duration-200 ease-out ${
          scrolled || mobileMenuOpen
            ? 'bg-white/95 backdrop-blur-md border-b border-ink-200 shadow-2xs'
            : 'bg-white border-b border-ink-200/80'
        }`}
      >
        <div className="w-full max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 gap-4">
            <Link
              to={isAdmin ? '/assessment?admin=true' : student ? '/dashboard' : '/'}
              className="press flex items-center shrink-0"
              aria-label="Learniverse home"
            >
              <Wordmark />
            </Link>

            <nav aria-label="Main navigation" className="hidden md:flex items-center gap-1 lg:gap-1.5">
              {student ? (
                <>
                  <Link
                    to={isAdmin ? '/assessment?admin=true' : '/dashboard'}
                    className={navLinkClass(
                      isAdmin
                        ? isActive('/assessment') && location.search.includes('admin=true')
                        : isActive('/dashboard')
                    )}
                  >
                    {isAdmin ? 'Admin Console' : 'Dashboard'}
                  </Link>

                  <Link to="/topics" className={navLinkClass(isActive('/topics') || location.pathname.startsWith('/topics/'))}>
                    Learn
                  </Link>

                  <Link to="/top-100-codes" className={navLinkClass(isActive('/top-100-codes'))}>
                    Coding practice
                  </Link>

                  <Link to="/assessment" className={navLinkClass(isActive('/assessment') && !location.search.includes('admin=true'))}>
                    Placement
                  </Link>

                  <InterviewNavMenu isAdmin={isAdmin} />

                  <a
                    href="https://cdc-hitam.onrender.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="CDC Explorer (opens another site)"
                    className="hidden 2xl:inline-flex items-center gap-1 px-3 py-2 rounded-md whitespace-nowrap font-sans text-sm font-medium text-ink-700 hover:bg-blue-50/70 hover:text-blue-800 transition-colors"
                  >
                    <span>CDC Explorer</span>
                    <ExternalLink className="w-3.5 h-3.5 text-ink-500" aria-hidden="true" />
                  </a>

                  {isAdmin && (
                    <Link
                      to="/assessment?admin=true"
                      className={`px-3 py-2 rounded-md whitespace-nowrap font-sans text-sm font-semibold transition-colors flex items-center gap-1.5 border ${
                        location.search.includes('admin=true')
                          ? 'border-blue-200 bg-blue-50 text-blue-800'
                          : 'border-ink-200 bg-white text-ink-800 hover:border-blue-300 hover:bg-blue-50/60'
                      }`}
                    >
                      <Building2 className="w-4 h-4 text-blue-700" aria-hidden="true" />
                      <span>Placement console</span>
                    </Link>
                  )}

                  <a
                    href="https://cdc-hitam.onrender.com/dashboard"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Check Score (opens another site)"
                    className="hidden 2xl:inline-flex items-center gap-1 whitespace-nowrap px-3 py-2 rounded-md font-sans text-sm font-medium text-ink-700 hover:bg-blue-50/70 hover:text-blue-800 transition-colors"
                    title="Check Diagnostic Assessment on CDC HITAM"
                  >
                    <span>Check Score</span>
                    <ExternalLink className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                  </a>
                </>
              ) : (
                <>
                  <Link to="/about" className={navLinkClass(isActive('/about'))}>
                    About
                  </Link>
                  <Link to="/how-it-works" className={navLinkClass(isActive('/how-it-works'))}>
                    How It Works
                  </Link>
                  <Link to="/topics" className={navLinkClass(isActive('/topics') || location.pathname.startsWith('/topics/'))}>
                    Topics
                  </Link>
                  <Link to="/top-100-codes" className={navLinkClass(isActive('/top-100-codes'))}>
                    Coding practice
                  </Link>
                  <InterviewNavMenu isAdmin={isAdmin} />
                </>
              )}
            </nav>

            <div className="hidden md:flex items-center gap-2.5 shrink-0">
              {student && studentInfo ? (
                <div className="flex items-center gap-2">
                  <Link
                    to="/dashboard"
                    title={`${streakCount || 1} Day Streak`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-mark-200 bg-mark-100 text-mark-800 font-sans text-xs font-semibold tabular hover:bg-mark-200/70 transition-colors"
                  >
                    <Flame className="w-3.5 h-3.5 fill-mark-600 text-mark-700" aria-hidden="true" />
                    <span>{streakCount || 1}d</span>
                  </Link>

                  <div className="flex items-center gap-1.5 border border-ink-200 bg-white rounded-full pl-1.5 pr-2 py-1 shadow-2xs">
                    <Link
                      to={isAdmin ? '/assessment?admin=true' : '/dashboard'}
                      className="flex items-center gap-2 rounded-full pr-1 hover:opacity-85 transition-opacity"
                      title={isAdmin ? 'Placement console' : `Student Dashboard: ${studentInfo.name || studentInfo.roll}`}
                    >
                      <div className="w-7 h-7 rounded-full bg-blue-700 text-white flex items-center justify-center font-sans font-bold text-xs">
                        {isAdmin ? <ShieldCheck className="w-4 h-4 text-white" aria-hidden="true" /> : studentInfo.initial}
                      </div>
                      <span className="max-w-[8.5rem] truncate whitespace-nowrap font-sans text-xs font-semibold text-ink-900">
                        {studentInfo.name || studentInfo.roll}
                      </span>
                      {isAdmin && (
                        <span className="rounded bg-blue-950 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-white">
                          Admin
                        </span>
                      )}
                    </Link>

                    <button
                      type="button"
                      onClick={handleLogout}
                      aria-label="Log out of Learniverse"
                      title="Logout from Learniverse"
                      className="p-1.5 text-ink-500 hover:text-redpen-700 rounded-full hover:bg-redpen-50 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setIsLoginModalOpen(true)}
                    className="press whitespace-nowrap px-3.5 py-2 min-h-[40px] rounded-md font-sans text-sm font-semibold text-ink-800 hover:bg-blue-50 hover:text-blue-800 transition-colors"
                  >
                    Log in
                  </button>
                  <Link to="/assessment" className="btn-primary whitespace-nowrap !min-h-[40px] !px-4 !text-sm">
                    Take the placement test
                  </Link>
                </>
              )}
            </div>

            <div className="flex md:hidden">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="inline-flex items-center justify-center w-11 h-11 rounded-md text-ink-700 hover:text-blue-800 hover:bg-blue-50 transition-colors"
                aria-expanded={mobileMenuOpen}
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              >
                {mobileMenuOpen ? (
                  <X className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Menu className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-ink-200 px-4 pt-3 pb-6 space-y-3 shadow-lg">
            {student && studentInfo ? (
              <>
                <div className="p-3.5 rounded-lg bg-paper-deep border border-ink-200 flex items-center justify-between">
                  <Link
                    to={isAdmin ? '/assessment?admin=true' : '/dashboard'}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-3 min-w-0"
                  >
                    <div className="w-10 h-10 rounded-lg bg-blue-700 text-white flex items-center justify-center font-sans font-bold text-sm shrink-0">
                      {studentInfo.initial}
                    </div>
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-sm text-ink-950 truncate">
                        {studentInfo.roll}
                      </div>
                      <div className="font-sans text-xs text-blue-700 font-medium truncate">
                        {studentInfo.fullBranch}
                      </div>
                    </div>
                  </Link>

                  {streakCount !== null && (
                    <div className="flex items-center gap-1 px-2.5 py-1 rounded-md border border-mark-200 bg-mark-100 text-mark-800 text-xs font-semibold tabular shrink-0">
                      <Flame className="w-3.5 h-3.5 fill-mark-600 text-mark-700" aria-hidden="true" />
                      <span>{streakCount}d</span>
                    </div>
                  )}
                </div>

                <div className="space-y-0.5 pt-1">
                  <Link
                    to={isAdmin ? '/assessment?admin=true' : '/dashboard'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={mobileLinkClass(
                      isAdmin
                        ? isActive('/assessment') && location.search.includes('admin=true')
                        : isActive('/dashboard')
                    )}
                  >
                    <LayoutDashboard className="w-5 h-5 text-blue-700 flex-none" aria-hidden="true" />
                    <span>{isAdmin ? 'Admin Console' : 'Dashboard'}</span>
                  </Link>

                  <Link
                    to="/topics"
                    onClick={() => setMobileMenuOpen(false)}
                    className={mobileLinkClass(isActive('/topics') || location.pathname.startsWith('/topics/'))}
                  >
                    <BookOpen className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>Topics</span>
                  </Link>

                  <Link
                    to="/top-100-codes"
                    onClick={() => setMobileMenuOpen(false)}
                    className={mobileLinkClass(isActive('/top-100-codes'))}
                  >
                    <Code2 className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>Coding practice</span>
                  </Link>

                  <InterviewMobileSection isAdmin={isAdmin} onNavigate={() => setMobileMenuOpen(false)} />

                  <Link
                    to="/assessment"
                    onClick={() => setMobileMenuOpen(false)}
                    className={mobileLinkClass(isActive('/assessment') && !location.search.includes('admin=true'))}
                  >
                    <Award className="w-5 h-5 text-blue-700 flex-none" aria-hidden="true" />
                    <span>Placement Test</span>
                  </Link>

                  {isAdmin && (
                    <Link
                      to="/assessment?admin=true"
                      onClick={() => setMobileMenuOpen(false)}
                      className={mobileLinkClass(location.search.includes('admin=true'))}
                    >
                      <Building2 className="w-5 h-5 text-blue-700 flex-none" aria-hidden="true" />
                      <span>Placement console</span>
                    </Link>
                  )}

                  <a
                    href="https://cdc-hitam.onrender.com/dashboard"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Check Score (opens another site)"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-between min-h-[44px] px-3 py-2 rounded-md text-base font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 transition-colors"
                  >
                    <span className="flex items-center gap-3">
                      <GraduationCap className="w-5 h-5 text-blue-700" aria-hidden="true" />
                      <span>Check Score</span>
                    </span>
                    <ExternalLink className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  </a>
                  <a
                    href="https://cdc-hitam.onrender.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="CDC Explorer (opens another site)"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex min-h-[44px] items-center gap-3 rounded-md px-3 py-2 font-medium text-ink-800 hover:bg-blue-50/70 hover:text-blue-800 transition-colors"
                  >
                    <span>CDC Explorer</span>
                    <ExternalLink className="ml-auto h-4 w-4 text-ink-500" aria-hidden="true" />
                  </a>
                </div>

                <div className="pt-3 border-t border-ink-200">
                  <Button
                    variant="outline"
                    onClick={handleLogout}
                    className="w-full min-h-[44px] border-redpen-200 text-redpen-700 hover:bg-redpen-50 hover:text-redpen-800 hover:border-redpen-300 font-semibold flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    <span>Logout ({studentInfo.roll})</span>
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-0.5">
                  <Link to="/" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/'))}>
                    <Home className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>Home</span>
                  </Link>
                  <Link to="/about" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/about'))}>
                    <Info className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>About</span>
                  </Link>
                  <Link to="/how-it-works" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/how-it-works'))}>
                    <HelpCircle className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>How It Works</span>
                  </Link>
                  <Link to="/topics" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/topics') || location.pathname.startsWith('/topics/'))}>
                    <BookOpen className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>Topics</span>
                  </Link>
                  <Link to="/top-100-codes" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/top-100-codes'))}>
                    <Code2 className="w-5 h-5 text-ink-500 flex-none" aria-hidden="true" />
                    <span>Coding practice</span>
                  </Link>

                  <InterviewMobileSection isAdmin={isAdmin} onNavigate={() => setMobileMenuOpen(false)} />

                  <Link to="/assessment" onClick={() => setMobileMenuOpen(false)} className={mobileLinkClass(isActive('/assessment'))}>
                    <Award className="w-5 h-5 text-blue-700 flex-none" aria-hidden="true" />
                    <span>Placement Test</span>
                  </Link>
                </div>

                <div className="pt-3 space-y-2 border-t border-ink-200">
                  <Link
                    to="/assessment"
                    onClick={() => setMobileMenuOpen(false)}
                    className="btn-primary w-full"
                  >
                    <Award className="w-4 h-4" aria-hidden="true" />
                    <span>Take Placement Test</span>
                  </Link>

                  <Button
                    variant="outline"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setIsLoginModalOpen(true);
                    }}
                    className="w-full min-h-[44px] font-semibold flex items-center justify-center gap-2"
                  >
                    <GraduationCap className="w-4 h-4 text-blue-700" aria-hidden="true" />
                    <span>Login</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </header>

      <HitamLoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        onLoginSuccess={(st: any) => {
          setStudent(st);
          window.dispatchEvent(new Event('learniverse_auth_change'));
          if (st?.is_admin || st?.role === 'admin') {
            window.location.href = '/assessment?admin=true';
          } else {
            window.location.href = '/dashboard';
          }
        }}
      />
    </>
  );
};

export default Navbar;
