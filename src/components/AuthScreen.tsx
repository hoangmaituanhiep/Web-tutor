import React, { useState } from 'react';
import { Clock, GraduationCap, UserCheck } from 'lucide-react';
import { isFirebaseConfigured } from '../firebaseConfig';
import {
  demoSignUpOrSignInEmail,
  PendingTeacherVerificationError,
  signInDemoAccount,
  signInWithFirebaseEmail,
  signInWithFirebaseGoogle,
  signUpWithFirebaseEmail,
} from '../services/dataStore';
import type { UserProfile, UserRole } from '../types/exam';

interface AuthScreenProps {
  pendingTestTitle?: string | null;
  initialPendingEmail?: string | null;
  demoModeAvailable?: boolean;
  onAuthenticated: (profile: UserProfile, isDemoMode: boolean) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  pendingTestTitle,
  initialPendingEmail = null,
  demoModeAvailable = false,
  onAuthenticated,
}) => {
  const canUseDemo = Boolean(demoModeAvailable && !import.meta.env.PROD);
  const [demoMode, setDemoMode] = useState<boolean>(
    () => canUseDemo && !isFirebaseConfigured
  );
  const [demoSecret, setDemoSecret] = useState('');
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [role, setRole] = useState<UserRole>(
    pendingTestTitle ? 'teacher' : 'student'
  );
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<{
    email: string;
    justCreated: boolean;
  } | null>(
    initialPendingEmail
      ? { email: initialPendingEmail, justCreated: false }
      : null
  );

  const effectiveDemoMode = canUseDemo && demoMode;

  const handleDemoQuickStart = async (selectedRole: UserRole) => {
    setError(null);
    setPendingNotice(null);
    if (!demoSecret.trim()) {
      setError('Demo access code required.');
      return;
    }
    setLoading(true);
    try {
      const profile = await signInDemoAccount(
        selectedRole,
        demoSecret.trim()
      );
      onAuthenticated(profile, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPendingNotice(null);
    if (!email.trim() || !password.trim()) {
      setError('Email and password required.');
      return;
    }
    if (effectiveDemoMode && !demoSecret.trim()) {
      setError('Demo access code required.');
      return;
    }

    setLoading(true);
    try {
      if (effectiveDemoMode) {
        const profile = await demoSignUpOrSignInEmail(
          email,
          password,
          role,
          demoSecret.trim(),
          displayName,
          authTab === 'signup'
        );
        onAuthenticated(profile, true);
      } else {
        if (!isFirebaseConfigured) {
          throw new Error('Firebase not configured.');
        }
        const profile =
          authTab === 'signup'
            ? await signUpWithFirebaseEmail(email, password, displayName, role)
            : await signInWithFirebaseEmail(email, password);
        onAuthenticated(profile, false);
      }
    } catch (err) {
      if (err instanceof PendingTeacherVerificationError) {
        setPendingNotice({ email: err.email, justCreated: err.justCreated });
        setAuthTab('signin');
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setPendingNotice(null);
    if (effectiveDemoMode) {
      await handleDemoQuickStart(role);
      return;
    }
    if (!isFirebaseConfigured) {
      setError('Firebase not configured.');
      return;
    }
    setLoading(true);
    try {
      const profile = await signInWithFirebaseGoogle(role);
      onAuthenticated(profile, false);
    } catch (err) {
      if (err instanceof PendingTeacherVerificationError) {
        setPendingNotice({ email: err.email, justCreated: err.justCreated });
      } else {
        setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#DEDBD2] flex flex-col">
      <header className="bg-[#4A5759] text-white px-6 h-16 flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight">Web-tutor</span>
        {canUseDemo ? (
          <button
            type="button"
            onClick={() => {
              setDemoMode((v) => !v);
              setError(null);
              setPendingNotice(null);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              effectiveDemoMode
                ? 'bg-[#B0C4B1] text-[#4A5759] border-[#B0C4B1]'
                : 'bg-transparent text-[#F7E1D7] border-[#DEDBD2]/60 hover:border-white'
            }`}
          >
            Demo Mode: {effectiveDemoMode ? 'ON' : 'OFF'}
          </button>
        ) : null}
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md space-y-4">
          {pendingTestTitle ? (
            <div className="bg-[#F7E1D7] border border-[#EDAFB8] rounded-xl px-4 py-3 text-xs text-[#4A5759] font-semibold">
              Exam Link: {pendingTestTitle}
            </div>
          ) : null}

          {pendingNotice ? (
            <div className="bg-[#F7E1D7] border border-[#EDAFB8] rounded-xl p-4 space-y-1.5 text-[#4A5759]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Clock className="w-4 h-4" />
                  Verification Pending
                </span>
                <span className="px-2 py-0.5 rounded bg-[#EDAFB8]/70 text-[11px] font-bold">
                  verified: false
                </span>
              </div>
              <p className="text-xs leading-relaxed">
                {pendingNotice.justCreated
                  ? `Request sent to an administrator for ${pendingNotice.email}.`
                  : `Awaiting administrator approval for ${pendingNotice.email}.`}
              </p>
            </div>
          ) : null}

          <div className="bg-white border border-[#DEDBD2] rounded-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#DEDBD2]">
              <div>
                <h1 className="text-xl font-bold text-[#4A5759]">
                  {authTab === 'signin' ? 'Web-tutor Sign In' : 'Create Account'}
                </h1>
                <p className="text-xs text-[#4A5759]/75 mt-0.5">
                  {effectiveDemoMode ? 'Local Demo · JWT' : 'Firebase · JWT'}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#DEDBD2] rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signin');
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'signin'
                      ? 'bg-[#4A5759] text-white'
                      : 'text-[#4A5759] hover:bg-[#F7E1D7]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signup');
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'signup'
                      ? 'bg-[#4A5759] text-white'
                      : 'text-[#4A5759] hover:bg-[#F7E1D7]'
                  }`}
                >
                  Register
                </button>
              </div>
            </div>

            {effectiveDemoMode ? (
              <div className="space-y-3 pb-4 border-b border-[#DEDBD2]">
                <div>
                  <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                    Demo Access Code
                  </label>
                  <input
                    type="password"
                    value={demoSecret}
                    onChange={(e) => setDemoSecret(e.target.value)}
                    placeholder="Enter access code"
                    className="w-full px-3.5 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleDemoQuickStart('teacher')}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Teacher
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleDemoQuickStart('student')}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    Student
                  </button>
                </div>
              </div>
            ) : null}

            <form onSubmit={handleEmailSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A5759] mb-1.5">
                  Role
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-[#DEDBD2] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRole('student')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      role === 'student'
                        ? 'bg-[#4A5759] text-white'
                        : 'text-[#4A5759] hover:bg-[#F7E1D7]'
                    }`}
                  >
                    Student
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('teacher')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      role === 'teacher'
                        ? 'bg-[#4A5759] text-white'
                        : 'text-[#4A5759] hover:bg-[#F7E1D7]'
                    }`}
                  >
                    Teacher
                  </button>
                </div>
              </div>

              {authTab === 'signup' ? (
                <div>
                  <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                    Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                  />
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@school.edu"
                  className="w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                  Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              </div>

              {error ? (
                <div className="p-3 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {loading
                  ? 'Loading...'
                  : authTab === 'signin'
                    ? 'Sign In'
                    : 'Register'}
              </button>
            </form>

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGoogleSignIn()}
              className="w-full py-2.5 px-4 text-sm font-medium text-[#4A5759] bg-[#F7E1D7] hover:bg-[#F7E1D7]/80 border border-[#DEDBD2] rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{effectiveDemoMode ? 'Demo Quick Enter' : 'Google Sign In'}</span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
