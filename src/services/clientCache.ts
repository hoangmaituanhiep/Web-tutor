import type {
  AppNotification,
  ExamTest,
  Submission,
  UserProfile,
} from '../types/exam';

const SESSION_CACHE_KEY = 'webtutor:session_cache_v1';
const DASHBOARD_CACHE_PREFIX = 'webtutor:dashboard_cache_v1:';
const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const MAX_CACHED_TEST_SUBMISSION_BUCKETS = 25;

export interface CachedSession {
  user: UserProfile;
  useDemoMode: boolean;
  cachedAt: number;
}

export interface DashboardCacheSnapshot {
  tests?: ExamTest[];
  studentSubmissions?: Submission[];
  submissionsByTestId?: Record<string, Submission[]>;
  notifications?: AppNotification[];
  updatedAt: number;
}

function getDashboardCacheKey(uid: string, useDemoMode: boolean): string {
  return `${DASHBOARD_CACHE_PREFIX}${uid}:${useDemoMode ? 'demo' : 'live'}`;
}

function safeReadJson<T>(key: string): T | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function evictOtherDashboardCaches(keepKey?: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const toDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(DASHBOARD_CACHE_PREFIX) && k !== keepKey) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

function safeWriteJson<T>(key: string, value: T, evictKeyOnQuota?: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Retry once after evicting stale user caches if quota was exceeded
    if (evictKeyOnQuota) {
      evictOtherDashboardCaches(evictKeyOnQuota);
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function readCachedSession(): CachedSession | null {
  const cached = safeReadJson<CachedSession>(SESSION_CACHE_KEY);
  if (
    !cached ||
    !cached.user ||
    typeof cached.user.uid !== 'string' ||
    typeof cached.user.role !== 'string'
  ) {
    return null;
  }
  if (
    typeof cached.cachedAt === 'number' &&
    Date.now() - cached.cachedAt > SESSION_MAX_AGE_MS
  ) {
    clearCachedSession();
    return null;
  }
  return cached;
}

export function writeCachedSession(
  user: UserProfile,
  useDemoMode: boolean
): void {
  const payload: CachedSession = {
    user,
    useDemoMode,
    cachedAt: Date.now(),
  };
  safeWriteJson(SESSION_CACHE_KEY, payload, SESSION_CACHE_KEY);
}

export function clearCachedSession(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SESSION_CACHE_KEY);
    }
  } catch {
    // Ignore
  }
}

export function readCachedDashboard(
  uid: string,
  useDemoMode: boolean
): DashboardCacheSnapshot | null {
  if (!uid) return null;
  const key = getDashboardCacheKey(uid, useDemoMode);
  const snapshot = safeReadJson<DashboardCacheSnapshot>(key);
  if (!snapshot || typeof snapshot !== 'object') return null;
  return snapshot;
}

function updateCachedDashboard(
  uid: string,
  useDemoMode: boolean,
  updater: (prev: DashboardCacheSnapshot) => DashboardCacheSnapshot
): void {
  if (!uid) return;
  const key = getDashboardCacheKey(uid, useDemoMode);
  const current = readCachedDashboard(uid, useDemoMode) || {
    updatedAt: Date.now(),
  };
  const next = updater(current);
  next.updatedAt = Date.now();

  if (safeWriteJson(key, next, key)) return;

  // Compact fallback: strip optional rawSourceText from cached tests if localStorage is tight
  if (Array.isArray(next.tests) && next.tests.some((t) => t.rawSourceText)) {
    const compacted: DashboardCacheSnapshot = {
      ...next,
      tests: next.tests.map((t) =>
        t.rawSourceText ? { ...t, rawSourceText: undefined } : t
      ),
    };
    safeWriteJson(key, compacted, key);
  }
}

export function writeCachedTests(
  uid: string,
  useDemoMode: boolean,
  tests: ExamTest[]
): void {
  updateCachedDashboard(uid, useDemoMode, (prev) => ({
    ...prev,
    tests,
  }));
}

export function writeCachedStudentSubmissions(
  uid: string,
  useDemoMode: boolean,
  studentSubmissions: Submission[]
): void {
  updateCachedDashboard(uid, useDemoMode, (prev) => ({
    ...prev,
    studentSubmissions,
  }));
}

export function readCachedTestSubmissions(
  uid: string,
  useDemoMode: boolean,
  testId: string
): Submission[] | null {
  if (!uid || !testId) return null;
  const snapshot = readCachedDashboard(uid, useDemoMode);
  const subs = snapshot?.submissionsByTestId?.[testId];
  return Array.isArray(subs) ? subs : null;
}

export function writeCachedTestSubmissions(
  uid: string,
  useDemoMode: boolean,
  testId: string,
  submissions: Submission[]
): void {
  if (!uid || !testId) return;
  updateCachedDashboard(uid, useDemoMode, (prev) => {
    const map: Record<string, Submission[]> = {
      ...(prev.submissionsByTestId || {}),
      [testId]: submissions,
    };
    const keys = Object.keys(map);
    if (keys.length > MAX_CACHED_TEST_SUBMISSION_BUCKETS) {
      for (const oldKey of keys.slice(
        0,
        keys.length - MAX_CACHED_TEST_SUBMISSION_BUCKETS
      )) {
        if (oldKey !== testId) {
          delete map[oldKey];
        }
      }
    }
    return {
      ...prev,
      submissionsByTestId: map,
    };
  });
}

export function writeCachedNotifications(
  uid: string,
  useDemoMode: boolean,
  notifications: AppNotification[]
): void {
  updateCachedDashboard(uid, useDemoMode, (prev) => ({
    ...prev,
    notifications,
  }));
}

export function removeTestFromCachedDashboard(
  uid: string,
  useDemoMode: boolean,
  testId: string
): void {
  updateCachedDashboard(uid, useDemoMode, (prev) => {
    const nextSubsByTest = prev.submissionsByTestId
      ? { ...prev.submissionsByTestId }
      : undefined;
    if (nextSubsByTest) {
      delete nextSubsByTest[testId];
    }
    return {
      ...prev,
      tests: prev.tests?.filter((t) => t.id !== testId),
      studentSubmissions: prev.studentSubmissions?.filter(
        (s) => s.testId !== testId
      ),
      submissionsByTestId: nextSubsByTest,
    };
  });
}

export function clearAllUserCaches(): void {
  clearCachedSession();
  evictOtherDashboardCaches();
}
