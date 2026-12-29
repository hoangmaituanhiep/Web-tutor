import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
} from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfig,
  googleProvider,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from '../firebaseConfig';
import type {
  AppNotification,
  ExamTest,
  Submission,
  TeacherAccountRecord,
  UserProfile,
  UserRole,
} from '../types/exam';
import {
  apiFetch,
  clearJwtSession,
  getSessionToken,
  getSessionUser,
  issueDemoJwtSession,
  issueFirebaseJwtSession,
} from './apiClient';
import { clearAllUserCaches } from './clientCache';
import {
  createDemoSubmissions,
  createDemoTests,
  ensureDemoAudioSeeded,
} from './demoSeed';
import {
  clearUserMediaCache,
  deleteBlobAudioUrls,
  deleteMediaAssetsByIds,
  isVercelBlobUrl,
} from './mediaStore';

const LS_USERS_KEY = 'examflow_demo_users_v1';
const LS_TEACHER_ACCOUNTS_KEY = 'webtutor_demo_teacher_accounts_v1';
const LS_NOTIFICATIONS_KEY = 'webtutor_demo_notifications_v1';
const LS_TESTS_KEY = 'examflow_demo_tests_v1';
const LS_SUBMISSIONS_KEY = 'examflow_demo_submissions_v1';
const LS_SEEDED_KEY = 'examflow_demo_seeded_v1';

export class PendingTeacherVerificationError extends Error {
  email: string;
  justCreated: boolean;

  constructor(email: string, justCreated = false) {
    super(
      justCreated
        ? 'Account created. Verification notice sent to an administrator.'
        : 'Pending verification by an administrator.'
    );
    this.name = 'PendingTeacherVerificationError';
    this.email = email;
    this.justCreated = justCreated;
  }
}

export function isAdminUser(user?: UserProfile | null): boolean {
  return Boolean(user?.isAdmin);
}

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

const DEMO_SYNC_EVENT = 'webtutor:demo-sync';
const DEMO_SYNC_CHANNEL = 'webtutor_demo_sync_v1';

function notifyDemoStoreChanged(): void {
  try {
    window.dispatchEvent(new Event(DEMO_SYNC_EVENT));
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(DEMO_SYNC_CHANNEL);
      ch.postMessage({ updatedAt: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore environments without BroadcastChannel
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== undefined) {
          out[k] = stripUndefinedDeep(v);
        }
      }
      return out as T;
    }
  }
  return value;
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
  const existingTeachers = readJson<TeacherAccountRecord[]>(
    LS_TEACHER_ACCOUNTS_KEY,
    []
  );
  if (existingTeachers.length === 0) {
    writeJson(LS_TEACHER_ACCOUNTS_KEY, [
      {
        uid: 'demo-teacher-01',
        email: 'eleanor.vance@web-tutor.demo',
        displayName: 'Dr. Eleanor Vance',
        verified: true,
        createdAt: '2026-12-05T09:00:00.000Z',
        verifiedAt: '2026-12-05T09:00:00.000Z',
        verifiedBy: 'Administrator',
      },
    ]);
  }
  void ensureDemoAudioSeeded();
}

async function notifyTeacherRequestOnServer(params: {
  displayName: string;
  idToken?: string;
}): Promise<AppNotification | null> {
  try {
    const resp = await apiFetch('/api/notifications/teacher-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: params.displayName,
        idToken: params.idToken,
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { notification?: AppNotification };
    return data.notification || null;
  } catch {
    return null;
  }
}

function upsertDemoTeacherRecord(record: TeacherAccountRecord): void {
  const list = readJson<TeacherAccountRecord[]>(LS_TEACHER_ACCOUNTS_KEY, []);
  const idx = list.findIndex(
    (t) =>
      t.uid === record.uid ||
      t.email.toLowerCase() === record.email.toLowerCase()
  );
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...record };
  } else {
    list.unshift(record);
  }
  writeJson(LS_TEACHER_ACCOUNTS_KEY, list);
}

function pushDemoNotification(notif: AppNotification): void {
  const list = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []);
  if (!list.some((n) => n.id === notif.id)) {
    list.unshift(notif);
    writeJson(LS_NOTIFICATIONS_KEY, list);
  }
}

export async function signInDemoAccount(
  role: UserRole,
  demoSecret: string,
  customName?: string,
  customEmail?: string
): Promise<UserProfile> {
  const uid = role === 'teacher' ? 'demo-teacher-01' : 'demo-student-02';
  const email =
    role === 'teacher'
      ? customEmail || 'eleanor.vance@web-tutor.demo'
      : customEmail || 'alex.rivera@student.demo';
  const displayName =
    role === 'teacher'
      ? customName || 'Dr. Eleanor Vance'
      : customName || 'Alex Rivera';

  const profile = await issueDemoJwtSession({
    uid,
    email,
    displayName,
    role,
    demoSecret,
  });
  return { ...profile, isAdmin: false };
}

