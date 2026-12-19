import type { UserProfile, UserRole } from '../types/exam';

const CSRF_COOKIE_NAME = 'web_tutor_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';

// Kept strictly in JS memory (never localStorage or sessionStorage)
let inMemoryJwtToken: string | null = null;
let inMemoryCsrfToken: string | null = null;

export function setSessionToken(token: string | null): void {
  inMemoryJwtToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryJwtToken;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function getCsrfToken(): string | null {
  const fromCookie = readCookie(CSRF_COOKIE_NAME);
  if (fromCookie) {
    inMemoryCsrfToken = fromCookie;
    return fromCookie;
  }
  return inMemoryCsrfToken;
}

export async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCsrfToken();
  if (existing) return existing;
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

  const headers = new Headers(init.headers);
  if (inMemoryJwtToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryJwtToken}`);
  }
  if (isMutation && !headers.has(CSRF_HEADER_NAME)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers.set(CSRF_HEADER_NAME, csrfToken);
    }
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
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
    if (data.authenticated && data.token) {
      setSessionToken(data.token);
    } else if (!data.authenticated) {
      setSessionToken(null);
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
  }
}
