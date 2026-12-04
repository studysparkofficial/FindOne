import admin from 'firebase-admin';
import { env } from '../config/env.js';

let initialized = false;

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(
    env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY,
  );
}

function ensureFirebaseAdmin(): typeof admin | null {
  if (!isFirebaseAdminConfigured()) {
    return null;
  }
  if (!initialized && admin.apps.length === 0) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
    });
    initialized = true;
  }
  return admin;
}

export interface VerifiedTokenPayload {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedTokenPayload> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) {
    throw new Error('Firebase Admin SDK is not configured on the server');
  }
  const decoded = await sdk.auth().verifyIdToken(idToken, true);
  return {
    uid: decoded.uid,
    email: decoded.email ?? null,
    emailVerified: Boolean(decoded.email_verified),
  };
}

export async function createPrivateConversation(params: {
  participantUids: [string, string];
  participantProfiles: Record<
    string,
    { displayName: string; avatarUrl: string | null; avatarType: string }
  >;
}): Promise<string> {
  const sorted = [...params.participantUids].sort();
  const conversationId = `${sorted[0]}_${sorted[1]}`;

  const sdk = ensureFirebaseAdmin();
  if (!sdk) {
    // When Firebase Admin is not configured in local dev, still return deterministic conversationId
    return conversationId;
  }

  const db = sdk.firestore();
  const ref = db.collection('conversations').doc(conversationId);
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set({
      participantUids: sorted,
      participantProfiles: params.participantProfiles,
      lastMessage: null,
      lastMessageAt: admin.firestore.FieldValue.serverTimestamp(),
      typing: {},
      unreadCounts: {
        [sorted[0]]: 0,
        [sorted[1]]: 0,
      },
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  return conversationId;
}