export async function demoSignUpOrSignInEmail(
  email: string,
  _password: string,
  role: UserRole,
  demoSecret: string,
  displayName?: string,
  isSignUp = false
): Promise<UserProfile> {
  const users = readJson<Record<string, UserProfile>>(LS_USERS_KEY, {});
  const normalized = email.trim().toLowerCase();
  const existing = users[normalized];

  if (!isSignUp && existing) {
    try {
      const sessionUser = await issueDemoJwtSession({
        uid: existing.uid,
        email: existing.email,
        displayName: existing.displayName,
        role: existing.role,
        isSignUp: false,
        demoSecret,
      });
      users[normalized] = sessionUser;
      writeJson(LS_USERS_KEY, users);
      return sessionUser;
    } catch (err) {
      if ((err as { pendingVerification?: boolean }).pendingVerification) {
        throw new PendingTeacherVerificationError(normalized, false);
      }
      throw err;
    }
  }

  const finalRole: UserRole = role;
  const finalName =
    displayName?.trim() ||
    existing?.displayName ||
    normalized.split('@')[0].replace(/[._]/g, ' ');
  const uid = existing?.uid || `demo-${finalRole}-${Date.now()}`;
  const now = new Date().toISOString();

  if (finalRole === 'teacher') {
    const unverifiedProfile: UserProfile = {
      uid,
      email: normalized,
      displayName: finalName,
      role: 'teacher',
      verified: false,
      isDemo: true,
      createdAt: existing?.createdAt || now,
    };
    users[normalized] = unverifiedProfile;
    writeJson(LS_USERS_KEY, users);

    upsertDemoTeacherRecord({
      uid,
      email: normalized,
      displayName: finalName,
      verified: false,
      createdAt: unverifiedProfile.createdAt,
      updatedAt: now,
    });

    try {
      await issueDemoJwtSession({
        uid,
        email: normalized,
        displayName: finalName,
        role: 'teacher',
        isSignUp: true,
        demoSecret,
      });
    } catch (err) {
      if (!(err as { pendingVerification?: boolean }).pendingVerification) {
        throw err;
      }
    }

    const serverNotif = await notifyTeacherRequestOnServer({
      displayName: finalName,
    });
    pushDemoNotification(
      serverNotif || {
        id: `notif-req-${uid}-${Date.now()}`,
        recipientEmail: 'admin',
        type: 'teacher_verification_request',
        title: 'Teacher Account Request',
        message: `${finalName} (${normalized}) requested a Teacher account.`,
        targetUserId: uid,
        targetUserName: finalName,
        targetUserEmail: normalized,
        status: 'pending',
        read: false,
        createdAt: now,
      }
    );

    throw new PendingTeacherVerificationError(normalized, true);
  }

  const sessionUser = await issueDemoJwtSession({
    uid,
    email: normalized,
    displayName: finalName,
    role: finalRole,
    isSignUp,
    demoSecret,
  });
  users[normalized] = sessionUser;
  writeJson(LS_USERS_KEY, users);
  return sessionUser;
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const message =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown }).message ?? err);
  return (
    code === 'permission-denied' ||
    message.toLowerCase().includes('missing or insufficient permissions')
  );
}

async function ensureTeacherRecordsAndRequest(params: {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  idToken: string;
  verified: boolean;
}): Promise<void> {
  if (db) {
    try {
      const teacherDocRef = doc(db, 'teacher_accounts', params.uid);
      const teacherSnap = await getDoc(teacherDocRef);
      if (!teacherSnap.exists()) {
        await setDoc(teacherDocRef, {
          uid: params.uid,
          email: params.email,
          displayName: params.displayName,
          verified: params.verified,
          createdAt: params.createdAt,
        });
      }
      if (!params.verified) {
        const notifId = `notif_req_${params.uid}`;
        const notifRef = doc(db, 'notifications', notifId);
        const notifSnap = await getDoc(notifRef);
        if (!notifSnap.exists()) {
          await setDoc(notifRef, {
            id: notifId,
            recipientEmail: 'admin',
            type: 'teacher_verification_request',
            title: 'Teacher Account Request',
            message: `${params.displayName} (${params.email}) requested a Teacher account.`,
            targetUserId: params.uid,
            targetUserName: params.displayName,
            targetUserEmail: params.email,
            status: 'pending',
            read: false,
            createdAt: params.createdAt,
          });
        }
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Permissions pending for teacher_accounts/notifications. Deploy updated firestore.rules; syncing request via server.'
        );
      } else {
        throw err;
      }
    }
  }
  if (!params.verified) {
    await notifyTeacherRequestOnServer({
      displayName: params.displayName,
      idToken: params.idToken,
    });
  }
}

export async function signInWithFirebaseEmail(
  email: string,
  password: string
): Promise<UserProfile> {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const userEmail = (cred.user.email || email).trim().toLowerCase();

  const userRef = doc(db, 'users', cred.user.uid);
  let profile: UserProfile | null = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      profile = snap.data() as UserProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${cred.user.uid}`);
  }

  if (!profile) {
    const now = new Date().toISOString();
    profile = {
      uid: cred.user.uid,
      email: userEmail,
      displayName: cred.user.displayName || userEmail.split('@')[0],
      role: 'student',
      verified: cred.user.emailVerified === true,
      createdAt: now,
    };
    try {
      await setDoc(userRef, profile);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
    }
  }

  const idToken = await cred.user.getIdToken();

  try {
    return await issueFirebaseJwtSession({ idToken });
  } catch (err) {
    if ((err as { pendingVerification?: boolean }).pendingVerification) {
      try {
        await ensureTeacherRecordsAndRequest({
          uid: profile.uid,
          email: profile.email,
          displayName: profile.displayName,
          createdAt: profile.createdAt,
          idToken,
          verified: false,
        });
      } catch {
        // Best-effort notification sync
      }
      await signOut(auth);
      throw new PendingTeacherVerificationError(profile.email, false);
    }
    throw err;
  }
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
  const finalEmail = (cred.user.email || email).trim().toLowerCase();
  const finalRole: UserRole = role;
  const verified =
    finalRole === 'student' ? cred.user.emailVerified === true : false;
  const now = new Date().toISOString();

  const profile: UserProfile = {
    uid: cred.user.uid,
    email: finalEmail,
    displayName: displayName || finalEmail.split('@')[0],
    role: finalRole,
    verified,
    createdAt: now,
  };

  try {
    await setDoc(doc(db, 'users', cred.user.uid), profile);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      console.warn(
        '[Firestore] Legacy users schema active; writing compatibility user profile until firestore.rules is deployed.'
      );
      try {
        await setDoc(doc(db, 'users', cred.user.uid), {
          uid: profile.uid,
          email: profile.email,
          displayName: profile.displayName,
          role: profile.role,
          createdAt: profile.createdAt,
        });
      } catch (legacyErr) {
        handleFirestoreError(
          legacyErr,
          OperationType.CREATE,
          `users/${cred.user.uid}`
        );
      }
    } else {
      handleFirestoreError(err, OperationType.CREATE, `users/${cred.user.uid}`);
    }
  }

  const idToken = await cred.user.getIdToken();

  if (finalRole === 'teacher') {
    await ensureTeacherRecordsAndRequest({
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName,
      createdAt: now,
      idToken,
      verified: false,
    });
    await signOut(auth);
    throw new PendingTeacherVerificationError(finalEmail, true);
  }

  if (!cred.user.emailVerified) {
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Best-effort email verification
    }
  }

  return issueFirebaseJwtSession({ idToken });
}

export async function signInWithFirebaseGoogle(
  defaultRole: UserRole
): Promise<UserProfile> {
  if (!isFirebaseConfigured || !auth || !db || !googleProvider) {
    throw new Error('Firebase is not configured.');
  }
  const cred = await signInWithPopup(auth, googleProvider);
  const userRef = doc(db, 'users', cred.user.uid);
  const userEmail = (cred.user.email || '').trim().toLowerCase();

  let profile: UserProfile | null = null;
  let isNew = false;

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      profile = snap.data() as UserProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${cred.user.uid}`);
  }

  const idToken = await cred.user.getIdToken();

  if (!profile) {
    isNew = true;
    const now = new Date().toISOString();
    const finalRole: UserRole = defaultRole;
    const verified =
      finalRole === 'student' ? cred.user.emailVerified === true : false;
    profile = {
      uid: cred.user.uid,
      email: userEmail,
      displayName: cred.user.displayName || 'Web-tutor User',
      role: finalRole,
      verified,
      createdAt: now,
    };
    try {
      await setDoc(userRef, profile);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Legacy users schema active; writing compatibility user profile until firestore.rules is deployed.'
        );
        try {
          await setDoc(userRef, {
            uid: profile.uid,
            email: profile.email,
            displayName: profile.displayName,
            role: profile.role,
            createdAt: profile.createdAt,
          });
        } catch (legacyErr) {
          handleFirestoreError(
            legacyErr,
            OperationType.CREATE,
            `users/${cred.user.uid}`
          );
        }
      } else {
        handleFirestoreError(
          err,
          OperationType.CREATE,
          `users/${cred.user.uid}`
        );
      }
    }

    if (finalRole === 'teacher') {
      await ensureTeacherRecordsAndRequest({
        uid: profile.uid,
        email: profile.email,
        displayName: profile.displayName,
        createdAt: now,
        idToken,
        verified: false,
      });
    }
  }

  try {
    return await issueFirebaseJwtSession({ idToken });
  } catch (err) {
    if ((err as { pendingVerification?: boolean }).pendingVerification) {
      if (!isNew) {
        try {
          await ensureTeacherRecordsAndRequest({
            uid: profile.uid,
            email: profile.email,
            displayName: profile.displayName,
            createdAt: profile.createdAt,
            idToken,
            verified: false,
          });
        } catch {
          // Ignore if already sent
        }
      }
      await signOut(auth);
      throw new PendingTeacherVerificationError(profile.email, isNew);
    }
    throw err;
  }
}

