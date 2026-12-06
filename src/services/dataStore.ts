import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from '../firebaseConfig';
import type {
  ExamTest,
  Submission,
  UserProfile,
  UserRole,
} from '../types/exam';
import {
  createDemoSubmissions,
  createDemoTests,
  ensureDemoAudioSeeded,
} from './demoSeed';

const LS_USERS_KEY = 'examflow_demo_users_v1';
const LS_ACTIVE_USER_KEY = 'examflow_active_demo_user_v1';
const LS_TESTS_KEY = 'examflow_demo_tests_v1';
const LS_SUBMISSIONS_KEY = 'examflow_demo_submissions_v1';
const LS_SEEDED_KEY = 'examflow_demo_seeded_v1';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, data: T): void {
  localStorage.setItem(key, JSON.stringify(data));
}

export async function ensureDemoSeeded(): Promise<void> {
  const already = localStorage.getItem(LS_SEEDED_KEY);
  if (!already) {
    const tests = createDemoTests();
    const submissions = createDemoSubmissions();
    writeJson(LS_TESTS_KEY, tests);
    writeJson(LS_SUBMISSIONS_KEY, submissions);
    localStorage.setItem(LS_SEEDED_KEY, '1');
  }
  await ensureDemoAudioSeeded();
}

export function getActiveDemoUser(): UserProfile | null {
  return readJson<UserProfile | null>(LS_ACTIVE_USER_KEY, null);
}

export function signInDemoAccount(
  role: UserRole,
  customName?: string,
  customEmail?: string
): UserProfile {
  const profile: UserProfile =
    role === 'teacher'
      ? {
          uid: 'demo-teacher-01',
          email: customEmail || 'eleanor.vance@examflow.demo',
          displayName: customName || 'Dr. Eleanor Vance',
          role: 'teacher',
          isDemo: true,
          createdAt: new Date().toISOString(),
        }
      : {
          uid: 'demo-student-02',
          email: customEmail || 'alex.rivera@student.demo',
          displayName: customName || 'Alex Rivera',
          role: 'student',
          isDemo: true,
          createdAt: new Date().toISOString(),
        };
  writeJson(LS_ACTIVE_USER_KEY, profile);
  return profile;
}

export function demoSignUpOrSignInEmail(
  email: string,
  _password: string,
  role: UserRole,
  displayName?: string,
  isSignUp = false
): UserProfile {
  const users = readJson<Record<string, UserProfile>>(LS_USERS_KEY, {});
  const normalized = email.trim().toLowerCase();
  if (!isSignUp && users[normalized]) {
    writeJson(LS_ACTIVE_USER_KEY, users[normalized]);
    return users[normalized];
  }
  const newProfile: UserProfile = {
    uid: `demo-${role}-${Date.now()}`,
    email: normalized,
    displayName:
      displayName?.trim() ||
      normalized.split('@')[0].replace(/[._]/g, ' '),
    role,
    isDemo: true,
    createdAt: new Date().toISOString(),
  };
  users[normalized] = newProfile;
  writeJson(LS_USERS_KEY, users);
  writeJson(LS_ACTIVE_USER_KEY, newProfile);
  return newProfile;
}

export function clearDemoSession(): void {
  localStorage.removeItem(LS_ACTIVE_USER_KEY);
}

export async function signInWithFirebaseEmail(
  email: string,
  password: string
): Promise<UserProfile> {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const userRef = doc(db, 'users', cred.user.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${cred.user.uid}`);
  }
  const fallbackProfile: UserProfile = {
    uid: cred.user.uid,
    email: cred.user.email || email,
    displayName: cred.user.displayName || email.split('@')[0],
    role: 'student',
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(userRef, fallbackProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
  }
  return fallbackProfile;
}

export async function signUpWithFirebaseEmail(
  email: string,
  password: string,
  displayName: string,
  role: UserRole
): Promise<UserProfile> {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (displayName) {
    await updateProfile(cred.user, { displayName });
  }
  const profile: UserProfile = {
    uid: cred.user.uid,
    email: cred.user.email || email,
    displayName: displayName || email.split('@')[0],
    role,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'users', cred.user.uid), profile);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
  }
  return profile;
}

export async function signInWithFirebaseGoogle(
  defaultRole: UserRole
): Promise<UserProfile> {
  if (!isFirebaseConfigured || !auth || !db || !googleProvider) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await signInWithPopup(auth, googleProvider);
  const userRef = doc(db, 'users', cred.user.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${cred.user.uid}`);
  }
  const profile: UserProfile = {
    uid: cred.user.uid,
    email: cred.user.email || '',
    displayName: cred.user.displayName || 'ExamFlow User',
    role: defaultRole,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(userRef, profile);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
  }
  return profile;
}

