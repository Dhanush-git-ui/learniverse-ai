import React, { useState, useEffect, useMemo, useRef } from "react";
import { Glyph } from '@/components/brand/Wordmark';
import { createPortal } from "react-dom";
import { parseHitamCredentials, HitamStudentDemographics } from "@/utils/hitamParser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useNavigate } from "react-router-dom";
import { setAuthSession } from "@/utils/apiAuth";
import { DEV_TEST_LOGIN_ENABLED, DevTestLogin } from "@/components/auth/DevTestLogin";

import { 
  CheckCircle2, 
  ShieldAlert, 
  GraduationCap, 
  ArrowRight, 
  Building2, 
  X,
  AlertCircle,
  Lock,
  User,
  Eye,
  EyeOff
} from "lucide-react";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

interface HitamLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess?: (studentData: HitamStudentDemographics) => void;
  initialTab?: "google" | "manual" | "admin";
  studentRedirectTo?: string;
  adminOnly?: boolean;
  /** When false the card has no close button and ignores Escape and backdrop clicks. */
  dismissible?: boolean;
}

declare global {
  interface Window {
    google?: any;
  }
}

export const HitamLoginModal: React.FC<HitamLoginModalProps> = ({ 
  isOpen, 
  onClose, 
  onLoginSuccess,
  studentRedirectTo = "/dashboard",
  adminOnly = false,
  dismissible = true,
}) => {
  const navigate = useNavigate();
  const [inputVal, setInputVal] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [activeTab, setActiveTab] = useState<"google" | "manual">("google");
  const [googleClientId, setGoogleClientId] = useState(GOOGLE_CLIENT_ID);
  const [checkingGoogleConfig, setCheckingGoogleConfig] = useState(false);
  
  // Direct credential login fields inside the Google tab
  const [credUsername, setCredUsername] = useState("");
  const [credPassword, setCredPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const googleBtnRef = useRef<HTMLDivElement>(null);

  // Live decoding for manual fallback entry
  const decoded = useMemo(() => parseHitamCredentials(inputVal), [inputVal]);

  // Lock background scroll when modal is open
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);

  // Handle ESC key to close modal
  useEffect(() => {
    if (!isOpen || !dismissible) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, dismissible]);

  // Resolve public Google Client ID from backend runtime config if omitted at frontend build time
  useEffect(() => {
    if (!isOpen || activeTab !== "google" || googleClientId) return;
    let cancelled = false;
    setCheckingGoogleConfig(true);
    fetch("/api/auth/google-config")
      .then(res => (res.ok ? res.json() : null))
      .then((data: { client_id?: string } | null) => {
        if (!cancelled && data?.client_id) setGoogleClientId(data.client_id.trim());
      })
      .catch(() => {
        // Keep the inline fallback message visible when backend config is unavailable.
      })
      .finally(() => {
        if (!cancelled) setCheckingGoogleConfig(false);
      });
    return () => { cancelled = true; };
  }, [isOpen, activeTab, googleClientId]);

  // Initialize Google Identity Services
  useEffect(() => {
    if (!isOpen || activeTab !== "google" || !googleClientId) return;

    const initGoogle = () => {
      if (!window.google || !googleClientId) return;

      try {
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: handleGoogleCallback,
          hosted_domain: "hitam.org",
          auto_select: false,
        });

        if (googleBtnRef.current) {
          googleBtnRef.current.innerHTML = "";
          window.google.accounts.id.renderButton(googleBtnRef.current, {
            theme: "outline",
            size: "large",
            shape: "pill",
            text: "continue_with",
            width: 320,
          });
        }
      } catch (err) {
        console.error("Google init error:", err);
      }
    };

    if (window.google) {
      initGoogle();
    } else {
      const interval = setInterval(() => {
        if (window.google) {
          clearInterval(interval);
          initGoogle();
        }
      }, 200);
      return () => clearInterval(interval);
    }
  }, [isOpen, activeTab, adminOnly, googleClientId]);

  // Process Google OAuth Response
  const handleGoogleCallback = async (response: { credential?: string }) => {
    try {
      setIsLoading(true);
      setErrorMsg("");

      const idToken = response.credential;
      if (!idToken) throw new Error("No credential received from Google.");

      // The backend verifies the Google token and determines the account's role.
      const res = await fetch("/api/auth/google-hitam-login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: idToken }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || "Authentication with college server failed.");
      }

      const data = await res.json();
      if (adminOnly && (data.user?.role !== "admin" || !data.token)) {
        throw new Error("Use a Google account authorized for the admin console.");
      }
      saveSessionAndClose(data);
    } catch (err: any) {
      setErrorMsg(err.message || "Google authentication failed.");
    } finally {
      setIsLoading(false);
    }
  };

  // Process Username & Password Login inside the Google tab
  const handleCredentialLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const u = credUsername.trim();
    const p = credPassword.trim();
    if (!u || !p) {
      setErrorMsg("Please enter both username/email and password.");
      return;
    }
    setErrorMsg("");
    setIsLoading(true);

    try {
      const isAdminAttempt = u.toLowerCase().startsWith("admin") || u.toLowerCase().includes("dhanush");
      const endpoint = isAdminAttempt ? "/api/auth/admin-login" : "/api/auth/hitam-login";
      const payload = isAdminAttempt
        ? { username: u, password: p }
        : { identifier: u, password: p };

      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Invalid login credentials. Please verify your details.");
      }

      const data = await res.json();
      saveSessionAndClose(data);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to authenticate.");
    } finally {
      setIsLoading(false);
    }
  };

  // Process Manual Roll Number Login Fallback
  const handleManualLogin = async () => {
    const rawInput = inputVal.trim();
    if (!rawInput) {
      setErrorMsg("Please enter a valid @hitam.org email or 10-digit roll number.");
      return;
    }

    if (!decoded) {
      setErrorMsg("Please enter a valid @hitam.org email or 10-digit roll number.");
      return;
    }
    setErrorMsg("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/hitam-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: inputVal }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Authentication failed.");
      }

      const data = await res.json();
      saveSessionAndClose(data);
    } catch (e: any) {
      setErrorMsg(e.message || "Failed to authenticate with server.");
    } finally {
      setIsLoading(false);
    }
  };

  const saveSessionAndClose = (data: any) => {
    setAuthSession(data);
    const isAdmin = Boolean(
      data.student?.is_admin ||
      data.user?.role === "admin" ||
      data.student?.role === "admin" ||
      data.redirect_url?.includes("admin=true")
    );

    if (onLoginSuccess) {
      onLoginSuccess(data.student);
    }
    onClose();

    if (isAdmin) {
      window.location.href = data.redirect_url || "/assessment?admin=true";
    } else {
      window.location.href = studentRedirectTo;
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div 
      role="dialog"
      aria-modal="true"
      aria-label={adminOnly ? "HITAM Admin Sign-In" : "HITAM Portal Login"}
      className="fixed inset-0 z-[99999] flex items-start justify-center p-4 sm:p-6 bg-ink-950/60 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-200"
      onClick={dismissible ? onClose : undefined}
    >
      <div 
        className="relative w-full max-w-[440px] bg-white border border-ink-200 rounded-lg shadow-xl p-5 sm:p-7 space-y-3.5 my-auto animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A full-page sign-in (a private page opened while signed out) offers the way back to the public home page. */}
        {!dismissible && !adminOnly && (
          <a href="/" className="absolute top-4 right-5 font-sans text-xs font-semibold text-blue-700 underline">Home page</a>
        )}
        {/* Close Button */}
        {dismissible && <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 p-2 rounded-md text-ink-600 hover:text-ink-950 hover:bg-paper-card transition-colors cursor-pointer"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>}

        {/* Header */}
        <div className="pt-1 pr-8">
          <Glyph className="w-9 h-9" />
          <h2 className="font-display mt-4 text-3xl font-semibold tracking-[-0.02em] text-ink-950">
            {adminOnly ? "HITAM Admin Sign-In" : "HITAM Portal Login"}
          </h2>
          <p className="mt-1 text-sm text-ink-600">
            {adminOnly ? "For the placement cell." : "Your lessons, practice and placement tests, in one place."}
          </p>
        </div>

        {/* Restriction Banner */}
        <div className="flex items-center gap-2.5 text-left text-xs p-3 rounded-md border text-blue-900 bg-blue-50/70 border-blue-200 font-medium">
          <ShieldAlert className="w-4 h-4 flex-shrink-0 text-blue-700" />
          <span>
            {adminOnly
              ? "Sign in with a HITAM Google account authorized for the admin console, or with your username and password."
              : <>Restricted to registered <strong>@hitam.org</strong> accounts or authorized credentials.</>}
          </span>
        </div>

        {/* Auth Mode Toggle */}
        {!adminOnly && <div className="flex bg-paper-card p-1 rounded-md border border-ink-200 text-xs font-semibold">
          <button
            type="button"
            onClick={() => { setActiveTab("google"); setErrorMsg(""); }}
            className={`flex-1 py-2 rounded transition-colors cursor-pointer ${
              activeTab === "google" 
                ? "bg-white text-ink-950 font-semibold border border-ink-200 shadow-xs" 
                : "text-ink-600 hover:text-ink-950"
            }`}
          >
            Google Sign-In
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab("manual"); setErrorMsg(""); }}
            className={`flex-1 py-2 rounded transition-colors cursor-pointer ${
              activeTab === "manual" 
                ? "bg-white text-ink-950 font-semibold border border-ink-200 shadow-xs" 
                : "text-ink-600 hover:text-ink-950"
            }`}
          >
            Roll Number Fallback
          </button>
        </div>}

        {/* Error Alert */}
        {errorMsg && (
          <div role="alert" className="flex items-center gap-2 text-left text-xs text-redpen-800 bg-redpen-50 border border-redpen-200 p-3 rounded-md animate-fade-in font-medium">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-redpen-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* TAB 1: GOOGLE SIGN-IN + USERNAME & PASSWORD SECTION */}
        {activeTab === "google" && (
          <div className="space-y-4 pt-1">
            {/* Google OAuth Button */}
            <div className="flex flex-col items-center justify-center min-h-[50px] w-full">
              {!googleClientId ? (
                checkingGoogleConfig ? (
                  <div role="status" className="text-xs font-medium text-ink-600 py-3">
                    Loading Google Sign-In...
                  </div>
                ) : (
                  <div className="text-xs text-mark-900 bg-mark-50 border border-mark-200 rounded-md p-2.5 text-center w-full font-medium">
                    {adminOnly
                      ? "Google Sign-In is unavailable because the client ID is missing. Use your username and password below."
                      : "Google Sign-In is unavailable because the client ID is missing. Use your credentials below or the Roll Number tab."}
                  </div>
                )
              ) : (
                <div ref={googleBtnRef} className={isLoading && !credUsername ? "hidden" : "w-full flex justify-center py-0.5"} />
              )}
              {googleClientId && isLoading && !credUsername && (
                <div role="status" className="text-xs font-semibold text-ink-700 flex items-center gap-2 py-3">
                  <span className="w-3.5 h-3.5 border-2 border-blue-700 border-t-transparent rounded-full animate-spin" />
                  Verifying Google account...
                </div>
              )}
            </div>
            {DEV_TEST_LOGIN_ENABLED && !adminOnly && <DevTestLogin onSession={saveSessionAndClose} />}

            {/* Divider */}
            <div className="relative my-2 w-full">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-ink-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-ink-600 font-medium">
                  Or sign in with username &amp; password
                </span>
              </div>
            </div>

            {/* Username & Password Form */}
            <form onSubmit={handleCredentialLogin} className="space-y-3.5 text-left">
              <div>
                <label className="text-xs font-semibold text-ink-800 mb-1.5 block">
                  Username / Email
                </label>
                <div className="relative">
                  <Input
                    type="text"
                    placeholder="Enter your username or college email"
                    value={credUsername}
                    onChange={(e) => {
                      setCredUsername(e.target.value);
                      setErrorMsg("");
                    }}
                    className="bg-paper-card border-ink-200 text-ink-950 placeholder:text-ink-500 focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 rounded-md text-xs pl-9 font-medium h-10 transition-colors"
                    required
                  />
                  <User className="w-4 h-4 text-ink-500 absolute left-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-ink-800 mb-1.5 block">
                  Password
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    placeholder="Enter password"
                    value={credPassword}
                    onChange={(e) => {
                      setCredPassword(e.target.value);
                      setErrorMsg("");
                    }}
                    className="bg-paper-card border-ink-200 text-ink-950 placeholder:text-ink-500 focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 rounded-md text-xs pl-9 pr-9 font-medium h-10 transition-colors"
                    required
                  />
                  <Lock className="w-4 h-4 text-ink-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-600 hover:text-ink-950 p-0.5 cursor-pointer"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                disabled={isLoading || !credUsername.trim() || !credPassword.trim()}
                className="w-full h-11 text-xs font-semibold"
              >
                {isLoading ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </Button>
            </form>
          </div>
        )}

        {/* TAB 2: MANUAL ROLL NUMBER ENTRY */}
        {activeTab === "manual" && (
          <div className="space-y-3.5 pt-1">
            <div>
              <label className="text-xs font-semibold text-ink-800 mb-1.5 block text-left">
                College Roll Number
              </label>
              <Input
                placeholder="Enter your roll number or college email"
                value={inputVal}
                onChange={(e) => {
                  setInputVal(e.target.value);
                  setErrorMsg("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && decoded && !isLoading) {
                    handleManualLogin();
                  }
                }}
                className="bg-paper-card border-ink-200 text-ink-950 font-mono uppercase placeholder:text-ink-500 focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 rounded-md text-xs h-10 transition-colors"
              />
            </div>

            {/* LIVE DECODING PREVIEW CARD */}
            {decoded ? (
              <div className="p-3.5 rounded-lg bg-paper-card border border-ink-200 space-y-2 animate-fade-in text-left">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-tick-600" />
                    Verified Identity
                  </span>
                  <Badge variant="outline" className="bg-white text-blue-700 border-blue-200 font-mono text-[11px] px-2.5 py-0.5 font-semibold">
                    {decoded.rollNumber}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-white p-2 rounded-md border border-ink-200">
                    <span className="text-ink-600 block text-[11px] font-medium">Department</span>
                    <span className="font-semibold text-ink-900 truncate block" title={decoded.branchName}>
                      {decoded.branchName}
                    </span>
                  </div>
                  <div className="bg-white p-2 rounded-md border border-ink-200">
                    <span className="text-ink-600 block text-[11px] font-medium">Batch</span>
                    <span className="font-semibold text-ink-900 tabular-nums">
                      {decoded.joiningYear} – {decoded.graduationYear}
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            <Button
              type="button"
              onClick={handleManualLogin}
              disabled={!decoded || isLoading}
              className="w-full h-11 text-xs font-semibold"
            >
              {isLoading ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <span>Access My Dashboard</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </Button>
          </div>
        )}

        {/* College Accreditation / Footer */}
        <div className="text-xs font-medium text-ink-600 text-center border-t border-ink-100 pt-3 flex items-center justify-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-ink-500" />
          <span>Hyderabad Institute of Technology and Management</span>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default HitamLoginModal;