export async function signOutUser(isDemo: boolean): Promise<void> {
  clearAllUserCaches();
  await Promise.allSettled([
    clearUserMediaCache(),
    clearJwtSession(),
    !isDemo && isFirebaseConfigured && auth ? signOut(auth) : Promise.resolve(),
  ]);
}

async function waitForFirebaseAuthReady(): Promise<boolean> {
  if (!isFirebaseConfigured || !auth) return false;
  try {
    if (typeof auth.authStateReady === 'function') {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
    }
  } catch {
    // Proceed and let callers handle missing auth gracefully
  }
  return Boolean(auth.currentUser);
}

export function subscribeFirebaseAuth(
  cb: (profile: UserProfile | null) => void,
  onPendingTeacher?: (email: string) => void
): () => void {
  if (!isFirebaseConfigured || !auth || !db) {
    return () => {};
  }
  return onAuthStateChanged(auth, async (fbUser) => {
    if (!fbUser) {
      cb(null);
      return;
    }
    const existingSessionUser = getSessionUser();
    if (
      getSessionToken() &&
      existingSessionUser &&
      existingSessionUser.uid === fbUser.uid &&
      !existingSessionUser.isDemo
    ) {
      cb(existingSessionUser);
      return;
    }
    try {
      const idToken = await fbUser.getIdToken();
      const jwtUser = await issueFirebaseJwtSession({ idToken });
      cb(jwtUser);
    } catch (err) {
      if ((err as { pendingVerification?: boolean }).pendingVerification) {
        await signOut(auth!);
        onPendingTeacher?.(fbUser.email || '');
        cb(null);
        return;
      }
      // Do not wipe a valid Firebase multi-device session on transient API errors
      console.warn(
        '[Auth] Failed to refresh JWT session; keeping Firebase session active.',
        err
      );
      if (existingSessionUser && existingSessionUser.uid === fbUser.uid) {
        cb(existingSessionUser);
      } else {
        cb(null);
      }
    }
  });
}

function collectTestMediaAssetIds(test?: ExamTest | null): string[] {
  if (!test) return [];
  const ids: string[] = [];
  for (const img of test.images || []) {
    if (img.mediaAssetId) ids.push(img.mediaAssetId);
    if (img.indexedDbKey) ids.push(img.indexedDbKey);
  }
  return Array.from(new Set(ids));
}

function collectTestBlobAudioUrls(test?: ExamTest | null): string[] {
  if (!test) return [];
  const urls: string[] = [];
  for (const track of test.audioTracks || []) {
    if (track.url && isVercelBlobUrl(track.url)) {
      urls.push(track.url);
    }
  }
  return Array.from(new Set(urls));
}

export async function saveExamTest(
  test: ExamTest,
  useDemoMode: boolean
): Promise<ExamTest> {
  const updated: ExamTest = stripUndefinedDeep({
    ...test,
    updatedAt: new Date().toISOString(),
  });
  const nextAssetSet = new Set(collectTestMediaAssetIds(updated));
  const nextBlobAudioSet = new Set(collectTestBlobAudioUrls(updated));

  if (!useDemoMode && isFirebaseConfigured && db) {
    let removedIds: string[] = [];
    let removedBlobAudioUrls: string[] = [];
    try {
      const existingSnap = await getDoc(doc(db, 'tests', updated.id));
      if (existingSnap.exists()) {
        const existingTest = existingSnap.data() as ExamTest;
        removedIds = collectTestMediaAssetIds(existingTest).filter(
          (id) => !nextAssetSet.has(id)
        );
        removedBlobAudioUrls = collectTestBlobAudioUrls(existingTest).filter(
          (url) => !nextBlobAudioSet.has(url)
        );
      }
    } catch {
      // Non-blocking orphan check
    }

    try {
      await setDoc(doc(db, 'tests', updated.id), updated);
      if (removedIds.length > 0) {
        void deleteMediaAssetsByIds(removedIds, false);
      }
      if (removedBlobAudioUrls.length > 0) {
        void deleteBlobAudioUrls(removedBlobAudioUrls);
      }
      return updated;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `tests/${updated.id}`);
    }
  }
  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  const idx = tests.findIndex((t) => t.id === updated.id);
  if (idx >= 0) {
    const removedIds = collectTestMediaAssetIds(tests[idx]).filter(
      (id) => !nextAssetSet.has(id)
    );
    tests[idx] = updated;
    if (removedIds.length > 0) {
      void deleteMediaAssetsByIds(removedIds, true);
    }
  } else {
    tests.unshift(updated);
  }
  writeJson(LS_TESTS_KEY, tests);
  notifyDemoStoreChanged();
  return updated;
}

