import crypto from 'node:crypto';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { del } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

const BLOB_MAX_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB per audio track

const SERVER_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const SERVER_FIREBASE_PROJECT_ID = (
  process.env.FIREBASE_PROJECT_ID ||
  process.env.VITE_FIREBASE_PROJECT_ID ||
  ''
).trim();
const SERVER_FIREBASE_DATABASE_ID =
  (
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    '(default)'
  ).trim() || '(default)';
const DEMO_MODE_SECRET = (process.env.DEMO_MODE_SECRET || '').trim();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const JWT_COOKIE_NAME = 'web_tutor_jwt';
const CSRF_COOKIE_NAME = 'web_tutor_csrf';
const CSRF_HEADER_NAME = 'x-csrf-token';
const JWT_TTL_SECONDS = 60 * 60; // 1 hour
const AUTH_RATE_LIMIT_MAX = 30;
const AUTH_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REVOKED_JTIS = 10_000;

// Runtime HS256 secret: use process.env.JWT_SECRET or ephemeral 256-bit key
const JWT_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface SessionClaims {
  jti: string;
  sub: string;
  email: string;
  displayName: string;
  role: 'teacher' | 'student';
  verified: boolean;
  isAdmin: boolean;
  isDemo: boolean;
  createdAt: string;
  iat: number;
  exp: number;
}

interface ServerAccountBinding {
  uid: string;
  email: string;
  role: 'teacher' | 'student';
  verified: boolean;
  isAdmin: boolean;
  updatedAt: number;
}

interface ServerTeacherAccount {
  uid: string;
  email: string;
  displayName: string;
  verified: boolean;
  createdAt: string;
  updatedAt?: string;
  verifiedAt?: string;
  verifiedBy?: string;
}

interface ServerNotification {
  id: string;
  recipientEmail: string;
  recipientUid?: string;
  type:
    | 'teacher_verification_request'
    | 'teacher_verified'
    | 'teacher_rejected'
    | 'writing_submitted'
    | 'writing_graded'
    | 'info';
  title: string;
  message: string;
  targetUserId?: string;
  targetUserName?: string;
  targetUserEmail?: string;
  testId?: string;
  submissionId?: string;
  status: 'pending' | 'approved' | 'rejected' | 'info';
  read: boolean;
  createdAt: string;
}

// Revoked JWT jti denylist (bounded map: jti -> exp unix seconds)
const revokedJtiStore = new Map<string, number>();
// Server-side account bindings for active non-demo sessions
const serverAccountBindings = new Map<string, ServerAccountBinding>();
// IP-based rate limiting buckets
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

const demoTeachersByUid = new Map<string, ServerTeacherAccount>([
  [
    'demo-teacher-01',
    {
      uid: 'demo-teacher-01',
      email: 'eleanor.vance@web-tutor.demo',
      displayName: 'Dr. Eleanor Vance',
      verified: true,
      createdAt: '2026-12-05T09:00:00.000Z',
      verifiedAt: '2026-12-05T09:00:00.000Z',
      verifiedBy: 'Administrator',
    },
  ],
]);
const demoTeacherUidByEmail = new Map<string, string>([
  ['eleanor.vance@web-tutor.demo', 'demo-teacher-01'],
]);
const serverNotifications: ServerNotification[] = [];

let cachedGoogleJwks: {
  keys: Record<string, crypto.JsonWebKey>;
  expiresAt: number;
} | null = null;

