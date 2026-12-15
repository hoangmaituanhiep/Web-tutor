import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

/**
 * Web-tutor Firebase Configuration
 * Uses Firebase Auth and Cloud Firestore (including bucketless media_assets).
 *
 * When placeholders are left untouched, Web-tutor automatically uses
 * Local Demo Mode (localStorage + IndexedDB Blob storage).
 */
function sanitizeFirebaseEnv(value: string | undefined, fallback: string): string {
  const trimmed = (value || '').trim();
  if (
    !trimmed ||
    trimmed.toLowerCase() === '[sensitive]' ||
    trimmed.startsWith('YOUR_')
  ) {
    return fallback;
  }
  return trimmed;
}

export const firebaseConfig = {
  apiKey: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_API_KEY,
    'YOUR_FIREBASE_API_KEY'
  ),
  authDomain: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_AUTH_DOMAIN,
    'YOUR_PROJECT_ID.firebaseapp.com'
  ),
  projectId: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_PROJECT_ID,
    'YOUR_PROJECT_ID'
  ),
  storageBucket: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_STORAGE_BUCKET,
    'YOUR_PROJECT_ID.appspot.com'
  ),
  messagingSenderId: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_MESSAGING_SENDER_ID,
    'YOUR_MESSAGING_SENDER_ID'
  ),
  appId: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_APP_ID,
    'YOUR_FIREBASE_APP_ID'
  ),
  firestoreDatabaseId: sanitizeFirebaseEnv(
    import.meta.env.FIREBASE_DATABASE_ID,
    '(default)'
  ),
};

export const isFirebaseConfigured =
  Boolean(firebaseConfig.apiKey) &&
  !firebaseConfig.apiKey.startsWith('YOUR_') &&
  Boolean(firebaseConfig.projectId) &&
  !firebaseConfig.projectId.startsWith('YOUR_') &&
  !firebaseConfig.authDomain.startsWith('YOUR_');

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let googleProvider: GoogleAuthProvider | null = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  const databaseId =
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId !== '(default)'
      ? firebaseConfig.firestoreDatabaseId
      : undefined;
  try {
    db = initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId
    );
  } catch {
    db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
  googleProvider = new GoogleAuthProvider();
}

export { app, auth, db, googleProvider };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (!isFirebaseConfigured || !db) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}