export async function deleteExamTest(
  testId: string,
  useDemoMode: boolean
): Promise<void> {
  let assetIdsToDelete: string[] = [];
  let blobAudioUrlsToDelete: string[] = [];

  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const testSnap = await getDoc(doc(db, 'tests', testId));
      if (testSnap.exists()) {
        const existingTest = testSnap.data() as ExamTest;
        assetIdsToDelete = collectTestMediaAssetIds(existingTest);
        blobAudioUrlsToDelete = collectTestBlobAudioUrls(existingTest);
      }
    } catch {
      // Non-blocking media lookup
    }

    // Delete child submissions first while parent test doc exists for rule validation
    try {
      while (true) {
        const subSnap = await getDocs(
          query(
            collection(db, 'submissions'),
            where('testId', '==', testId),
            limit(400)
          )
        );
        if (subSnap.empty) break;
        const batch = writeBatch(db);
        subSnap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
        await batch.commit();
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Missing permissions to delete submissions. Deploy updated firestore.rules to Firebase Console; proceeding to delete test document.'
        );
      } else {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `submissions (testId=${testId})`
        );
      }
    }

    try {
      await deleteDoc(doc(db, 'tests', testId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `tests/${testId}`);
    }

    if (assetIdsToDelete.length > 0) {
      void deleteMediaAssetsByIds(assetIdsToDelete, false);
    }
    if (blobAudioUrlsToDelete.length > 0) {
      void deleteBlobAudioUrls(blobAudioUrlsToDelete);
    }
  }

  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  const localTarget = tests.find((t) => t.id === testId);
  const localAssets = collectTestMediaAssetIds(localTarget);
  if (localAssets.length > 0) {
    void deleteMediaAssetsByIds(localAssets, useDemoMode);
  }
  writeJson(
    LS_TESTS_KEY,
    tests.filter((t) => t.id !== testId)
  );

  const submissions = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  writeJson(
    LS_SUBMISSIONS_KEY,
    submissions.filter((s) => s.testId !== testId)
  );
  notifyDemoStoreChanged();
}

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const message =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown }).message ?? err);
  return (
    code === 'failed-precondition' ||
    message.toLowerCase().includes('requires an index')
  );
}

function extractConsoleIndexLink(err: unknown): string | null {
  const message =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown })?.message ?? err ?? '');
  const match = /https:\/\/console\.firebase\.google\.com\S+/i.exec(message);
  return match ? match[0] : null;
}

function compareDescTimestamp(a?: string, b?: string): number {
  const ta = a ? Date.parse(a) : 0;
  const tb = b ? Date.parse(b) : 0;
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
    return tb - ta;
  }
  return (b || '').localeCompare(a || '');
}

async function runIndexedQueryWithFallback<T>(
  indexedQuery: Query<DocumentData>,
  fallbackQuery: Query<DocumentData>,
  sortDesc: (a: T, b: T) => number,
  collectionPath: string,
  returnNullOnPermissionDenied = false
): Promise<T[] | null> {
  try {
    const snap = await getDocs(indexedQuery);
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    if (returnNullOnPermissionDenied && isPermissionDeniedError(err)) {
      console.warn(
        `[Firestore] Missing permissions for "${collectionPath}". Deploy firestore.rules to Firebase Console; using server fallback.`
      );
      return null;
    }
    if (isMissingIndexError(err)) {
      const link = extractConsoleIndexLink(err);
      console.warn(
        link
          ? `[Firestore] Composite index missing for "${collectionPath}". Using client-side sort. Create index: ${link}`
          : `[Firestore] Composite index missing for "${collectionPath}". Using client-side sort.`
      );
      try {
        const fallbackSnap = await getDocs(fallbackQuery);
        return fallbackSnap.docs.map((d) => d.data() as T).sort(sortDesc);
      } catch (fallbackErr) {
        if (
          returnNullOnPermissionDenied &&
          isPermissionDeniedError(fallbackErr)
        ) {
          console.warn(
            `[Firestore] Missing permissions for "${collectionPath}". Deploy firestore.rules to Firebase Console; using server fallback.`
          );
          return null;
        }
        handleFirestoreError(fallbackErr, OperationType.LIST, collectionPath);
      }
    }
    handleFirestoreError(err, OperationType.LIST, collectionPath);
  }
}

export async function listExamTests(
  user: UserProfile,
  useDemoMode: boolean
): Promise<ExamTest[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    const authed = await waitForFirebaseAuthReady();
    if (!authed) return [];
    const indexedQuery =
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
    const fallbackQuery =
      user.role === 'teacher'
        ? query(
            collection(db, 'tests'),
            where('teacherId', '==', user.uid),
            limit(50)
          )
        : query(
            collection(db, 'tests'),
            where('published', '==', true),
            limit(50)
          );
    return (
      (await runIndexedQueryWithFallback<ExamTest>(
        indexedQuery,
        fallbackQuery,
        (a, b) => compareDescTimestamp(a.createdAt, b.createdAt),
        'tests'
      )) || []
    );
  }
  const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
  const filtered =
    user.role === 'student' ? tests.filter((t) => t.published) : tests;
  return [...filtered].sort((a, b) =>
    compareDescTimestamp(a.createdAt, b.createdAt)
  );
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
      if (isPermissionDeniedError(err)) {
        return null;
      }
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
  const sanitized = stripUndefinedDeep(submission);
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'submissions', sanitized.id), sanitized);
      return sanitized;
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `submissions/${sanitized.id}`
      );
    }
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  const idx = list.findIndex((s) => s.id === sanitized.id);
  if (idx >= 0) {
    list[idx] = sanitized;
  } else {
    list.unshift(sanitized);
  }
  writeJson(LS_SUBMISSIONS_KEY, list);
  notifyDemoStoreChanged();
  return sanitized;
}

export async function listSubmissionsForTest(
  testId: string,
  useDemoMode: boolean
): Promise<Submission[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    const indexedQuery = query(
      collection(db, 'submissions'),
      where('testId', '==', testId),
      orderBy('submittedAt', 'desc'),
      limit(100)
    );
    const fallbackQuery = query(
      collection(db, 'submissions'),
      where('testId', '==', testId),
      limit(100)
    );
    return (
      (await runIndexedQueryWithFallback<Submission>(
        indexedQuery,
        fallbackQuery,
        (a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt),
        'submissions'
      )) || []
    );
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  return list
    .filter((s) => s.testId === testId)
    .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
}

