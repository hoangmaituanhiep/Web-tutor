import type { UserProfile, UserRole } from '../types/exam';

const CSRF_COOKIE_NAME = 'web_tutor_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';

// Kept strictly in JS memory (never localStorage or sessionStorage)
let inMemoryJwtToken: string | null = null;
let inMemoryCsrfToken: string | null = null;
let inMemorySessionUser: UserProfile | null = null;

export function setSessionToken(token: string | null): void {
  inMemoryJwtToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryJwtToken;
}

export function getSessionUser(): UserProfile | null {
  return inMemorySessionUser;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const parts = document.cookie.split(';');
  let found: string | null = null;
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        found = decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        found = part.slice(idx + 1).trim();
      }
    }
  }
  return found;
}

export function getCsrfToken(): string | null {
  const fromCookie = readCookie(CSRF_COOKIE_NAME);
  if (fromCookie) {
    inMemoryCsrfToken = fromCookie;
    return fromCookie;
  }
  return inMemoryCsrfToken;
}

export async function ensureCsrfToken(
  forceRefresh = false
): Promise<string | null> {
  if (!forceRefresh) {
    const existing = getCsrfToken();
    if (existing) return existing;
  }
  try {
    const resp = await fetch('/api/auth/csrf', {
      method: 'GET',
      credentials: 'include',
    });
    if (!resp.ok) return null;
    const data = await parseJsonResponse<{ csrfToken?: string }>(resp);
    if (data.csrfToken) {
      inMemoryCsrfToken = data.csrfToken;
      return data.csrfToken;
    }
  } catch {
    // Ignore offline errors
  }
  return null;
}

async function parseJsonResponse<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  if (!text) {
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `API error (${resp.status}): ${text.slice(0, 120).trim() || 'Invalid server response.'}`
    );
  }
}

export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isMutation =
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH' ||
    method === 'DELETE';

  const sendWithCsrf = async (csrfOverride?: string | null): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (inMemoryJwtToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${inMemoryJwtToken}`);
    }
    if (isMutation) {
      const csrfToken =
        csrfOverride !== undefined
          ? csrfOverride
          : headers.get(CSRF_HEADER_NAME) || (await ensureCsrfToken());
      if (csrfToken) {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }
    return fetch(input, {
      ...init,
      headers,
      credentials: 'include',
    });
  };

  const resp = await sendWithCsrf();
  if (isMutation && resp.status === 403) {
    try {
      const preview = await resp.clone().json();
      if (
        preview &&
        typeof preview === 'object' &&
        String((preview as { error?: unknown }).error || '')
          .toLowerCase()
          .includes('cross-site')
      ) {
        const freshCsrf = await ensureCsrfToken(true);
        if (freshCsrf) {
          return await sendWithCsrf(freshCsrf);
        }
      }
    } catch {
      // Return original response if body isn't JSON
    }
  }
  return resp;
}

export interface SessionRestoreResponse {
  authenticated: boolean;
  token?: string;
  csrfToken?: string;
  demoModeAvailable?: boolean;
  user: UserProfile | null;
}

export async function restoreJwtSession(): Promise<SessionRestoreResponse> {
  try {
    const resp = await apiFetch('/api/auth/session', { method: 'GET' });
    if (!resp.ok) {
      return { authenticated: false, user: null, demoModeAvailable: false };
    }
    const data = await parseJsonResponse<SessionRestoreResponse>(resp);
    if (data.csrfToken) {
      inMemoryCsrfToken = data.csrfToken;
    }
    if (data.authenticated && data.token && data.user) {
      setSessionToken(data.token);
      inMemorySessionUser = data.user;
    } else if (!data.authenticated) {
      setSessionToken(null);
      inMemorySessionUser = null;
    }
    return data;
  } catch {
    return { authenticated: false, user: null, demoModeAvailable: false };
  }
}

export async function issueFirebaseJwtSession(params: {
  idToken: string;
}): Promise<UserProfile> {
  const resp = await apiFetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'firebase',
      idToken: params.idToken,
    }),
  });
  const data = await parseJsonResponse<{
    authenticated?: boolean;
    token?: string;
    csrfToken?: string;
    user?: UserProfile;
    error?: string;
    pendingVerification?: boolean;
  }>(resp);
  if (data.csrfToken) {
    inMemoryCsrfToken = data.csrfToken;
  }
  if (!resp.ok || !data.authenticated || !data.user) {
    const err = new Error(data.error || 'Failed to establish JWT session.');
    (err as Error & { pendingVerification?: boolean }).pendingVerification =
      Boolean(data.pendingVerification);
    throw err;
  }
  if (data.token) {
    setSessionToken(data.token);
  }
  inMemorySessionUser = data.user;
  return data.user;
}

export async function issueDemoJwtSession(params: {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  isSignUp?: boolean;
  demoSecret: string;
}): Promise<UserProfile> {
  const resp = await apiFetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'demo',
      uid: params.uid,
      email: params.email,
      displayName: params.displayName,
      role: params.role,
      isSignUp: Boolean(params.isSignUp),
      demoSecret: params.demoSecret,
    }),
  });
  const data = await parseJsonResponse<{
    authenticated?: boolean;
    token?: string;
    csrfToken?: string;
    user?: UserProfile;
    error?: string;
    pendingVerification?: boolean;
  }>(resp);
  if (data.csrfToken) {
    inMemoryCsrfToken = data.csrfToken;
  }
  if (!resp.ok || !data.authenticated || !data.user) {
    const err = new Error(data.error || 'Failed to establish JWT session.');
    (err as Error & { pendingVerification?: boolean }).pendingVerification =
      Boolean(data.pendingVerification);
    throw err;
  }
  if (data.token) {
    setSessionToken(data.token);
  }
  inMemorySessionUser = data.user;
  return data.user;
}

export async function clearJwtSession(): Promise<void> {
  try {
    await apiFetch('/api/auth/session', { method: 'DELETE' });
  } catch {
    // Ignore network errors during logout cleanup
  } finally {
    setSessionToken(null);
    inMemoryCsrfToken = null;
    inMemorySessionUser = null;
  }
}
