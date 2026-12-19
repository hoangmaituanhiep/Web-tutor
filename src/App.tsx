import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import dashboardBg from './assets/images/background.jpg';
import { AuthScreen } from './components/AuthScreen';
import { Navbar, type AppView } from './components/Navbar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { StudentDashboard } from './components/StudentDashboard';
import { TeacherDashboard } from './components/TeacherDashboard';
import {
  isFirebaseConfigured,
  testFirestoreConnection,
} from './firebaseConfig';
import { restoreJwtSession } from './services/apiClient';
import {
  clearAllUserCaches,
  readCachedDashboard,
  readCachedSession,
  removeTestFromCachedDashboard,
  writeCachedNotifications,
  writeCachedSession,
  writeCachedStudentSubmissions,
  writeCachedTests,
  type CachedSession,
} from './services/clientCache';
import {
  createWritingSubmissionNotification,
  deleteExamTest,
  ensureDemoSeeded,
  getExamTestById,
  isAdminUser,
  listExamTests,
  listNotifications,
  listSubmissionsForStudent,
  markNotificationAsRead,
  saveExamTest,
  saveSubmission,
  setTeacherAccountVerified,
  signOutUser,
  subscribeActiveTestRealtime,
  subscribeFirebaseAuth,
  subscribeStudentRealtime,
  subscribeTeacherRealtime,
} from './services/dataStore';
import { prewarmTestsMedia } from './services/mediaStore';
import type {
  AppNotification,
  ExamTest,
  Submission,
  UserProfile,
} from './types/exam';
import { processIncomingDeviceNotifications } from './utils/deviceNotifications';

const AdminVerificationPanel = lazy(() =>
  import('./components/AdminVerificationPanel').then((m) => ({
    default: m.AdminVerificationPanel,
  }))
);
const StudentResultView = lazy(() =>
  import('./components/StudentResultView').then((m) => ({
    default: m.StudentResultView,
  }))
);
const StudentTestEngine = lazy(() =>
  import('./components/StudentTestEngine').then((m) => ({
    default: m.StudentTestEngine,
  }))
);
const TeacherExamEditor = lazy(() =>
  import('./components/TeacherExamEditor').then((m) => ({
    default: m.TeacherExamEditor,
  }))
);
const TeacherUploadStudio = lazy(() =>
  import('./components/TeacherUploadStudio').then((m) => ({
    default: m.TeacherUploadStudio,
  }))
);

const ViewFallback: React.FC = () => (
  <div className="min-h-[50vh] bg-[#DEDBD2] flex items-center justify-center text-xs font-medium text-[#4A5759]">
    Loading...
  </div>
);

function extractReadableError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Plain error string
  }
  return raw.trim() || 'Failed to load data.';
}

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
        <div className="min-h-screen bg-[#DEDBD2] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-[#EDAFB8] rounded-2xl p-6 space-y-3">
            <h1 className="text-lg font-bold text-[#4A5759]">Error</h1>
            <p className="text-sm text-[#4A5759]/85">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
            >
              Reload Web-tutor
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface InitialBootSeed {
  session: CachedSession | null;
  tests: ExamTest[];
  studentSubmissions: Submission[];
  notifications: AppNotification[];
}

function getInitialBootSeed(): InitialBootSeed {
  const session = readCachedSession();
  if (!session) {
    return {
      session: null,
      tests: [],
      studentSubmissions: [],
      notifications: [],
    };
  }
  const dash = readCachedDashboard(session.user.uid, session.useDemoMode);
  return {
    session,
    tests: dash?.tests ?? [],
    studentSubmissions: dash?.studentSubmissions ?? [],
    notifications: dash?.notifications ?? [],
  };
}