export async function listSubmissionsForStudent(
  studentId: string,
  useDemoMode: boolean
): Promise<Submission[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    const authed = await waitForFirebaseAuthReady();
    if (!authed) return [];
    const indexedQuery = query(
      collection(db, 'submissions'),
      where('studentId', '==', studentId),
      orderBy('submittedAt', 'desc'),
      limit(50)
    );
    const fallbackQuery = query(
      collection(db, 'submissions'),
      where('studentId', '==', studentId),
      limit(50)
    );
    return (
      (await runIndexedQueryWithFallback<Submission>(
        indexedQuery,
        fallbackQuery,
        (a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt),
        'submissions'
      )) || []
    );
  }
  const list = readJson<Submission[]>(LS_SUBMISSIONS_KEY, []);
  return list
    .filter((s) => s.studentId === studentId)
    .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
}

function formatRealtimeFirestoreError(
  err: unknown,
  operationType: OperationType,
  path: string
): Error {
  try {
    handleFirestoreError(err, operationType, path);
  } catch (formatted) {
    return formatted instanceof Error
      ? formatted
      : new Error(String(formatted));
  }
}

export function subscribeStudentRealtime(params: {
  user: UserProfile;
  useDemoMode: boolean;
  onTests: (tests: ExamTest[]) => void;
  onSubmissions: (submissions: Submission[]) => void;
  onNotifications: (notifications: AppNotification[]) => void;
  onError?: (err: Error) => void;
}): () => void {
  const {
    user,
    useDemoMode,
    onTests,
    onSubmissions,
    onNotifications,
    onError,
  } = params;

  if (!useDemoMode && isFirebaseConfigured && db) {
    let active = true;
    let unsubTests: () => void = () => {};
    let unsubSubs: () => void = () => {};
    let unsubNotifs: () => void = () => {};

    void waitForFirebaseAuthReady().then((authed) => {
      if (!active || !authed || !db) return;

      const testsQuery = query(
        collection(db, 'tests'),
        where('published', '==', true),
        limit(50)
      );
      const subsQuery = query(
        collection(db, 'submissions'),
        where('studentId', '==', user.uid),
        limit(50)
      );
      const notifsQuery = query(
        collection(db, 'notifications'),
        where('recipientUid', '==', user.uid),
        limit(30)
      );

      unsubTests = onSnapshot(
        testsQuery,
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as ExamTest)
            .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
          onTests(items);
        },
        (err) => {
          onError?.(
            formatRealtimeFirestoreError(err, OperationType.LIST, 'tests')
          );
        }
      );

      unsubSubs = onSnapshot(
        subsQuery,
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as Submission)
            .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
          onSubmissions(items);
        },
        (err) => {
          onError?.(
            formatRealtimeFirestoreError(err, OperationType.LIST, 'submissions')
          );
        }
      );

      unsubNotifs = onSnapshot(
        notifsQuery,
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as AppNotification)
            .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
          onNotifications(items);
        },
        (err) => {
          if (!isPermissionDeniedError(err)) {
            console.warn(
              '[Firestore] Realtime notifications paused:',
              err instanceof Error ? err.message : err
            );
          }
        }
      );
    });

    return () => {
      active = false;
      unsubTests();
      unsubSubs();
      unsubNotifs();
    };
  }

  const syncLocal = () => {
    const localTests = readJson<ExamTest[]>(LS_TESTS_KEY, [])
      .filter((t) => t.published)
      .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
    onTests(localTests);

    const localSubs = readJson<Submission[]>(LS_SUBMISSIONS_KEY, [])
      .filter((s) => s.studentId === user.uid)
      .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
    onSubmissions(localSubs);

    const localNotifs = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, [])
      .filter(
        (n) =>
          n.recipientUid === user.uid ||
          (n.recipientEmail &&
            n.recipientEmail.toLowerCase() === user.email.toLowerCase())
      )
      .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
    onNotifications(localNotifs);
  };

  syncLocal();

  const onStorage = (e: StorageEvent) => {
    if (
      !e.key ||
      e.key === LS_TESTS_KEY ||
      e.key === LS_SUBMISSIONS_KEY ||
      e.key === LS_NOTIFICATIONS_KEY
    ) {
      syncLocal();
    }
  };
  const onDemoEvent = () => syncLocal();

  window.addEventListener('storage', onStorage);
  window.addEventListener(DEMO_SYNC_EVENT, onDemoEvent);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DEMO_SYNC_CHANNEL);
    channel.onmessage = () => syncLocal();
  }

  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(DEMO_SYNC_EVENT, onDemoEvent);
    channel?.close();
  };
}

export function subscribeActiveTestRealtime(params: {
  testId: string;
  useDemoMode: boolean;
  onUpdate: (test: ExamTest) => void;
  onRemoved: () => void;
}): () => void {
  const { testId, useDemoMode, onUpdate, onRemoved } = params;

  if (!useDemoMode && isFirebaseConfigured && db) {
    const unsubscribe = onSnapshot(
      doc(db, 'tests', testId),
      (snap) => {
        if (!snap.exists()) {
          onRemoved();
          return;
        }
        const data = snap.data() as ExamTest;
        if (!data.published) {
          onRemoved();
          return;
        }
        onUpdate(data);
      },
      (err) => {
        if (isPermissionDeniedError(err)) {
          onRemoved();
        }
      }
    );
    return unsubscribe;
  }

  const checkLocal = () => {
    const tests = readJson<ExamTest[]>(LS_TESTS_KEY, []);
    const found = tests.find((t) => t.id === testId);
    if (!found || !found.published) {
      onRemoved();
    } else {
      onUpdate(found);
    }
  };

  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === LS_TESTS_KEY) {
      checkLocal();
    }
  };
  const onDemoEvent = () => checkLocal();

  window.addEventListener('storage', onStorage);
  window.addEventListener(DEMO_SYNC_EVENT, onDemoEvent);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DEMO_SYNC_CHANNEL);
    channel.onmessage = () => checkLocal();
  }

  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(DEMO_SYNC_EVENT, onDemoEvent);
    channel?.close();
  };
}