function isDemoModeAllowed(): boolean {
  return !IS_PRODUCTION && Boolean(DEMO_MODE_SECRET);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function logSecurityAnomaly(
  event: string,
  req: Request,
  details: Record<string, unknown> = {}
): void {
  console.warn(
    '[SECURITY ALERT]',
    JSON.stringify({
      event,
      ip: getClientIp(req),
      method: req.method,
      path: req.originalUrl || req.path,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

function pruneRevokedJtis(): void {
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedJtiStore.entries()) {
    if (exp <= now) {
      revokedJtiStore.delete(jti);
    }
  }
  if (revokedJtiStore.size > MAX_REVOKED_JTIS) {
    const excess = revokedJtiStore.size - MAX_REVOKED_JTIS;
    let removed = 0;
    for (const key of revokedJtiStore.keys()) {
      revokedJtiStore.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

function revokeSessionJwt(claims: SessionClaims | null): void {
  if (!claims?.jti) return;
  pruneRevokedJtis();
  revokedJtiStore.set(claims.jti, claims.exp);
}

function createRateLimiter(options: {
  prefix: string;
  max: number;
  windowMs: number;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${options.prefix}:${getClientIp(req)}`;
    const existing = rateLimitBuckets.get(key);

    if (rateLimitBuckets.size > 5000) {
      for (const [k, v] of rateLimitBuckets.entries()) {
        if (v.resetAt <= now) rateLimitBuckets.delete(k);
      }
    }

    if (!existing || existing.resetAt <= now) {
      rateLimitBuckets.set(key, {
        count: 1,
        resetAt: now + options.windowMs,
      });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000)
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      logSecurityAnomaly('rate_limit_exceeded', req, {
        limiter: options.prefix,
        count: existing.count,
      });
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    next();
  };
}

const authSessionRateLimit = createRateLimiter({
  prefix: 'auth_session',
  max: AUTH_RATE_LIMIT_MAX,
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
});

const teacherRequestRateLimit = createRateLimiter({
  prefix: 'teacher_request',
  max: 5,
  windowMs: 60 * 1000,
});

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function signSessionJwt(
  claims: Omit<SessionClaims, 'jti' | 'iat' | 'exp'>,
  ttlSeconds = JWT_TTL_SECONDS
): { token: string; claims: SessionClaims } {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionClaims = {
    ...claims,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(signingInput)
    .digest();
  return {
    token: `${signingInput}.${base64UrlEncode(sig)}`,
    claims: fullPayload,
  };
}

function verifySessionJwt(token: string): SessionClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto
      .createHmac('sha256', JWT_SECRET)
      .update(signingInput)
      .digest();
    const actualSig = base64UrlDecode(sigB64);
    if (
      actualSig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(actualSig, expectedSig)
    ) {
      return null;
    }
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
      alg?: string;
    };
    if (header.alg !== 'HS256') return null;
    const payload = JSON.parse(
      base64UrlDecode(payloadB64).toString('utf8')
    ) as SessionClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.jti || !payload.exp || payload.exp <= now) {
      return null;
    }
    pruneRevokedJtis();
    if (revokedJtiStore.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function extractRequestToken(req: Request): {
  token: string | null;
  fromCookie: boolean;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, fromCookie: false };
  }
  const cookies = parseCookies(req);
  if (cookies[JWT_COOKIE_NAME]) {
    return { token: cookies[JWT_COOKIE_NAME], fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return Boolean(req.secure);
}

function appendSetCookie(res: Response, cookieValue: string): void {
  const current = res.getHeader('Set-Cookie');
  if (!current) {
    res.setHeader('Set-Cookie', [cookieValue]);
  } else if (Array.isArray(current)) {
    res.setHeader('Set-Cookie', [...current.map(String), cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(current), cookieValue]);
  }
}

function ensureCsrfCookie(req: Request, res: Response): string {
  const cookies = parseCookies(req);
  const existing = cookies[CSRF_COOKIE_NAME];
  if (existing && /^[a-f0-9]{64}$/.test(existing)) {
    return existing;
  }
  const token = crypto.randomBytes(32).toString('hex');
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  appendSetCookie(
    res,
    `${CSRF_COOKIE_NAME}=${token}; Path=/; Max-Age=${JWT_TTL_SECONDS}; SameSite=Lax${secureFlag}`
  );
  return token;
}

function setJwtCookie(req: Request, res: Response, token: string): void {
  const encoded = encodeURIComponent(token);
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  // Clear any legacy Path=/api duplicate cookie so browsers send a single token
  appendSetCookie(
    res,
    `${JWT_COOKIE_NAME}=; Path=/api; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secureFlag}`
  );
  appendSetCookie(
    res,
    `${JWT_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${JWT_TTL_SECONDS}; HttpOnly; SameSite=Lax${secureFlag}`
  );
  ensureCsrfCookie(req, res);
}

function clearAuthCookies(req: Request, res: Response): void {
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  appendSetCookie(
    res,
    `${JWT_COOKIE_NAME}=; Path=/api; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secureFlag}`
  );
  appendSetCookie(
    res,
    `${JWT_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secureFlag}`
  );
  appendSetCookie(
    res,
    `${CSRF_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secureFlag}`
  );
}

function getExpectedRequestHost(req: Request): string {
  const forwardedHost = req.headers['x-forwarded-host'];
  if (typeof forwardedHost === 'string' && forwardedHost.trim()) {
    return forwardedHost.split(',')[0].trim().toLowerCase();
  }
  return (req.headers.host || '').trim().toLowerCase();
}

function normalizeHostPort(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/:443$/, '')
    .replace(/:80$/, '');
}

function verifyMutationCsrf(req: Request): { ok: boolean; reason?: string } {
  const expectedHost = normalizeHostPort(getExpectedRequestHost(req));

  // 1. Validate Sec-Fetch-Site when sent by browser
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite.trim()) {
    const normalized = secFetchSite.trim().toLowerCase();
    if (normalized !== 'same-origin' && normalized !== 'none') {
      return { ok: false, reason: `invalid_sec_fetch_site:${normalized}` };
    }
  }

  // 2. Strictly validate Origin (or Referer origin) matches request host
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;
  const sourceUrl =
    typeof originHeader === 'string' && originHeader.trim()
      ? originHeader.trim()
      : typeof refererHeader === 'string' && refererHeader.trim()
        ? refererHeader.trim()
        : '';

  if (!sourceUrl || !expectedHost) {
    return { ok: false, reason: 'missing_origin_or_host' };
  }

  try {
    const parsedHost = normalizeHostPort(new URL(sourceUrl).host);
    if (parsedHost !== expectedHost) {
      return { ok: false, reason: `origin_mismatch:${parsedHost}` };
    }
  } catch {
    return { ok: false, reason: 'malformed_origin' };
  }

  // 3. Double-submit CSRF cookie vs X-CSRF-Token header check
  const cookies = parseCookies(req);
  const cookieToken = (cookies[CSRF_COOKIE_NAME] || '').trim();
  const rawHeaderToken = req.headers[CSRF_HEADER_NAME];
  const headerToken =
    typeof rawHeaderToken === 'string' ? rawHeaderToken.trim() : '';

  if (!cookieToken || !headerToken) {
    return { ok: false, reason: 'missing_double_submit_csrf_token' };
  }
  if (!timingSafeStringEqual(cookieToken, headerToken)) {
    return { ok: false, reason: 'csrf_token_mismatch' };
  }

  return { ok: true };
}

function requireCsrfForMutation(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const result = verifyMutationCsrf(req);
  if (!result.ok) {
    logSecurityAnomaly('csrf_blocked', req, { reason: result.reason });
    res.status(403).json({ error: 'Cross-site request blocked.' });
    return;
  }
  next();
}

function getAuthenticatedSession(req: Request): SessionClaims | null {
  const { token } = extractRequestToken(req);
  if (!token) return null;
  const claims = verifySessionJwt(token);
  if (!claims) return null;

  if (claims.isDemo) {
    if (!isDemoModeAllowed()) {
      logSecurityAnomaly('demo_token_rejected_in_prod_or_disabled', req, {
        sub: claims.sub,
      });
      return null;
    }
    if (claims.isAdmin) {
      logSecurityAnomaly('demo_admin_claim_rejected', req, {
        sub: claims.sub,
      });
      return null;
    }
    if (claims.role === 'teacher') {
      const teacherRecord =
        demoTeachersByUid.get(claims.sub) ||
        (() => {
          const mappedUid = demoTeacherUidByEmail.get(
            claims.email.toLowerCase()
          );
          return mappedUid ? demoTeachersByUid.get(mappedUid) : undefined;
        })();
      if (
        !teacherRecord ||
        !teacherRecord.verified ||
        teacherRecord.email.toLowerCase() !== claims.email.toLowerCase()
      ) {
        return null;
      }
    }
    return claims;
  }

  // Bind non-demo JWT sub/email/role/isAdmin to server-side record when present
  const binding = serverAccountBindings.get(claims.sub);
  if (binding) {
    if (
      binding.email.toLowerCase() !== claims.email.toLowerCase() ||
      binding.isAdmin !== claims.isAdmin ||
      binding.role !== claims.role ||
      (binding.role === 'teacher' && !binding.verified && !binding.isAdmin)
    ) {
      logSecurityAnomaly('jwt_account_binding_mismatch', req, {
        sub: claims.sub,
      });
      return null;
    }
  }

  return claims;
}

function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  (req as Request & { session: SessionClaims }).session = session;
  next();
}

function requireVerifiedTeacherOrAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (session.role !== 'teacher' && !session.isAdmin) {
    res.status(403).json({ error: 'Verified teacher access required.' });
    return;
  }
  if (!session.verified && !session.isAdmin) {
    res.status(403).json({
      error: 'Teacher account is awaiting administrator verification.',
      pendingVerification: true,
    });
    return;
  }
  (req as Request & { session: SessionClaims }).session = session;
  next();
}

function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (session.isDemo) {
    logSecurityAnomaly('demo_session_admin_endpoint_attempt', req, {
      sub: session.sub,
      email: session.email,
      role: session.role,
    });
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  if (!session.isAdmin) {
    logSecurityAnomaly('unauthorized_admin_endpoint_attempt', req, {
      sub: session.sub,
      email: session.email,
    });
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  (req as Request & { session: SessionClaims }).session = session;
  next();
}

async function fetchGoogleJwks(): Promise<Record<string, crypto.JsonWebKey>> {
  const now = Date.now();
  if (cachedGoogleJwks && cachedGoogleJwks.expiresAt > now) {
    return cachedGoogleJwks.keys;
  }
  const resp = await fetch(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public verification keys.');
  }
  const data = (await resp.json()) as {
    keys?: Array<crypto.JsonWebKey & { kid?: string }>;
  };
  const keyMap: Record<string, crypto.JsonWebKey> = {};
  for (const jwk of data.keys || []) {
    if (jwk.kid) {
      keyMap[jwk.kid] = jwk;
    }
  }
  cachedGoogleJwks = {
    keys: keyMap,
    expiresAt: now + 60 * 60 * 1000,
  };
  return keyMap;
}

interface VerifiedFirebaseClaims {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

async function verifyFirebaseIdToken(
  idToken: string,
  projectId: string
): Promise<VerifiedFirebaseClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token header.');
  }
  const jwks = await fetchGoogleJwks();
  const jwk = jwks[header.kid];
  if (!jwk) {
    throw new Error('Matching Firebase signing key not found.');
  }
  const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const valid = verifier.verify(pubKey, base64UrlDecode(sigB64));
  if (!valid) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const payload = JSON.parse(
    base64UrlDecode(payloadB64).toString('utf8')
  ) as VerifiedFirebaseClaims & {
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
  };
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || !payload.exp || payload.exp <= now) {
    throw new Error('Firebase ID token expired.');
  }
  return payload;
}

interface FirestoreFieldValue {
  stringValue?: string;
  booleanValue?: boolean;
}

async function fetchFirestoreUserDoc(
  idToken: string,
  projectId: string,
  databaseId: string,
  uid: string
): Promise<{
  uid: string;
  email: string;
  displayName: string;
  role: 'teacher' | 'student';
  verified: boolean;
  isAdmin: boolean;
  createdAt: string;
} | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) {
    throw new Error('Invalid Firebase project ID.');
  }
  const safeDb =
    databaseId && databaseId !== '(default)' && /^[a-zA-Z0-9_-]+$/.test(databaseId)
      ? databaseId
      : '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(safeDb)}/documents/users/${encodeURIComponent(
    uid
  )}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Unable to read Firebase user profile (${resp.status}).`);
  }
  const doc = (await resp.json()) as {
    fields?: Record<string, FirestoreFieldValue>;
  };
  const fields = doc.fields || {};
  const roleVal = fields.role?.stringValue === 'teacher' ? 'teacher' : 'student';
  const verifiedVal = fields.verified?.booleanValue === true;
  const isAdminVal = fields.isAdmin?.booleanValue === true;
  return {
    uid: fields.uid?.stringValue || uid,
    email: fields.email?.stringValue || '',
    displayName: fields.displayName?.stringValue || 'Web-tutor User',
    role: roleVal,
    verified: verifiedVal,
    isAdmin: isAdminVal,
    createdAt: fields.createdAt?.stringValue || new Date().toISOString(),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function dispatchEmailNotification(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL?.trim();
  let delivered = false;

  if (resendKey && resendKey !== 'MY_RESEND_API_KEY') {
    try {
      const fromEmail =
        process.env.RESEND_FROM_EMAIL?.trim() ||
        'Web-tutor <onboarding@resend.dev>';
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
      });
      if (resp.ok) {
        delivered = true;
      } else {
        console.warn(
          '[Notification] Resend email dispatch failed:',
          resp.status
        );
      }
    } catch (err) {
      console.warn('[Notification] Resend email error:', err);
    }
  }

  if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: params.to,
          subject: params.subject,
          message: params.text,
          sentAt: new Date().toISOString(),
        }),
      });
      if (resp.ok) delivered = true;
    } catch (err) {
      console.warn('[Notification] Webhook dispatch error:', err);
    }
  }

  console.info(
    `[Web-tutor Notification] To: ${params.to} | Subject: ${params.subject} | Email/Webhook delivered: ${delivered}`
  );
  return delivered;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function clampGradeScore(
  rawValue: unknown,
  maxPoints: number,
  halfStep: boolean
): number {
  const numeric = typeof rawValue === 'number' ? rawValue : Number(rawValue);
  if (!Number.isFinite(numeric)) return 0;
  const safeMax = Number.isFinite(maxPoints) && maxPoints > 0 ? maxPoints : 9;
  const clamped = Math.max(0, Math.min(safeMax, numeric));
  if (halfStep) {
    return Math.round(clamped * 2) / 2;
  }
  return Math.round(clamped * 100) / 100;
}

