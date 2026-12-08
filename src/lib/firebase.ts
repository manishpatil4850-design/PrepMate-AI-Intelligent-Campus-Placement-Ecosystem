import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously, type User } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export { onAuthStateChanged, type User };

/**
 * Establishes a silent per-browser anonymous Firebase session so Firestore
 * owner-scoped security rules continue protecting user records without any
 * login or sign-up flow. Falls back to `null` if Anonymous Auth is disabled
 * in the Firebase Console or unreachable offline.
 */
export async function ensureAnonymousSession(): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;
  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      console.info('Firebase Anonymous Auth is not enabled; continuing with local workspace persistence.');
    } else {
      console.warn(
        'Silent Firebase session initialization skipped:',
        err instanceof Error ? err.message : err
      );
    }
    return null;
  }
}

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
    isAnonymous?: boolean | null;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string })?.code ?? '';
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));

  if (code === 'permission-denied' || rawMessage.toLowerCase().includes('missing or insufficient permissions')) {
    throw new Error('Permission denied for this Cloud Firestore operation. Check Firestore rules or anonymous session settings.');
  }
  if (code === 'unavailable' || rawMessage.toLowerCase().includes('offline')) {
    throw new Error('Cloud Firestore is temporarily unreachable. Check your internet connection and retry.');
  }
  throw new Error(rawMessage || 'Unable to sync changes with Cloud Firestore. Please retry.');
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore client is offline.');
    }
  }
}

void testConnection();
