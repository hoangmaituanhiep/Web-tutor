import React from 'react';
import { LogOut, Plus } from 'lucide-react';
import type { UserProfile } from '../types/exam';

export type AppView =
  | 'dashboard'
  | 'upload'
  | 'editor'
  | 'take_test'
  | 'student_result';

interface NavbarProps {
  user: UserProfile;
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onSignOut: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  activeView,
  onNavigate,
  onSignOut,
}) => {
  const isTeacher = user.role === 'teacher';

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element Brand Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer hover:text-indigo-600 transition-colors"
        >
          ExamFlow
        </button>

        {/* Zone 2: Concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {isTeacher ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  activeView === 'dashboard'
                    ? 'border-indigo-600 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => onNavigate('upload')}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  activeView === 'upload'
                    ? 'border-indigo-600 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Upload &amp; Parse
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                activeView === 'dashboard'
                  ? 'border-indigo-600 text-slate-900'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              My Exams
            </button>
          )}
        </nav>

        {/* Zone 3: Single Primary Action + Account Sign Out */}
        <div className="flex items-center gap-4 shrink-0">
          <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap truncate max-w-[180px]">
            {user.displayName} · {isTeacher ? 'Teacher' : 'Student'}
          </span>
          {isTeacher ? (
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Exam
            </button>
          ) : null}
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
};