export async function listTeacherAccounts(
  useDemoMode: boolean
): Promise<TeacherAccountRecord[]> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const snap = await getDocs(
        query(collection(db, 'teacher_accounts'), limit(100))
      );
      const records = snap.docs.map((d) => d.data() as TeacherAccountRecord);
      if (records.length > 0) {
        return records.sort((a, b) =>
          compareDescTimestamp(a.createdAt, b.createdAt)
        );
      }
      // Fallback: also inspect users collection with role == 'teacher'
      const usersSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('role', '==', 'teacher'),
          limit(100)
        )
      );
      return usersSnap.docs
        .map((d) => {
          const u = d.data() as UserProfile;
          return {
            uid: u.uid,
            email: u.email,
            displayName: u.displayName,
            verified: Boolean(u.verified),
            createdAt: u.createdAt,
          };
        })
        .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Missing permissions for "teacher_accounts". Deploy firestore.rules to Firebase Console; falling back to server list.'
        );
      } else {
        handleFirestoreError(err, OperationType.LIST, 'teacher_accounts');
      }
    }
  }

  let serverTeachers: TeacherAccountRecord[] = [];
  try {
    const resp = await apiFetch('/api/admin/teachers', { method: 'GET' });
    if (resp.ok) {
      const data = (await resp.json()) as {
        teachers?: TeacherAccountRecord[];
      };
      serverTeachers = data.teachers || [];
    }
  } catch {
    // Fallback to local demo list
  }
  const localTeachers = readJson<TeacherAccountRecord[]>(
    LS_TEACHER_ACCOUNTS_KEY,
    []
  );
  const byUid = new Map<string, TeacherAccountRecord>();
  for (const item of localTeachers) {
    byUid.set(item.uid, item);
  }
  for (const item of serverTeachers) {
    byUid.set(item.uid, item);
  }
  return Array.from(byUid.values()).sort((a, b) =>
    compareDescTimestamp(a.createdAt, b.createdAt)
  );
}

