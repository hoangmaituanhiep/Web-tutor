import React, { useState } from 'react';
import {
  BookOpenCheck,
  GraduationCap,
  Headphones,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { isFirebaseConfigured } from '../firebaseConfig';
import {
  demoSignUpOrSignInEmail,
  signInDemoAccount,
  signInWithFirebaseEmail,
  signInWithFirebaseGoogle,
  signUpWithFirebaseEmail,
} from '../services/dataStore';
import type { UserProfile, UserRole } from '../types/exam';

interface AuthScreenProps {
  pendingTestTitle?: string | null;
  onAuthenticated: (profile: UserProfile, isDemoMode: boolean) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  pendingTestTitle,
  onAuthenticated,
}) => {
  const [demoMode, setDemoMode] = useState<boolean>(!isFirebaseConfigured);
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [role, setRole] = useState<UserRole>(
    pendingTestTitle ? 'student' : 'teacher'
  );
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDemoQuickStart = (selectedRole: UserRole) => {
    setError(null);
    const profile = signInDemoAccount(selectedRole);
    onAuthenticated(profile, true);
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password.trim()) {
      setError('Please enter both email and password.');
      return;
    }

    setLoading(true);
    try {
      if (demoMode) {
        const profile = demoSignUpOrSignInEmail(
          email,
          password,
          role,
          displayName,
          authTab === 'signup'
        );
        onAuthenticated(profile, true);
      } else {
        if (!isFirebaseConfigured) {
          throw new Error(
            'Firebase keys are placeholders in src/firebaseConfig.ts. Enable Demo Mode above or add your Firebase config.'
          );
        }
        const profile =
          authTab === 'signup'
            ? await signUpWithFirebaseEmail(email, password, displayName, role)
            : await signInWithFirebaseEmail(email, password);
        onAuthenticated(profile, false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    if (demoMode) {
      handleDemoQuickStart(role);
      return;
    }
    if (!isFirebaseConfigured) {
      setError(
        'Firebase keys are placeholders in src/firebaseConfig.ts. Enable Demo Mode above or add your Firebase config.'
      );
      return;
    }
    setLoading(true);
    try {
      const profile = await signInWithFirebaseGoogle(role);
      onAuthenticated(profile, false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Google Sign-In failed.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-slate-900">
          ExamFlow
        </span>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 hidden sm:inline">
            {isFirebaseConfigured
              ? 'Firebase Connected'
              : 'Preview Mode Ready'}
          </span>
          <button
            type="button"
            onClick={() => {
              setDemoMode((v) => !v);
              setError(null);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              demoMode
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
            }`}
          >
            Demo Mode: {demoMode ? 'ON' : 'OFF'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1160px] w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        {/* Left Editorial Context */}
        <div className="lg:col-span-6 space-y-6">
          {pendingTestTitle ? (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 text-sm text-indigo-950">
              <div className="font-semibold">Shared Exam Invitation</div>
              <p className="text-indigo-800 mt-1">
                Sign in as a student (or launch Demo Student) to start{' '}
                <span className="font-semibold">{pendingTestTitle}</span>.
              </p>
            </div>
          ) : null}

          <div className="space-y-3">
            <p className="text-xs font-semibold tracking-wide text-indigo-600">
              Interactive Assessment Studio
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
              Turn exam papers and audio tracks into auto-graded online tests.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Upload IELTS Reading passages, Listening tables, Cloze tests, or
              Sentence Rewrites. ExamFlow extracts structured questions, enforces
              authentic listening rules, and computes scaled scores automatically.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <BookOpenCheck className="w-4 h-4 text-indigo-600" />
                <span>Split-Screen Reading</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Passage highlighter on the left paired with TFNG, Matching
                Headings, Cloze, and Gap-Fill on the right.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Headphones className="w-4 h-4 text-indigo-600" />
                <span>Strict &amp; Practice Audio</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Sticky pinned audio controls with single-pass Exam Mode or
                variable-speed Practice Mode.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <GraduationCap className="w-4 h-4 text-indigo-600" />
                <span>IELTS Half-Band Scaling</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Custom maximum scales (9.0, 10, 100) with optional 0.5 rounding
                and slash-variant answer keys.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                <span>On-Demand AI Verify</span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Teachers verify Sentence Rewriting equivalents with one click
                during submission review and export CSVs.
              </p>
            </div>
          </div>
        </div>

        {/* Right Sign-In Card */}
        <div className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-md mx-auto">
            <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {authTab === 'signin' ? 'Sign in to ExamFlow' : 'Create account'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {demoMode
                    ? 'Local Demo Mode active (browser storage + IndexedDB audio)'
                    : 'Firebase Authentication active'}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signin');
                    setError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'signin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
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
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    authTab === 'signup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register
                </button>
              </div>
            </div>

            {demoMode ? (
              <div className="mt-5 pb-5 border-b border-slate-200 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  Instant Demo Access
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleDemoQuickStart('teacher')}
                    className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Demo Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDemoQuickStart('student')}
                    className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    Demo Student
                  </button>
                </div>
              </div>
            ) : null}

            <form onSubmit={handleEmailSubmit} className="mt-5 space-y-4">
              {/* Role selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Account Role
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRole('teacher')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      role === 'teacher'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('student')}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      role === 'student'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Student
                  </button>
                </div>
              </div>

              {authTab === 'signup' ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g., Maya Lin"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                  />
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@school.edu"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
                />
              </div>

              {error ? (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {loading
                  ? 'Signing in...'
                  : authTab === 'signin'
                    ? 'Sign In with Email'
                    : 'Create Account'}
              </button>
            </form>

            <div className="mt-4">
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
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
                <span>
                  {demoMode ? 'Quick Enter via Demo Role' : 'Continue with Google'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
