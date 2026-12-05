import admin from 'firebase-admin';
import { env } from '../config/env.js';

let initialized = false;

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(
    env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY,
  );
}

export function getFirebaseServiceAccount(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  if (!isFirebaseAdminConfigured()) {
    return null;
  }
  return {
    projectId: env.FIREBASE_PROJECT_ID.trim(),
    clientEmail: env.FIREBASE_CLIENT_EMAIL.trim(),
    privateKey: env.FIREBASE_PRIVATE_KEY.trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\\n/g, '\n'),
  };
}

function ensureFirebaseAdmin(): typeof admin | null {
  const creds = getFirebaseServiceAccount();
  if (!creds) {
    return null;
  }
  if (!initialized && admin.apps.length === 0) {
    admin.initializeApp({
      credential: admin.credential.cert(creds),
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

export interface StoredAiPersonaMetadata {
  userId: string;
  firebaseUid: string;
  displayName: string;
  age: number;
  city: string;
  universityOrCenter: string;
  neighborhood: string;
  vibeSummary: string;
  goalsText: string;
  experienceText: string;
  interests: string[];
}

export async function saveAiPersonaOnConversation(
  conversationId: string,
  persona: StoredAiPersonaMetadata,
): Promise<void> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  await sdk
    .firestore()
    .collection('conversations')
    .doc(conversationId)
    .set({ aiPersona: persona }, { merge: true });
}

export interface ConversationMessageSummary {
  id: string;
  senderUid: string;
  text: string;
  mediaType?: string | null;
  readBy: string[];
}

export async function readConversationForAi(conversationId: string): Promise<{
  participantUids: string[];
  aiPersona: StoredAiPersonaMetadata | null;
  unreadCounts: Record<string, number>;
  messages: ConversationMessageSummary[];
} | null> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return null;
  const db = sdk.firestore();
  const convRef = db.collection('conversations').doc(conversationId);
  const [convSnap, msgsSnap] = await Promise.all([
    convRef.get(),
    convRef.collection('messages').orderBy('createdAt', 'asc').limitToLast(24).get(),
  ]);

  if (!convSnap.exists) return null;
  const data = convSnap.data() ?? {};
  return {
    participantUids: Array.isArray(data.participantUids) ? data.participantUids : [],
    aiPersona: (data.aiPersona as StoredAiPersonaMetadata | undefined) ?? null,
    unreadCounts: (data.unreadCounts as Record<string, number> | undefined) ?? {},
    messages: msgsSnap.docs.map((d) => {
      const md = d.data();
      return {
        id: d.id,
        senderUid: String(md.senderUid ?? ''),
        text: String(md.text ?? ''),
        mediaType: (md.mediaType as string | null) ?? null,
        readBy: Array.isArray(md.readBy) ? (md.readBy as string[]) : [],
      };
    }),
  };
}

export async function setAiPresence(aiUid: string, online: boolean): Promise<void> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  await sdk
    .firestore()
    .collection('presence')
    .doc(aiUid)
    .set(
      {
        online,
        visible: true,
        lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    .catch(() => undefined);
}

export async function setAiTyping(
  conversationId: string,
  aiUid: string,
  isTyping: boolean,
): Promise<void> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  await sdk
    .firestore()
    .collection('conversations')
    .doc(conversationId)
    .update({
      [`typing.${aiUid}`]: isTyping,
    })
    .catch(() => undefined);
}

export async function markMessagesReadBy(
  conversationId: string,
  readerUid: string,
  messageIds: string[],
): Promise<void> {
  if (messageIds.length === 0) return;
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  const db = sdk.firestore();
  const batch = db.batch();
  for (const id of messageIds) {
    const ref = db.collection('conversations').doc(conversationId).collection('messages').doc(id);
    batch.update(ref, {
      readBy: admin.firestore.FieldValue.arrayUnion(readerUid),
    });
  }
  await batch.commit().catch(() => undefined);
}

export async function postHumanMessageToConversation(params: {
  conversationId: string;
  senderUid: string;
  recipientUid: string;
  text: string;
}): Promise<void> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  const db = sdk.firestore();
  const convRef = db.collection('conversations').doc(params.conversationId);
  await convRef.collection('messages').add({
    senderUid: params.senderUid,
    text: params.text,
    imageUrl: null,
    mediaUrl: null,
    mediaType: null,
    replyTo: null,
    readBy: [params.senderUid],
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  await convRef.update({
    lastMessage: params.text,
    lastMessageAt: admin.firestore.FieldValue.serverTimestamp(),
    [`unreadCounts.${params.recipientUid}`]: admin.firestore.FieldValue.increment(1),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

export async function postAiMessageToConversation(params: {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  text: string;
  imageUrl?: string | null;
  imageName?: string | null;
}): Promise<void> {
  const sdk = ensureFirebaseAdmin();
  if (!sdk) return;
  const db = sdk.firestore();
  const convRef = db.collection('conversations').doc(params.conversationId);

  const hasImage = Boolean(params.imageUrl);
  await convRef.collection('messages').add({
    senderUid: params.aiUid,
    text: params.text,
    imageUrl: hasImage ? params.imageUrl : null,
    mediaUrl: hasImage ? params.imageUrl : null,
    mediaType: hasImage ? 'image' : null,
    mediaName: hasImage ? params.imageName || 'photo.jpg' : null,
    mediaMimeType: hasImage ? 'image/jpeg' : null,
    replyTo: null,
    readBy: [params.aiUid],
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  const lastMessageSummary = params.text || (hasImage ? 'Shared a photo' : '');
  await convRef.update({
    lastMessage: lastMessageSummary,
    lastMessageAt: admin.firestore.FieldValue.serverTimestamp(),
    [`typing.${params.aiUid}`]: false,
    [`unreadCounts.${params.humanUid}`]: admin.firestore.FieldValue.increment(1),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}
