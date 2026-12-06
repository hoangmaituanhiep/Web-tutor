import React, { useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { Navbar, type AppView } from './components/Navbar';
import { StudentDashboard } from './components/StudentDashboard';
import { StudentResultView } from './components/StudentResultView';
import { StudentTestEngine } from './components/StudentTestEngine';
import { TeacherDashboard } from './components/TeacherDashboard';
import { TeacherExamEditor } from './components/TeacherExamEditor';
import { TeacherUploadStudio } from './components/TeacherUploadStudio';
import {
  isFirebaseConfigured,
  testFirestoreConnection,
} from './firebaseConfig';
import {
  ensureDemoSeeded,
  getActiveDemoUser,
  getExamTestById,
  listExamTests,
  listSubmissionsForStudent,
  saveExamTest,
  saveSubmission,
  signOutUser,
  subscribeFirebaseAuth,
} from './services/dataStore';
import type { ExamTest, Submission, UserProfile } from './types/exam';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-red-200 rounded-2xl p-6 space-y-3">
            <h1 className="text-lg font-bold text-slate-900">
              Something went wrong
            </h1>
            <p className="text-sm text-slate-600">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg cursor-pointer"
            >
              Reload ExamFlow
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ExamFlowRoot() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [useDemoMode, setUseDemoMode] = useState<boolean>(!isFirebaseConfigured);
  const [initializing, setInitializing] = useState(true);

  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [studentSubmissions, setStudentSubmissions] = useState<Submission[]>(
    []
  );

  const [draftTest, setDraftTest] = useState<ExamTest | null>(null);
  const [activeTest, setActiveTest] = useState<ExamTest | null>(null);
  const [activeSubmission, setActiveSubmission] = useState<Submission | null>(
    null
  );
  const [pendingTestId, setPendingTestId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('testId');
  });
  const [pendingTestMeta, setPendingTestMeta] = useState<ExamTest | null>(null);

  // Boot: seed demo audio/tests & restore active session or Firebase listener
  useEffect(() => {
    let mounted = true;

    const boot = async () => {
      await ensureDemoSeeded();
      if (isFirebaseConfigured) {
        await testFirestoreConnection();
      }

      if (pendingTestId) {
        const found = await getExamTestById(
          pendingTestId,
          !isFirebaseConfigured
        );
        if (mounted && found) {
          setPendingTestMeta(found);
        }
      }

      const demoUser = getActiveDemoUser();
      if (demoUser && mounted) {
        setUser(demoUser);
        setUseDemoMode(true);
        setInitializing(false);
        return;
      }

      if (!isFirebaseConfigured) {
        if (mounted) setInitializing(false);
        return;
      }

      const unsubscribe = subscribeFirebaseAuth((fbProfile) => {
        if (!mounted) return;
        if (fbProfile) {
          setUser(fbProfile);
          setUseDemoMode(false);
        }
        setInitializing(false);
      });

      return unsubscribe;
    };

    let cleanup: (() => void) | undefined;
    boot().then((unsub) => {
      if (typeof unsub === 'function') cleanup = unsub;
    });

    return () => {
      mounted = false;
      if (cleanup) cleanup();
    };
  }, [pendingTestId]);

  const refreshData = async (currentUser: UserProfile, demo: boolean) => {
    const loadedTests = await listExamTests(currentUser, demo);
    setTests(loadedTests);
    if (currentUser.role === 'student') {
      const subs = await listSubmissionsForStudent(currentUser.uid, demo);
      setStudentSubmissions(subs);
    }
  };

  useEffect(() => {
    if (!user) return;
    refreshData(user, useDemoMode).then(async () => {
      if (pendingTestId) {
        const target = await getExamTestById(pendingTestId, useDemoMode);
        if (target) {
          setActiveTest(target);
          setActiveView('take_test');
        }
        setPendingTestId(null);
      }
    });
  }, [user, useDemoMode]);

  const handleAuthenticated = (profile: UserProfile, demo: boolean) => {
    setUseDemoMode(demo);
    setUser(profile);
    setActiveView('dashboard');
  };

  const handleSignOut = async () => {
    await signOutUser(useDemoMode);
    setUser(null);
    setTests([]);
    setStudentSubmissions([]);
    setActiveTest(null);
    setDraftTest(null);
    setActiveSubmission(null);
    setActiveView('dashboard');
  };

  const handleSaveTest = async (testToSave: ExamTest): Promise<ExamTest> => {
    const saved = await saveExamTest(testToSave, useDemoMode);
    if (user) {
      await refreshData(user, useDemoMode);
    }
    return saved;
  };

  const handleSubmitted = async (submission: Submission) => {
    const saved = await saveSubmission(submission, useDemoMode);
    setActiveSubmission(saved);
    setActiveView('student_result');
    if (user) {
      await refreshData(user, useDemoMode);
    }
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading ExamFlow...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        pendingTestTitle={pendingTestMeta?.title || null}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (activeView === 'take_test' && activeTest) {
    return (
      <StudentTestEngine
        test={activeTest}
        user={user}
        onExit={() => {
          setActiveTest(null);
          setActiveView('dashboard');
        }}
        onSubmitted={handleSubmitted}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Navbar
        user={user}
        activeView={activeView}
        onNavigate={(view) => {
          setActiveView(view);
        }}
        onSignOut={handleSignOut}
      />

      <main className="flex-1">
        {activeView === 'upload' && user.role === 'teacher' ? (
          <TeacherUploadStudio
            user={user}
            useDemoMode={useDemoMode}
            onDraftReady={(draft) => {
              setDraftTest(draft);
              setActiveView('editor');
            }}
            onCancel={() => setActiveView('dashboard')}
          />
        ) : activeView === 'editor' &&
          user.role === 'teacher' &&
          draftTest ? (
          <TeacherExamEditor
            initialDraft={draftTest}
            useDemoMode={useDemoMode}
            onSaveTest={handleSaveTest}
            onBackToDashboard={() => setActiveView('dashboard')}
          />
        ) : activeView === 'student_result' && activeSubmission ? (
          <StudentResultView
            submission={activeSubmission}
            test={
              tests.find((t) => t.id === activeSubmission.testId) || activeTest
            }
            onBack={() => setActiveView('dashboard')}
          />
        ) : user.role === 'teacher' ? (
          <TeacherDashboard
            tests={tests}
            useDemoMode={useDemoMode}
            onCreateNew={() => setActiveView('upload')}
            onEditTest={(test) => {
              setDraftTest(test);
              setActiveView('editor');
            }}
            onPreviewTest={(test) => {
              setActiveTest(test);
              setActiveView('take_test');
            }}
          />
        ) : (
          <StudentDashboard
            user={user}
            tests={tests}
            submissions={studentSubmissions}
            onStartTest={(test) => {
              setActiveTest(test);
              setActiveView('take_test');
            }}
            onViewSubmission={async (sub) => {
              setActiveSubmission(sub);
              const found =
                tests.find((t) => t.id === sub.testId) ||
                (await getExamTestById(sub.testId, useDemoMode));
              setActiveTest(found);
              setActiveView('student_result');
            }}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <ExamFlowRoot />
    </AppErrorBoundary>
  );
}