export async function signOutUser(isDemo: boolean): Promise<void> {
  clearDemoSession();
  if (!isDemo && isFirebaseConfigured && auth) {
    await signOut(auth);
  }
}

export function subscribeFirebaseAuth(
  cb: (profile: UserProfile | null) => void
): () => void {
  if (!isFirebaseConfigured || !auth || !db) {
    return () => {};
  }
  return onAuthStateChanged(auth, async (fbUser) => {
    if (!fbUser) {
      cb(null);
      return;
    }
    try {
      const snap = await getDoc(doc(db!, 'users', fbUser.uid));
      if (snap.exists()) {
        cb(snap.data() as UserProfile);
      } else {
        cb({
          uid: fbUser.uid,
          email: fbUser.email || '',
          displayName: fbUser.displayName || 'ExamFlow User',
          role: 'student',
          createdAt: new Date().toISOString(),
        });
      }
    } catch {
      cb(null);
    }
  });
}

export async function saveExamTest(
  test: ExamTest,
  useDemoMode: boolean
): Promise<ExamTest> {
  const updated: ExamTest = {
    ...test,
    updatedAt: new Date().toISOString(),
  };
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'tests', updated.id), updated);
      return updated;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `tests/${updated.id}`);
    }
  }
  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  const idx = tests.findIndex((t) => t.id === updated.id);
  if (idx >= 0) {
    tests[idx] = updated;
  } else {
    tests.unshift(updated);
  }
  writeJson(LS_TESTS_KEY, tests);
  return updated;
}

export async function listExamTests(
  user: UserProfile,
  useDemoMode: boolean
): Promise<ExamTest[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const q =
        user.role === 'teacher'
          ? query(
              collection(db, 'tests'),
              where('teacherId', '==', user.uid),
              orderBy('createdAt', 'desc'),
              limit(50)
            )
          : query(
              collection(db, 'tests'),
              where('published', '==', true),
              orderBy('createdAt', 'desc'),
              limit(50)
            );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as ExamTest);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'tests');
    }
  }
  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  if (user.role === 'student') {
    return tests.filter((t) => t.published);
  }
  return tests;
}

export async function getExamTestById(
  testId: string,
  useDemoMode: boolean
): Promise<ExamTest | null> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'tests', testId));
      return snap.exists() ? (snap.data() as ExamTest) : null;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `tests/${testId}`);
    }
  }
  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  return tests.find((t) => t.id === testId) || null;
}

export async function saveSubmission(
  submission: Submission,
  useDemoMode: boolean
): Promise<Submission> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'submissions', submission.id), submission);
      return submission;
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `submissions/${submission.id}`
      );
    }
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  const idx = list.findIndex((s) => s.id === submission.id);
  if (idx >= 0) {
    list[idx] = submission;
  } else {
    list.unshift(submission);
  }
  writeJson(LS_SUBMISSIONS_KEY, list);
  return submission;
}

export async function listSubmissionsForTest(
  testId: string,
  useDemoMode: boolean
): Promise<Submission[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const q = query(
        collection(db, 'submissions'),
        where('testId', '==', testId),
        orderBy('submittedAt', 'desc'),
        limit(100)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Submission);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'submissions');
    }
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  return list.filter((s) => s.testId === testId);
}

export async function listSubmissionsForStudent(
  studentId: string,
  useDemoMode: boolean
): Promise<Submission[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const q = query(
        collection(db, 'submissions'),
        where('studentId', '==', studentId),
        orderBy('submittedAt', 'desc'),
        limit(50)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as Submission);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'submissions');
    }
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  return list.filter((s) => s.studentId === studentId);
}