export async function setTeacherAccountVerified(
  teacher: TeacherAccountRecord,
  verified: boolean,
  useDemoMode: boolean
): Promise<TeacherAccountRecord> {
  const now = new Date().toISOString();
  const updated: TeacherAccountRecord = {
    ...teacher,
    verified,
    updatedAt: now,
    verifiedAt: verified ? now : undefined,
    verifiedBy: verified ? 'Administrator' : undefined,
  };

  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      const userSnap = await getDoc(doc(db, 'users', teacher.uid));
      if (userSnap.exists()) {
        await updateDoc(doc(db, 'users', teacher.uid), { verified });
      }
      await setDoc(doc(db, 'teacher_accounts', teacher.uid), updated);

      const reqNotifRef = doc(db, 'notifications', `notif_req_${teacher.uid}`);
      const reqNotifSnap = await getDoc(reqNotifRef);
      if (reqNotifSnap.exists()) {
        await updateDoc(reqNotifRef, {
          status: verified ? 'approved' : 'rejected',
          read: true,
        });
      }

      const decisionId = `notif_dec_${teacher.uid}_${Date.now()}`;
      await setDoc(doc(db, 'notifications', decisionId), {
        id: decisionId,
        recipientEmail: teacher.email,
        recipientUid: teacher.uid,
        type: verified ? 'teacher_verified' : 'teacher_rejected',
        title: verified ? 'Teacher Account Verified' : 'Verification Pending',
        message: verified
          ? 'Your Web-tutor teacher account was verified by an administrator.'
          : 'Teacher access is currently awaiting administrator verification.',
        targetUserId: teacher.uid,
        targetUserName: teacher.displayName,
        targetUserEmail: teacher.email,
        status: verified ? 'approved' : 'rejected',
        read: false,
        createdAt: now,
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `teacher_accounts/${teacher.uid}`
      );
    }
  }

  // Always sync server state & optional decision email
  try {
    await apiFetch(
      `/api/admin/teachers/${encodeURIComponent(teacher.uid)}/verify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verified,
          email: teacher.email,
          displayName: teacher.displayName,
        }),
      }
    );
  } catch {
    // Ignore if offline in demo
  }

  upsertDemoTeacherRecord(updated);
  const users = readJson<Record<string, UserProfile>>(LS_USERS_KEY, {});
  const key = teacher.email.toLowerCase();
  if (users[key]) {
    users[key] = { ...users[key], verified };
    writeJson(LS_USERS_KEY, users);
  }

  const demoNotifs = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []);
  const updatedNotifs = demoNotifs.map((n) =>
    n.type === 'teacher_verification_request' && n.targetUserId === teacher.uid
      ? {
          ...n,
          status: (verified ? 'approved' : 'rejected') as 'approved' | 'rejected',
          read: true,
        }
      : n
  );
  updatedNotifs.unshift({
    id: `notif-dec-${teacher.uid}-${Date.now()}`,
    recipientEmail: teacher.email,
    recipientUid: teacher.uid,
    type: verified ? 'teacher_verified' : 'teacher_rejected',
    title: verified ? 'Teacher Account Verified' : 'Verification Pending',
    message: verified
      ? 'Your Web-tutor teacher account was verified by an administrator.'
      : 'Teacher access is currently awaiting administrator verification.',
    targetUserId: teacher.uid,
    targetUserName: teacher.displayName,
    targetUserEmail: teacher.email,
    status: verified ? 'approved' : 'rejected',
    read: false,
    createdAt: now,
  });
  writeJson(LS_NOTIFICATIONS_KEY, updatedNotifs);

  return updated;
}

export async function deletePendingTeacherAccount(
  teacher: TeacherAccountRecord,
  useDemoMode: boolean
): Promise<void> {
  if (teacher.verified) {
    throw new Error('Revoke verification before removing this teacher.');
  }

  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'teacher_accounts', teacher.uid));
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `teacher_accounts/${teacher.uid}`
        );
      }
    }

    try {
      await deleteDoc(doc(db, 'users', teacher.uid));
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `users/${teacher.uid}`
        );
      }
    }

    try {
      await deleteDoc(doc(db, 'notifications', `notif_req_${teacher.uid}`));
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `notifications/notif_req_${teacher.uid}`
        );
      }
    }

    try {
      const notifSnap = await getDocs(
        query(
          collection(db, 'notifications'),
          where('targetUserId', '==', teacher.uid),
          limit(50)
        )
      );
      if (!notifSnap.empty) {
        const batch = writeBatch(db);
        notifSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        handleFirestoreError(err, OperationType.DELETE, 'notifications');
      }
    }
  }

  try {
    await apiFetch(
      `/api/admin/teachers/${encodeURIComponent(teacher.uid)}`,
      { method: 'DELETE' }
    );
  } catch {
    // Ignore if offline in demo
  }

  const normalizedEmail = teacher.email.trim().toLowerCase();
  const localTeachers = readJson<TeacherAccountRecord[]>(
    LS_TEACHER_ACCOUNTS_KEY,
    []
  ).filter(
    (t) =>
      t.uid !== teacher.uid &&
      t.email.trim().toLowerCase() !== normalizedEmail
  );
  writeJson(LS_TEACHER_ACCOUNTS_KEY, localTeachers);

  const users = readJson<Record<string, UserProfile>>(LS_USERS_KEY, {});
  if (users[normalizedEmail]) {
    delete users[normalizedEmail];
    writeJson(LS_USERS_KEY, users);
  }

  const demoNotifs = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []).filter(
    (n) =>
      n.targetUserId !== teacher.uid &&
      n.recipientUid !== teacher.uid &&
      (n.targetUserEmail || '').trim().toLowerCase() !== normalizedEmail
  );
  writeJson(LS_NOTIFICATIONS_KEY, demoNotifs);
  notifyDemoStoreChanged();
}

export async function listNotifications(
  user: UserProfile,
  useDemoMode: boolean
): Promise<AppNotification[]> {
  const isAdmin = isAdminUser(user);
  const byId = new Map<string, AppNotification>();
  let anyFirestoreSucceeded = false;

  if (!useDemoMode && isFirebaseConfigured && db) {
    const authed = await waitForFirebaseAuthReady();
    if (authed) {
      const uidIndexed = query(
        collection(db, 'notifications'),
        where('recipientUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(30)
      );
      const uidFallback = query(
        collection(db, 'notifications'),
        where('recipientUid', '==', user.uid),
        limit(30)
      );

      const tasks: Promise<AppNotification[] | null>[] = [
        runIndexedQueryWithFallback<AppNotification>(
          uidIndexed,
          uidFallback,
          (a, b) => compareDescTimestamp(a.createdAt, b.createdAt),
          'notifications',
          true
        ).catch((err) => {
          console.warn(
            '[Firestore] Personal notifications fetch failed:',
            err instanceof Error ? err.message : err
          );
          return null;
        }),
      ];

      if (isAdmin) {
        const adminIndexed = query(
          collection(db, 'notifications'),
          where('recipientEmail', '==', 'admin'),
          orderBy('createdAt', 'desc'),
          limit(50)
        );
        const adminFallback = query(
          collection(db, 'notifications'),
          where('recipientEmail', '==', 'admin'),
          limit(50)
        );
        tasks.push(
          runIndexedQueryWithFallback<AppNotification>(
            adminIndexed,
            adminFallback,
            (a, b) => compareDescTimestamp(a.createdAt, b.createdAt),
            'notifications',
            true
          ).catch((err) => {
            console.warn(
              '[Firestore] Admin notifications fetch failed:',
              err instanceof Error ? err.message : err
            );
            return null;
          })
        );
      }

      const settled = await Promise.all(tasks);
      for (const batch of settled) {
        if (batch !== null) {
          anyFirestoreSucceeded = true;
          for (const n of batch) byId.set(n.id, n);
        }
      }
      if (anyFirestoreSucceeded && settled.every((b) => b !== null)) {
        return Array.from(byId.values()).sort((a, b) =>
          compareDescTimestamp(a.createdAt, b.createdAt)
        );
      }
    }
  }

  let serverNotifs: AppNotification[] = [];
  if (useDemoMode || getSessionToken()) {
    try {
      const resp = await apiFetch('/api/notifications', { method: 'GET' });
      if (resp.ok) {
        const data = (await resp.json()) as {
          notifications?: AppNotification[];
        };
        serverNotifs = data.notifications || [];
      }
    } catch {
      // Fallback to local cache/demo list
    }
  }

  if (useDemoMode || !anyFirestoreSucceeded) {
    const localNotifs = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []);
    for (const n of localNotifs) {
      const match = isAdmin
        ? n.recipientEmail.toLowerCase() === 'admin' ||
          n.recipientUid === user.uid
        : n.recipientUid === user.uid ||
          n.recipientEmail.toLowerCase() === user.email.toLowerCase();
      if (match) byId.set(n.id, n);
    }
  }
  for (const n of serverNotifs) {
    byId.set(n.id, n);
  }
  return Array.from(byId.values()).sort((a, b) =>
    compareDescTimestamp(a.createdAt, b.createdAt)
  );
}

export async function markNotificationAsRead(
  notificationId: string,
  useDemoMode: boolean
): Promise<void> {
  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'notifications', notificationId), { read: true });
      return;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Missing permissions to mark notification read in Firestore; updating server state.'
        );
      } else {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `notifications/${notificationId}`
        );
      }
    }
  }

  try {
    await apiFetch(
      `/api/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'PATCH' }
    );
  } catch {
    // Ignore
  }

  const list = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []);
  const updated = list.map((n) =>
    n.id === notificationId ? { ...n, read: true } : n
  );
  writeJson(LS_NOTIFICATIONS_KEY, updated);
  notifyDemoStoreChanged();
}