function ExamFlowRoot() {
  const [bootSeed] = useState<InitialBootSeed>(getInitialBootSeed);

  const [user, setUser] = useState<UserProfile | null>(
    () => bootSeed.session?.user ?? null
  );
  const [useDemoMode, setUseDemoMode] = useState<boolean>(() =>
    bootSeed.session ? bootSeed.session.useDemoMode : !isFirebaseConfigured
  );
  const [demoModeAvailable, setDemoModeAvailable] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(
    () => !bootSeed.session
  );
  const [pendingAuthEmail, setPendingAuthEmail] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [tests, setTests] = useState<ExamTest[]>(() => bootSeed.tests);
  const [studentSubmissions, setStudentSubmissions] = useState<Submission[]>(
    () => bootSeed.studentSubmissions
  );
  const [notifications, setNotifications] = useState<AppNotification[]>(
    () => bootSeed.notifications
  );
  const [loadingData, setLoadingData] = useState(false);
  const [testsLoaded, setTestsLoaded] = useState<boolean>(
    () => bootSeed.tests.length > 0
  );
  const [dataError, setDataError] = useState<string | null>(null);

  const [draftTest, setDraftTest] = useState<ExamTest | null>(null);
  const [activeTest, setActiveTest] = useState<ExamTest | null>(null);
  const [activeSubmission, setActiveSubmission] = useState<Submission | null>(
    null
  );
  const [focusedTeacherTestId, setFocusedTeacherTestId] = useState<
    string | null
  >(null);
  const initializedNotifUsersRef = useRef<Set<string>>(new Set());
  const [pendingTestId, setPendingTestId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('testId');
  });
  const [pendingTestMeta, setPendingTestMeta] = useState<ExamTest | null>(null);

  // Boot: non-blocking demo seeding & connectivity check, instant cache hydration, and background auth verification
  useEffect(() => {
    let mounted = true;
    let cleanup: (() => void) | undefined;

    if (!isFirebaseConfigured || bootSeed.session?.useDemoMode) {
      void ensureDemoSeeded();
    }
    if (isFirebaseConfigured) {
      void testFirestoreConnection();
    }
    if (pendingTestId) {
      void getExamTestById(pendingTestId, !isFirebaseConfigured)
        .then((found) => {
          if (mounted && found) setPendingTestMeta(found);
        })
        .catch(() => {
          // Non-blocking pre-auth test metadata lookup
        });
    }

    const resetUnauthenticatedState = () => {
      clearAllUserCaches();
      setUser(null);
      setTests([]);
      setTestsLoaded(false);
      setStudentSubmissions([]);
      setNotifications([]);
    };

    const boot = async () => {
      let authSubscribed = false;
      try {
        const session = await restoreJwtSession();
        if (!mounted) return;
        setDemoModeAvailable(Boolean(session.demoModeAvailable));

        if (session.authenticated && session.user) {
          if (!isFirebaseConfigured || session.user.isDemo) {
            const demoFlag = Boolean(session.user.isDemo);
            writeCachedSession(session.user, demoFlag);
            setUser(session.user);
            setUseDemoMode(demoFlag);
            if (demoFlag) {
              void ensureDemoSeeded();
            }
            return;
          }
        } else if (bootSeed.session?.useDemoMode || !isFirebaseConfigured) {
          if (bootSeed.session) {
            resetUnauthenticatedState();
          }
          if (!isFirebaseConfigured) {
            return;
          }
        }

        if (!isFirebaseConfigured) {
          return;
        }

        const unsubscribe = subscribeFirebaseAuth(
          (fbProfile) => {
            if (!mounted) return;
            if (fbProfile) {
              writeCachedSession(fbProfile, false);
              setUser(fbProfile);
              setUseDemoMode(false);
              setPendingAuthEmail(null);
            } else {
              resetUnauthenticatedState();
            }
            setInitializing(false);
          },
          (pendingEmail) => {
            if (!mounted) return;
            resetUnauthenticatedState();
            setPendingAuthEmail(pendingEmail);
            setInitializing(false);
          }
        );
        authSubscribed = true;
        cleanup = unsubscribe;
      } catch (err) {
        if (mounted) {
          setDataError(extractReadableError(err));
        }
      } finally {
        if (mounted && !authSubscribed) {
          setInitializing(false);
        }
      }
    };

    void boot();

    return () => {
      mounted = false;
      if (cleanup) cleanup();
    };
  }, [bootSeed.session, pendingTestId]);

  const refreshData = useCallback(
    async (
      currentUser: UserProfile,
      demo: boolean,
      options?: { silent?: boolean }
    ) => {
      if (!options?.silent) {
        setLoadingData(true);
      }
      setDataError(null);
      try {
        const [testsRes, subsRes, notifsRes] = await Promise.allSettled([
          listExamTests(currentUser, demo),
          currentUser.role === 'student'
            ? listSubmissionsForStudent(currentUser.uid, demo)
            : Promise.resolve<Submission[]>([]),
          listNotifications(currentUser, demo),
        ]);

        if (testsRes.status === 'fulfilled') {
          setTests(testsRes.value);
          setTestsLoaded(true);
          writeCachedTests(currentUser.uid, demo, testsRes.value);
          void prewarmTestsMedia(testsRes.value);
        } else {
          throw testsRes.reason;
        }

        if (
          currentUser.role === 'student' &&
          subsRes.status === 'fulfilled'
        ) {
          setStudentSubmissions(subsRes.value);
          writeCachedStudentSubmissions(currentUser.uid, demo, subsRes.value);
        }

        if (notifsRes.status === 'fulfilled') {
          setNotifications(notifsRes.value);
          writeCachedNotifications(currentUser.uid, demo, notifsRes.value);
        }
      } catch (err) {
        setDataError(extractReadableError(err));
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!user) return;
    let active = true;

    const cachedDash = readCachedDashboard(user.uid, useDemoMode);
    if (cachedDash) {
      if (cachedDash.tests) {
        setTests(cachedDash.tests);
        setTestsLoaded(true);
        void prewarmTestsMedia(cachedDash.tests);
      }
      if (user.role === 'student' && cachedDash.studentSubmissions) {
        setStudentSubmissions(cachedDash.studentSubmissions);
      }
      if (cachedDash.notifications) {
        setNotifications(cachedDash.notifications);
      }
    }

    const loadDashboardData = async () => {
      const hasCachedTests = Boolean(cachedDash?.tests);
      setLoadingData(!hasCachedTests);
      setDataError(null);
      try {
        const [testsRes, subsRes, notifsRes, targetTestRes] =
          await Promise.allSettled([
            listExamTests(user, useDemoMode),
            user.role === 'student'
              ? listSubmissionsForStudent(user.uid, useDemoMode)
              : Promise.resolve<Submission[]>([]),
            listNotifications(user, useDemoMode),
            pendingTestId
              ? getExamTestById(pendingTestId, useDemoMode)
              : Promise.resolve<ExamTest | null>(null),
          ]);

        if (!active) return;

        if (testsRes.status === 'fulfilled') {
          setTests(testsRes.value);
          setTestsLoaded(true);
          writeCachedTests(user.uid, useDemoMode, testsRes.value);
          void prewarmTestsMedia(testsRes.value);
        } else {
          throw testsRes.reason;
        }

        if (user.role === 'student' && subsRes.status === 'fulfilled') {
          setStudentSubmissions(subsRes.value);
          writeCachedStudentSubmissions(user.uid, useDemoMode, subsRes.value);
        }

        if (notifsRes.status === 'fulfilled') {
          setNotifications(notifsRes.value);
          writeCachedNotifications(user.uid, useDemoMode, notifsRes.value);
        }

        if (pendingTestId) {
          const target =
            targetTestRes.status === 'fulfilled' ? targetTestRes.value : null;
          if (target && (target.published || user.role === 'teacher')) {
            setActiveTest(target);
            setActiveView('take_test');
          } else {
            setDataError('This exam is no longer available or has been deleted.');
          }
          setPendingTestId(null);
          setPendingTestMeta(null);
          if (window.location.search.includes('testId=')) {
            const url = new URL(window.location.href);
            url.searchParams.delete('testId');
            window.history.replaceState(
              null,
              '',
              url.pathname + url.search + url.hash
            );
          }
        }
      } catch (err) {
        if (active) {
          setDataError(extractReadableError(err));
        }
      } finally {
        if (active) {
          setLoadingData(false);
        }
      }
    };

    void loadDashboardData();

    return () => {
      active = false;
    };
  }, [user, useDemoMode, pendingTestId]);

  // Real-time synchronization on the student side (tests, submissions, notifications)
  useEffect(() => {
    if (!user || user.role !== 'student') return;

    const unsubscribe = subscribeStudentRealtime({
      user,
      useDemoMode,
      onTests: (liveTests) => {
        setTests(liveTests);
        setTestsLoaded(true);
        setLoadingData(false);
        writeCachedTests(user.uid, useDemoMode, liveTests);
        void prewarmTestsMedia(liveTests);
      },
      onSubmissions: (liveSubmissions) => {
        setStudentSubmissions(liveSubmissions);
        writeCachedStudentSubmissions(user.uid, useDemoMode, liveSubmissions);
        setActiveSubmission((prev) => {
          if (!prev) return prev;
          return liveSubmissions.find((s) => s.id === prev.id) || prev;
        });
      },
      onNotifications: (liveNotifs) => {
        setNotifications(liveNotifs);
        writeCachedNotifications(user.uid, useDemoMode, liveNotifs);
      },
      onError: (err) => {
        setDataError(extractReadableError(err));
      },
    });

    return unsubscribe;
  }, [user, useDemoMode]);

  // Real-time notifications on the teacher side
  useEffect(() => {
    if (!user || user.role !== 'teacher') return;

    const unsubscribe = subscribeTeacherRealtime({
      user,
      useDemoMode,
      onNotifications: (liveNotifs) => {
        setNotifications(liveNotifs);
        writeCachedNotifications(user.uid, useDemoMode, liveNotifs);
      },
      onError: (err) => {
        setDataError(extractReadableError(err));
      },
    });

    return unsubscribe;
  }, [user, useDemoMode]);

  // Dispatch desktop & mobile device notifications for incoming unread alerts
  useEffect(() => {
    if (!user || notifications.length === 0) return;
    processIncomingDeviceNotifications(
      user.uid,
      notifications,
      initializedNotifUsersRef.current
    );
  }, [user, notifications]);

  // Real-time guard when a student is actively viewing/taking a test or viewing its results
  useEffect(() => {
    if (!user || user.role !== 'student') return;
    if (activeView !== 'take_test' || !activeTest) return;

    const unsubscribe = subscribeActiveTestRealtime({
      testId: activeTest.id,
      useDemoMode,
      onUpdate: (updatedTest) => {
        setActiveTest((prev) =>
          prev && prev.id === updatedTest.id ? updatedTest : prev
        );
      },
      onRemoved: () => {
        setActiveTest(null);
        setActiveView('dashboard');
        setDataError('This exam was removed or unpublished by the teacher.');
      },
    });

    return unsubscribe;
  }, [user, useDemoMode, activeView, activeTest?.id]);

  // If viewing a student result whose parent test was deleted in real time, return to dashboard
  useEffect(() => {
    if (!user || user.role !== 'student') return;
    if (activeView !== 'student_result' || !activeSubmission) return;
    if (!testsLoaded || loadingData || tests.length >= 50) return;

    const stillExists = tests.some((t) => t.id === activeSubmission.testId);
    if (!stillExists) {
      setActiveSubmission(null);
      setActiveTest(null);
      setActiveView('dashboard');
      setDataError('This exam was removed by the teacher.');
    }
  }, [user, activeView, activeSubmission, tests, testsLoaded, loadingData]);

  const handleAuthenticated = (profile: UserProfile, demo: boolean) => {
    setDataError(null);
    setPendingAuthEmail(null);
    writeCachedSession(profile, demo);
    if (demo) {
      void ensureDemoSeeded();
    }
    setUseDemoMode(demo);
    setUser(profile);
    setActiveView('dashboard');
  };

  const handleSignOut = async () => {
    try {
      await signOutUser(useDemoMode);
    } catch (err) {
      setDataError(extractReadableError(err));
    } finally {
      setUser(null);
      setTests([]);
      setTestsLoaded(false);
      setStudentSubmissions([]);
      setNotifications([]);
      setActiveTest(null);
      setDraftTest(null);
      setActiveSubmission(null);
      setActiveView('dashboard');
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    setNotifications((prev) => {
      const next = prev.map((n) => (n.id === id ? { ...n, read: true } : n));
      if (user) {
        writeCachedNotifications(user.uid, useDemoMode, next);
      }
      return next;
    });
    try {
      await markNotificationAsRead(id, useDemoMode);
    } catch {
      // Best-effort
    }
  };

  const handleVerifyFromNotification = async (
    notif: AppNotification,
    approved: boolean
  ) => {
    if (!notif.targetUserId || !notif.targetUserEmail) return;
    try {
      await setTeacherAccountVerified(
        {
          uid: notif.targetUserId,
          email: notif.targetUserEmail,
          displayName: notif.targetUserName || notif.targetUserEmail,
          verified: !approved,
          createdAt: notif.createdAt,
        },
        approved,
        useDemoMode
      );
      if (user) {
        const refreshed = await listNotifications(user, useDemoMode);
        setNotifications(refreshed);
        writeCachedNotifications(user.uid, useDemoMode, refreshed);
      }
    } catch (err) {
      setDataError(extractReadableError(err));
    }
  };

  const handleSaveTest = async (testToSave: ExamTest): Promise<ExamTest> => {
    const withEmail: ExamTest = {
      ...testToSave,
      teacherEmail: testToSave.teacherEmail || user?.email || '',
    };
    const saved = await saveExamTest(withEmail, useDemoMode);
    if (user) {
      await refreshData(user, useDemoMode, { silent: true });
    }
    return saved;
  };

  const handleDeleteTest = async (testToDelete: ExamTest): Promise<void> => {
    await deleteExamTest(testToDelete.id, useDemoMode);
    if (draftTest?.id === testToDelete.id) {
      setDraftTest(null);
    }
    if (activeTest?.id === testToDelete.id) {
      setActiveTest(null);
    }
    if (user) {
      removeTestFromCachedDashboard(user.uid, useDemoMode, testToDelete.id);
      await refreshData(user, useDemoMode, { silent: true });
    }
  };

  const handleSubmitted = async (submission: Submission) => {
    const saved = await saveSubmission(submission, useDemoMode);
    if (
      activeTest &&
      (activeTest.category === 'Writing' ||
        activeTest.sections.some(
          (sec) =>
            sec.layoutType === 'writing' ||
            sec.questions.some((q) => q.type === 'writing')
        ))
    ) {
      try {
        await createWritingSubmissionNotification({
          test: activeTest,
          submission: saved,
          useDemoMode,
        });
      } catch {
        // Non-blocking teacher alert
      }
    }
    setActiveSubmission(saved);
    setActiveView('student_result');
    if (user) {
      await refreshData(user, useDemoMode, { silent: true });
    }
  };

  const handleOpenNotification = async (notif: AppNotification) => {
    if (!user) return;
    if (notif.type === 'writing_submitted' && user.role === 'teacher') {
      if (notif.testId) {
        setFocusedTeacherTestId(notif.testId);
      }
      setActiveView('dashboard');
      return;
    }

    if (notif.type === 'writing_graded' && user.role === 'student') {
      const targetSub =
        studentSubmissions.find((s) => s.id === notif.submissionId) ||
        (await listSubmissionsForStudent(user.uid, useDemoMode)).find(
          (s) => s.id === notif.submissionId
        );
      if (targetSub) {
        setActiveSubmission(targetSub);
        const foundTest =
          tests.find((t) => t.id === targetSub.testId) ||
          (await getExamTestById(targetSub.testId, useDemoMode).catch(
            () => null
          ));
        setActiveTest(foundTest);
        setActiveView('student_result');
      }
    }
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#DEDBD2] flex items-center justify-center text-sm text-[#4A5759]">
        Loading Web-tutor...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        pendingTestTitle={pendingTestMeta?.title || null}
        initialPendingEmail={pendingAuthEmail}
        demoModeAvailable={demoModeAvailable}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (activeView === 'take_test' && activeTest) {
    return (
      <Suspense fallback={<ViewFallback />}>
        <StudentTestEngine
          test={activeTest}
          user={user}
          onExit={() => {
            setActiveTest(null);
            setActiveView('dashboard');
          }}
          onSubmitted={handleSubmitted}
        />
      </Suspense>
    );
  }

  const isDashboardView =
    !(activeView === 'admin_verify' && isAdminUser(user)) &&
    !(activeView === 'upload' && user.role === 'teacher') &&
    !(activeView === 'editor' && user.role === 'teacher' && Boolean(draftTest)) &&
    !(activeView === 'student_result' && Boolean(activeSubmission));

  return (
    <div className="h-screen overflow-hidden bg-[#DEDBD2] flex flex-col">
      <OfflineIndicator />
      <Navbar
        user={user}
        activeView={activeView}
        notifications={notifications}
        onNavigate={(view) => {
          setActiveView(view);
        }}
        onMarkNotificationRead={(id) => void handleMarkNotificationRead(id)}
        onOpenNotification={(notif) => void handleOpenNotification(notif)}
        onVerifyFromNotification={handleVerifyFromNotification}
        onSignOut={handleSignOut}
      />

      <main className="relative flex-1 min-h-0 overflow-y-auto">
        {isDashboardView ? (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-16 bottom-0 z-0 flex items-center justify-center overflow-hidden select-none"
          >
            <img
              src={dashboardBg}
              alt=""
              className="w-[60%] h-[60%] object-contain scale-[2] opacity-20 mix-blend-multiply"
            />
          </div>
        ) : null}

        {dataError ? (
          <div className="relative max-w-[1320px] w-full mx-auto px-6 pt-4">
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#F7E1D7] border border-[#EDAFB8] text-[#4A5759] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#4A5759]" />
                <span className="font-medium truncate">{dataError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={loadingData}
                  onClick={() => void refreshData(user, useDemoMode)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-md cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${loadingData ? 'animate-spin' : ''}`}
                  />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setDataError(null)}
                  aria-label="Dismiss"
                  className="p-1 text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="relative">
          {activeView === 'admin_verify' && isAdminUser(user) ? (
            <Suspense fallback={<ViewFallback />}>
              <AdminVerificationPanel
                useDemoMode={useDemoMode}
                onUpdated={() => {
                  void listNotifications(user, useDemoMode)
                    .then((fresh) => {
                      setNotifications(fresh);
                      writeCachedNotifications(user.uid, useDemoMode, fresh);
                    })
                    .catch(() => {});
                }}
              />
            </Suspense>
          ) : activeView === 'upload' && user.role === 'teacher' ? (
            <Suspense fallback={<ViewFallback />}>
              <TeacherUploadStudio
                user={user}
                useDemoMode={useDemoMode}
                onDraftReady={(draft) => {
                  setDraftTest(draft);
                  setActiveView('editor');
                }}
                onCancel={() => setActiveView('dashboard')}
              />
            </Suspense>
          ) : activeView === 'editor' &&
            user.role === 'teacher' &&
            draftTest ? (
            <Suspense fallback={<ViewFallback />}>
              <TeacherExamEditor
                initialDraft={draftTest}
                useDemoMode={useDemoMode}
                onSaveTest={handleSaveTest}
                onBackToDashboard={() => setActiveView('dashboard')}
              />
            </Suspense>
          ) : activeView === 'student_result' && activeSubmission ? (
            <Suspense fallback={<ViewFallback />}>
              <StudentResultView
                submission={activeSubmission}
                test={
                  tests.find((t) => t.id === activeSubmission.testId) || activeTest
                }
                onBack={() => setActiveView('dashboard')}
              />
            </Suspense>
          ) : user.role === 'teacher' ? (
            <TeacherDashboard
              user={user}
              tests={tests}
              useDemoMode={useDemoMode}
              loadingTests={loadingData}
              focusTestId={focusedTeacherTestId}
              onCreateNew={() => setActiveView('upload')}
              onEditTest={(test) => {
                setDraftTest(test);
                setActiveView('editor');
              }}
              onPreviewTest={(test) => {
                setActiveTest(test);
                setActiveView('take_test');
              }}
              onDeleteTest={handleDeleteTest}
            />
          ) : (
            <StudentDashboard
              user={user}
              tests={tests}
              submissions={studentSubmissions}
              loading={loadingData}
              onStartTest={(test) => {
                setActiveTest(test);
                setActiveView('take_test');
              }}
              onViewSubmission={async (sub) => {
                setActiveSubmission(sub);
                try {
                  const found =
                    tests.find((t) => t.id === sub.testId) ||
                    (await getExamTestById(sub.testId, useDemoMode));
                  setActiveTest(found);
                  setActiveView('student_result');
                } catch (err) {
                  setDataError(extractReadableError(err));
                }
              }}
            />
          )}
        </div>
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