function getOpenRouterApiKey(): string {
  const apiKey = (
    process.env.OPEN_ROUTER_API ||
    process.env.OPENROUTER_API_KEY ||
    process.env.OPEN_ROUTER_API_KEY ||
    ''
  ).trim();
  if (!apiKey || apiKey === 'MY_OPEN_ROUTER_API') {
    throw new Error(
      'OPEN_ROUTER_API is not configured. Please add it in Settings > Secrets.'
    );
  }
  return apiKey;
}

function extractOpenRouterMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          part &&
          typeof part === 'object' &&
          'text' in part &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('\n');
  }
  return '';
}

function parseGradingJsonPayload(rawText: string): Record<string, unknown> {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(stripped) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return { score: direct };
    }
  } catch {
    // Fall through to substring extraction
  }

  const objMatch = /\{[\s\S]*\}/.exec(stripped);
  if (objMatch) {
    const parsed = JSON.parse(objMatch[0]) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  const numMatch = /-?\d+(?:\.\d+)?/.exec(stripped);
  if (numMatch) {
    return { score: Number(numMatch[0]) };
  }

  throw new Error('OpenRouter returned an unreadable grading payload.');
}

async function callOpenRouterWritingGrader(params: {
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  imageDataUrl?: string;
}): Promise<Record<string, unknown>> {
  const model =
    (process.env.OPEN_ROUTER_MODEL || 'openrouter/free').trim() ||
    'openrouter/free';
  const appUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : 'http://localhost:3000';

  const sendRequest = async (opts: {
    includeImage: boolean;
    useResponseFormat: boolean;
  }) => {
    const userContent =
      opts.includeImage && params.imageDataUrl
        ? [
            { type: 'text', text: params.userPrompt },
            {
              type: 'image_url',
              image_url: { url: params.imageDataUrl },
            },
          ]
        : params.userPrompt;

    const payload: Record<string, unknown> = {
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: userContent },
      ],
    };

    if (opts.useResponseFormat) {
      payload.response_format = { type: 'json_object' };
    }

    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': appUrl,
        'X-Title': 'Web-tutor',
      },
      body: JSON.stringify(payload),
    });

    const rawBody = await resp.text();
    let jsonBody: Record<string, unknown> | null = null;
    try {
      jsonBody = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      // Plain error text
    }

    if (!resp.ok) {
      const errObj =
        jsonBody?.error && typeof jsonBody.error === 'object'
          ? (jsonBody.error as { message?: unknown })
          : null;
      const msg =
        (typeof errObj?.message === 'string' && errObj.message) ||
        (typeof jsonBody?.message === 'string' && jsonBody.message) ||
        rawBody.slice(0, 300) ||
        `OpenRouter request failed (${resp.status}).`;
      const err = new Error(msg) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }

    const choices = Array.isArray(jsonBody?.choices)
      ? (jsonBody.choices as Array<{ message?: { content?: unknown } }>)
      : [];
    const contentText = extractOpenRouterMessageText(
      choices[0]?.message?.content
    );
    if (!contentText.trim()) {
      throw new Error('OpenRouter returned an empty grading response.');
    }

    return parseGradingJsonPayload(contentText);
  };

  try {
    return await sendRequest({
      includeImage: Boolean(params.imageDataUrl),
      useResponseFormat: true,
    });
  } catch (firstErr) {
    const status = (firstErr as { status?: number }).status;
    const msg =
      firstErr instanceof Error ? firstErr.message.toLowerCase() : '';

    // Retry without response_format or without image if the routed model rejects them
    if (status === 400 || status === 404 || status === 422 || msg.includes('json') || msg.includes('image') || msg.includes('vision')) {
      return await sendRequest({
        includeImage: false,
        useResponseFormat: false,
      });
    }
    throw firstErr;
  }
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/auth/csrf', (req: Request, res: Response) => {
    const csrfToken = ensureCsrfCookie(req, res);
    res.json({
      csrfToken,
      demoModeAvailable: isDemoModeAllowed(),
    });
  });

  app.get('/api/auth/session', (req: Request, res: Response) => {
    const csrfToken = ensureCsrfCookie(req, res);
    const session = getAuthenticatedSession(req);
    if (!session) {
      res.json({
        authenticated: false,
        user: null,
        csrfToken,
        demoModeAvailable: isDemoModeAllowed(),
      });
      return;
    }
    const { token } = extractRequestToken(req);
    res.json({
      authenticated: true,
      token: token || undefined,
      csrfToken,
      demoModeAvailable: isDemoModeAllowed(),
      user: {
        uid: session.sub,
        email: session.email,
        displayName: session.displayName,
        role: session.role,
        verified: session.verified,
        isAdmin: session.isAdmin,
        isDemo: session.isDemo,
        createdAt: session.createdAt,
      },
    });
  });

  app.post(
    '/api/auth/session',
    authSessionRateLimit,
    requireCsrfForMutation,
    async (req: Request, res: Response) => {
      try {
        const body = req.body as {
          mode?: unknown;
          idToken?: unknown;
          uid?: unknown;
          email?: unknown;
          displayName?: unknown;
          role?: unknown;
          isSignUp?: unknown;
          demoSecret?: unknown;
        };

        if (body.mode === 'firebase') {
          if (typeof body.idToken !== 'string' || !body.idToken.trim()) {
            res.status(400).json({ error: 'idToken is required.' });
            return;
          }
          if (!SERVER_FIREBASE_PROJECT_ID) {
            res.status(503).json({
              error: 'Server Firebase verification is not configured.',
            });
            return;
          }

          const verifiedToken = await verifyFirebaseIdToken(
            body.idToken.trim(),
            SERVER_FIREBASE_PROJECT_ID
          );
          const tokenEmail = (verifiedToken.email || '').trim().toLowerCase();
          if (!tokenEmail) {
            res
              .status(401)
              .json({ error: 'Verified Firebase token is missing email.' });
            return;
          }
          const emailVerified = verifiedToken.email_verified === true;

          const fbUser = await fetchFirestoreUserDoc(
            body.idToken.trim(),
            SERVER_FIREBASE_PROJECT_ID,
            SERVER_FIREBASE_DATABASE_ID,
            verifiedToken.sub
          );

          // Admin privilege comes strictly from server-trusted Firestore flag
          // or server-only ADMIN_EMAIL env with a verified token email.
          const isAdmin = Boolean(
            fbUser?.isAdmin === true ||
              (SERVER_ADMIN_EMAIL &&
                tokenEmail === SERVER_ADMIN_EMAIL &&
                emailVerified)
          );
          const role: 'teacher' | 'student' = isAdmin
            ? 'teacher'
            : fbUser?.role === 'teacher'
              ? 'teacher'
              : 'student';
          const verified = isAdmin
            ? true
            : role === 'teacher'
              ? Boolean(fbUser?.verified)
              : Boolean(fbUser?.verified && emailVerified);

          if (role === 'teacher' && !verified) {
            clearAuthCookies(req, res);
            res.status(403).json({
              pendingVerification: true,
              error: 'Teacher account is awaiting administrator verification.',
            });
            return;
          }

          const sessionData = {
            sub: verifiedToken.sub,
            email: tokenEmail,
            displayName:
              fbUser?.displayName ||
              verifiedToken.name ||
              tokenEmail.split('@')[0] ||
              'Web-tutor User',
            role,
            verified,
            isAdmin,
            isDemo: false,
            createdAt: fbUser?.createdAt || new Date().toISOString(),
          };
          serverAccountBindings.set(verifiedToken.sub, {
            uid: verifiedToken.sub,
            email: tokenEmail,
            role,
            verified,
            isAdmin,
            updatedAt: Date.now(),
          });
          const { token: jwt } = signSessionJwt(sessionData);
          setJwtCookie(req, res, jwt);
          const csrfToken = ensureCsrfCookie(req, res);
          res.json({
            authenticated: true,
            token: jwt,
            csrfToken,
            demoModeAvailable: isDemoModeAllowed(),
            user: {
              uid: sessionData.sub,
              email: sessionData.email,
              displayName: sessionData.displayName,
              role: sessionData.role,
              verified: sessionData.verified,
              isAdmin: sessionData.isAdmin,
              isDemo: false,
              createdAt: sessionData.createdAt,
            },
          });
          return;
        }

        if (body.mode === 'demo') {
          if (!isDemoModeAllowed()) {
            logSecurityAnomaly('demo_login_attempt_blocked', req, {
              isProduction: IS_PRODUCTION,
            });
            res.status(403).json({ error: 'Demo mode is disabled.' });
            return;
          }

          const providedSecret =
            typeof body.demoSecret === 'string'
              ? body.demoSecret.trim()
              : (req.header('x-demo-secret') || '').trim();
          if (
            !providedSecret ||
            !timingSafeStringEqual(DEMO_MODE_SECRET, providedSecret)
          ) {
            logSecurityAnomaly('demo_secret_invalid', req);
            res.status(403).json({ error: 'Invalid demo access code.' });
            return;
          }

          const rawEmail =
            typeof body.email === 'string'
              ? body.email.trim().toLowerCase()
              : '';
          const rawUid = typeof body.uid === 'string' ? body.uid.trim() : '';
          const rawName =
            typeof body.displayName === 'string' ? body.displayName.trim() : '';
          const requestedRole: 'teacher' | 'student' =
            body.role === 'teacher' ? 'teacher' : 'student';
          const isSignUp = Boolean(body.isSignUp);

          if (!rawEmail) {
            res.status(400).json({ error: 'Email is required.' });
            return;
          }

          // Demo sessions can never hold admin privileges
          const isBuiltinTeacher =
            rawUid === 'demo-teacher-01' &&
            rawEmail === 'eleanor.vance@web-tutor.demo';

          if (requestedRole === 'teacher' && !isBuiltinTeacher) {
            const existingUid = demoTeacherUidByEmail.get(rawEmail);
            let teacherRec = existingUid
              ? demoTeachersByUid.get(existingUid)
              : undefined;

            if (!teacherRec || isSignUp) {
              const teacherUid =
                existingUid || rawUid || `demo-teacher-${Date.now()}`;
              teacherRec = {
                uid: teacherUid,
                email: rawEmail,
                displayName:
                  rawName || rawEmail.split('@')[0].replace(/[._]/g, ' '),
                verified: false,
                createdAt: new Date().toISOString(),
              };
              demoTeachersByUid.set(teacherUid, teacherRec);
              demoTeacherUidByEmail.set(rawEmail, teacherUid);
            }

            if (!teacherRec.verified) {
              clearAuthCookies(req, res);
              res.status(403).json({
                pendingVerification: true,
                teacherAccount: teacherRec,
                error: 'Teacher account is awaiting administrator verification.',
              });
              return;
            }

            const sessionData = {
              sub: teacherRec.uid,
              email: teacherRec.email,
              displayName: teacherRec.displayName,
              role: 'teacher' as const,
              verified: true,
              isAdmin: false,
              isDemo: true,
              createdAt: teacherRec.createdAt,
            };
            const { token: jwt } = signSessionJwt(sessionData);
            setJwtCookie(req, res, jwt);
            const csrfToken = ensureCsrfCookie(req, res);
            res.json({
              authenticated: true,
              token: jwt,
              csrfToken,
              demoModeAvailable: true,
              user: {
                uid: sessionData.sub,
                email: sessionData.email,
                displayName: sessionData.displayName,
                role: sessionData.role,
                verified: true,
                isAdmin: false,
                isDemo: true,
                createdAt: sessionData.createdAt,
              },
            });
            return;
          }

          const finalUid = rawUid || `demo-${requestedRole}-${Date.now()}`;
          const finalName =
            rawName || rawEmail.split('@')[0].replace(/[._]/g, ' ');
          const sessionData = {
            sub: finalUid,
            email: rawEmail,
            displayName: finalName,
            role: requestedRole,
            verified: requestedRole === 'student' ? true : isBuiltinTeacher,
            isAdmin: false,
            isDemo: true,
            createdAt: new Date().toISOString(),
          };
          const { token: jwt } = signSessionJwt(sessionData);
          setJwtCookie(req, res, jwt);
          const csrfToken = ensureCsrfCookie(req, res);
          res.json({
            authenticated: true,
            token: jwt,
            csrfToken,
            demoModeAvailable: true,
            user: {
              uid: sessionData.sub,
              email: sessionData.email,
              displayName: sessionData.displayName,
              role: sessionData.role,
              verified: sessionData.verified,
              isAdmin: false,
              isDemo: true,
              createdAt: sessionData.createdAt,
            },
          });
          return;
        }

        res.status(400).json({ error: 'Unsupported authentication mode.' });
      } catch (err) {
        console.error('Error in POST /api/auth/session:', err);
        res.status(401).json({
          error:
            err instanceof Error
              ? err.message
              : 'Session authentication failed.',
        });
      }
    }
  );

  app.delete(
    '/api/auth/session',
    requireCsrfForMutation,
    (req: Request, res: Response) => {
      const session = getAuthenticatedSession(req);
      revokeSessionJwt(session);
      clearAuthCookies(req, res);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/notifications/teacher-request',
    teacherRequestRateLimit,
    requireCsrfForMutation,
    async (req: Request, res: Response) => {
      try {
        const body = req.body as {
          idToken?: unknown;
          displayName?: unknown;
        };

        let uid = '';
        let email = '';
        let displayName = '';

        if (typeof body.idToken === 'string' && body.idToken.trim()) {
          if (!SERVER_FIREBASE_PROJECT_ID) {
            res.status(503).json({
              error: 'Server Firebase verification is not configured.',
            });
            return;
          }
          const claims = await verifyFirebaseIdToken(
            body.idToken.trim(),
            SERVER_FIREBASE_PROJECT_ID
          );
          uid = claims.sub;
          email = (claims.email || '').trim().toLowerCase();
          displayName =
            (typeof body.displayName === 'string'
              ? body.displayName.trim()
              : '') ||
            claims.name ||
            email.split('@')[0];
        } else {
          const session = getAuthenticatedSession(req);
          if (!session || !session.isDemo || !isDemoModeAllowed()) {
            res.status(401).json({ error: 'Authentication required.' });
            return;
          }
          uid = session.sub;
          email = session.email.toLowerCase();
          displayName = session.displayName || email.split('@')[0];
        }

        if (!email || !uid) {
          res.status(400).json({ error: 'Verified account identity required.' });
          return;
        }

        const now = new Date().toISOString();
        const existingRec = demoTeachersByUid.get(uid);
        if (!existingRec) {
          demoTeachersByUid.set(uid, {
            uid,
            email,
            displayName: displayName || email,
            verified: false,
            createdAt: now,
          });
          demoTeacherUidByEmail.set(email, uid);
        }

        const existingNotif = serverNotifications.find(
          (n) =>
            n.type === 'teacher_verification_request' &&
            n.targetUserId === uid &&
            n.status === 'pending'
        );

        const notification: ServerNotification = existingNotif || {
          id: `notif-req-${uid}-${Date.now()}`,
          recipientEmail: 'admin',
          type: 'teacher_verification_request',
          title: 'Teacher Account Verification Request',
          message: `${displayName || email} (${email}) requested a Teacher account. Verify to allow sign-in.`,
          targetUserId: uid,
          targetUserName: displayName || email,
          targetUserEmail: email,
          status: 'pending',
          read: false,
          createdAt: now,
        };

        if (!existingNotif) {
          serverNotifications.unshift(notification);
        }

        let deliveredViaEmail = false;
        if (SERVER_ADMIN_EMAIL) {
          const appUrl =
            process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
              ? process.env.APP_URL
              : process.env.VERCEL_URL
                ? `https://${process.env.VERCEL_URL}`
                : 'http://localhost:3000';
          const safeName = escapeHtml(displayName || email);
          const safeEmail = escapeHtml(email);
          const safeAppUrl = escapeHtml(appUrl);

          deliveredViaEmail = await dispatchEmailNotification({
            to: SERVER_ADMIN_EMAIL,
            subject: `[Web-tutor] Teacher Account Request: ${displayName || email}`,
            text: `${displayName || email} (${email}) requested a Teacher account on Web-tutor. Sign in as administrator at ${appUrl} to verify this account.`,
            html: `<div style="font-family:sans-serif;color:#4A5759;background:#DEDBD2;padding:24px;"><div style="background:#FFFFFF;border-radius:12px;padding:20px;max-width:520px;"><h2 style="margin:0 0 12px;color:#4A5759;">New Teacher Account Request</h2><p style="margin:0 0 8px;"><strong>Name:</strong> ${safeName}</p><p style="margin:0 0 16px;"><strong>Email:</strong> ${safeEmail}</p><p style="margin:0;">Sign in to <a href="${safeAppUrl}" style="color:#4A5759;font-weight:bold;">Web-tutor</a> as administrator to verify and approve this teacher account.</p></div></div>`,
          });
        }

        res.json({
          ok: true,
          deliveredViaEmail,
          notification,
        });
      } catch (err) {
        console.error('Error in /api/notifications/teacher-request:', err);
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to send verification notification.',
        });
      }
    }
  );

  app.get('/api/notifications', requireAuth, (req: Request, res: Response) => {
    const session = (req as Request & { session: SessionClaims }).session;
    const filtered = serverNotifications.filter((n) => {
      const recip = n.recipientEmail.toLowerCase();
      if (
        session.isAdmin &&
        (recip === 'admin' ||
          (SERVER_ADMIN_EMAIL && recip === SERVER_ADMIN_EMAIL))
      ) {
        return true;
      }
      return (
        n.recipientUid === session.sub ||
        recip === session.email.toLowerCase()
      );
    });
    res.json({ notifications: filtered });
  });

  app.patch(
    '/api/notifications/:id/read',
    requireCsrfForMutation,
    requireAuth,
    (req: Request, res: Response) => {
      const session = (req as Request & { session: SessionClaims }).session;
      const targetId = req.params.id;
      const notif = serverNotifications.find((n) => n.id === targetId);
      if (!notif) {
        res.json({ ok: true });
        return;
      }
      const recip = notif.recipientEmail.toLowerCase();
      const canAccess =
        (session.isAdmin &&
          (recip === 'admin' ||
            (SERVER_ADMIN_EMAIL && recip === SERVER_ADMIN_EMAIL))) ||
        notif.recipientUid === session.sub ||
        recip === session.email.toLowerCase();
      if (!canAccess) {
        res.status(403).json({ error: 'Not allowed.' });
        return;
      }
      notif.read = true;
      res.json({ ok: true, notification: notif });
    }
  );

  app.post(
    '/api/notifications/writing',
    requireCsrfForMutation,
    requireAuth,
    (req: Request, res: Response) => {
      const session = (req as Request & { session: SessionClaims }).session;
      const body = req.body as Partial<ServerNotification>;
      if (
        !body.id ||
        !body.recipientUid ||
        !body.title ||
        !body.message ||
        (body.type !== 'writing_submitted' && body.type !== 'writing_graded')
      ) {
        res.status(400).json({ error: 'Invalid writing notification payload.' });
        return;
      }

      if (body.type === 'writing_submitted' && body.targetUserId !== session.sub) {
        res.status(403).json({ error: 'Cannot submit notifications for another user.' });
        return;
      }
      if (
        body.type === 'writing_graded' &&
        !session.isAdmin &&
        !(session.role === 'teacher' && session.verified)
      ) {
        res.status(403).json({ error: 'Verified teacher access required.' });
        return;
      }

      const notif: ServerNotification = {
        id: String(body.id).slice(0, 128),
        recipientEmail: String(body.recipientEmail || '').slice(0, 254),
        recipientUid: String(body.recipientUid).slice(0, 128),
        type: body.type,
        title: String(body.title).slice(0, 160),
        message: String(body.message).slice(0, 500),
        targetUserId: body.targetUserId
          ? String(body.targetUserId).slice(0, 128)
          : undefined,
        targetUserName: body.targetUserName
          ? String(body.targetUserName).slice(0, 120)
          : undefined,
        targetUserEmail: body.targetUserEmail
          ? String(body.targetUserEmail).slice(0, 254)
          : undefined,
        testId: body.testId ? String(body.testId).slice(0, 128) : undefined,
        submissionId: body.submissionId
          ? String(body.submissionId).slice(0, 128)
          : undefined,
        status: body.type === 'writing_graded' ? 'approved' : 'pending',
        read: false,
        createdAt:
          typeof body.createdAt === 'string'
            ? body.createdAt
            : new Date().toISOString(),
      };

      if (!serverNotifications.some((n) => n.id === notif.id)) {
        serverNotifications.unshift(notif);
      }
      res.json({ ok: true, notification: notif });
    }
  );

  app.get(
    '/api/admin/teachers',
    requireAdmin,
    (_req: Request, res: Response) => {
      const teachers = Array.from(demoTeachersByUid.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      res.json({ teachers });
    }
  );

  app.post(
    '/api/admin/teachers/:uid/verify',
    requireCsrfForMutation,
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const uid = req.params.uid;
        const body = req.body as {
          verified?: unknown;
          email?: unknown;
          displayName?: unknown;
        };
        if (typeof body.verified !== 'boolean') {
          res.status(400).json({ error: 'verified boolean is required.' });
          return;
        }
        const now = new Date().toISOString();
        const existing = demoTeachersByUid.get(uid);
        const email = (
          existing?.email ||
          (typeof body.email === 'string' ? body.email : '')
        )
          .trim()
          .toLowerCase();
        const displayName =
          existing?.displayName ||
          (typeof body.displayName === 'string' ? body.displayName.trim() : '') ||
          email;

        if (!email) {
          res.status(404).json({ error: 'Teacher account not found.' });
          return;
        }

        const updated: ServerTeacherAccount = {
          uid,
          email,
          displayName,
          verified: body.verified,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          verifiedAt: body.verified ? now : undefined,
          verifiedBy: body.verified ? 'Administrator' : undefined,
        };
        demoTeachersByUid.set(uid, updated);
        demoTeacherUidByEmail.set(email, uid);

        const existingBinding = serverAccountBindings.get(uid);
        if (existingBinding) {
          serverAccountBindings.set(uid, {
            ...existingBinding,
            verified: body.verified,
            updatedAt: Date.now(),
          });
        }

        for (const notif of serverNotifications) {
          if (
            notif.type === 'teacher_verification_request' &&
            notif.targetUserId === uid
          ) {
            notif.status = body.verified ? 'approved' : 'rejected';
            notif.read = true;
          }
        }

        const userNotif: ServerNotification = {
          id: `notif-decision-${uid}-${Date.now()}`,
          recipientEmail: email,
          recipientUid: uid,
          type: body.verified ? 'teacher_verified' : 'teacher_rejected',
          title: body.verified
            ? 'Teacher Account Verified'
            : 'Teacher Verification Pending',
          message: body.verified
            ? 'Your Web-tutor teacher account was verified by an administrator.'
            : 'Teacher access is currently awaiting administrator verification.',
          targetUserId: uid,
          targetUserName: displayName,
          targetUserEmail: email,
          status: body.verified ? 'approved' : 'rejected',
          read: false,
          createdAt: now,
        };
        serverNotifications.unshift(userNotif);

        if (body.verified) {
          const safeName = escapeHtml(displayName);
          await dispatchEmailNotification({
            to: email,
            subject: '[Web-tutor] Your Teacher Account Is Verified',
            text: `Hello ${displayName}, your Web-tutor teacher account has been verified by an administrator. You can now sign in.`,
            html: `<div style="font-family:sans-serif;color:#4A5759;background:#DEDBD2;padding:24px;"><div style="background:#FFFFFF;border-radius:12px;padding:20px;max-width:520px;"><h2 style="margin:0 0 12px;color:#4A5759;">Account Verified</h2><p style="margin:0;">Hello ${safeName}, your Web-tutor teacher account has been verified by an administrator. You can now sign in.</p></div></div>`,
          });
        }

        res.json({ ok: true, teacher: updated, notification: userNotif });
      } catch (err) {
        console.error('Error in POST /api/admin/teachers/:uid/verify:', err);
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to update teacher verification.',
        });
      }
    }
  );

  app.delete(
    '/api/admin/teachers/:uid',
    requireCsrfForMutation,
    requireAdmin,
    (req: Request, res: Response) => {
      try {
        const uid = req.params.uid;
        const existing = demoTeachersByUid.get(uid);
        if (existing) {
          if (existing.verified) {
            res.status(400).json({
              error: 'Revoke verification before removing a verified teacher.',
            });
            return;
          }
          demoTeachersByUid.delete(uid);
          if (existing.email) {
            demoTeacherUidByEmail.delete(existing.email.toLowerCase());
          }
        }
        for (const [emailKey, mappedUid] of demoTeacherUidByEmail.entries()) {
          if (mappedUid === uid) {
            demoTeacherUidByEmail.delete(emailKey);
          }
        }
        for (let i = serverNotifications.length - 1; i >= 0; i -= 1) {
          const notif = serverNotifications[i];
          if (
            notif.targetUserId === uid ||
            notif.recipientUid === uid ||
            (existing?.email &&
              notif.targetUserEmail?.toLowerCase() ===
                existing.email.toLowerCase())
          ) {
            serverNotifications.splice(i, 1);
          }
        }
        res.json({ ok: true, uid });
      } catch (err) {
        console.error('Error in DELETE /api/admin/teachers/:uid:', err);
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to delete pending teacher account.',
        });
      }
    }
  );

  app.get('/api/media/audio/status', (_req: Request, res: Response) => {
    res.json({
      vercelBlobConfigured: Boolean(
        process.env.BLOB_READ_WRITE_TOKEN?.trim()
      ),
    });
  });

  app.post(
    '/api/media/audio/upload',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
      if (!token) {
        res.status(503).json({
          error: 'Vercel Blob is not configured.',
          code: 'blob_not_configured',
        });
        return;
      }

      const body = req.body as HandleUploadBody | undefined;
      if (!body || body.type !== 'blob.generate-client-token') {
        res.status(400).json({ error: 'Invalid upload request.' });
        return;
      }

      try {
        const jsonResponse = await handleUpload({
          body,
          request: req as unknown as globalThis.Request,
          token,
          onBeforeGenerateToken: async (pathname) => {
            if (
              typeof pathname !== 'string' ||
              pathname.length > 160 ||
              pathname.includes('..') ||
              !/^audio\/[a-zA-Z0-9._-]+$/.test(pathname)
            ) {
              throw new Error('Invalid audio upload path.');
            }
            return {
              allowedContentTypes: Array.from(ALLOWED_AUDIO_MIMES),
              maximumSizeInBytes: BLOB_MAX_AUDIO_BYTES,
              addRandomSuffix: true,
              validUntil: Date.now() + 5 * 60 * 1000,
            };
          },
        });
        res.status(200).json(jsonResponse);
      } catch (err) {
        console.error('Error in POST /api/media/audio/upload:', err);
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to prepare audio upload.',
        });
      }
    }
  );

  app.delete(
    '/api/media/audio',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
      if (!token) {
        res.json({ ok: true, deleted: 0 });
        return;
      }

      const body = req.body as { urls?: unknown };
      const rawUrls = Array.isArray(body?.urls) ? body.urls.slice(0, 30) : [];
      const validUrls = rawUrls.filter((item): item is string => {
        if (typeof item !== 'string') return false;
        try {
          const parsed = new URL(item);
          return (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            parsed.hostname.endsWith('.public.blob.vercel-storage.com')
          );
        } catch {
          return false;
        }
      });

      if (validUrls.length === 0) {
        res.json({ ok: true, deleted: 0 });
        return;
      }

      try {
        await del(validUrls, { token });
        res.json({ ok: true, deleted: validUrls.length });
      } catch (err) {
        console.warn('Error in DELETE /api/media/audio:', err);
        res.status(500).json({ error: 'Failed to remove cloud audio.' });
      }
    }
  );

  app.post(
    '/api/ai/parse-exam',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const { textContent, pdfBase64, fileName, category } = req.body as {
          textContent?: unknown;
          pdfBase64?: unknown;
          fileName?: unknown;
          category?: unknown;
        };

        const hasText =
          typeof textContent === 'string' && textContent.trim().length > 0;
        const hasPdf =
          typeof pdfBase64 === 'string' && pdfBase64.trim().length > 0;

        if (!hasText && !hasPdf) {
          res.status(400).json({
            error: 'Provide either extracted document text or a PDF payload.',
          });
          return;
        }

        if (hasText && (textContent as string).length > 300_000) {
          res.status(400).json({ error: 'Document text exceeds size limit.' });
          return;
        }

        if (hasPdf && (pdfBase64 as string).length > 30_000_000) {
          res.status(400).json({ error: 'PDF payload exceeds size limit.' });
          return;
        }

        const ai = getAiClient();

        const systemInstruction = `You are an expert English and IELTS exam digitizer for Web-tutor.
Parse the provided exam document (${typeof fileName === 'string' ? fileName : 'document'}, category hint: ${typeof category === 'string' ? category : 'Mixed'}) into clean structured JSON.

Rules:
1. Group questions into logical sections. Choose each section's layoutType carefully:
   - "listening": for listening / audio sections, form/note/table completion, map/diagram labeling, listening MCQs.
   - "reading": for reading passages paired with MCQ, TFNG, YNNG, matching_headings, or gap_fill.
   - "cloze": for cloze passages with numbered inline blanks {{1}}, {{2}}, etc. paired with cloze_mcq questions.
   - "writing": for Writing tasks/essays/reports/letters where the student writes an extended response.
   - "focused": for standalone MCQs or sentence_rewrite exercises without a long passage.
2. Supported question types ONLY:
   - "mcq": standard 4-option multiple choice
   - "cloze_mcq": blank inside a cloze passage (put {{1}}, {{2}} placeholders inside section.passageText)
   - "tfng": TRUE / FALSE / NOT GIVEN (set options to ["TRUE", "FALSE", "NOT GIVEN"])
   - "ynng": YES / NO / NOT GIVEN (set options to ["YES", "NO", "NOT GIVEN"])
   - "matching_headings": matching headings / paragraphs
   - "gap_fill": short answer / sentence completion with optional wordLimit (integer) and wordLimitText (e.g. "NO MORE THAN TWO WORDS AND/OR A NUMBER")
   - "form_table": IELTS Listening Form/Note/Table completion! Put structured rows in tableRows where each row has cells. Any cell containing a blank must set blankId (e.g. "blank_1"), blankNumber, answerKey (if found in key), wordLimit, and put "{{blank_1}}" in cell.text where the inline input belongs.
   - "map_labeling": IELTS Listening Map/Diagram Labeling (include options like ["A", "B", "C", "D"] or room labels)
   - "sentence_rewrite": original sentence in prompt, optional rewriteKeyword and rewriteStarter.
   - "writing": Writing essay or report prompt (optional recommendedWords integer, e.g. 150 or 250).
3. Answer Key Extraction:
   - Scan both inline answers and any Answer Key section at the end of the file.
   - If multiple acceptable variants exist (e.g., "15 or fifteen", "colour/color"), format as slash-separated string like "15 / fifteen".
   - Set hasAnswerKey to true if at least one question has an answer key extracted, otherwise false.
4. Preserve full reading passages accurately in section.passageTitle and section.passageText.
5. Assign sequential question numbers starting at 1, and default points to 1 (or 2 for sentence_rewrite, 9 for writing if IELTS).`;

        const parts: Array<
          { text: string } | { inlineData: { mimeType: string; data: string } }
        > = [];

        if (hasPdf) {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: (pdfBase64 as string).trim(),
            },
          });
          parts.push({
            text: 'Extract all sections, passages, instructions, tables, questions, and answer keys from this PDF exam document.',
          });
        } else {
          parts.push({
            text: `Extract all sections, passages, instructions, tables, questions, and answer keys from this exam document:\n\n${textContent as string}`,
          });
        }

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedTitle: { type: Type.STRING },
                hasAnswerKey: { type: Type.BOOLEAN },
                sections: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      title: { type: Type.STRING },
                      instructions: { type: Type.STRING },
                      layoutType: {
                        type: Type.STRING,
                        enum: ['listening', 'reading', 'cloze', 'writing', 'focused'],
                      },
                      passageTitle: { type: Type.STRING },
                      passageText: { type: Type.STRING },
                      questions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            id: { type: Type.STRING },
                            number: { type: Type.INTEGER },
                            type: {
                              type: Type.STRING,
                              enum: [
                                'mcq',
                                'cloze_mcq',
                                'tfng',
                                'ynng',
                                'matching_headings',
                                'gap_fill',
                                'form_table',
                                'map_labeling',
                                'sentence_rewrite',
                                'writing',
                              ],
                            },
                            prompt: { type: Type.STRING },
                            wordLimit: { type: Type.INTEGER },
                            wordLimitText: { type: Type.STRING },
                            recommendedWords: { type: Type.INTEGER },
                            options: {
                              type: Type.ARRAY,
                              items: { type: Type.STRING },
                            },
                            tableRows: {
                              type: Type.ARRAY,
                              items: {
                                type: Type.OBJECT,
                                properties: {
                                  cells: {
                                    type: Type.ARRAY,
                                    items: {
                                      type: Type.OBJECT,
                                      properties: {
                                        text: { type: Type.STRING },
                                        isHeader: { type: Type.BOOLEAN },
                                        blankId: { type: Type.STRING },
                                        blankNumber: { type: Type.INTEGER },
                                        answerKey: { type: Type.STRING },
                                        wordLimit: { type: Type.INTEGER },
                                      },
                                      required: ['text'],
                                    },
                                  },
                                },
                                required: ['cells'],
                              },
                            },
                            answerKey: { type: Type.STRING },
                            explanation: { type: Type.STRING },
                            points: { type: Type.NUMBER },
                            rewriteStarter: { type: Type.STRING },
                            rewriteKeyword: { type: Type.STRING },
                          },
                          required: ['id', 'number', 'type', 'prompt', 'points'],
                        },
                      },
                    },
                    required: [
                      'id',
                      'title',
                      'instructions',
                      'layoutType',
                      'questions',
                    ],
                  },
                },
              },
              required: ['suggestedTitle', 'hasAnswerKey', 'sections'],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          res.status(502).json({ error: 'Gemini returned an empty response.' });
          return;
        }

        const parsed = JSON.parse(rawText);
        res.json(parsed);
      } catch (error) {
        console.error('Error in /api/ai/parse-exam:', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'Failed to parse document with Gemini.',
        });
      }
    }
  );

  app.post(
    '/api/ai/audio-helper',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const { audioBase64, mimeType, mode, sectionTitles } = req.body as {
          audioBase64?: unknown;
          mimeType?: unknown;
          mode?: unknown;
          sectionTitles?: unknown;
        };

        if (
          typeof audioBase64 !== 'string' ||
          audioBase64.trim().length === 0 ||
          typeof mimeType !== 'string'
        ) {
          res
            .status(400)
            .json({ error: 'audioBase64 and mimeType are required.' });
          return;
        }

        const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
        if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
          res
            .status(400)
            .json({ error: `Unsupported audio MIME type: ${normalizedMime}` });
          return;
        }

        if (audioBase64.length > 30_000_000) {
          res
            .status(400)
            .json({ error: 'Audio clip exceeds 20MB upload limit.' });
          return;
        }

        const ai = getAiClient();

        if (mode === 'timestamps') {
          const titlesList = Array.isArray(sectionTitles)
            ? sectionTitles.filter((t): t is string => typeof t === 'string')
            : [];
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: audioBase64.trim(),
                  },
                },
                {
                  text: `Analyze this listening exam audio track and suggest exact start timestamps (in seconds) for each listening part/section. Section titles to map if applicable: ${titlesList.join(', ') || 'Part 1, Part 2, Part 3, Part 4'}.`,
                },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  transcriptSummary: { type: Type.STRING },
                  timestamps: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        startTimeSeconds: { type: Type.INTEGER },
                        summary: { type: Type.STRING },
                      },
                      required: ['label', 'startTimeSeconds', 'summary'],
                    },
                  },
                },
                required: ['transcriptSummary', 'timestamps'],
              },
            },
          });
          const parsed = JSON.parse((response.text ?? '{}').trim());
          res.json(parsed);
          return;
        }

        const response = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: audioBase64.trim(),
                },
              },
              {
                text: 'Transcribe this exam listening audio accurately with speaker labels and [MM:SS] timestamps at major transitions.',
              },
            ],
          },
        });

        res.json({ transcript: (response.text ?? '').trim() });
      } catch (error) {
        console.error('Error in /api/ai/audio-helper:', error);
        res.status(500).json({
          error:
            error instanceof Error ? error.message : 'Audio helper failed.',
        });
      }
    }
  );

  app.post(
    '/api/ai/verify-rewrite',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const {
          originalPrompt,
          rewriteKeyword,
          rewriteStarter,
          expectedAnswer,
          studentAnswer,
        } = req.body as {
          originalPrompt?: unknown;
          rewriteKeyword?: unknown;
          rewriteStarter?: unknown;
          expectedAnswer?: unknown;
          studentAnswer?: unknown;
        };

        if (
          typeof originalPrompt !== 'string' ||
          typeof studentAnswer !== 'string'
        ) {
          res
            .status(400)
            .json({ error: 'originalPrompt and studentAnswer are required.' });
          return;
        }

        if (!studentAnswer.trim()) {
          res.json({
            isEquivalent: false,
            scoreRatio: 0,
            feedback: 'No answer was submitted by the student.',
          });
          return;
        }

        const ai = getAiClient();

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Evaluate this student's sentence rewriting answer.
Original prompt: ${originalPrompt}
Required keyword (if any): ${typeof rewriteKeyword === 'string' && rewriteKeyword ? rewriteKeyword : 'None'}
Required starter (if any): ${typeof rewriteStarter === 'string' && rewriteStarter ? rewriteStarter : 'None'}
Reference Answer Key: ${typeof expectedAnswer === 'string' ? expectedAnswer : 'Not provided'}
Student Answer: ${studentAnswer}

Determine whether the student's sentence is grammatically valid, respects any required keyword/starter, and preserves the exact meaning of the original sentence. Return scoreRatio as 1 for fully equivalent, 0.5 for minor grammatical/lexical flaw with preserved meaning, or 0 for incorrect.`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                isEquivalent: { type: Type.BOOLEAN },
                scoreRatio: { type: Type.NUMBER },
                feedback: { type: Type.STRING },
              },
              required: ['isEquivalent', 'scoreRatio', 'feedback'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim());
        res.json(parsed);
      } catch (error) {
        console.error('Error in /api/ai/verify-rewrite:', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'Semantic verification failed.',
        });
      }
    }
  );

  app.post(
    '/api/ai/grade-writing',
    requireCsrfForMutation,
    requireVerifiedTeacherOrAdmin,
    async (req: Request, res: Response) => {
      try {
        const {
          prompt,
          studentAnswer,
          mode,
          maxPoints,
          criterionMaxPoints,
          ieltsHalfBandRounding,
          minWords,
          recommendedWords,
          extraInstructions,
          imageBase64,
          imageMimeType,
        } = req.body as {
          prompt?: unknown;
          studentAnswer?: unknown;
          mode?: unknown;
          maxPoints?: unknown;
          criterionMaxPoints?: unknown;
          ieltsHalfBandRounding?: unknown;
          minWords?: unknown;
          recommendedWords?: unknown;
          extraInstructions?: unknown;
          imageBase64?: unknown;
          imageMimeType?: unknown;
        };

        if (typeof studentAnswer !== 'string') {
          res.status(400).json({ error: 'studentAnswer is required.' });
          return;
        }

        const gradingMode = mode === 'ielts' ? 'ielts' : 'direct';
        const safeMaxPoints =
          typeof maxPoints === 'number' &&
          Number.isFinite(maxPoints) &&
          maxPoints > 0
            ? maxPoints
            : gradingMode === 'ielts'
              ? 9
              : 10;
        const useHalfBand =
          gradingMode === 'ielts'
            ? Boolean(ieltsHalfBandRounding ?? true)
            : Boolean(ieltsHalfBandRounding);

        const rawCritMax =
          criterionMaxPoints && typeof criterionMaxPoints === 'object'
            ? (criterionMaxPoints as Record<string, unknown>)
            : {};
        const maxTa =
          typeof rawCritMax.ta_tr === 'number' && rawCritMax.ta_tr > 0
            ? rawCritMax.ta_tr
            : safeMaxPoints;
        const maxCc =
          typeof rawCritMax.cc === 'number' && rawCritMax.cc > 0
            ? rawCritMax.cc
            : safeMaxPoints;
        const maxLr =
          typeof rawCritMax.lr === 'number' && rawCritMax.lr > 0
            ? rawCritMax.lr
            : safeMaxPoints;
        const maxGra =
          typeof rawCritMax.gra === 'number' && rawCritMax.gra > 0
            ? rawCritMax.gra
            : safeMaxPoints;

        if (!studentAnswer.trim()) {
          if (gradingMode === 'ielts') {
            res.json({
              mode: 'ielts',
              criteriaScores: { ta_tr: 0, cc: 0, lr: 0, gra: 0 },
              score: 0,
            });
          } else {
            res.json({ mode: 'direct', score: 0 });
          }
          return;
        }

        const promptText =
          typeof prompt === 'string' && prompt.trim()
            ? prompt.trim()
            : 'Writing task';
        const wordCount = studentAnswer.trim().split(/\s+/).length;
        const wordTargetLine =
          typeof minWords === 'number' &&
          typeof recommendedWords === 'number' &&
          recommendedWords > minWords
            ? `Word range: ${minWords}-${recommendedWords} words (student wrote ${wordCount} words).`
            : typeof minWords === 'number' && minWords > 0
              ? `Minimum words: ${minWords} (student wrote ${wordCount} words).`
              : typeof recommendedWords === 'number' && recommendedWords > 0
                ? `Target words: ${recommendedWords} (student wrote ${wordCount} words).`
                : `Student word count: ${wordCount} words.`;

        const extraNote =
          typeof extraInstructions === 'string' && extraInstructions.trim()
            ? `\nTeacher extra grading focus: ${extraInstructions.trim().slice(0, 600)}`
            : '';

        const openRouterKey = getOpenRouterApiKey();

        let imageDataUrl: string | undefined;
        if (
          typeof imageBase64 === 'string' &&
          imageBase64.trim() &&
          typeof imageMimeType === 'string'
        ) {
          const cleanMime = imageMimeType.toLowerCase().split(';')[0].trim();
          if (ALLOWED_IMAGE_MIMES.has(cleanMime)) {
            const safeMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
            imageDataUrl = `data:${safeMime};base64,${imageBase64.trim()}`;
          }
        }

        if (gradingMode === 'ielts') {
          const parsed = await callOpenRouterWritingGrader({
            apiKey: openRouterKey,
            imageDataUrl,
            systemPrompt:
              'You are a strict IELTS Writing examiner. Grade the student writing strictly using the 4 IELTS Writing criteria: Task Achievement/Response (ta_tr), Coherence & Cohesion (cc), Lexical Resource (lr), and Grammatical Range & Accuracy (gra). Output ONLY a valid JSON object containing numeric points with exact keys {"ta_tr": number, "cc": number, "lr": number, "gra": number}. Never include explanations, feedback, comments, markdown, or extra text.',
            userPrompt: `TASK PROMPT:\n${promptText}\n\n${wordTargetLine}${extraNote}\n\nCRITERIA MAX POINTS:\n- ta_tr (Task Achievement / Response): ${maxTa}\n- cc (Coherence & Cohesion): ${maxCc}\n- lr (Lexical Resource): ${maxLr}\n- gra (Grammatical Range & Accuracy): ${maxGra}\n\nSTUDENT RESPONSE:\n${studentAnswer.slice(0, 20_000)}\n\nReturn ONLY JSON: {"ta_tr": <number>, "cc": <number>, "lr": <number>, "gra": <number>}`,
          });

          const ta_tr = clampGradeScore(parsed.ta_tr, maxTa, useHalfBand);
          const cc = clampGradeScore(parsed.cc, maxCc, useHalfBand);
          const lr = clampGradeScore(parsed.lr, maxLr, useHalfBand);
          const gra = clampGradeScore(parsed.gra, maxGra, useHalfBand);
          const totalMax = maxTa + maxCc + maxLr + maxGra;
          const rawScore =
            totalMax > 0
              ? ((ta_tr + cc + lr + gra) / totalMax) * safeMaxPoints
              : 0;
          const score = clampGradeScore(rawScore, safeMaxPoints, useHalfBand);

          res.json({
            mode: 'ielts',
            criteriaScores: { ta_tr, cc, lr, gra },
            score,
          });
          return;
        }

        const parsed = await callOpenRouterWritingGrader({
          apiKey: openRouterKey,
          imageDataUrl,
          systemPrompt:
            'You are a strict English writing examiner. Grade the student writing on task completion, clarity, organization, vocabulary, and grammar out of the given MAXIMUM POINTS. Output ONLY a valid JSON object containing the numeric point score with exact key {"score": number}. Never include explanations, feedback, comments, markdown, or extra text.',
          userPrompt: `TASK PROMPT:\n${promptText}\n\n${wordTargetLine}${extraNote}\n\nMAXIMUM POINTS: ${safeMaxPoints}\n\nSTUDENT RESPONSE:\n${studentAnswer.slice(0, 20_000)}\n\nReturn ONLY JSON: {"score": <number>}`,
        });

        const score = clampGradeScore(parsed.score, safeMaxPoints, useHalfBand);

        res.json({
          mode: 'direct',
          score,
        });
      } catch (error) {
        console.error('Error in /api/ai/grade-writing (OpenRouter):', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'AI writing grading failed.',
        });
      }
    }
  );

  // Express JSON error guard
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled Express API error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Internal server error.',
      });
    }
  });

  return app;
}

let cachedApp: express.Express | null = null;

export default function handler(req: Request, res: Response): void {
  try {
    if (!cachedApp) {
      cachedApp = createApiApp();
    }
    cachedApp(req, res);
  } catch (err) {
    console.error('Vercel handler initialization error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Server initialization error.',
    });
  }
}