export function subscribeTeacherRealtime(params: {
  user: UserProfile;
  useDemoMode: boolean;
  selectedTestId?: string | null;
  onNotifications: (notifications: AppNotification[]) => void;
  onSubmissionsForTest?: (submissions: Submission[]) => void;
  onError?: (err: Error) => void;
}): () => void {
  const {
    user,
    useDemoMode,
    selectedTestId,
    onNotifications,
    onSubmissionsForTest,
    onError,
  } = params;
  const isAdmin = isAdminUser(user);

  if (!useDemoMode && isFirebaseConfigured && db) {
    let active = true;
    let unsubUidNotifs: () => void = () => {};
    let unsubAdminNotifs: () => void = () => {};
    let unsubSubs: () => void = () => {};

    let uidNotifs: AppNotification[] = [];
    let adminNotifs: AppNotification[] = [];

    const emitMergedNotifs = () => {
      const byId = new Map<string, AppNotification>();
      for (const n of uidNotifs) byId.set(n.id, n);
      for (const n of adminNotifs) byId.set(n.id, n);
      onNotifications(
        Array.from(byId.values()).sort((a, b) =>
          compareDescTimestamp(a.createdAt, b.createdAt)
        )
      );
    };

    void waitForFirebaseAuthReady().then((authed) => {
      if (!active || !authed || !db) return;

      const uidNotifsQuery = query(
        collection(db, 'notifications'),
        where('recipientUid', '==', user.uid),
        limit(30)
      );
      const adminNotifsQuery = isAdmin
        ? query(
            collection(db, 'notifications'),
            where('recipientEmail', '==', 'admin'),
            limit(50)
          )
        : null;

      unsubUidNotifs = onSnapshot(
        uidNotifsQuery,
        (snap) => {
          uidNotifs = snap.docs.map((d) => d.data() as AppNotification);
          emitMergedNotifs();
        },
        (err) => {
          if (!isPermissionDeniedError(err)) {
            console.warn(
              '[Firestore] Realtime notifications paused:',
              err instanceof Error ? err.message : err
            );
          }
        }
      );

      unsubAdminNotifs = adminNotifsQuery
        ? onSnapshot(
            adminNotifsQuery,
            (snap) => {
              adminNotifs = snap.docs.map((d) => d.data() as AppNotification);
              emitMergedNotifs();
            },
            (err) => {
              if (!isPermissionDeniedError(err)) {
                console.warn(
                  '[Firestore] Realtime admin notifications paused:',
                  err instanceof Error ? err.message : err
                );
              }
            }
          )
        : () => {};

      if (selectedTestId && onSubmissionsForTest) {
        const subsQuery = query(
          collection(db, 'submissions'),
          where('testId', '==', selectedTestId),
          limit(100)
        );
        unsubSubs = onSnapshot(
          subsQuery,
          (snap) => {
            const items = snap.docs
              .map((d) => d.data() as Submission)
              .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
            onSubmissionsForTest(items);
          },
          (err) => {
            if (!isPermissionDeniedError(err)) {
              onError?.(
                formatRealtimeFirestoreError(
                  err,
                  OperationType.LIST,
                  'submissions'
                )
              );
            }
          }
        );
      }
    });

    return () => {
      active = false;
      unsubUidNotifs();
      unsubAdminNotifs();
      unsubSubs();
    };
  }

  const syncLocal = () => {
    const localNotifs = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, [])
      .filter((n) =>
        isAdmin
          ? n.recipientUid === user.uid ||
            n.recipientEmail.toLowerCase() === 'admin'
          : n.recipientUid === user.uid ||
            n.recipientEmail.toLowerCase() === user.email.toLowerCase()
      )
      .sort((a, b) => compareDescTimestamp(a.createdAt, b.createdAt));
    onNotifications(localNotifs);

    if (selectedTestId && onSubmissionsForTest) {
      const localSubs = readJson<Submission[]>(LS_SUBMISSIONS_KEY, [])
        .filter((s) => s.testId === selectedTestId)
        .sort((a, b) => compareDescTimestamp(a.submittedAt, b.submittedAt));
      onSubmissionsForTest(localSubs);
    }
  };

  syncLocal();

  const onStorage = (e: StorageEvent) => {
    if (
      !e.key ||
      e.key === LS_NOTIFICATIONS_KEY ||
      e.key === LS_SUBMISSIONS_KEY
    ) {
      syncLocal();
    }
  };
  const onDemoEvent = () => syncLocal();

  window.addEventListener('storage', onStorage);
  window.addEventListener(DEMO_SYNC_EVENT, onDemoEvent);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DEMO_SYNC_CHANNEL);
    channel.onmessage = () => syncLocal();
  }

  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(DEMO_SYNC_EVENT, onDemoEvent);
    channel?.close();
  };
}

async function saveAppNotification(
  notif: AppNotification,
  useDemoMode: boolean
): Promise<void> {
  const cleanNotif = stripUndefinedDeep(notif);

  if (!useDemoMode && isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'notifications', cleanNotif.id), cleanNotif);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        console.warn(
          '[Firestore] Missing permissions to create notification in Firestore; deploy updated firestore.rules.'
        );
      } else {
        handleFirestoreError(
          err,
          OperationType.WRITE,
          `notifications/${cleanNotif.id}`
        );
      }
    }
  }

  try {
    await apiFetch('/api/notifications/writing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanNotif),
    });
  } catch {
    // Non-blocking fallback
  }

  const list = readJson<AppNotification[]>(LS_NOTIFICATIONS_KEY, []);
  if (!list.some((n) => n.id === cleanNotif.id)) {
    list.unshift(cleanNotif);
    writeJson(LS_NOTIFICATIONS_KEY, list);
    notifyDemoStoreChanged();
  }
}

export async function createWritingSubmissionNotification(params: {
  test: ExamTest;
  submission: Submission;
  useDemoMode: boolean;
}): Promise<void> {
  const { test, submission, useDemoMode } = params;
  if (!test.teacherId) return;
  const now = new Date().toISOString();
  const notif: AppNotification = {
    id: `notif_wsub_${submission.id}`,
    recipientEmail: test.teacherEmail || '',
    recipientUid: test.teacherId,
    type: 'writing_submitted',
    title: 'New Writing Submission',
    message: `${submission.studentName} submitted "${test.title}" for grading.`,
    targetUserId: submission.studentId,
    targetUserName: submission.studentName,
    targetUserEmail: submission.studentEmail,
    testId: test.id,
    submissionId: submission.id,
    status: 'pending',
    read: false,
    createdAt: now,
  };
  await saveAppNotification(notif, useDemoMode);
}

export async function createWritingGradedNotification(params: {
  submission: Submission;
  useDemoMode: boolean;
}): Promise<void> {
  const { submission, useDemoMode } = params;
  if (!submission.studentId) return;
  const now = new Date().toISOString();
  const notif: AppNotification = {
    id: `notif_wgrade_${submission.id}_${Date.now()}`,
    recipientEmail: submission.studentEmail || '',
    recipientUid: submission.studentId,
    type: 'writing_graded',
    title: 'Writing Graded & Reviewed',
    message: `Your teacher graded "${submission.testTitle}" (${submission.scaledScore}/${submission.maxScale}) with comments and edits.`,
    targetUserId: submission.studentId,
    targetUserName: submission.studentName,
    targetUserEmail: submission.studentEmail,
    testId: submission.testId,
    submissionId: submission.id,
    status: 'approved',
    read: false,
    createdAt: now,
  };
  await saveAppNotification(notif, useDemoMode);
}

