import type { UserProfile, UserRole } from '../types/exam';

// Kept strictly in JS memory (never localStorage or sessionStorage)
let inMemoryJwtToken: string | null = null;

export function setSessionToken(token: string | null): void {
  inMemoryJwtToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryJwtToken;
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
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (inMemoryJwtToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryJwtToken}`);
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
  user: UserProfile | null;
}

export async function restoreJwtSession(): Promise<SessionRestoreResponse> {
  try {
    const resp = await apiFetch('/api/auth/session', { method: 'GET' });
    if (!resp.ok) {
      return { authenticated: false, user: null };
    }
    const data = await parseJsonResponse<SessionRestoreResponse>(resp);
    if (data.authenticated && data.token) {
      setSessionToken(data.token);
    } else if (!data.authenticated) {
      setSessionToken(null);
    }
    return data;
  } catch {
    return { authenticated: false, user: null };
  }
}

export async function issueFirebaseJwtSession(params: {
  idToken: string;
  projectId: string;
  databaseId?: string;
}): Promise<UserProfile> {
  const resp = await apiFetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'firebase',
      idToken: params.idToken,
      projectId: params.projectId,
      databaseId: params.databaseId || '(default)',
    }),
  });
  const data = await parseJsonResponse<{
    authenticated?: boolean;
    token?: string;
    user?: UserProfile;
    error?: string;
    pendingVerification?: boolean;
  }>(resp);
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
    }),
  });
  const data = await parseJsonResponse<{
    authenticated?: boolean;
    token?: string;
    user?: UserProfile;
    error?: string;
    pendingVerification?: boolean;
  }>(resp);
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
  setSessionToken(null);
  try {
    await apiFetch('/api/auth/session', { method: 'DELETE' });
  } catch {
    // Ignore network errors during logout cleanup
  }
}
